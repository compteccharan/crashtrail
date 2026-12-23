// Sends the guest checkout that crashes POST /invoices/format-customer. The server must be running.
import { repro } from "./repro.mjs";

// tests/errors.test.ts posts the same payload. Keep them in sync.
await repro("invoice", "/invoices/format-customer", {
  invoice: { id: "inv_1042", amount: 12999, currency: "USD", issuedAt: "2026-12-23T03:30:00Z" },
  customer: { name: "Guest Shopper", email: "guest@example.com" },
});
