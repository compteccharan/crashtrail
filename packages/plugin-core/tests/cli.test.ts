import { afterEach, describe, expect, it, vi } from "vitest";
import { createCrashTrailRuntime } from "../src/runtime.js";
import type { PluginConfig } from "../src/config.js";
import type { ReproduceRequest, SandboxRunner } from "../src/sandbox/types.js";
import type { ParsedCrash } from "../src/sentry/frames.js";
import { createGitRepoWithBug, createGitRepoWithMovedBug, ed25519Pair } from "./helpers.js";

const CORE = "https://core.test";
const REGION = "https://region.test";

describe("CLI runtime wiring", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("runs the attribution pipeline and reuses the Entire clients across crashes", async () => {
    const repo = createGitRepoWithBug();
    const entire = fakeEntire(repo.commitSha, repo.filePath);
    const reproductions: ReproduceRequest[] = [];
    const sandbox: SandboxRunner = {
      async reproduce(request) {
        reproductions.push(request);
        return { reproduced: true, exitCode: 1, stdout: "", stderr: "TypeError: boom", runner: "local" };
      },
    };
    const runtime = createCrashTrailRuntime(configFor(repo.repoPath), { fetch: entire.fetch, sandbox });

    await runtime.handleSentry(crashAt("evt_1", repo.filePath, repo.line));

    expect(reproductions).toEqual([
      {
        command: "npm test",
        setupCommand: "make deps",
        cwd: repo.repoPath,
        commitSha: repo.commitSha,
        cloneUrl: "https://git.test/acme/checkout.git",
        cloneToken: "inst_token",
      },
    ]);
    const checksPath = `POST ${REGION}/api/v1/repos/repo_01TEST/commits/${repo.commitSha}/check-runs`;
    const checks = () => entire.calls.filter((call) => call.request === checksPath);
    expect(checks()).toHaveLength(1);
    expect(checks()[0]?.body).toMatchObject({
      branch: "main",
      check_suite: { external_id: "crashtrail-evt_1", conclusion: "failure" },
    });

    const coreCalls = () => entire.calls.filter((call) => call.request.includes(CORE)).map((call) => call.request);
    const afterFirst = coreCalls();
    expect(afterFirst.filter((request) => request.endsWith("/repositories"))).toHaveLength(1);
    expect(afterFirst.some((request) => request.endsWith("/access-tokens"))).toBe(true);

    await runtime.handleSentry(crashAt("evt_2", repo.filePath, repo.line));

    expect(checks()).toHaveLength(2);
    expect(coreCalls()).toEqual(afterFirst);
  });

  it("passes the configured deployed revision to blame", async () => {
    const repo = createGitRepoWithMovedBug();
    const entire = fakeEntire(repo.commitSha, repo.originalPath);
    const reproductions: ReproduceRequest[] = [];
    const sandbox: SandboxRunner = {
      async reproduce(request) {
        reproductions.push(request);
        return { reproduced: true, exitCode: 1, stdout: "", stderr: "TypeError: boom", runner: "local" };
      },
    };
    const config = { ...configFor(repo.repoPath), deployedSha: repo.commitSha };
    const runtime = createCrashTrailRuntime(config, { fetch: entire.fetch, sandbox });

    // This path no longer exists at HEAD, so only the deployed revision can be blamed.
    await runtime.handleSentry(crashAt("evt_1", repo.originalPath, repo.originalLine));

    expect(reproductions[0]?.commitSha).toBe(repo.commitSha);
  });

  it("logs one result line per crash without credentials, sandbox output or the raw event", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const repo = createGitRepoWithBug();
    const entire = fakeEntire(repo.commitSha, repo.filePath);
    const sandbox: SandboxRunner = {
      async reproduce() {
        return { reproduced: true, exitCode: 1, stdout: "sandbox-stdout", stderr: "TypeError: boom", runner: "local" };
      },
    };
    const config = configFor(repo.repoPath);
    const runtime = createCrashTrailRuntime(config, { fetch: entire.fetch, sandbox });

    await runtime.handleSentry({
      ...crashAt("evt_1", repo.filePath, repo.line),
      issueId: "42",
      raw: { request: { cookies: "raw-event-cookie" } },
    });

    const prefix = "crashtrail result ";
    const lines = log.mock.calls.map(([line]) => String(line)).filter((line) => line.startsWith(prefix));
    expect(lines).toHaveLength(1);
    const line = lines[0] ?? "";
    expect(JSON.parse(line.slice(prefix.length))).toEqual({
      eventId: "evt_1",
      issueId: "42",
      file: `${repo.filePath}:${repo.line}`,
      commitSha: repo.commitSha,
      blamedAt: { sha: repo.commitSha, source: "head", unresolved: [] },
      checkpointId: "cp_1",
      sessionId: "session_1",
      candidateSessionIds: null,
      culpritPrompt: "add a checkout helper",
      checkTitle: "Crash reproduced",
      checkConclusion: "failure",
      trail: null,
    });
    for (const secret of ["inst_token", "sentry-secret", "PRIVATE KEY", "sandbox-stdout", "raw-event-cookie"]) {
      expect(line).not.toContain(secret);
    }
  });

  it("reports the repository path when the build reports a package-relative one", async () => {
    const repo = createGitRepoWithBug("apps/demo-target/src/checkout.ts");
    const entire = fakeEntire(repo.commitSha, repo.filePath);
    const sandbox: SandboxRunner = {
      async reproduce() {
        return { reproduced: true, exitCode: 1, stdout: "", stderr: "TypeError: boom", runner: "local" };
      },
    };
    const runtime = createCrashTrailRuntime(configFor(repo.repoPath), { fetch: entire.fetch, sandbox });

    await runtime.handleSentry(crashAt("evt_1", "src/checkout.ts", repo.line));

    const check = entire.calls.find((call) => call.request.endsWith("/check-runs"));
    expect(JSON.stringify(check?.body)).toContain(`${repo.filePath}:${repo.line} last changed in ${repo.commitSha}`);
  });

  it("logs and skips a crash whose file is not in the deployed revision", async () => {
    const repo = createGitRepoWithBug("apps/demo-target/src/checkout.ts");
    const entire = fakeEntire(repo.commitSha, repo.filePath);
    const reproduce = vi.fn<SandboxRunner["reproduce"]>();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const runtime = createCrashTrailRuntime(configFor(repo.repoPath), { fetch: entire.fetch, sandbox: { reproduce } });

    await runtime.handleSentry(crashAt("evt_1", "src/missing.ts", 1));

    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]?.[0]).toMatch(/evt_1.*src\/missing\.ts.*skipping attribution/);
    expect(entire.calls).toEqual([]);
    expect(reproduce).not.toHaveBeenCalled();
  });
});

function configFor(repoPath: string): PluginConfig {
  return {
    slug: "crashtrail",
    privateKeyPem: ed25519Pair().privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
    coreUrl: CORE,
    installationId: "ins_01TEST",
    repoPath,
    repoId: "repo_01TEST",
    testCommand: "npm test",
    setupCommand: "make deps",
    sentryClientSecret: "sentry-secret",
    port: 0,
    branch: "main",
    openFixTrail: false,
  };
}

function crashAt(eventId: string, filename: string, lineno: number): ParsedCrash {
  return {
    resource: "error",
    action: "created",
    eventId,
    exceptionType: "TypeError",
    exceptionValue: "boom",
    frames: [{ filename, lineno, inApp: true }],
    raw: {},
  };
}

function fakeEntire(commitSha: string, filePath: string) {
  const calls: Array<{ request: string; body?: unknown }> = [];
  const checkpoint = {
    checkpointId: "cp_1",
    commitSha,
    commitMessage: "Add checkout helper",
    commitSubject: "Add checkout helper",
    filesTouched: [filePath],
    sessionCount: 1,
    sessions: [{ sessionId: "session_1", prompt: "add a checkout helper", agent: "cursor", steps: 1 }],
  };
  const message = { id: "m1", role: "user", content: "add a checkout helper", timestamp: "2026-12-23T00:00:00Z" };
  const installation = `${CORE}/api/v1/plugins/crashtrail/installations/ins_01TEST`;
  const repoApi = `${REGION}/api/v1/repos/repo_01TEST`;
  const responses: Record<string, unknown> = {
    [`GET ${installation}/repositories`]: {
      repositories: [
        {
          id: "repo_01TEST",
          full_name: "acme/checkout",
          clone_url: "https://git.test/acme/checkout.git",
          entire_clone_url: "entire://git.test/acme/checkout",
          placements: [{ region: "test", role: "processing_primary", api_base_url: REGION }],
        },
      ],
    },
    [`POST ${installation}/access-tokens`]: {
      token: "inst_token",
      username: "x-access-token",
      expires_at: new Date(Date.now() + 45 * 60_000).toISOString(),
      permissions: {},
    },
    [`GET ${repoApi}/commits/${commitSha}/checkpoints`]: { repo_full_name: "acme/checkout", checkpoints: [checkpoint] },
    [`GET ${repoApi}/checkpoints/cp_1`]: { checkpoint_id: "cp_1", branches: ["main"], checkpoint },
    [`GET ${repoApi}/sessions/session_1/transcript`]: {
      sessionId: "session_1",
      sessions: [{ sessionId: "session_1", agent: "cursor", messages: [message] }],
      session: { agent: "cursor", displayName: "Cursor" },
    },
    [`POST ${repoApi}/commits/${commitSha}/check-runs`]: {},
  };
  const fetchMock: typeof fetch = async (input, init) => {
    const request = `${init?.method ?? "GET"} ${String(input)}`;
    calls.push({ request, ...(typeof init?.body === "string" ? { body: JSON.parse(init.body) } : {}) });
    const body = responses[request];
    return new Response(JSON.stringify(body ?? { detail: `unexpected ${request}` }), { status: body ? 200 : 404 });
  };
  return { fetch: fetchMock, calls };
}
