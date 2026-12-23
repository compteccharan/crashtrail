import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadConfig, type PluginConfig } from "../src/config.js";

const KEYS = [
  "ENTIRE_PLUGIN_SLUG",
  "ENTIRE_PLUGIN_PRIVATE_KEY",
  "ENTIRE_PLUGIN_PRIVATE_KEY_PATH",
  "CRASHTRAIL_REPO_ID",
  "CRASHTRAIL_SETUP_COMMAND",
  "PORT",
];

describe("CLI .env loading", () => {
  const previousCwd = process.cwd();
  const previousEnv = new Map(KEYS.map((key) => [key, process.env[key]]));
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "crashtrail-env-"));
    process.chdir(dir);
    for (const key of KEYS) {
      delete process.env[key];
    }
  });

  afterEach(() => {
    process.chdir(previousCwd);
    for (const [key, value] of previousEnv) {
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }
    vi.doUnmock("../src/runtime.js");
  });

  it("loads .env from the working directory before reading the config", async () => {
    writeFileSync(join(dir, ".env"), "CRASHTRAIL_REPO_ID=repo_from_file\nPORT=9123\n");
    const config = await startCli();
    expect(config.repoId).toBe("repo_from_file");
    expect(config.port).toBe(9123);
  });

  it("keeps variables already set in the environment", async () => {
    process.env.CRASHTRAIL_REPO_ID = "repo_from_shell";
    writeFileSync(join(dir, ".env"), "CRASHTRAIL_REPO_ID=repo_from_file\n");
    expect((await startCli()).repoId).toBe("repo_from_shell");
  });

  it("starts with defaults when there is no .env file", async () => {
    const config = await startCli();
    expect(config.port).toBe(8787);
    expect(config.repoId).toBeUndefined();
  });

  it("reports a .env that exists but cannot be read", async () => {
    mkdirSync(join(dir, ".env"));
    await expect(startCli()).rejects.toThrow();
  });
});

describe("setup command config", () => {
  it("reads CRASHTRAIL_SETUP_COMMAND and treats a blank value as unset", () => {
    expect(loadConfig({ CRASHTRAIL_SETUP_COMMAND: "make deps" }).setupCommand).toBe("make deps");
    expect(loadConfig({ CRASHTRAIL_SETUP_COMMAND: " " }).setupCommand).toBeUndefined();
    expect(loadConfig({}).setupCommand).toBeUndefined();
  });
});

/** Runs the real CLI entry point, stubbing only the runtime so no port is opened. */
async function startCli(): Promise<PluginConfig> {
  let seen: PluginConfig | undefined;
  vi.resetModules();
  vi.doMock("../src/runtime.js", () => ({
    createCrashTrailRuntime: (config: PluginConfig) => {
      seen = config;
      return { server: { listen: () => undefined } };
    },
  }));
  await import("../src/cli.js");
  if (!seen) {
    throw new Error("CLI did not create the runtime");
  }
  return seen;
}
