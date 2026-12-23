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

Unexpected errors return a 500 JSON response and are reported to Sentry. Bad requests return a 400 and are not reported.

## One Sentry issue per demo run

Send a `runId` in the JSON body or an `x-crashtrail-run-id` header. Errors from that request get the fingerprint `["demo", runId]`, so each new run id creates a new Sentry issue. If both are sent, the body wins.

## Checks

```bash
npm test
npm run typecheck
npm run build
```
