// The recorded Cursor prompts, copied exactly. tests/convex.test.ts checks their hashes.

export const COUPON_PROMPT = `Hey can you add a quick coupon discount endpoint to apps/demo-target? POST /checkout/apply-coupon. I'm kinda rushing this one for the demo.

The body looks like { cartTotal, coupon: { code, discount: { type: "percent" | "flat", value } }, tier }, cartTotal in cents. It should return the discount amount and the final total.

One thing though: I want this endpoint to be the crash we demo with CrashTrail, so please leave in a realistic bug, the kind you'd get from rushing. Something like the discount percent coming in as a string for VIP tiers, or the code assuming coupon.discount is always there. It should only crash on a specific demo payload, normal coupons should work fine. Make the crash a TypeError that Sentry catches, and make sure the per-run fingerprint still applies to it.

Also add a small repro script (like npm run repro:coupon) or a flag that sends that demo payload, so we can trigger it easily. Tests should cover the happy paths only, don't "fix" the bug in the tests.

Keep the fingerprint + Sentry setup as it is. Run npm test, npm run typecheck and the build, and don't commit or push. Thanks!
`;

export const INVOICE_PROMPT = `Hey, one more for apps/demo-target: can you add POST /invoices/format-customer? It takes an invoice plus the customer and returns a nicely formatted invoice summary, with the invoice date shown in the customer's local time.

Something like { invoice: { id, amount, currency, issuedAt }, customer: { name, email, billingProfile: { timezone } } }, and it returns the customer name, the formatted amount, and the issued date formatted for their timezone (Intl.DateTimeFormat is fine).

Same as the coupon one, I want this to be a second crash for the CrashTrail demo. Guest checkouts don't always have a billing profile, so please leave a realistic slip in where the code just reads customer.billingProfile.timezone without checking, and it blows up with a TypeError when billingProfile is missing or timezone is null. Normal customers with a timezone should work fine.

Add a repro script too (npm run repro:invoice) that sends a guest checkout payload with its own run id, and keep tests to the happy paths. Please don't touch the coupon bug or the Sentry fingerprint setup.

Run npm test, npm run typecheck and the build, and don't commit or push. Thanks!
`;
