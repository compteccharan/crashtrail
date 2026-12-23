import { describe, expect, it } from "vitest";
import { runCrashTrail } from "../src/pipeline.js";
import type { EntireApiClient } from "../src/entire/client.js";
import type { GitBlame } from "../src/attribution/blame.js";
import type { ParsedCrash } from "../src/sentry/frames.js";
import type { ReproduceRequest, SandboxRunner } from "../src/sandbox/types.js";

const crash: ParsedCrash = {
  resource: "error",
  action: "created",
  issueId: "42",
  eventId: "evt_checkout",
  title: "TypeError: Cannot read properties of undefined",
  exceptionType: "TypeError",
  exceptionValue: "Cannot read properties of undefined (reading 'length')",
  frames: [{ filename: "src/checkout.ts", lineno: 6, inApp: true }],
  raw: {},
};

function entireMock(overrides: Partial<EntireApiClient> = {}): EntireApiClient {
  return {
    async checkpointsForCommit() {
      return {
        repo_full_name: "acme/checkout",
        checkpoints: [
          {
            checkpointId: "01KVBJCWYA4YW6J5M9GP655HZN",
            commitSha: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
            commitMessage: "Add checkout helper",
            commitSubject: "Add checkout helper",
            filesTouched: ["src/checkout.ts"],
            sessionCount: 1,
            sessions: [
              {
                sessionId: "019edf9f-session",
                prompt: "add a checkout helper",
                agent: "cursor",
                steps: 4,
              },
            ],
          },
        ],
      };
    },
    async getSessionTranscript() {
      return {
        sessionId: "019edf9f-session",
        sessions: [
          {
            sessionId: "019edf9f-session",
            agent: "cursor",
            messages: [
              {
                id: "m1",
                role: "user",
                content: "add a checkout helper",
                timestamp: "2026-12-23T00:00:00Z",
                toolCalls: [
                  {
                    id: "t1",
                    name: "Write",
                    input: { path: "src/checkout.ts" },
                    timestamp: "2026-12-23T00:00:01Z",
                  },
                ],
              },
            ],
          },
        ],
        session: { agent: "cursor", displayName: "Cursor", prompt: "add a checkout helper" },
      };
    },
    async getCommit() {
      return { commit_sha: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" };
    },
    async getCheckpoint() {
      return {
        checkpointId: "01KVBJCWYA4YW6J5M9GP655HZN",
        commitSha: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
        commitMessage: "Add checkout helper",
        commitSubject: "Add checkout helper",
        filesTouched: ["src/checkout.ts"],
        sessionCount: 1,
        sessions: [
          {
            sessionId: "019edf9f-session",
            prompt: "add a checkout helper",
            agent: "cursor",
            steps: 4,
          },
        ],
      };
    },
    async getSession() {
      return { sessionId: "019edf9f-session" };
    },
    async getCheckpointTranscript() {
      return { sessions: [] };
    },
    async cloneSource() {
      return {
        cloneUrl: "https://aws-us-east-2.entire.io/et/acme/checkout.git",
        cloneToken: "clone-token",
      };
    },
    async reportChecks() {
      return {};
    },
    ...overrides,
  } as unknown as EntireApiClient;
}

const blame: GitBlame = {
  async blame() {
    return {
      commitSha: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      filePath: "src/checkout.ts",
      line: 6,
      content: "  return total(items) / items.length;",
    };
  },
};

describe("runCrashTrail", () => {
  it("reproduces at the blamed commit with the repository clone URL and token", async () => {
    let seen: ReproduceRequest | undefined;
    const sandbox: SandboxRunner = {
      async reproduce(request) {
        seen = request;
        return {
          reproduced: false,
          exitCode: 1,
          stdout: "",
          stderr: "TypeError: Cannot read properties of undefined (reading 'length')",
          runner: "daytona",
        };
      },
    };

    const result = await runCrashTrail(crash, {
      blame,
      entire: entireMock(),
      sandbox,
      options: {
        repoId: "repo_01TEST",
        repoPath: "/tmp/checkout",
        branch: "main",
        testCommand: "npm test",
      },
    });

    expect(seen?.commitSha).toBe("aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa");
    expect(seen?.cloneUrl).toBe("https://aws-us-east-2.entire.io/et/acme/checkout.git");
    expect(seen?.cloneToken).toBe("clone-token");
    expect(result.check.check_runs?.[0]?.output?.title).toBe("Crash reproduced");
    expect(result.finding.location.file_path).toBe("src/checkout.ts");
    expect(result.finding.location.start_line).toBe(6);
  });

  it("does not label an unrelated failing test as Crash reproduced", async () => {
    const sandbox: SandboxRunner = {
      async reproduce() {
        return {
          reproduced: true,
          exitCode: 1,
          stdout: "FAIL src/unrelated.test.ts",
          stderr: "AssertionError: expected 1 to be 2",
          runner: "local",
        };
      },
    };

    const result = await runCrashTrail(crash, {
      blame,
      entire: entireMock(),
      sandbox,
      options: {
        repoId: "repo_01TEST",
        repoPath: "/tmp/checkout",
        branch: "main",
        testCommand: "npm test",
      },
    });

    expect(result.check.check_runs?.[0]?.output?.title).toBe("Crash did not reproduce");
    expect(result.check.check_suite.conclusion).toBe("success");
  });
});
