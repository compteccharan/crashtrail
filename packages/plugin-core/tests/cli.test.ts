import { describe, expect, it } from "vitest";
import { createCrashTrailRuntime } from "../src/runtime.js";
import type { PluginConfig } from "../src/config.js";
import type { ParsedCrash } from "../src/sentry/frames.js";

describe("CLI runtime wiring", () => {
  it("runs the attribution pipeline for a Sentry crash", async () => {
    const calls: string[] = [];
    const config: PluginConfig = {
      slug: "crashtrail",
      privateKeyPem: "unused-in-this-test",
      coreUrl: "https://us.auth.entire.io",
      installationId: "ins_01TEST",
      repoPath: "/tmp/checkout",
      repoId: "repo_01TEST",
      testCommand: "npm test",
      sentryClientSecret: "sentry-secret",
      port: 0,
      branch: "main",
      openFixTrail: false,
    };

    const runtime = createCrashTrailRuntime(config, {
      runCrashTrail: async (crash: ParsedCrash) => {
        calls.push(crash.eventId ?? "");
        return {
          attribution: {} as never,
          finding: {} as never,
          check: {} as never,
        };
      },
    });

    await runtime.handleSentry({
      resource: "error",
      action: "created",
      eventId: "evt_cli",
      frames: [{ filename: "src/checkout.ts", lineno: 6, inApp: true }],
      raw: {},
    });
    expect(calls).toEqual(["evt_cli"]);
  });
});
