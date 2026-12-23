import { afterEach, describe, expect, it, vi } from "vitest";
import { LocalGitBlame } from "../src/attribution/blame.js";
import { attributeCrash, extractCulpritPrompt } from "../src/attribution/pipeline.js";
import { parseSentryWebhook } from "../src/sentry/frames.js";
import { createGitRepoWithBug, createGitRepoWithMovedBug, fakeBlame } from "./helpers.js";

afterEach(() => {
  vi.unstubAllEnvs();
});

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
                  prompt: "checkpoint prompt that should not win if the transcript edit is found",
                  agent: "cursor",
                  steps: 4,
                },
              ],
            },
          ],
        };
      },
      async getCheckpoint() {
        return {
          checkpointId: "01KVBJCWYA4YW6J5M9GP655HZN",
          commitSha: repo.commitSha,
          commitMessage: "Add checkout helper",
          commitSubject: "Add checkout helper",
          filesTouched: [repo.filePath],
          sessionCount: 1,
          sessions: [
            {
              sessionId: "019edf9f-session",
              prompt: "checkpoint prompt that should not win if the transcript edit is found",
              agent: "cursor",
              steps: 4,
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
            prompt: "session-level prompt that should not win if the transcript edit is found",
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
    expect(attribution.transcript?.sessions?.[0]?.messages).toHaveLength(2);
  });

  it("falls back to the culprit session in the checkpoint transcript", async () => {
    const checkpoint = {
      checkpointId: "cp_1",
      commitSha: "a".repeat(40),
      commitMessage: "Add checkout helper",
      commitSubject: "Add checkout helper",
      filesTouched: ["src/checkout.ts"],
      sessionCount: 2,
      sessions: [{ sessionId: "culprit", prompt: null, agent: "cursor", steps: 1 }],
    };
    const transcriptFor = (sessionId: string, content: string) => ({
      sessionId,
      agent: "cursor",
      messages: [{ id: sessionId, role: "user", content, timestamp: "2026-12-23T00:00:00Z" }],
    });

    const attribution = await attributeCrash(
      {
        resource: "error",
        action: "created",
        frames: [{ filename: "src/checkout.ts", lineno: 6, inApp: true }],
        raw: {},
      },
      {
        blame: fakeBlame(checkpoint.commitSha),
        entire: {
          async checkpointsForCommit() {
            return { repo_full_name: "acme/checkout", checkpoints: [checkpoint] };
          },
          async getCheckpoint() {
            return checkpoint;
          },
          async getSessionTranscript(_repoId, sessionId) {
            return { sessionId, sessions: [], session: { agent: "cursor", displayName: "Cursor" } };
          },
          async getCheckpointTranscript() {
            return {
              sessions: [transcriptFor("other", "unrelated prompt"), transcriptFor("culprit", "add a checkout helper")],
            };
          },
        },
        repoId: "repo_01TEST",
      },
    );

    expect(attribution.culpritPrompt).toBe("add a checkout helper");
    expect(attribution.transcript?.sessions?.map((session) => session.sessionId)).toEqual(["culprit"]);
  });

  it("returns the original blame path and line after later inserts and a rename", async () => {
    const repo = createGitRepoWithMovedBug();
    const blamed = await new LocalGitBlame(repo.repoPath).blame(repo.currentPath, repo.currentLine, "HEAD");
    expect(blamed.commitSha).toBe(repo.commitSha);
    expect(blamed.filePath).toBe(repo.originalPath);
    expect(blamed.line).toBe(repo.originalLine);
  });

  it.each([
    ["non-ASCII characters", "src/café-日本語-🚀.ts"],
    ["double quotes", 'src/say "hi".ts'],
    ["tabs", "src/a\tb.ts"],
    ["newlines", "src/a\nb.ts"],
    ["backslashes that look like escapes", "src/a\\tb\\303.ts"],
    ["non-ASCII characters and quotes together", 'src/"é"\t.ts'],
    ["spaces", "src/two words.ts"],
  ])("returns the real path when the filename has %s", async (_label, filePath) => {
    const repo = createGitRepoWithBug(filePath);
    const git = new LocalGitBlame(repo.repoPath);
    // Set through the environment, which would otherwise override the repository's own config.
    vi.stubEnv("GIT_CONFIG_COUNT", "1");
    vi.stubEnv("GIT_CONFIG_KEY_0", "core.quotePath");
    for (const quotePath of ["true", "false"]) {
      vi.stubEnv("GIT_CONFIG_VALUE_0", quotePath);
      const blamed = await git.blame(filePath, repo.line, "HEAD");
      expect(blamed.filePath).toBe(filePath);
      expect(blamed.commitSha).toBe(repo.commitSha);
    }
    expect(await git.listFiles("HEAD")).toContain(filePath);
  });

  it("attributes the prompt that edited the file, not an earlier prompt that only read it", () => {
    const prompt = extractCulpritPrompt("checkpoint fallback", {
      sessionId: "s1",
      sessions: [
        {
          sessionId: "s1",
          agent: "cursor",
          messages: [
            {
              id: "m1",
              role: "user",
              content: "read the checkout helper",
              timestamp: "2026-12-23T00:00:00Z",
            },
            {
              id: "m2",
              role: "assistant",
              content: "reading",
              timestamp: "2026-12-23T00:00:01Z",
              toolCalls: [
                {
                  id: "t1",
                  name: "Read",
                  input: { path: "src/checkout.ts" },
                  timestamp: "2026-12-23T00:00:02Z",
                },
              ],
            },
            {
              id: "m3",
              role: "user",
              content: "now divide by the item count",
              timestamp: "2026-12-23T00:00:03Z",
            },
            {
              id: "m4",
              role: "assistant",
              content: "editing",
              timestamp: "2026-12-23T00:00:04Z",
              toolCalls: [
                {
                  id: "t2",
                  name: "StrReplace",
                  input: { path: "src/checkout.ts", old_string: "a", new_string: "b" },
                  timestamp: "2026-12-23T00:00:05Z",
                },
              ],
            },
          ],
        },
      ],
      session: { agent: "cursor", displayName: "Cursor", prompt: "session fallback" },
    }, "src/checkout.ts");
    expect(prompt).toBe("now divide by the item count");
  });
});

describe("choosing between several sessions in a checkpoint", () => {
  const FILE = "src/checkout.ts";
  type ToolCall = { name: string; input: Record<string, unknown> };
  type FakeSession = { id: string; prompt?: string; calls?: ToolCall[]; onlyInCheckpoint?: boolean };
  const edit = (path: string): ToolCall => ({
    name: "StrReplace",
    input: { path, old_string: "a", new_string: "b" },
  });

  function attribute(sessions: FakeSession[]) {
    const checkpoint = {
      checkpointId: "cp_1",
      commitSha: "a".repeat(40),
      commitMessage: "Add checkout helper",
      commitSubject: "Add checkout helper",
      filesTouched: [FILE],
      sessionCount: sessions.length,
      sessions: sessions.map(({ id, prompt }) => ({ sessionId: id, prompt: prompt ?? null, agent: "cursor", steps: 1 })),
    };
    const transcriptOf = ({ id, calls = [] }: FakeSession) => ({
      sessionId: id,
      agent: "cursor",
      messages: [
        { id: `${id}-user`, role: "user", content: `prompt of ${id}`, timestamp: "2026-12-23T00:00:00Z" },
        {
          id: `${id}-assistant`,
          role: "assistant",
          content: "",
          timestamp: "2026-12-23T00:00:01Z",
          toolCalls: calls.map((call, index) => ({ ...call, id: `t${index}`, timestamp: "2026-12-23T00:00:02Z" })),
        },
      ],
    });
    return attributeCrash(
      {
        resource: "error",
        action: "created",
        frames: [{ filename: FILE, lineno: 6, inApp: true }],
        raw: {},
      },
      {
        blame: fakeBlame(checkpoint.commitSha),
        entire: {
          async checkpointsForCommit() {
            return { repo_full_name: "acme/checkout", checkpoints: [checkpoint] };
          },
          async getCheckpoint() {
            return checkpoint;
          },
          async getSessionTranscript(_repoId, sessionId) {
            const own = sessions.filter((session) => session.id === sessionId && !session.onlyInCheckpoint);
            return { sessionId, sessions: own.map(transcriptOf), session: { agent: "cursor", displayName: "Cursor" } };
          },
          async getCheckpointTranscript() {
            return { sessions: sessions.map(transcriptOf) };
          },
        },
        repoId: "repo_01TEST",
      },
    );
  }

  it.each<[string, ToolCall]>([
    ["a relative path", edit(FILE)],
    ["an absolute path", edit(`/home/dev/checkout/${FILE}`)],
    ["a patch", { name: "ApplyPatch", input: { patch: `*** Begin Patch\n*** Update File: ${FILE}\n@@\n-a\n+b\n` } }],
  ])("picks the session that edited the blamed file through %s", async (_label, call) => {
    const attribution = await attribute([
      { id: "first", calls: [{ name: "Read", input: { path: FILE } }] },
      { id: "editor", calls: [call] },
    ]);
    expect(attribution.sessionId).toBe("editor");
    expect(attribution.culpritPrompt).toBe("prompt of editor");
    expect(attribution.candidateSessionIds).toBeUndefined();
  });

  it("finds the edit when messages are only in the checkpoint transcript", async () => {
    const attribution = await attribute([
      { id: "first", onlyInCheckpoint: true },
      { id: "editor", calls: [edit(FILE)], onlyInCheckpoint: true },
    ]);
    expect(attribution.sessionId).toBe("editor");
  });

  it("uses the edit to decide when several prompts mention the file", async () => {
    const attribution = await attribute([
      { id: "first", prompt: `explain ${FILE}` },
      { id: "editor", prompt: `fix ${FILE}`, calls: [edit(FILE)] },
    ]);
    expect(attribution.sessionId).toBe("editor");
  });

  it("prefers the session that edited the file over one whose prompt only mentions it", async () => {
    const attribution = await attribute([
      { id: "reader", prompt: `read ${FILE}`, calls: [{ name: "Read", input: { path: FILE } }] },
      { id: "editor", prompt: "fix the average", calls: [edit(FILE)] },
    ]);
    expect(attribution.sessionId).toBe("editor");
    expect(attribution.culpritPrompt).toBe("prompt of editor");
  });

  it("falls back to the only prompt that mentions the file when no session edited it", async () => {
    const attribution = await attribute([{ id: "first" }, { id: "mentioned", prompt: `fix ${FILE}` }]);
    expect(attribution.sessionId).toBe("mentioned");
    expect(attribution.culpritPrompt).toBe(`fix ${FILE}`);
  });

  it("uses prompt mentions to choose only among the sessions that edited the file", async () => {
    const attribution = await attribute([
      { id: "reader", prompt: `read ${FILE}` },
      { id: "first", calls: [edit(FILE)] },
      { id: "second", prompt: `fix ${FILE}`, calls: [edit(FILE)] },
    ]);
    expect(attribution.sessionId).toBe("second");
  });

  it("does not pick a session that only mentions the file when several others edited it", async () => {
    const attribution = await attribute([
      { id: "reader", prompt: `read ${FILE}` },
      { id: "first", calls: [edit(FILE)] },
      { id: "second", calls: [edit(FILE)] },
    ]);
    expect(attribution.candidateSessionIds).toEqual(["first", "second"]);
  });

  it.each<[string, ToolCall[], ToolCall[]]>([
    ["no session edited the file", [], []],
    ["several sessions edited the file", [edit(FILE)], [edit(FILE)]],
    ["an edit to another file only mentions the path", [], [
      { name: "Write", input: { path: "docs/notes.md", contents: `see ${FILE}` } },
    ]],
    ["the edited file only shares a prefix", [], [edit(`${FILE}x`)]],
    ["the edited file only shares a suffix", [], [edit(`packages/other/${FILE}`)]],
  ])("is ambiguous when %s", async (_label, first, second) => {
    const attribution = await attribute([
      { id: "first", calls: first },
      { id: "second", calls: second },
    ]);
    expect(attribution.candidateSessionIds).toEqual(["first", "second"]);
    expect(attribution.sessionId).toBeUndefined();
    expect(attribution.culpritPrompt).toBe("");
  });
});
