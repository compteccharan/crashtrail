import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { recallPattern, storePattern, summarizeRootCause } from "../convex/lib/ai";

const pattern = { key: "p1", title: "Pattern", description: "A pattern" };
const crash = {
  errorType: "TypeError",
  errorMessage: "boom",
  frameFile: "a.ts",
  frameLine: 1,
  frameCode: "a.b.c",
  culpritPrompt: "please",
};
const json = (body: unknown, status = 200) => vi.fn<typeof fetch>(async () => Response.json(body, { status }));
const failing = vi.fn<typeof fetch>(async () => {
  throw new TypeError("fetch failed");
});

beforeEach(() => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "info").mockImplementation(() => {});
});
afterEach(() => void vi.restoreAllMocks());

test("nothing is requested without keys", async () => {
  const fetchFn = json({});
  expect(await recallPattern(undefined, "boom", ["p1"], fetchFn)).toBeNull();
  expect(await storePattern(" ", pattern, fetchFn)).toBe(false);
  expect(await summarizeRootCause("", crash, fetchFn)).toBeNull();
  expect(fetchFn).not.toHaveBeenCalled();
});

test("recall returns the first result for a known pattern", async () => {
  const fetchFn = json({
    results: [
      { chunk: "other", similarity: 0.9, metadata: { patternKey: "unknown" } },
      { chunk: "A pattern", similarity: 0.8, metadata: { patternKey: "p1" } },
    ],
  });
  expect(await recallPattern("key", "boom", ["p1"], fetchFn)).toEqual({ key: "p1", text: "A pattern" });
  expect(String(fetchFn.mock.calls[0]![0])).toBe("https://api.supermemory.ai/ns/crashtrail/search");
});

test("store uses a stable id, so repeats update one document", async () => {
  const fetchFn = json({ id: "x", status: "queued" });
  expect(await storePattern("key", pattern, fetchFn)).toBe(true);
  expect(JSON.parse(String(fetchFn.mock.calls[0]![1]?.body))).toMatchObject({
    id: "crash-pattern-p1",
    metadata: { patternKey: "p1" },
  });
});

test("summary reads the last model output", async () => {
  const fetchFn = json({
    status: "completed",
    steps: [{ type: "thought" }, { type: "model_output", content: [{ type: "text", text: " Because. " }] }],
  });
  expect(await summarizeRootCause("key", crash, fetchFn)).toBe("Because.");
});

test.each([
  ["network error", failing],
  ["HTTP error", json({ error: "no" }, 401)],
  ["unexpected body", json(null)],
  ["empty body", json({})],
])("falls back on %s", async (_name, fetchFn) => {
  expect(await recallPattern("key", "boom", ["p1"], fetchFn)).toBeNull();
  expect(await summarizeRootCause("key", crash, fetchFn)).toBeNull();
});

test("a failed store reports false", async () => {
  expect(await storePattern("key", pattern, failing)).toBe(false);
  expect(await storePattern("key", pattern, json({}, 500))).toBe(false);
});

test("a cut-off summary is not used", async () => {
  const fetchFn = json({
    status: "incomplete",
    steps: [{ type: "model_output", content: [{ type: "text", text: "Because the" }] }],
  });
  expect(await summarizeRootCause("key", crash, fetchFn)).toBeNull();
});

const HELIUM = "gemini-helium";
const FLASH_LITE = "gemini-3.5-flash-lite";
const answer = () =>
  Response.json({
    status: "completed",
    steps: [{ type: "model_output", content: [{ type: "text", text: "Because." }] }],
  });
const httpError = (status: number) => () => Response.json({ error: "no" }, { status });
/** Convex reports our own timeout as AbortError, other runtimes as TimeoutError. */
const timesOut =
  (name = "AbortError") =>
  (): Response => {
    throw new DOMException("timed out", name);
  };
/** Answers each request with the next reply, and fails on any request beyond those. */
const replies = (...queue: (() => Response)[]) =>
  vi.fn<typeof fetch>(async () => {
    const next = queue.shift();
    if (!next) {
      throw new Error("unexpected extra request");
    }
    return next();
  });
const modelsAsked = (fetchFn: ReturnType<typeof replies>) =>
  fetchFn.mock.calls.map(([, init]) => (JSON.parse(String(init?.body)) as { model: string }).model);

test.each([
  ["HTTP 503", httpError(503)],
  ["HTTP 429", httpError(429)],
])("summary succeeds on retry after %s", async (_name, firstReply) => {
  const fetchFn = replies(firstReply, answer);
  expect(await summarizeRootCause("key", crash, fetchFn)).toBe("Because.");
  expect(modelsAsked(fetchFn)).toEqual([HELIUM, HELIUM]);
});

test.each(["AbortError", "TimeoutError"])("summary goes straight to the fallback model after %s", async (name) => {
  const fetchFn = replies(timesOut(name), answer);
  expect(await summarizeRootCause("key", crash, fetchFn)).toBe("Because.");
  expect(modelsAsked(fetchFn)).toEqual([HELIUM, FLASH_LITE]);
});

test("summary uses the fallback model after two failed attempts", async () => {
  const fetchFn = replies(httpError(503), httpError(429), answer);
  expect(await summarizeRootCause("key", crash, fetchFn)).toBe("Because.");
  expect(modelsAsked(fetchFn)).toEqual([HELIUM, HELIUM, FLASH_LITE]);
});

test("summary is null when both attempts and the fallback fail", async () => {
  const fetchFn = replies(httpError(503), timesOut(), httpError(503));
  expect(await summarizeRootCause("key", crash, fetchFn)).toBeNull();
  expect(modelsAsked(fetchFn)).toEqual([HELIUM, HELIUM, FLASH_LITE]);
});

test.each([400, 403])("summary does not retry HTTP %i", async (status) => {
  const fetchFn = replies(httpError(status), answer);
  expect(await summarizeRootCause("key", crash, fetchFn)).toBeNull();
  expect(fetchFn).toHaveBeenCalledTimes(1);
});

test.each([
  { name: "a timeout leaves the fallback 10 seconds", slow503Ms: null, timeouts: [20_000, 10_000], models: [HELIUM, FLASH_LITE] },
  { name: "no fallback once time runs out", slow503Ms: 12_000, timeouts: [20_000, 18_000], models: [HELIUM, HELIUM] },
])("summary attempts share a 30 second limit: $name", async ({ slow503Ms, timeouts, models }) => {
  vi.useFakeTimers({ toFake: ["Date"] });
  try {
    const timeout = vi.spyOn(AbortSignal, "timeout");
    const hang = () => {
      vi.setSystemTime(Date.now() + timeout.mock.lastCall![0]);
      return timesOut()();
    };
    const slow503 = () => {
      vi.setSystemTime(Date.now() + (slow503Ms ?? 0));
      return httpError(503)();
    };
    const fetchFn = replies(slow503Ms === null ? hang : slow503, hang, hang);
    expect(await summarizeRootCause("key", crash, fetchFn)).toBeNull();
    expect(timeout.mock.calls.flat()).toEqual(timeouts);
    expect(modelsAsked(fetchFn)).toEqual(models);
  } finally {
    vi.useRealTimers();
  }
});

test("Supermemory keeps its 10 second timeout and is not retried", async () => {
  const timeout = vi.spyOn(AbortSignal, "timeout");
  const fetchFn = replies(httpError(503), httpError(503));
  expect(await recallPattern("key", "boom", ["p1"], fetchFn)).toBeNull();
  expect(await storePattern("key", pattern, fetchFn)).toBe(false);
  expect(timeout.mock.calls).toEqual([[10_000], [10_000]]);
});

test("summary logs each failure and the model that answered, never the key", async () => {
  const info = vi.spyOn(console, "info").mockImplementation(() => {});
  const fetchFn = replies(httpError(503), timesOut(), answer);
  await summarizeRootCause("secret-key", crash, fetchFn);
  const warnings = vi.mocked(console.warn).mock.calls.flat().map(String);
  expect(warnings).toEqual([
    expect.stringMatching(/gemini-helium.*HTTP 503/),
    expect.stringMatching(/gemini-helium.*AbortError/),
  ]);
  const infos = info.mock.calls.flat().map(String);
  expect(infos).toEqual([expect.stringContaining(FLASH_LITE)]);
  expect([...warnings, ...infos].join()).not.toContain("secret-key");
});
