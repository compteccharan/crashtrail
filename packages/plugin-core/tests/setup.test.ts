import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { DaytonaSandboxRunner } from "../src/sandbox/daytona.js";

type Exec = { shellCommand: string; cwd?: string; env?: Record<string, string> };
type ExecResult = { exitCode: number | null; stdout?: string; stderr?: string };

const REPRO_COMMAND = "npm test";

describe("Daytona dependency setup", () => {
  it("installs dependencies in the clone before the repro command, without the clone token", async () => {
    const daytona = fakeDaytona();
    const result = await reproduce(daytona);

    expect(daytona.execs).toHaveLength(3);
    const [clone, setup, repro] = daytona.execs;
    expect(clone?.shellCommand).toContain("git clone");
    expect(setup?.shellCommand).toContain("npm ci");
    expect(setup?.cwd).toBe("/workspace/repo");
    expect(JSON.stringify(setup)).not.toContain("clone-token");
    expect(repro?.shellCommand).toBe(REPRO_COMMAND);
    expect(result.exitCode).toBe(1);
  });

  it("uses a configured setup command instead of lockfile detection", async () => {
    const daytona = fakeDaytona();
    await reproduce(daytona, "make deps");
    expect(daytona.execs.map((exec) => exec.shellCommand).slice(1)).toEqual(["make deps", REPRO_COMMAND]);
  });

  it.each([
    ["exits non-zero", { exitCode: 1, stderr: "npm error ERESOLVE" }, /dependency setup failed: npm error ERESOLVE/],
    ["never reports an exit code", { exitCode: null }, /dependency setup failed: no exit code/],
  ])("throws, skips the repro, and destroys the sandbox when setup %s", async (_name, setupResult, message) => {
    const daytona = fakeDaytona(setupResult);
    await expect(reproduce(daytona)).rejects.toThrow(message);
    expect(daytona.execs.some((exec) => exec.shellCommand === REPRO_COMMAND)).toBe(false);
    expect(daytona.destroyed()).toBe(true);
  });

  it.each<[string, Record<string, string>, string[]]>([
    ["package-lock.json", { "package-lock.json": "{}" }, ["npm ci"]],
    ["npm-shrinkwrap.json", { "npm-shrinkwrap.json": "{}" }, ["npm ci"]],
    ["pnpm-lock.yaml", { "pnpm-lock.yaml": "" }, ["pnpm install --frozen-lockfile"]],
    ["a Yarn classic lockfile", { "yarn.lock": "# yarn lockfile v1\n" }, ["yarn install --frozen-lockfile"]],
    ["a Yarn Berry lockfile", { "yarn.lock": "__metadata:\n  version: 8\n" }, ["yarn install --immutable"]],
    ["bun.lock", { "bun.lock": "" }, ["bun install --frozen-lockfile"]],
    ["bun.lockb", { "bun.lockb": "" }, ["bun install --frozen-lockfile"]],
    ["no lockfile", {}, ["npm install"]],
  ])("picks the install command for %s", async (_name, files, expected) => {
    const run = await runDefaultSetup({ "package.json": "{}", ...files }, ["npm", "pnpm", "yarn", "bun"]);
    expect(run).toEqual({ status: 0, calls: expected });
  });

  it("does nothing when the repository has no package.json", async () => {
    expect(await runDefaultSetup({}, ["npm"])).toEqual({ status: 0, calls: [] });
  });

  it("enables a missing package manager through corepack", async () => {
    // The corepack stub cannot provide pnpm, so the install itself must then fail.
    const run = await runDefaultSetup({ "package.json": "{}", "pnpm-lock.yaml": "" }, ["corepack"]);
    expect(run.calls).toEqual(["corepack enable pnpm"]);
    expect(run.status).not.toBe(0);
  });

  it("propagates the install command's exit code", async () => {
    const run = await runDefaultSetup({ "package.json": "{}", "package-lock.json": "{}" }, ["npm"], 7);
    expect(run).toEqual({ status: 7, calls: ["npm ci"] });
  });
});

function reproduce(daytona: ReturnType<typeof fakeDaytona>, setupCommand?: string) {
  const runner = new DaytonaSandboxRunner({
    apiKey: "daytona-key",
    apiUrl: "https://api.daytona.test",
    fetch: daytona.fetch,
  });
  return runner.reproduce({
    command: REPRO_COMMAND,
    setupCommand,
    cloneUrl: "https://example.test/repo.git",
    cloneToken: "clone-token",
    commitSha: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  });
}

function fakeDaytona(setupResult: ExecResult = { exitCode: 0 }) {
  const execs: Exec[] = [];
  let destroyed = false;
  const fetchMock: typeof fetch = async (input, init) => {
    if (init?.method === "DELETE") {
      destroyed = true;
      return new Response(null, { status: 204 });
    }
    if (!String(input).includes("/processes")) {
      return Response.json({ id: "sbx_1", status: "running", toolbox_proxy_url: "https://toolbox.example" });
    }
    const exec = JSON.parse(String(init?.body)) as Exec;
    execs.push(exec);
    if (exec.shellCommand.includes("git clone")) {
      return Response.json({ exitCode: 0 });
    }
    return Response.json(exec.shellCommand === REPRO_COMMAND ? { exitCode: 1, stderr: "TypeError: boom" } : setupResult);
  };
  return { fetch: fetchMock, execs, destroyed: () => destroyed };
}

/** Runs the command the runner sends to Daytona in a real shell, with stub package managers as the whole PATH. */
async function runDefaultSetup(files: Record<string, string>, tools: string[], exitCode = 0) {
  const daytona = fakeDaytona();
  await reproduce(daytona);
  const command = daytona.execs[1]?.shellCommand ?? "";

  const root = mkdtempSync(join(tmpdir(), "crashtrail-setup-"));
  const repo = join(root, "repo");
  const bin = join(root, "bin");
  const log = join(root, "calls.log");
  mkdirSync(repo);
  mkdirSync(bin);
  for (const [name, content] of Object.entries(files)) {
    writeFileSync(join(repo, name), content);
  }
  for (const tool of tools) {
    const path = join(bin, tool);
    writeFileSync(path, `#!/bin/sh\necho "${tool} $*" >> "${log}"\nexit ${exitCode}\n`);
    chmodSync(path, 0o755);
  }
  writeFileSync(join(bin, "grep"), '#!/bin/sh\nPATH=/usr/bin:/bin exec grep "$@"\n');
  chmodSync(join(bin, "grep"), 0o755);

  const { status } = spawnSync("/bin/sh", ["-c", command], { cwd: repo, env: { PATH: bin } });
  const calls = existsSync(log) ? readFileSync(log, "utf8").trim().split("\n") : [];
  return { status, calls };
}
