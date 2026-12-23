import { spawnSync } from "node:child_process";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DaytonaSandboxRunner, type DaytonaSandboxRunnerOptions } from "../src/sandbox/daytona.js";
import { execResponse, FAKE_API_URL, FAKE_TOOLBOX_URL, fakeDaytona, sandboxResponse, wrapped } from "./fake-daytona.js";

const API_KEY = "dtn_super-secret";
const CLONE_TOKEN = "clone-token";
const COMMIT = "a".repeat(40);
const REQUEST = {
  command: "npm test",
  cloneUrl: "https://aws-us-east-2.entire.io/et/acme/checkout.git",
  cloneToken: CLONE_TOKEN,
  commitSha: COMMIT,
};

describe("DaytonaSandboxRunner", () => {
  beforeEach(() => {
    // Fake time only moves when a test wraps the call in `settle`.
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("requires DAYTONA_API_KEY before calling Daytona", async () => {
    const daytona = fakeDaytona();
    await expect(runner(daytona, { apiKey: "" }).reproduce(REQUEST)).rejects.toThrow(/DAYTONA_API_KEY/);
    expect(daytona.calls).toEqual([]);
  });

  it("clones, checks out the culprit commit, runs tests, and destroys the sandbox", async () => {
    const daytona = fakeDaytona({ exec: ({ command }) => reproExec(command, () => execResponse(1, "TypeError: boom")) });
    const result = await runner(daytona).reproduce(REQUEST);

    expect(result).toEqual({
      reproduced: true,
      exitCode: 1,
      stdout: "TypeError: boom",
      stderr: "",
      runner: "daytona",
    });
    expect(daytona.calls.map((call) => `${call.method} ${call.url}`)).toEqual([
      `POST ${FAKE_API_URL}/sandbox`,
      `POST ${FAKE_TOOLBOX_URL}/sbx_1/process/execute`,
      `POST ${FAKE_TOOLBOX_URL}/sbx_1/process/execute`,
      `POST ${FAKE_TOOLBOX_URL}/sbx_1/process/execute`,
      `DELETE ${FAKE_API_URL}/sandbox/sbx_1`,
    ]);
    expect(new Set(daytona.calls.map((call) => call.authorization))).toEqual(new Set([`Bearer ${API_KEY}`]));

    const [clone, , repro] = daytona.execs;
    expect(clone?.command).toContain("git clone");
    expect(clone?.command).toContain(COMMIT);
    expect(clone?.command).toContain("/tmp/crashtrail-repo");
    expect(clone?.command).not.toContain(CLONE_TOKEN);
    expect(clone?.envs?.GIT_CONFIG_VALUE_0).toBe(`Authorization: Bearer ${CLONE_TOKEN}`);
    expect(repro).toEqual({ command: wrapped("npm test"), cwd: "/tmp/crashtrail-repo", timeout: 120 });
  });

  it("creates a small sandbox that Daytona removes by itself if cleanup never happens", async () => {
    const daytona = fakeDaytona();
    await runner(daytona).reproduce(REQUEST);
    expect(daytona.calls[0]?.body).toEqual({
      name: expect.stringMatching(/^crashtrail-[0-9a-f-]{36}$/),
      snapshot: "daytona-small",
      autoDeleteInterval: 0,
      autoStopInterval: 16,
      ttlMinutes: 16,
    });
  });

  it("can use another snapshot", async () => {
    const daytona = fakeDaytona();
    await runner(daytona, { snapshot: "daytona-medium" }).reproduce(REQUEST);
    expect(daytona.calls[0]?.body).toMatchObject({ snapshot: "daytona-medium" });
  });

  it("sends timeouts in whole seconds", async () => {
    const daytona = fakeDaytona();
    await runner(daytona).reproduce({ ...REQUEST, timeoutMs: 1500 });
    expect(daytona.execs.map((exec) => exec.timeout)).toEqual([2, 2, 2]);
  });

  it("sends commands that keep their quoting, exit code, and stderr", async () => {
    const daytona = fakeDaytona();
    await runner(daytona).reproduce({ ...REQUEST, command: `echo "it's out"; echo 'on err' >&2; exit 3` });
    const { status, stdout, stderr } = spawnSync("/bin/sh", ["-c", daytona.execs[2]?.command ?? ""], { encoding: "utf8" });
    expect({ status, stdout, stderr }).toEqual({ status: 3, stdout: "it's out\non err\n", stderr: "" });
  });

  it("polls until the sandbox has started", async () => {
    const states = ["pulling_snapshot", "starting", "started"];
    const daytona = fakeDaytona({
      create: () => sandboxResponse({ state: "creating" }),
      get: () => sandboxResponse({ state: states.shift() }),
    });
    await settle(runner(daytona).reproduce(REQUEST));
    expect(daytona.polls()).toBe(3);
    expect(daytona.execs).toHaveLength(3);
  });

  it("looks up the toolbox URL when the sandbox does not include it", async () => {
    const daytona = fakeDaytona({ create: () => sandboxResponse({ toolboxProxyUrl: undefined }) });
    await runner(daytona).reproduce(REQUEST);
    expect(daytona.calls[1]?.url).toBe(`${FAKE_API_URL}/sandbox/sbx_1/toolbox-proxy-url`);
    expect(daytona.execs).toHaveLength(3);
  });

  it.each(["error", "build_failed", "destroyed"])("fails and destroys the sandbox when it ends up %s", async (state) => {
    const daytona = fakeDaytona({
      create: () => sandboxResponse({ state: "creating" }),
      get: () => sandboxResponse({ state, errorReason: "no capacity" }),
    });
    await expect(settle(runner(daytona).reproduce(REQUEST))).rejects.toThrow(`sbx_1 is ${state}: no capacity`);
    expect(daytona.deletes()).toBe(1);
  });

  it("gives up and destroys the sandbox when it never starts", async () => {
    const daytona = fakeDaytona({
      create: () => sandboxResponse({ state: "creating" }),
      get: () => sandboxResponse({ state: "starting" }),
    });
    await expect(settle(runner(daytona).reproduce(REQUEST))).rejects.toThrow(/did not start within 60s \(state: starting\)/);
    expect(daytona.deletes()).toBe(1);
  });

  it("destroys the sandbox when waiting for it to start fails", async () => {
    const daytona = fakeDaytona({
      create: () => sandboxResponse({ state: "creating" }),
      get: () => {
        throw new Error("network down");
      },
    });
    await expect(settle(runner(daytona).reproduce(REQUEST))).rejects.toThrow(/network down/);
    expect(daytona.deletes()).toBe(1);
  });

  it("fails and destroys the sandbox when clone or checkout exits non-zero", async () => {
    const daytona = fakeDaytona({ exec: () => execResponse(128, "fatal: checkout failed") });
    await expect(runner(daytona).reproduce(REQUEST)).rejects.toThrow(/clone or checkout failed: fatal: checkout failed/);
    expect(daytona.execs).toHaveLength(1);
    expect(daytona.deletes()).toBe(1);
  });

  it.each([{}, { exitCode: null }, { exitCode: -1 }])(
    "treats a repro without a real exit code as incomplete: %j",
    async (response) => {
      const daytona = fakeDaytona({
        exec: ({ command }) => reproExec(command, () => Response.json({ ...response, result: "partial" })),
      });
      const result = await runner(daytona).reproduce(REQUEST);
      expect(result).toMatchObject({ reproduced: false, exitCode: null, stdout: "partial" });
    },
  );

  it.each([408, 504])("treats a repro that times out with HTTP %i as incomplete", async (status) => {
    const daytona = fakeDaytona({
      exec: ({ command }) => reproExec(command, () => Response.json({ message: "timeout" }, { status })),
    });
    const result = await runner(daytona).reproduce(REQUEST);
    expect(result).toMatchObject({ reproduced: false, exitCode: null, stderr: "command timed out after 120000ms" });
    expect(daytona.deletes()).toBe(1);
  });

  it("keeps retrying the delete while Daytona is still changing the sandbox's state", async () => {
    let conflicts = 5;
    const daytona = fakeDaytona({
      remove: () => (conflicts-- > 0 ? new Response("busy", { status: 409 }) : sandboxResponse({ state: "destroying" })),
    });
    await settle(runner(daytona).reproduce(REQUEST));
    expect(daytona.deletes()).toBe(6);
  });

  it("destroys the sandbox when a command request hangs", async () => {
    // AbortSignal.timeout ignores fake timers, so rebuild it on the faked setTimeout.
    vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => {
      const controller = new AbortController();
      setTimeout(() => controller.abort(new Error(`no response after ${ms}ms`)), ms);
      return controller.signal;
    });
    const daytona = fakeDaytona();
    const hanging: typeof fetch = (input, init) =>
      String(input).endsWith("/process/execute")
        ? new Promise((_resolve, reject) => {
            init?.signal?.addEventListener("abort", () => reject(init.signal?.reason as Error));
          })
        : daytona.fetch(input, init);
    await expect(settle(runner(daytona, { fetch: hanging }).reproduce(REQUEST))).rejects.toThrow("no response after 130000ms");
    expect(daytona.deletes()).toBe(1);
  });

  it.each<[string, () => Response]>([
    ["the connection drops", () => { throw new Error("socket hang up"); }],
    ["Daytona reports that it failed to start", () => Response.json({ message: "failed to start" }, { status: 400 })],
    ["the response has no id", () => Response.json({})],
  ])("destroys the sandbox by name when creating it fails because %s", async (_name, create) => {
    const daytona = fakeDaytona({ create });
    await expect(runner(daytona).reproduce(REQUEST)).rejects.toThrow();
    const { name } = daytona.calls[0]?.body as { name: string };
    expect(daytona.calls.slice(1).map((call) => `${call.method} ${call.url}`)).toEqual([
      `DELETE ${FAKE_API_URL}/sandbox/${name}`,
    ]);
  });

  it("warns, without hiding the result, when the sandbox cannot be deleted", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const daytona = fakeDaytona({ remove: () => Response.json({ message: `bad ${API_KEY}` }, { status: 500 }) });
    const result = await settle(runner(daytona).reproduce(REQUEST));
    expect(result.exitCode).toBe(0);
    expect(daytona.deletes()).toBe(10);
    expect(warn).toHaveBeenCalledOnce();
    expect(String(warn.mock.calls[0])).toContain("sbx_1");
    expect(String(warn.mock.calls[0])).not.toContain(API_KEY);
  });

  it("reports API errors, including non-JSON ones, without the API key", async () => {
    const json = fakeDaytona({ create: () => Response.json({ message: `Invalid key ${API_KEY}` }, { status: 401 }) });
    await expect(runner(json).reproduce(REQUEST)).rejects.toThrow(
      "Daytona POST /sandbox failed: HTTP 401: Invalid key [redacted]",
    );
    const html = fakeDaytona({ create: () => new Response("<html>bad gateway</html>", { status: 502 }) });
    await expect(runner(html).reproduce(REQUEST)).rejects.toThrow(/^Daytona POST \/sandbox failed: HTTP 502$/);
  });

  it("removes the API key and clone token from errors and logs", async () => {
    const leak = `key=${API_KEY} token=${CLONE_TOKEN}`;
    const failing = fakeDaytona({ exec: () => execResponse(1, leak) });
    const error: unknown = await runner(failing).reproduce(REQUEST).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toContain("key=[redacted] token=[redacted]");
    expect((error as Error).cause).toBeUndefined();

    const passing = fakeDaytona({ exec: () => execResponse(0, leak) });
    expect((await runner(passing).reproduce(REQUEST)).stdout).toBe("key=[redacted] token=[redacted]");
  });

  it.each([
    ["https://app.daytona.io/api", ""],
    ["https://daytona.internal/api", "https://daytona.internal/api/"],
  ])("calls %s when DAYTONA_API_URL is '%s'", async (expected, value) => {
    vi.stubEnv("DAYTONA_API_URL", value);
    const urls: string[] = [];
    const sandbox = new DaytonaSandboxRunner({
      apiKey: API_KEY,
      fetch: async (input) => {
        urls.push(String(input));
        return new Response(null, { status: 401 });
      },
    });
    await expect(sandbox.reproduce(REQUEST)).rejects.toThrow(/HTTP 401/);
    expect(urls).toEqual([`${expected}/sandbox`]);
  });
});

function runner(daytona: ReturnType<typeof fakeDaytona>, options: DaytonaSandboxRunnerOptions = {}) {
  return new DaytonaSandboxRunner({ apiKey: API_KEY, apiUrl: FAKE_API_URL, fetch: daytona.fetch, ...options });
}

/** Jumps fake time from one pending timer to the next until `promise` settles, however long its other async work takes. */
async function settle<T>(promise: Promise<T>): Promise<T> {
  let settled = false;
  const markSettled = () => {
    settled = true;
  };
  promise.then(markSettled, markSettled);
  while (!settled) {
    await vi.advanceTimersToNextTimerAsync();
  }
  return promise;
}

/** Succeeds for clone and setup, and answers the repro command with `repro`. */
function reproExec(command: string, repro: () => Response): Response {
  return command === wrapped(REQUEST.command) ? repro() : execResponse(0);
}
