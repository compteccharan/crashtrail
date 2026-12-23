import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { LocalGitBlame } from "../src/attribution/blame.js";
import { UnresolvedFramePathError } from "../src/attribution/frame-path.js";
import { attributeCrash, type AttributionDeps } from "../src/attribution/pipeline.js";
import { loadConfig } from "../src/config.js";
import { formatCheck, formatFinding } from "../src/report/format.js";
import { parseSentryWebhook, type ParsedCrash } from "../src/sentry/frames.js";
import { createGitRepoWithBug } from "./helpers.js";

/** The deployed commit wrote the crashing line; HEAD has since rewritten that same line. */
function repoAheadOfDeploy() {
  const repo = createGitRepoWithBug();
  const git = (...args: string[]) => execFileSync("git", args, { cwd: repo.repoPath, encoding: "utf8" }).trim();
  const deployed = repo.commitSha;
  const file = join(repo.repoPath, repo.filePath);
  writeFileSync(file, readFileSync(file, "utf8").replace("/ items.length", "/ Math.max(items.length, 1)"));
  git("commit", "-am", "Guard against empty carts");
  return { ...repo, git, deployed, head: git("rev-parse", "HEAD") };
}

type Repo = ReturnType<typeof repoAheadOfDeploy>;

function crashFor(repo: Repo, release?: string, filename = repo.filePath): ParsedCrash {
  return {
    resource: "error",
    action: "created",
    eventId: "evt_1",
    ...(release === undefined ? {} : { release }),
    frames: [{ filename, lineno: repo.line, inApp: true }],
    raw: {},
  };
}

const entire: AttributionDeps["entire"] = {
  async checkpointsForCommit(_repoId, sha) {
    return { repo_full_name: "acme/checkout", checkpoints: [checkpoint(sha)] };
  },
  async getCheckpoint(_repoId, id) {
    return checkpoint(id);
  },
  async getCheckpointTranscript() {
    return { sessions: [] };
  },
  async getSessionTranscript(_repoId, sessionId) {
    return { sessionId, sessions: [], session: { agent: "cursor", displayName: "Cursor" } };
  },
};

function checkpoint(sha: string) {
  return {
    checkpointId: sha,
    commitSha: sha,
    commitMessage: "",
    commitSubject: "",
    filesTouched: [],
    sessionCount: 1,
    sessions: [{ sessionId: "session_1", prompt: "prompt", agent: "cursor", steps: 1 }],
  };
}

function attribute(repo: Repo, crash: ParsedCrash, deployedSha?: string) {
  return attributeCrash(crash, {
    blame: new LocalGitBlame(repo.repoPath),
    entire,
    repoId: "repo_01TEST",
    repoRootHints: [repo.repoPath],
    deployedSha,
  });
}

async function report(repo: Repo, release?: string, deployedSha?: string) {
  const crash = crashFor(repo, release);
  const attribution = await attribute(repo, crash, deployedSha);
  const input = { crash, attribution, branch: "main", attemptId: "attempt" };
  return {
    finding: formatFinding(input),
    summary: formatCheck(input).check_runs?.[0]?.output?.summary ?? "",
  };
}

describe("blaming the deployed revision", () => {
  it.each<[string, (repo: Repo) => string]>([
    ["a full SHA", (repo) => repo.deployed],
    ["an abbreviated SHA", (repo) => repo.deployed.slice(0, 10)],
    ["an uppercase SHA", (repo) => repo.deployed.toUpperCase()],
    ["package@SHA", (repo) => `checkout@${repo.deployed}`],
    ["a lightweight tag", (repo) => (repo.git("tag", "release-7", repo.deployed), "release-7")],
    ["an annotated tag", (repo) => (repo.git("tag", "-a", "v1.2.3", "-m", "v1.2.3", repo.deployed), "v1.2.3")],
    ["package@version with a v tag", (repo) => (repo.git("tag", "v1.2.3", repo.deployed), "checkout@1.2.3")],
    ["a package@version tag", (repo) => (repo.git("tag", "checkout@1.2.3", repo.deployed), "checkout@1.2.3")],
  ])("uses a Sentry release that is %s", async (_label, releaseOf) => {
    const repo = repoAheadOfDeploy();
    const attribution = await attribute(repo, crashFor(repo, releaseOf(repo)));
    expect(attribution.commitSha).toBe(repo.deployed);
    expect(attribution.revision).toMatchObject({ source: "release", sha: repo.deployed });
  });

  it("prefers the configured revision over the Sentry release", async () => {
    const repo = repoAheadOfDeploy();
    const attribution = await attribute(repo, crashFor(repo, repo.head), repo.deployed);
    expect(attribution.commitSha).toBe(repo.deployed);
    expect(attribution.revision.source).toBe("configured");
  });

  it("uses the release when the configured revision is not in the checkout, and says so", async () => {
    const repo = repoAheadOfDeploy();
    const { finding } = await report(repo, repo.deployed, "f".repeat(40));
    expect(finding.body).toContain(`- Commit: \`${repo.deployed}\``);
    expect(finding.body).toContain(`CRASHTRAIL_DEPLOYED_SHA \`${"f".repeat(40)}\` was not found`);
  });

  it.each(["main", "HEAD", "HEAD~1", "v1^{commit}", "--all", "nightly", "checkout@", "0000000"])(
    "does not treat the release %s as a deployed commit",
    async (release) => {
      const repo = repoAheadOfDeploy();
      repo.git("tag", "v1", repo.deployed);
      const attribution = await attribute(repo, crashFor(repo, release));
      expect(attribution.revision).toMatchObject({ source: "head", sha: repo.head });
    },
  );

  it("does not mistake a branch with a hex name for a commit", async () => {
    const repo = repoAheadOfDeploy();
    repo.git("branch", "deadbeef", repo.deployed);
    const attribution = await attribute(repo, crashFor(repo, "deadbeef"));
    expect(attribution.revision.source).toBe("head");
  });

  it("maps the frame using files in the deployed revision, not the current checkout", async () => {
    const repo = repoAheadOfDeploy();
    mkdirSync(join(repo.repoPath, "apps/web"), { recursive: true });
    repo.git("mv", "src", "apps/web/src");
    repo.git("commit", "-m", "Move into a workspace");
    const deployed = repo.git("rev-parse", "HEAD");
    repo.git("mv", "apps/web/src", "src");
    repo.git("commit", "-m", "Move back");

    const crash = crashFor(repo, deployed, "/srv/deploy/apps/web/src/checkout.ts");
    const attribution = await attribute(repo, crash);
    expect(attribution.commitSha).toBe(repo.head);
  });

  it.each([
    ["drive-letter", "C:\\deploy\\src\\checkout.ts"],
    ["UNC", "\\\\server\\share\\deploy\\src\\checkout.ts"],
  ])("attributes a frame with a %s path", async (_label, filename) => {
    const repo = repoAheadOfDeploy();
    const attribution = await attribute(repo, crashFor(repo, repo.deployed, filename));
    expect(attribution.filePath).toBe(repo.filePath);
    expect(attribution.commitSha).toBe(repo.deployed);
  });

  it("fails instead of blaming HEAD when the file is missing from the deployed revision", async () => {
    const repo = repoAheadOfDeploy();
    writeFileSync(join(repo.repoPath, "src/new.ts"), "1\n2\n3\n4\n5\n6\n");
    repo.git("add", ".");
    repo.git("commit", "-m", "Add new file");
    await expect(attribute(repo, crashFor(repo, repo.deployed, "src/new.ts"))).rejects.toThrow(/src\/new\.ts/);
  });

  it("blames committed HEAD, not uncommitted edits, when the deployed revision is unknown", async () => {
    const repo = repoAheadOfDeploy();
    const file = join(repo.repoPath, repo.filePath);
    writeFileSync(file, readFileSync(file, "utf8").replace("Math.max(items.length, 1)", "2"));
    const attribution = await attribute(repo, crashFor(repo));
    expect(attribution.commitSha).toBe(repo.head);
  });
});

describe("resolving the frame path at the deployed revision", () => {
  const NESTED = "apps/demo-target/src/checkout.ts";

  /** Commits copies of the crashing file, so any of them could be blamed. */
  function repoWith(...files: [string, ...string[]]) {
    const repo = createGitRepoWithBug(files[0]);
    const git = (...args: string[]) => execFileSync("git", args, { cwd: repo.repoPath, encoding: "utf8" }).trim();
    const source = readFileSync(join(repo.repoPath, repo.filePath), "utf8");
    for (const file of files.slice(1)) {
      mkdirSync(dirname(join(repo.repoPath, file)), { recursive: true });
      writeFileSync(join(repo.repoPath, file), source);
    }
    if (files.length > 1) {
      git("add", ".");
      git("commit", "-m", "Add more files");
    }
    const deployed = git("rev-parse", "HEAD");
    return { ...repo, git, deployed, head: deployed };
  }

  it("prefers the exact path over files that end with it", async () => {
    const repo = repoWith("src/checkout.ts", NESTED, "apps/web/src/checkout.ts");
    const attribution = await attribute(repo, crashFor(repo, repo.deployed, "src/checkout.ts"));
    expect(attribution.filePath).toBe("src/checkout.ts");
  });

  it.each(["src/checkout.ts", "./src/checkout.ts", "/var/task/src/checkout.ts"])(
    "reports the only file that ends with %s",
    async (filename) => {
      const repo = repoWith(NESTED, "apps/other/mysrc/checkout.ts");
      const crash = crashFor(repo, repo.deployed, filename);
      const attribution = await attribute(repo, crash);
      expect(attribution.filePath).toBe(NESTED);
      expect(attribution.commitSha).toBe(repo.commitSha);

      const input = { crash, attribution, branch: "main", attemptId: "attempt" };
      const finding = formatFinding(input);
      expect(finding.location.file_path).toBe(NESTED);
      expect(finding.body).toContain(`- File: \`${NESTED}:${repo.line}\``);
      expect(formatCheck(input).check_runs?.[0]?.output?.summary).toContain(`${NESTED}:${repo.line} last changed`);
    },
  );

  it("searches the deployed revision, not files added later", async () => {
    const repo = repoWith(NESTED);
    mkdirSync(join(repo.repoPath, "apps/web/src"), { recursive: true });
    writeFileSync(join(repo.repoPath, "apps/web/src/checkout.ts"), "later\n");
    repo.git("add", ".");
    repo.git("commit", "-m", "Add another checkout");
    const attribution = await attribute(repo, crashFor(repo, repo.deployed, "src/checkout.ts"));
    expect(attribution.filePath).toBe(NESTED);
  });

  it("does not guess when several files end with the frame path", async () => {
    const repo = repoWith(NESTED, "apps/web/src/checkout.ts");
    const attempt = attribute(repo, crashFor(repo, repo.deployed, "src/checkout.ts"));
    await expect(attempt).rejects.toBeInstanceOf(UnresolvedFramePathError);
    await expect(attempt).rejects.toThrow(/2 files.*apps\/demo-target\/src\/checkout\.ts.*apps\/web\/src\/checkout\.ts/);
  });

  it.each(["checkout.ts", "./checkout.ts", "/app/checkout.ts"])(
    "does not guess from the bare filename in %s, even when only one file has that name",
    async (filename) => {
      const repo = repoWith(NESTED);
      const attempt = attribute(repo, crashFor(repo, repo.deployed, filename));
      await expect(attempt).rejects.toBeInstanceOf(UnresolvedFramePathError);
      await expect(attempt).rejects.toThrow(/"checkout\.ts".*no folder/);
    },
  );

  it("still matches a bare filename exactly at the repository root", async () => {
    const repo = repoWith("checkout.ts", NESTED);
    const attribution = await attribute(repo, crashFor(repo, repo.deployed, "checkout.ts"));
    expect(attribution.filePath).toBe("checkout.ts");
  });

  it("does not match a partial folder name", async () => {
    const repo = repoWith("apps/demo-target/mysrc/checkout.ts");
    const attempt = attribute(repo, crashFor(repo, repo.deployed, "src/checkout.ts"));
    await expect(attempt).rejects.toBeInstanceOf(UnresolvedFramePathError);
    await expect(attempt).rejects.toThrow(/no file.*src\/checkout\.ts/);
  });
});

describe("reporting the blamed revision", () => {
  it("names the deployed revision and how it was found", async () => {
    const repo = repoAheadOfDeploy();
    repo.git("tag", "v1.2.3", repo.deployed);
    const { finding, summary } = await report(repo, "checkout@1.2.3");
    const expected = `\`${repo.deployed}\` (deployed revision, from Sentry release \`checkout@1.2.3\`)`;
    expect(finding.body).toContain(`- Blamed at: ${expected}`);
    expect(summary).toContain(`Blamed at ${expected}`);
    expect(finding.confidence).toBe(0.9);
  });

  it.each<[string, string | undefined, string]>([
    ["is missing", undefined, "the Sentry event has no release and CRASHTRAIL_DEPLOYED_SHA is not set"],
    ["matches nothing", "nightly", "Sentry release `nightly` was not found in the local checkout"],
  ])("warns that HEAD may not be deployed when the release %s", async (_label, release, reason) => {
    const repo = repoAheadOfDeploy();
    const { finding, summary } = await report(repo, release);
    for (const text of [finding.body, summary]) {
      expect(text).toContain(`\`${repo.head}\` (local HEAD, which may not be the deployed revision: ${reason})`);
    }
    expect(finding.confidence).toBeLessThan(0.9);
  });

  it("keeps a release name from breaking out of its code span", async () => {
    const repo = repoAheadOfDeploy();
    const { finding } = await report(repo, "x`\n# injected");
    expect(finding.body).not.toContain("\n# injected");
    expect(finding.body).toContain("`x # injected`");
  });
});

describe("reading the deployed revision", () => {
  const parse = (error: Record<string, unknown>) =>
    parseSentryWebhook("error", { action: "created", data: { error } })?.release;

  it("reads the release from a Sentry event", () => {
    expect(parse({ release: "checkout@1.2.3" })).toBe("checkout@1.2.3");
    expect(parse({ release: { version: "checkout@1.2.3" } })).toBe("checkout@1.2.3");
    expect(parse({ release: null, tags: [["level", "error"], ["release", "abc1234"]] })).toBe("abc1234");
    expect(parse({ tags: [{ key: "release", value: "abc1234" }] })).toBe("abc1234");
    expect(parse({ release: " " })).toBeUndefined();
    expect(parse({})).toBeUndefined();
  });

  it("reads CRASHTRAIL_DEPLOYED_SHA and treats a blank value as unset", () => {
    expect(loadConfig({ CRASHTRAIL_DEPLOYED_SHA: " abc1234 " }).deployedSha).toBe("abc1234");
    expect(loadConfig({ CRASHTRAIL_DEPLOYED_SHA: " " }).deployedSha).toBeUndefined();
  });
});
