# Hackathon log

- **Project:** CrashTrail
- **Event:** Build Break
- **What it does:** Traces a Sentry crash back to the Entire checkpoint and agent session that wrote the broken line, reruns the test command at that commit, and reports the result to Entire.
- **Live app:** https://crashtrail.charancodes.com
- **Repo:** https://github.com/compteccharan/crashtrail
- **Frontend:** Vercel
- **Convex deployment:** https://oceanic-echidna-445.convex.cloud
- **Components:** none
- **Partner stack:** convex, workos, daytona, supermemory, entire, sentry
- **Convex features:** schema, tables, indexes, queries, mutations, actions, scheduled functions, realtime queries
- **Auth:** optional WorkOS AuthKit sign-in on the dashboard (PR #6), see the WorkOS line under Partner evidence
- **AI models:** gemini-helium, with gemini-3.5-flash-lite as a fallback (writes the playground diagnosis through `apps/dashboard/convex/lib/ai.ts`; the key is set on the production deployment). Since PR #12, each attempt gets up to 20 seconds, a 429 or 5xx retries gemini-helium once before the fallback, a timeout goes straight to the fallback, and all attempts together stop after 30 seconds. If Gemini fails or there is no key, the playground shows the seeded diagnosis, labeled seeded. The 8 latest playground runs, checked on 2026-12-23 after PR #12 was merged, were all live and all got a Gemini diagnosis
- **Started:** 2026-12-23T02:36:13Z
- **Last updated:** 2026-12-24T02:20:00Z

## Partner evidence

- **Convex:** dashboard backend for incidents, crash patterns, and playground runs that update in real time (`apps/dashboard/convex/schema.ts`, `apps/dashboard/convex/playground.ts`, `apps/dashboard/src/data/DashboardData.tsx`)
- **Daytona:** optional sandbox runner for crash reproduction, used only when `DAYTONA_API_KEY` is set; the default is a local git worktree. Rewritten for the current Daytona API in PR #8, it did a real run on 2026-12-23 at 14:59 UTC: it cloned this repo at 8e8a785, ran `npm ci`, built the demo target, and got the expected coupon 500 in about 17 seconds, and the sandbox was deleted afterwards (`packages/plugin-core/src/sandbox/daytona.ts`, `packages/plugin-core/src/sandbox/index.ts`). The playground reproduce step uses the same REST API from a Convex action: it starts a `daytona-small` sandbox, checks out that scenario's fixed culprit commit, runs the crash, and labels the step live only when the sandbox really ran. Limits, cleanup, and seeded fallback live in `apps/dashboard/convex/lib/daytona.ts` and `apps/dashboard/convex/playground.ts`.
- **Supermemory:** stores and recalls crash patterns; the key is set on the production deployment, and playground runs show the pattern recalled from Supermemory, or the seeded pattern text when there is no key or no match (`apps/dashboard/convex/lib/ai.ts`, `apps/dashboard/convex/playground.ts`)
- **Entire:** the plugin verifies Entire webhooks, reads checkpoints and sessions, and writes findings, checks, and optional Fix Trails; it runs on the developer's own machine for now and can't be installed by others from Entire yet; the repo's own agent sessions are also recorded as Entire checkpoints (`packages/plugin-core/src/entire/client.ts`, `packages/plugin-core/src/webhooks/entire.ts`, `.entire/settings.json`)
- **Sentry:** error capture in the demo target, plus signed webhook intake and stack frame parsing in the plugin; the playground's Sentry step reads a live run's real event, and is labeled simulated when it can't (`apps/demo-target/src/instrument.ts`, `apps/demo-target/src/report-error.ts`, `apps/dashboard/convex/lib/sentry.ts`, `packages/plugin-core/src/sentry/webhook.ts`)
- **WorkOS:** optional AuthKit sign-in on the dashboard; signed-in users get a "My runs" list, and guests can still use every page and the playground (`apps/dashboard/src/auth/Account.tsx`, `apps/dashboard/src/components/SignInSlot.tsx`, `apps/dashboard/convex/auth.config.ts`)

## Log

### 2026-12-23 - 0dede80
Built the standalone plugin core (PR #1, Trail #30). It takes a Sentry webhook,
runs git blame on the crashing frame at the deployed revision, finds the Entire
checkpoint and agent session behind that commit, reruns the test command there,
and formats a finding and a check. Follow-up commits fixed the Trail #30 review
findings, marked incomplete repro runs as neutral, and handled monorepo and
Windows frame paths. Repro runs in a local git worktree by default, with Daytona
as an option (`packages/plugin-core/src/pipeline.ts`,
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
the Sentry step is simulated, and at the time the later steps used seeded
incident data. Each step is labeled live, seeded, or simulated. Gemini and
Supermemory calls are wired in, but without keys on the deployment the diagnosis
and pattern are seeded text. Also added recent runs, run throttling, and a
Vercel entry for the demo target. Convex features: schema, indexes, queries,
mutations, actions, scheduled functions, realtime queries
(`apps/dashboard/convex/schema.ts`, `apps/dashboard/convex/playground.ts`,
`apps/dashboard/src/pages/PlaygroundPage.tsx`, `apps/demo-target/api/index.ts`).
The playground reproduce step later gained a live Daytona sandbox path; see the
Daytona partner evidence above.

### 2026-12-23 - 86db4da
Added a root page to the demo target (PR #4). It lists the endpoints, says which
two crash on purpose, and links to the dashboard. Tests cover the page and check
that unknown paths still return 404 (`apps/demo-target/src/app.ts`,
`apps/demo-target/tests/app.test.ts`).

### 2026-12-23 - 1452f56
Connected the playground and plugin to more live services (PRs #7 to #12). The
playground's Sentry step now reads a live run's real Sentry event, and is labeled
simulated when it can't (PR #7). Rewrote the Daytona runner for the current
Daytona API and did a real run with it (PR #8). The plugin now matches Sentry
frame paths that are relative to their package, like `src/checkout.ts` for
`apps/demo-target/src/checkout.ts` (PR #9), and reads the wrapped checkpoint
response from the real Entire API and logs each crash result (PR #10). Refreshed
this file (PR #11), and gave the Gemini diagnosis a longer timeout, a retry, and
a fallback model (PR #12). In live checks of the plugin, running on the
developer's own machine, a real Sentry webhook from the deployed demo led to
attribution, a local rerun, and a check posted on Entire
(`apps/dashboard/convex/lib/sentry.ts`,
`packages/plugin-core/src/sandbox/daytona.ts`,
`packages/plugin-core/src/attribution/frame-path.ts`,
`packages/plugin-core/src/entire/client.ts`,
`packages/plugin-core/src/runtime.ts`, `apps/dashboard/convex/lib/ai.ts`).
