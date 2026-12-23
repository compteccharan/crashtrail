import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { postJson, startApp } from "./helpers.js";

let app: Awaited<ReturnType<typeof startApp>>;
beforeAll(async () => {
  app = await startApp();
});
afterAll(() => app.close());

describe("POST /invoices/format-customer", () => {
  // The same instant falls on different dates in these time zones.
  it.each([
    { timezone: "America/New_York", currency: "USD", formattedAmount: "$1,299.50", issuedDate: "December 22, 2026" },
    { timezone: "Asia/Kolkata", currency: "EUR", formattedAmount: "€1,299.50", issuedDate: "December 23, 2026" },
    { timezone: "Asia/Tokyo", currency: "JPY", formattedAmount: "¥129,950", issuedDate: "December 23, 2026" },
  ])("formats a $currency invoice for $timezone", async ({ timezone, currency, formattedAmount, issuedDate }) => {
    const response = await postJson(`${app.url}/invoices/format-customer`, {
      invoice: { id: "inv_1", amount: 129950, currency, issuedAt: "2026-12-23T03:30:00Z" },
      customer: { name: "Asha Rao", email: "asha@example.com", billingProfile: { timezone } },
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ customerName: "Asha Rao", formattedAmount, issuedDate });
  });
});
