import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { findRunEvent, fingerprintHash } from "../convex/lib/sentry";

const TOKEN = "sntryu_secret";
const RUN_ID = "vip-coupon-00000000-0000-4000-8000-000000000001";
const NOW = Date.parse("2026-12-23T12:00:00Z");

const issue = (id: string, overrides = {}) => ({
  id,
  shortId: `CRASHTRAIL-DEMO-${id}`,
  title: "TypeError: boom",
  permalink: `https://charancodes.sentry.io/issues/${id}/`,
  firstSeen: new Date(NOW).toISOString(),
  ...overrides,
});
const event = (runId: string) => ({
  eventID: `event-of-${runId}`,
  fingerprints: [fingerprintHash(["demo", runId])],
  metadata: { type: "TypeError", value: "boom" },
});
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

/** Answers the issue list with `list()`, and each issue's event from `events`. A missing event is a 404. */
function fakeSentry(list: () => Response, events: Record<string, unknown> = {}) {
  return vi.fn<typeof fetch>(async (input) => {
    const id = /\/issues\/([^/]+)\/events\/latest\/$/.exec(new URL(String(input)).pathname)?.[1];
    if (!id) {
      return list();
    }
    return events[id] ? json(events[id]) : json({ detail: "No matching event" }, 404);
  });
}

async function find(fetchFn: typeof fetch, options: { token?: string; org?: string; project?: string } = {}) {
  const lookup = findRunEvent({ token: TOKEN, runId: RUN_ID, startedAt: NOW, ...options }, fetchFn);
  await vi.runAllTimersAsync();
  return await lookup;
}

const urls = (fetchFn: ReturnType<typeof fakeSentry>) => fetchFn.mock.calls.map(([input]) => new URL(String(input)));

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

test("hashes a fingerprint the way Sentry does: the md5 of its joined values", () => {
  expect(fingerprintHash([])).toBe("d41d8cd98f00b204e9800998ecf8427e");
  expect(fingerprintHash(["a", "bc"])).toBe("900150983cd24fb0d6963f7d28e17f72");
  // 62 and 80 bytes: padding that spills into a second block, and a message longer than one block.
  expect(fingerprintHash(["ABCDEFGHIJKLMNOPQRSTUVWXYZ", "abcdefghijklmnopqrstuvwxyz0123456789"])).toBe(
    "d174ab98d277d9f5a5611c2c9f419d9f",
  );
  expect(fingerprintHash(["1234567890".repeat(8)])).toBe("57edf4a22be3c955ac49da2e2107b67a");
});

test("finds the run's event by fingerprint, not just the newest issue", async () => {
  const fetchFn = fakeSentry(() => json([issue("8"), issue("7")]), { 8: event("another-run"), 7: event(RUN_ID) });
  expect(await find(fetchFn)).toEqual({
    status: "found",
    event: {
      issueId: "CRASHTRAIL-DEMO-7",
      issueUrl: "https://charancodes.sentry.io/issues/7/",
      eventId: `event-of-${RUN_ID}`,
      error: "TypeError: boom",
    },
  });

  const [list, ...events] = urls(fetchFn);
  expect(list!.origin + list!.pathname).toBe("https://sentry.io/api/0/projects/charancodes/crashtrail-demo/issues/");
  // This endpoint answers 400 to any statsPeriod but "", "24h" and "14d".
  expect(Object.fromEntries(list!.searchParams)).toEqual({ query: "", sort: "new", statsPeriod: "", limit: "10" });
  expect(events.map(({ pathname }) => pathname)).toEqual([
    "/api/0/organizations/charancodes/issues/8/events/latest/",
    "/api/0/organizations/charancodes/issues/7/events/latest/",
  ]);
  for (const [, init] of fetchFn.mock.calls) {
    expect(new Headers(init?.headers).get("authorization")).toBe(`Bearer ${TOKEN}`);
    expect(init?.signal).toBeInstanceOf(AbortSignal);
  }
});

test("uses the configured org and project", async () => {
  const fetchFn = fakeSentry(() => json([issue("7")]), { 7: event(RUN_ID) });
  await find(fetchFn, { org: " acme ", project: "shop" });
  expect(urls(fetchFn).map(({ pathname }) => pathname)).toEqual([
    "/api/0/projects/acme/shop/issues/",
    "/api/0/organizations/acme/issues/7/events/latest/",
  ]);
});

test.each([undefined, "", "  "])("asks Sentry nothing when the token is %j", async (token) => {
  const fetchFn = fakeSentry(() => json([]));
  expect(await find(fetchFn, { token })).toEqual({ status: "no_token" });
  expect(fetchFn).not.toHaveBeenCalled();
});

test("waits for Sentry to index the issue, then its event, without rechecking other runs' issues", async () => {
  const events: Record<string, unknown> = { 6: event("another-run") };
  let lists = 0;
  const fetchFn = fakeSentry(() => {
    lists++;
    if (lists === 3) {
      events[7] = event(RUN_ID);
    }
    return json(lists === 1 ? [issue("6")] : [issue("7"), issue("6")]);
  }, events);
  expect(await find(fetchFn)).toMatchObject({ status: "found", event: { issueId: "CRASHTRAIL-DEMO-7" } });
  expect(lists).toBe(3);
  expect(urls(fetchFn).filter(({ pathname }) => pathname.includes("/issues/6/"))).toHaveLength(1);
});

test("gives up within 10 seconds when the event never shows up", async () => {
  const fetchFn = fakeSentry(() => json([issue("6")]), { 6: event("another-run") });
  expect(await find(fetchFn)).toEqual({ status: "not_found" });
  expect(fetchFn.mock.calls.length).toBeGreaterThan(3);
  expect(Date.now() - NOW).toBeLessThanOrEqual(10_000);
});

test("a last check cut off by the time limit doesn't count as an API error", async () => {
  const fetchFn = vi.fn<typeof fetch>(async () => {
    if (Date.now() - NOW < 7_000) {
      return json([]);
    }
    await new Promise((resolve) => setTimeout(resolve, NOW + 10_000 - Date.now()));
    throw new DOMException("Timed out", "TimeoutError");
  });
  expect(await find(fetchFn)).toEqual({ status: "not_found" });
});

test("skips issues first seen well before the run", async () => {
  const old = issue("1", { firstSeen: new Date(NOW - 3_600_000).toISOString() });
  const fetchFn = fakeSentry(() => json([old]), { 1: event("old-run") });
  expect(await find(fetchFn)).toEqual({ status: "not_found" });
  expect(urls(fetchFn).some(({ pathname }) => pathname.includes("/events/"))).toBe(false);
});

test.each([400, 401, 403, 404])("stops at once on HTTP %i, which a retry won't fix", async (status) => {
  const fetchFn = fakeSentry(() => json({ detail: "no" }, status));
  expect(await find(fetchFn)).toEqual({ status: "api_error", httpStatus: status });
  expect(fetchFn).toHaveBeenCalledTimes(1);
});

test("retries a temporary error", async () => {
  let lists = 0;
  const fetchFn = fakeSentry(() => (++lists === 1 ? json({}, 503) : json([issue("7")])), { 7: event(RUN_ID) });
  expect(await find(fetchFn)).toMatchObject({ status: "found" });
});

test("reports an error that lasts, and never logs the token", async () => {
  expect(await find(fakeSentry(() => json({}, 503)))).toEqual({ status: "api_error", httpStatus: 503 });
  expect(await find(fakeSentry(() => new Response("<html>")))).toEqual({ status: "api_error" });
  const leaky = vi.fn<typeof fetch>(async () => {
    throw new TypeError(`Invalid header value: Bearer ${TOKEN}`);
  });
  const result = await find(leaky);
  expect(result).toEqual({ status: "api_error" });
  expect(console.warn).toHaveBeenCalled();
  expect(JSON.stringify([result, vi.mocked(console.warn).mock.calls])).not.toContain(TOKEN);
});

test("never links to something that isn't an https URL", async () => {
  const fetchFn = fakeSentry(() => json([issue("7", { permalink: "javascript:alert(1)" })]), { 7: event(RUN_ID) });
  expect(await find(fetchFn)).toMatchObject({ event: { issueUrl: "https://charancodes.sentry.io/issues/7/" } });
});
