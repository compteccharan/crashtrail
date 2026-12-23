import { Router } from "express";

export const checkout = Router();

checkout.post("/apply-coupon", (req, res) => {
  const { cartTotal, coupon } = req.body ?? {};
  if (!Number.isSafeInteger(cartTotal) || cartTotal < 0) {
    res.status(400).json({ error: "cartTotal must be a non-negative whole number of cents" });
    return;
  }
  if (typeof coupon?.code !== "string" || !coupon.code.trim()) {
    res.status(400).json({ error: "coupon.code is required" });
    return;
  }

  const type = coupon.discount.type;
  const value = coupon.discount.value;
  if (type !== "percent" && type !== "flat") {
    res.status(400).json({ error: "coupon.discount.type must be percent or flat" });
    return;
  }
  if (!Number.isFinite(value) || value < 0) {
    res.status(400).json({ error: "coupon.discount.value must be a non-negative number" });
    return;
  }

  const amount = Math.round(type === "percent" ? (cartTotal * value) / 100 : value);
  const discountAmount = Math.min(amount, cartTotal);
  res.json({ discountAmount, finalTotal: cartTotal - discountAmount });
});
