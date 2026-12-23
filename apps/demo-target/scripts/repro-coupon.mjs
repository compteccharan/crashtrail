// Sends the demo payload that crashes POST /checkout/apply-coupon. The server must be running.
import { repro } from "./repro.mjs";

// tests/errors.test.ts posts the same payload. Keep them in sync.
await repro("coupon", "/checkout/apply-coupon", {
  cartTotal: 12000,
  coupon: { code: "VIP20" },
  tier: "vip",
});
