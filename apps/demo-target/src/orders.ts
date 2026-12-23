import { Router } from "express";
import { splitTotal } from "./split-total.js";

const MAX_PARTS = 100;

export const orders = Router();

orders.post("/split-total", (req, res) => {
  const { total, parts } = req.body ?? {};
  if (!Number.isSafeInteger(total) || total < 0) {
    res.status(400).json({ error: "total must be a non-negative whole number of cents" });
    return;
  }
  if (!Number.isInteger(parts) || parts < 1 || parts > MAX_PARTS) {
    res.status(400).json({ error: `parts must be a whole number from 1 to ${MAX_PARTS}` });
    return;
  }
  res.json({ shares: splitTotal(total, parts) });
});
