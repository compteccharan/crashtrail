import * as Sentry from "@sentry/node";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { postJson, startApp } from "./helpers.js";

// split-total doesn't crash on its own, so break its one real dependency.
vi.mock("../src/split-total.js", () => ({
  splitTotal: () => {
    throw new Error("split failed");
  },
}));

const events: Sentry.ErrorEvent[] = [];
let app: Awaited<ReturnType<typeof startApp>>;

beforeAll(async () => {
  Sentry.init({
    dsn: "https://public@sentry.invalid/1",
    beforeSend(event) {
      events.push(event);
      return null; // Nothing leaves the test process.
    },
  });
  app = await startApp();
});
beforeEach(() => {
  events.length = 0;
});
afterAll(async () => {
  await app.close();
  await Sentry.close();
});

async function crash(body: object = {}, headers: Record<string, string> = {}): Promise<Response> {
  return postJson(`${app.url}/orders/split-total`, { total: 1000, parts: 2, ...body }, headers);
}

async function reported(): Promise<Sentry.ErrorEvent[]> {
  await Sentry.flush(2000);
  return events;
}

describe("errors", () => {
  it("returns a 500 JSON response and reports the error once", async () => {
    const response = await crash();
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: "Internal server error" });
    expect((await reported()).map((event) => event.exception?.values?.[0]?.value)).toEqual(["split failed"]);
  });

  it("does not report client errors", async () => {
    await postJson(`${app.url}/orders/split-total`, "{nope");
    expect(await reported()).toEqual([]);
  });
});

// These bugs are deliberate: the demos need them. The payloads match scripts/repro-*.mjs.
describe("demo crashes", () => {
  it.each([
    {
      name: "a VIP coupon without a discount",
      path: "/checkout/apply-coupon",
      payload: { cartTotal: 12000, coupon: { code: "VIP20" }, tier: "vip", runId: "coupon-test" },
      message: "Cannot read properties of undefined (reading 'type')",
    },
    {
      name: "a guest checkout without a billing profile",
      path: "/invoices/format-customer",
      payload: {
        invoice: { id: "inv_1042", amount: 12999, currency: "USD", issuedAt: "2026-12-23T03:30:00Z" },
        customer: { name: "Guest Shopper", email: "guest@example.com" },
        runId: "invoice-test",
      },
      message: "Cannot read properties of undefined (reading 'timezone')",
    },
  ])("still crashes on $name and reports it once", async ({ path, payload, message }) => {
    const response = await postJson(`${app.url}${path}`, payload);
    expect(response.status).toBe(500);
    const crashes = (await reported()).map((event) => ({
      message: event.exception?.values?.[0]?.value,
      fingerprint: event.fingerprint,
    }));
    expect(crashes).toEqual([{ message, fingerprint: ["demo", payload.runId] }]);
  });
});

describe("per-run fingerprint", () => {
  it("uses runId from the body", async () => {
    await crash({ runId: "run-body" });
    expect((await reported())[0]?.fingerprint).toEqual(["demo", "run-body"]);
  });

  it("uses the x-crashtrail-run-id header", async () => {
    await crash({}, { "x-crashtrail-run-id": "run-header" });
    expect((await reported())[0]?.fingerprint).toEqual(["demo", "run-header"]);
  });

  it("keeps default grouping without a run id, even after a tagged request", async () => {
    await crash({ runId: "earlier" });
    await crash();
    expect((await reported()).map((event) => event.fingerprint)).toEqual([["demo", "earlier"], undefined]);
  });

  it("keeps concurrent runs separate", async () => {
    const runs = Array.from({ length: 10 }, (_, i) => `run-${i}`);
    await Promise.all(runs.map((runId) => crash({ runId })));
    const fingerprints = (await reported()).map((event) => event.fingerprint?.[1]);
    expect(fingerprints.sort()).toEqual(runs);
  });
});
