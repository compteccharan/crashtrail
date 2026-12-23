import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { postJson, startApp } from "./helpers.js";

let app: Awaited<ReturnType<typeof startApp>>;
beforeAll(async () => {
  app = await startApp();
});
afterAll(() => app.close());

describe("POST /checkout/apply-coupon", () => {
  it.each([
    { name: "percent", type: "percent", value: 20, tier: "standard", discountAmount: 2000, finalTotal: 7999 },
    { name: "flat", type: "flat", value: 1500, tier: "standard", discountAmount: 1500, finalTotal: 8499 },
    { name: "VIP percent", type: "percent", value: 10, tier: "vip", discountAmount: 1000, finalTotal: 8999 },
    { name: "larger than the cart", type: "flat", value: 20000, tier: "vip", discountAmount: 9999, finalTotal: 0 },
  ])("applies a $name coupon", async ({ type, value, tier, discountAmount, finalTotal }) => {
    const response = await postJson(`${app.url}/checkout/apply-coupon`, {
      cartTotal: 9999,
      coupon: { code: "SAVE", discount: { type, value } },
      tier,
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ discountAmount, finalTotal });
  });
});
