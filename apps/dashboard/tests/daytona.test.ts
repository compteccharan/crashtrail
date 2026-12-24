import { afterEach, expect, test, vi } from "vitest";
import { DaytonaTimeoutError, runDaytonaRepro } from "../convex/lib/daytona";
import { reproRequest } from "../convex/lib/repro";
import { CRASH_OUTPUT, execResponse, fakeDaytona, sandboxResponse } from "./fake-daytona";

const API_KEY = "dtn_super-secret";
const REQUEST = reproRequest("vip-coupon");

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

test("clones the fixed commit, runs the crash command, and deletes the sandbox", async () => {
  const daytona = fakeDaytona({
    exec: ({ command }) =>
      command.includes("git clone") ? execResponse(0) : execResponse(0, CRASH_OUTPUT),
  });
  const progress: string[] = [];
  const result = await runDaytonaRepro({
    apiKey: API_KEY,
    ...REQUEST,
    fetch: daytona.fetch,
    onProgress: (message) => {
      progress.push(message);
    },
  });

  expect(result.output).toContain("Crashed as expected");
  expect(result.durationMs).toBeGreaterThanOrEqual(0);
  expect(daytona.execs[0]?.command).toContain("git clone");
  expect(daytona.execs[0]?.command).toContain(REQUEST.commitSha);
  expect(daytona.execs[0]?.command).toContain(REQUEST.cloneUrl);
  expect(daytona.execs[1]?.command).toContain("scripts/repro-coupon.mjs");
  expect(daytona.sandboxDeletes()).toBe(1);
  expect(progress).toEqual([
    "Starting a Daytona sandbox…",
    "Checking out 8e8a785…",
    "Installing, building, and running the crash…",
    "Deleting the Daytona sandbox…",
  ]);
  expect(daytona.calls[0]?.body).toMatchObject({ snapshot: "daytona-small" });
  expect(new Set(daytona.calls.map((call) => call.authorization))).toEqual(new Set([`Bearer ${API_KEY}`]));
});

test("deletes the sandbox when clone fails", async () => {
  const daytona = fakeDaytona({ exec: () => execResponse(128, "fatal: checkout failed") });
  await expect(runDaytonaRepro({ apiKey: API_KEY, ...REQUEST, fetch: daytona.fetch })).rejects.toThrow(
    /clone or checkout failed/,
  );
  expect(daytona.sandboxDeletes()).toBe(1);
});

test("deletes the sandbox when a command times out", async () => {
  const daytona = fakeDaytona({
    exec: ({ command }) =>
      command.includes("git clone") ? execResponse(0) : Response.json({ message: "timeout" }, { status: 408 }),
  });
  await expect(runDaytonaRepro({ apiKey: API_KEY, ...REQUEST, fetch: daytona.fetch })).rejects.toBeInstanceOf(
    DaytonaTimeoutError,
  );
  expect(daytona.sandboxDeletes()).toBe(1);
});

test("deletes the sandbox by name when create fails", async () => {
  const daytona = fakeDaytona({
    create: () => {
      throw new Error("socket hang up");
    },
  });
  await expect(runDaytonaRepro({ apiKey: API_KEY, ...REQUEST, fetch: daytona.fetch })).rejects.toThrow(/socket hang up/);
  const { name } = daytona.calls[0]?.body as { name: string };
  expect(daytona.calls.some((call) => call.method === "DELETE" && call.url.endsWith(`/sandbox/${name}`))).toBe(true);
});

test("redacts the API key from errors and output", async () => {
  const leak = fakeDaytona({
    exec: ({ command }) =>
      command.includes("git clone") ? execResponse(0) : execResponse(0, `${CRASH_OUTPUT}\n${API_KEY}`),
  });
  const result = await runDaytonaRepro({ apiKey: API_KEY, ...REQUEST, fetch: leak.fetch });
  expect(result.output).toContain("[redacted]");
  expect(result.output).not.toContain(API_KEY);

  const failing = fakeDaytona({
    create: () => Response.json({ message: `Invalid key ${API_KEY}` }, { status: 401 }),
  });
  const error: unknown = await runDaytonaRepro({ apiKey: API_KEY, ...REQUEST, fetch: failing.fetch }).catch(
    (caught: unknown) => caught,
  );
  expect(error).toBeInstanceOf(Error);
  expect((error as Error).message).toContain("[redacted]");
  expect((error as Error).message).not.toContain(API_KEY);
});

test("creates a sandbox from the default snapshot and API", async () => {
  const urls: string[] = [];
  const daytona = fakeDaytona({
    exec: ({ command }) => (command.includes("git clone") ? execResponse(0) : execResponse(0, CRASH_OUTPUT)),
  });
  await runDaytonaRepro({
    apiKey: API_KEY,
    ...REQUEST,
    fetch: async (input, init) => {
      urls.push(String(input));
      return daytona.fetch(input, init);
    },
  });
  expect(urls[0]).toBe("https://app.daytona.io/api/sandbox");
});

test("keeps going when the sandbox starts after a poll", async () => {
  const daytona = fakeDaytona({
    create: () => sandboxResponse({ state: "creating" }),
    get: () => sandboxResponse({ state: "started" }),
    exec: ({ command }) => (command.includes("git clone") ? execResponse(0) : execResponse(0, CRASH_OUTPUT)),
  });
  const result = await runDaytonaRepro({ apiKey: API_KEY, ...REQUEST, fetch: daytona.fetch });
  expect(result.output).toContain("Crashed as expected");
  expect(daytona.sandboxDeletes()).toBe(1);
});

test("a hard timeout aborts the run, deletes the sandbox, and only then returns", async () => {
  let deleted = false;
  let returned = false;
  const daytona = fakeDaytona({
    exec: ({ command }) => (command.includes("git clone") ? execResponse(0) : execResponse(0, CRASH_OUTPUT)),
    remove: () => {
      expect(returned).toBe(false);
      deleted = true;
      return sandboxResponse({ state: "destroying" });
    },
  });
  const hanging: typeof fetch = (input, init) => {
    const url = String(input);
    if (url.endsWith("/process/execute")) {
      const body = JSON.parse(String(init?.body)) as { command?: string };
      if (!body.command?.includes("git clone")) {
        return new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => reject(init.signal?.reason ?? new Error("aborted")));
        });
      }
    }
    return daytona.fetch(input, init);
  };

  const run = runDaytonaRepro({ apiKey: API_KEY, ...REQUEST, timeoutMs: 80, fetch: hanging });
  await expect(run).rejects.toBeInstanceOf(DaytonaTimeoutError);
  returned = true;
  expect(deleted).toBe(true);
  expect(daytona.sandboxDeletes()).toBe(1);
});

test("a failed progress update still deletes the sandbox", async () => {
  const daytona = fakeDaytona({
    exec: ({ command }) => (command.includes("git clone") ? execResponse(0) : execResponse(0, CRASH_OUTPUT)),
  });
  const result = await runDaytonaRepro({
    apiKey: API_KEY,
    ...REQUEST,
    fetch: daytona.fetch,
    onProgress: async () => {
      throw new Error("progress write failed");
    },
  });
  expect(result.output).toContain("Crashed as expected");
  expect(daytona.sandboxDeletes()).toBe(1);
});

test("a crash command with no exit code is incomplete", async () => {
  const daytona = fakeDaytona({
    exec: ({ command }) =>
      command.includes("git clone") ? execResponse(0) : Response.json({ exitCode: -1, result: CRASH_OUTPUT }),
  });
  await expect(runDaytonaRepro({ apiKey: API_KEY, ...REQUEST, fetch: daytona.fetch })).rejects.toThrow(/did not finish/);
  expect(daytona.sandboxDeletes()).toBe(1);
});

test("a clone error that mentions timed out is not a DaytonaTimeoutError", async () => {
  const daytona = fakeDaytona({ exec: () => execResponse(128, "fatal: Connection timed out") });
  const error: unknown = await runDaytonaRepro({ apiKey: API_KEY, ...REQUEST, fetch: daytona.fetch }).catch(
    (caught: unknown) => caught,
  );
  expect(error).toBeInstanceOf(Error);
  expect(error).not.toBeInstanceOf(DaytonaTimeoutError);
  expect((error as Error).message).toContain("Connection timed out");
});
