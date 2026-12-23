import * as Sentry from "@sentry/node";
import express, { type ErrorRequestHandler, type Express } from "express";
import { checkout } from "./checkout.js";
import { invoices } from "./invoices.js";
import { orders } from "./orders.js";
import { reportError } from "./report-error.js";

export function createApp(): Express {
  const app = express();
  app.use(express.json());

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
