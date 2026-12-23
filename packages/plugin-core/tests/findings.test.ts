import { describe, expect, it } from "vitest";
import { formatCheck, formatFinding } from "../src/report/format.js";
import type { CulpritAttribution } from "../src/attribution/pipeline.js";
import type { ParsedCrash } from "../src/sentry/frames.js";

const crash: ParsedCrash = {
  resource: "error",
  action: "created",
  issueId: "42",
  eventId: "evt_checkout",
  title: "TypeError: boom",
  exceptionType: "TypeError",
  exceptionValue: "boom",
  frames: [],
  raw: {},
};

const attribution: CulpritAttribution = {
  frame: { filename: "src/checkout.ts", lineno: 6, inApp: true },
  revision: { sha: "b".repeat(40), source: "release", name: "v1.2.3", unresolved: [] },
  filePath: "src/checkout.ts",
  line: 6,
  commitSha: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  blamedLine: "  return total(items) / items.length;",
  checkpoint: {
    checkpointId: "01KVBJCWYA4YW6J5M9GP655HZN",
    commitSha: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    commitMessage: "Add checkout helper",
    commitSubject: "Add checkout helper",
    filesTouched: ["src/checkout.ts"],
    sessionCount: 1,
    sessions: [],
  },
  session: {
    sessionId: "019edf9f-session",
    prompt: "add a checkout helper that averages item totals",
    agent: "cursor",
    steps: 4,
  },
  sessionId: "019edf9f-session",
  culpritPrompt: "add a checkout helper that averages item totals",
  transcript: {
    sessionId: "019edf9f-session",
    sessions: [],
    session: { agent: "cursor", displayName: "Cursor" },
  },
};

describe("finding and check output formatting", () => {
  it("formats a line-level Entire finding with the culprit session", () => {
    const finding = formatFinding({
      crash,
      attribution,
      branch: "main",
      attemptId: "crashtrail-evt_checkout",
      reproduction: {
        reproduced: true,
        exitCode: 1,
        stdout: "",
        stderr: "fail",
        runner: "local",
      },
    });

    expect(finding.client_id).toBe("crashtrail:42:src/checkout.ts:6");
    expect(finding.severity).toBe("high");
    expect(finding.location).toEqual({
      granularity: "line",
      file_path: "src/checkout.ts",
      start_line: 6,
      selected_text: "  return total(items) / items.length;",
    });
    expect(finding.body).toContain("019edf9f-session");
    expect(finding.body).toContain("add a checkout helper that averages item totals");
    expect(finding.body).toContain("01KVBJCWYA4YW6J5M9GP655HZN");
    expect(finding.body).toContain("failed as expected");
  });

  it("formats a CrashTrail check suite and reproduce run", () => {
    const check = formatCheck({
      crash,
      attribution,
      branch: "main",
      attemptId: "crashtrail-evt_checkout",
      now: new Date("2026-12-23T00:03:51.004Z"),
      reproduction: {
        reproduced: true,
        exitCode: 1,
        stdout: "",
        stderr: "fail",
        runner: "local",
      },
    });

    expect(check).toEqual({
      branch: "main",
      check_suite: {
        key: "crashtrail",
        name: "CrashTrail",
        external_id: "crashtrail-evt_checkout",
        status: "completed",
        conclusion: "failure",
        external_updated_at: "2026-12-23T00:03:51.004Z",
      },
      check_runs: [
        {
          key: "reproduce",
          name: "Reproduce crash",
          external_id: "crashtrail-evt_checkout/reproduce",
          status: "completed",
          conclusion: "failure",
          external_updated_at: "2026-12-23T00:03:51.004Z",
          output: {
            title: "Crash reproduced",
            summary:
              "src/checkout.ts:6 last changed in aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.\nBlamed at `bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb` (deployed revision, from Sentry release `v1.2.3`).\nCulprit session 019edf9f-session.\nPrompt: add a checkout helper that averages item totals",
          },
        },
      ],
    });
  });

  it("does not label a missing reproduction attempt as Crash reproduced", () => {
    const check = formatCheck({
      crash,
      attribution,
      branch: "main",
      attemptId: "crashtrail-evt_checkout",
      now: new Date("2026-12-23T00:03:51.004Z"),
    });
    expect(check.check_suite.conclusion).not.toBe("failure");
    expect(check.check_runs?.[0]?.conclusion).not.toBe("failure");
    expect(check.check_runs?.[0]?.output?.title).not.toBe("Crash reproduced");
  });

  it("says the session is ambiguous and lists the candidates instead of naming a culprit", () => {
    const { session: _session, sessionId: _sessionId, transcript: _transcript, ...located } = attribution;
    const input = {
      crash,
      attribution: { ...located, culpritPrompt: "" as const, candidateSessionIds: ["session_a", "session_b"] },
      branch: "main",
      attemptId: "crashtrail-evt_checkout",
    };

    const finding = formatFinding(input);
    expect(finding.body).toContain("ambiguous");
    expect(finding.body).toContain("`session_a`, `session_b`");
    expect(finding.body).not.toContain("attributed to Entire session");
    expect(finding.body).not.toContain("Culprit prompt");
    expect(finding.confidence).toBeLessThan(0.9);

    const summary = formatCheck(input).check_runs?.[0]?.output?.summary;
    expect(summary).toContain("Culprit session is ambiguous: session_a, session_b.");
    expect(summary).not.toContain("undefined");
  });
});
