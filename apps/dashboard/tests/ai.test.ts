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

beforeEach(() => void vi.spyOn(console, "warn").mockImplementation(() => {}));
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
