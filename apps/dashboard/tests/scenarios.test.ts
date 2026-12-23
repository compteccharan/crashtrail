import { expect, test } from "vitest";
import { buildCrashRequest } from "../convex/lib/scenarios";

// These payloads match apps/demo-target/scripts/repro-*.mjs. Keep them in sync.
test("vip-coupon sends a coupon without a discount", () => {
  expect(buildCrashRequest("vip-coupon", "run-1")).toEqual({
    path: "/checkout/apply-coupon",
    body: { cartTotal: 12000, coupon: { code: "VIP20" }, tier: "vip", runId: "run-1" },
  });
});

test("guest-invoice sends a customer without a billing profile", () => {
  expect(buildCrashRequest("guest-invoice", "run-2")).toEqual({
    path: "/invoices/format-customer",
    body: {
      invoice: { id: "inv_1042", amount: 12999, currency: "USD", issuedAt: "2026-12-23T03:30:00Z" },
      customer: { name: "Guest Shopper", email: "guest@example.com" },
      runId: "run-2",
    },
  });
});
