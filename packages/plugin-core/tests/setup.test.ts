import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { DaytonaSandboxRunner } from "../src/sandbox/daytona.js";
import { execResponse, FAKE_API_URL, fakeDaytona, wrapped } from "./fake-daytona.js";

const REPRO_COMMAND = "npm test";

describe("Daytona dependency setup", () => {
  it("installs dependencies in the clone before the repro command, without the clone token", async () => {
    const daytona = daytonaWithSetup();
    const result = await reproduce(daytona);

    expect(daytona.execs).toHaveLength(3);
    const [clone, setup, repro] = daytona.execs;
    expect(clone?.command).toContain("git clone");
    expect(setup?.command).toContain("npm ci");
    expect(setup?.cwd).toBe("/tmp/crashtrail-repo");
    expect(JSON.stringify(setup)).not.toContain("clone-token");
    expect(repro?.command).toBe(wrapped(REPRO_COMMAND));
    expect(JSON.stringify(repro)).not.toContain("clone-token");
    expect(result.exitCode).toBe(1);
  });

  it("uses a configured setup command instead of lockfile detection", async () => {
    const daytona = daytonaWithSetup();
    await reproduce(daytona, "make deps");
    expect(daytona.execs.map((exec) => exec.command).slice(1)).toEqual([wrapped("make deps"), wrapped(REPRO_COMMAND)]);
  });

  it.each([
    ["exits non-zero", () => execResponse(1, "npm error ERESOLVE"), /dependency setup failed: npm error ERESOLVE/],
    ["never reports an exit code", () => Response.json({ result: "" }), /dependency setup failed: no exit code/],
    ["times out", () => Response.json({ message: "timeout" }, { status: 408 }), /dependency setup failed: command timed out/],
  ])("throws, skips the repro, and destroys the sandbox when setup %s", async (_name, setupResponse, message) => {
    const daytona = daytonaWithSetup(setupResponse);
    await expect(reproduce(daytona)).rejects.toThrow(message);
    expect(daytona.execs.some((exec) => exec.command === wrapped(REPRO_COMMAND))).toBe(false);
    expect(daytona.deletes()).toBe(1);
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
    apiUrl: FAKE_API_URL,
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

function daytonaWithSetup(setupResponse: () => Response = () => execResponse(0)) {
  return fakeDaytona({
    exec: ({ command }) => {
      if (command.includes("git clone")) {
        return execResponse(0);
      }
      return command === wrapped(REPRO_COMMAND) ? execResponse(1, "TypeError: boom") : setupResponse();
    },
  });
}

/** Runs the command the runner sends to Daytona in a real shell, with stub package managers as the whole PATH. */
async function runDefaultSetup(files: Record<string, string>, tools: string[], exitCode = 0) {
  const daytona = daytonaWithSetup();
  await reproduce(daytona);
  const command = daytona.execs[1]?.command ?? "";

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
