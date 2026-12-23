# Hackathon log

- **Project:** CrashTrail
- **Event:** Build Break
- **What it does:** Traces a Sentry crash back to the Entire checkpoint and agent session that wrote the broken line, reruns the test command at that commit, and reports the result to Entire.
- **Live app:** https://crashtrail.charancodes.com
- **Repo:** https://github.com/compteccharan/crashtrail
- **Frontend:** Vercel
- **Convex deployment:** https://oceanic-echidna-445.convex.cloud
- **Components:** none
- **Partner stack:** convex, daytona, supermemory, entire, sentry
- **Convex features:** schema, tables, indexes, queries, mutations, actions, scheduled functions, realtime queries
- **Auth:** none
- **AI models:** gemini-helium (wired in `apps/dashboard/convex/lib/ai.ts`, but no key is set on the deployment, so it is not active and the playground shows the seeded diagnosis)
- **Started:** 2026-12-23T02:36:13Z
- **Last updated:** 2026-12-23T13:46:38Z

## Partner evidence

- **Convex:** dashboard backend for incidents, crash patterns, and playground runs that update in real time (`apps/dashboard/convex/schema.ts`, `apps/dashboard/convex/playground.ts`, `apps/dashboard/src/data/DashboardData.tsx`)
- **Daytona:** optional sandbox runner for crash reproduction, used only when `DAYTONA_API_KEY` is set; it has not done a real run yet, and the default is a local git worktree (`packages/plugin-core/src/sandbox/daytona.ts`, `packages/plugin-core/src/sandbox/index.ts`)
- **Supermemory:** store and recall of crash patterns is wired in, but no key is set on the deployment, so the playground falls back to seeded pattern text (`apps/dashboard/convex/lib/ai.ts`, `apps/dashboard/convex/playground.ts`)
- **Entire:** the plugin verifies Entire webhooks, reads checkpoints and sessions, and writes findings, checks, and optional Fix Trails; the repo's own agent sessions are also recorded as Entire checkpoints (`packages/plugin-core/src/entire/client.ts`, `packages/plugin-core/src/webhooks/entire.ts`, `.entire/settings.json`)
- **Sentry:** error capture in the demo target, plus signed webhook intake and stack frame parsing in the plugin; the playground's Sentry step reads a live run's real event, and is labeled simulated when it can't (`apps/demo-target/src/instrument.ts`, `apps/demo-target/src/report-error.ts`, `apps/dashboard/convex/lib/sentry.ts`, `packages/plugin-core/src/sentry/webhook.ts`)

## Log

### 2026-12-23 - 0dede80
Built the standalone plugin core (PR #1, Trail #30). It takes a Sentry webhook,
runs git blame on the crashing frame at the deployed revision, finds the Entire
checkpoint and agent session behind that commit, reruns the test command there,
and formats a finding and a check. Follow-up commits fixed the Trail #30 review
findings, marked incomplete repro runs as neutral, and handled monorepo and
Windows frame paths. Repro runs in a local git worktree by default, with Daytona
as an untried option (`packages/plugin-core/src/pipeline.ts`,
`packages/plugin-core/src/attribution/pipeline.ts`,
`packages/plugin-core/src/sandbox/local.ts`).

### 2026-12-23 - 23b9f1c
Added the demo target (PR #2, Trail #31), a small Express checkout API that
reports errors to Sentry. The coupon and invoice endpoints each have a deliberate
bug that returns a 500, and a run id gives each demo run its own Sentry
fingerprint. Added repro scripts for both crashes and tests that they still fail
as intended (`apps/demo-target/src/checkout.ts`,
`apps/demo-target/src/invoices.ts`, `apps/demo-target/scripts/repro.mjs`).

### 2026-12-23 - 7d4be5c
Built the dashboard (PR #3, Trail #32) with Incidents, Playground, and Plugin
tabs on a Convex backend. A playground run can crash the demo target for real;
the Sentry step is simulated, and the later steps use seeded incident data. Each
step is labeled live, seeded, or simulated. Gemini and Supermemory calls are
wired in, but without keys on the deployment the diagnosis and pattern are seeded
text. Also added recent runs, run throttling, and a Vercel entry for the demo
target. Convex features: schema, indexes, queries, mutations, actions, scheduled
functions, realtime queries (`apps/dashboard/convex/schema.ts`,
`apps/dashboard/convex/playground.ts`,
`apps/dashboard/src/pages/PlaygroundPage.tsx`, `apps/demo-target/api/index.ts`).

### 2026-12-23 - 86db4da
Added a root page to the demo target (PR #4). It lists the endpoints, says which
two crash on purpose, and links to the dashboard. Tests cover the page and check
that unknown paths still return 404 (`apps/demo-target/src/app.ts`,
`apps/demo-target/tests/app.test.ts`).
