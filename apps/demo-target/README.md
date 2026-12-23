# CrashTrail demo target

A small checkout API that CrashTrail demos crash on purpose. Errors go to Sentry, and CrashTrail traces them back to the agent session that caused them.

## Run

```bash
cd apps/demo-target
npm install
cp .env.example .env   # then set SENTRY_DSN
npm run build
npm start
```

Use `npm start` rather than `node dist/index.js`. It turns on source maps, so Sentry stack frames point at `src/*.ts`, which CrashTrail can blame.

## Environment variables

`.env` is loaded from the directory you start in. Variables that are already set win.

| Variable | Default | Purpose |
| --- | --- | --- |
| `SENTRY_DSN` | none | Sentry project DSN. Nothing is reported without it. |
| `CRASHTRAIL_RELEASE` | current git SHA | Sentry release. Use a commit SHA or tag so CrashTrail can blame that revision. |
| `PORT` | `4000` | Port to listen on. |

Commit and rebuild before a demo: the default release is the checked-out commit, so uncommitted code can't be blamed correctly.

## Endpoints

- `GET /health` returns `{ "ok": true }`.
- `POST /orders/split-total` splits a total, in cents, between 1 to 100 people. Leftover cents go to the first people.

```bash
curl -X POST localhost:4000/orders/split-total \
  -H 'content-type: application/json' \
  -d '{"total": 1001, "parts": 3}'
# {"shares":[334,334,333]}
```

- `POST /checkout/apply-coupon` applies a `percent` or `flat` coupon to a cart total in cents. `tier` is accepted but doesn't change the discount.

```bash
curl -X POST localhost:4000/checkout/apply-coupon \
  -H 'content-type: application/json' \
  -d '{"cartTotal": 10000, "coupon": {"code": "SAVE20", "discount": {"type": "percent", "value": 20}}, "tier": "standard"}'
# {"discountAmount":2000,"finalTotal":8000}
```

- `POST /invoices/format-customer` formats an invoice summary, with the issue date in the customer's time zone. `amount` is in minor units, such as cents.

```bash
curl -X POST localhost:4000/invoices/format-customer \
  -H 'content-type: application/json' \
  -d '{"invoice": {"id": "inv_1", "amount": 129950, "currency": "USD", "issuedAt": "2026-12-23T03:30:00Z"}, "customer": {"name": "Asha Rao", "email": "asha@example.com", "billingProfile": {"timezone": "America/New_York"}}}'
# {"customerName":"Asha Rao","formattedAmount":"$1,299.50","issuedDate":"December 22, 2026"}
```

Unexpected errors return a 500 JSON response and are reported to Sentry. Bad requests return a 400 and are not reported.

## Trigger the demo crashes

Two endpoints have deliberate bugs. Leave them in place for demos.

- `apply-coupon` assumes `coupon.discount` is always there, so a coupon without one throws a `TypeError`.
- `format-customer` assumes `customer.billingProfile.timezone` is always there, so a guest checkout without a billing profile, or with a null time zone, throws a `TypeError`.

With the server running:

```bash
npm run repro:coupon              # new run id each time
npm run repro:invoice
npm run repro:invoice -- my-run   # or choose one
```

## One Sentry issue per demo run

Send a `runId` in the JSON body or an `x-crashtrail-run-id` header. Errors from that request get the fingerprint `["demo", runId]`, so each new run id creates a new Sentry issue. If both are sent, the body wins.

## Deploy to Vercel

Import the repo and set **Root Directory** to `apps/demo-target`. `vercel.json` handles the rest: every route goes to one function, `api/index.ts`, which serves the same app as `npm start`.

Set `SENTRY_DSN` in the project's environment variables. `CRASHTRAIL_RELEASE` is optional: without it, Sentry uses the commit Vercel deployed. If you do set it, update it on every deploy, or CrashTrail will blame the wrong revision.

To use it for live playground runs, set `DEMO_TARGET_URL` in the [dashboard](../dashboard) to the production URL. Deployment Protection must be off for that URL, or requests get a login page instead of a crash.

Vercel requires a non-empty output directory, which is why `public/robots.txt` exists.

## Checks

```bash
npm test
npm run typecheck
npm run build
```
