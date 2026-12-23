import { Router } from "express";

export const invoices = Router();

invoices.post("/format-customer", (req, res) => {
  const { invoice, customer } = req.body ?? {};
  if (!Number.isSafeInteger(invoice?.amount) || invoice.amount < 0) {
    res.status(400).json({ error: "invoice.amount must be a non-negative whole number of minor units" });
    return;
  }
  if (typeof invoice.currency !== "string" || !/^[a-z]{3}$/i.test(invoice.currency)) {
    res.status(400).json({ error: "invoice.currency must be a three-letter currency code" });
    return;
  }
  if (typeof invoice.issuedAt !== "string" || Number.isNaN(Date.parse(invoice.issuedAt))) {
    res.status(400).json({ error: "invoice.issuedAt must be a date string" });
    return;
  }
  if (typeof customer?.name !== "string" || !customer.name.trim()) {
    res.status(400).json({ error: "customer.name is required" });
    return;
  }

  const timeZone = customer.billingProfile.timezone.trim();
  if (!isTimeZone(timeZone)) {
    res.status(400).json({ error: "customer.billingProfile.timezone must be an IANA time zone" });
    return;
  }

  res.json({
    customerName: customer.name.trim(),
    formattedAmount: formatAmount(invoice.amount, invoice.currency),
    issuedDate: new Intl.DateTimeFormat("en-US", { dateStyle: "long", timeZone }).format(new Date(invoice.issuedAt)),
  });
});

/** Formats an amount in minor units. Not every currency has two decimals: JPY has none. */
function formatAmount(amount: number, currency: string): string {
  const formatter = new Intl.NumberFormat("en-US", { style: "currency", currency });
  const decimals = formatter.resolvedOptions().maximumFractionDigits ?? 2;
  return formatter.format(amount / 10 ** decimals);
}

function isTimeZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone });
    return true;
  } catch {
    return false;
  }
}
