import * as Sentry from "@sentry/node";
import express, { type ErrorRequestHandler, type Express } from "express";
import { checkout } from "./checkout.js";
import { invoices } from "./invoices.js";
import { orders } from "./orders.js";
import { reportError } from "./report-error.js";

const HOME_PAGE = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>CrashTrail demo target</title>
</head>
<body style="max-width: 40rem; margin: 3rem auto; padding: 0 1rem; font-family: system-ui, sans-serif; line-height: 1.6">
  <h1>CrashTrail demo target</h1>
  <p>This is the little checkout API that CrashTrail crashes on purpose.</p>
  <h2>Endpoints</h2>
  <ul>
    <li><code>GET /health</code>: health check</li>
    <li><code>POST /orders/split-total</code>: splits an order total between people</li>
    <li><code>POST /checkout/apply-coupon</code>: applies a coupon to a cart (crashes on purpose)</li>
    <li><code>POST /invoices/format-customer</code>: formats an invoice for a customer (crashes on purpose)</li>
  </ul>
  <p>The two crash endpoints are meant to crash: certain requests hit a deliberate bug and return a 500.</p>
  <p><a href="https://crashtrail.charancodes.com">Open the CrashTrail dashboard</a></p>
</body>
</html>
`;

export function createApp(): Express {
  const app = express();
  app.use(express.json());

  app.get("/", (_req, res) => {
    res.type("html").send(HOME_PAGE);
  });
  app.get("/health", (_req, res) => {
    res.json({ ok: true });
  });
  app.use("/orders", orders);
  app.use("/checkout", checkout);
  app.use("/invoices", invoices);

  app.use(handleError);
  return app;
}

const handleError: ErrorRequestHandler = async (error, req, res, next) => {
  // Express marks bad requests, such as malformed JSON, with a 4xx status.
  const status = error?.status;
  if (status >= 400 && status < 500) {
    res.status(status).json({ error: error.message });
    return;
  }
  reportError(error, req);
  if (process.env.VERCEL) {
    await Sentry.flush(2000); // Vercel can freeze the function once it responds, before the report is sent.
  }
  if (res.headersSent) {
    next(error);
    return;
  }
  res.status(500).json({ error: "Internal server error" });
};
