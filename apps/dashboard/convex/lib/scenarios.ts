import { v, type Infer } from "convex/values";

export const scenarioValidator = v.union(v.literal("vip-coupon"), v.literal("guest-invoice"));

export type Scenario = Infer<typeof scenarioValidator>;

// The same payloads as apps/demo-target/scripts/repro-*.mjs. Keep them in sync.
const CRASHES: Record<Scenario, { path: string; body: Record<string, unknown> }> = {
  "vip-coupon": {
    path: "/checkout/apply-coupon",
    body: { cartTotal: 12000, coupon: { code: "VIP20" }, tier: "vip" },
  },
  "guest-invoice": {
    path: "/invoices/format-customer",
    body: {
      invoice: { id: "inv_1042", amount: 12999, currency: "USD", issuedAt: "2026-12-23T03:30:00Z" },
      customer: { name: "Guest Shopper", email: "guest@example.com" },
    },
  },
};

/** The run id gives each run its own Sentry issue. */
export function buildCrashRequest(scenario: Scenario, runId: string) {
  const { path, body } = CRASHES[scenario];
  return { path, body: { ...body, runId } };
}
