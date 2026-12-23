import { describe, expect, it } from "vitest";
import { LocalGitBlame } from "../src/attribution/blame.js";
import { attributeCrash } from "../src/attribution/pipeline.js";
import { parseSentryWebhook } from "../src/sentry/frames.js";
import { createGitRepoWithBug } from "./helpers.js";

describe("Sentry stack frame to Entire culprit session attribution", () => {
  it("maps an in-app frame through git blame, checkpoint, and the culprit prompt", async () => {
    const repo = createGitRepoWithBug();
    const crash = parseSentryWebhook("error", {
      action: "created",
      data: {
        error: {
          event_id: "evt_checkout",
          issue_id: "42",
          title: "TypeError: Cannot read properties of undefined",
          exception: {
            values: [
              {
                type: "TypeError",
                value: "Cannot read properties of undefined (reading 'length')",
                stacktrace: {
                  frames: [
                    {
                      filename: "node:internal/process",
                      lineno: 1,
                      in_app: false,
                    },
                    {
                      filename: repo.filePath,
                      abs_path: `${repo.repoPath}/${repo.filePath}`,
                      function: "checkout",
                      lineno: repo.line,
                      in_app: true,
                      context_line: "  return total(items) / items.length;",
                    },
                  ],
                },
              },
            ],
          },
        },
      },
    });
    expect(crash).toBeDefined();

    const entire = {
      async checkpointsForCommit(_repoId: string, sha: string) {
        expect(sha).toBe(repo.commitSha);
        return {
          repo_full_name: "acme/checkout",
          checkpoints: [
            {
              checkpointId: "01KVBJCWYA4YW6J5M9GP655HZN",
              commitSha: sha,
              commitMessage: "Add checkout helper",
              commitSubject: "Add checkout helper",
              filesTouched: [repo.filePath],
              sessionCount: 1,
              sessions: [
                {
                  sessionId: "019edf9f-session",
                  prompt: "add a checkout helper that averages item totals",
                  agent: "cursor",
                  steps: 4,
                },
              ],
            },
          ],
        };
      },
      async getCheckpointTranscript() {
        return { sessions: [] };
      },
      async getSessionTranscript(_repoId: string, sessionId: string) {
        expect(sessionId).toBe("019edf9f-session");
        return {
          sessionId,
          sessions: [
            {
              sessionId,
              agent: "cursor",
              messages: [
                {
                  id: "m1",
                  role: "user",
                  content: "add a checkout helper that averages item totals",
                  timestamp: "2026-12-23T00:00:00Z",
                },
                {
                  id: "m2",
                  role: "assistant",
                  content: "I'll add src/checkout.ts",
                  timestamp: "2026-12-23T00:00:01Z",
                  toolCalls: [
                    {
                      id: "t1",
                      name: "Write",
                      input: { path: repo.filePath, contents: "..." },
                      timestamp: "2026-12-23T00:00:02Z",
                    },
                  ],
                },
              ],
            },
          ],
          session: {
            agent: "cursor",
            displayName: "Cursor",
            prompt: "add a checkout helper that averages item totals",
          },
        };
      },
    };

    const attribution = await attributeCrash(crash!, {
      blame: new LocalGitBlame(repo.repoPath),
      entire,
      repoId: "repo_01TEST",
      repoRootHints: [repo.repoPath],
    });

    expect(attribution.filePath).toBe(repo.filePath);
    expect(attribution.line).toBe(repo.line);
    expect(attribution.commitSha).toBe(repo.commitSha);
    expect(attribution.checkpoint.checkpointId).toBe("01KVBJCWYA4YW6J5M9GP655HZN");
    expect(attribution.sessionId).toBe("019edf9f-session");
    expect(attribution.culpritPrompt).toBe("add a checkout helper that averages item totals");
    expect(attribution.transcript.sessions?.[0]?.messages).toHaveLength(2);
  });
});
