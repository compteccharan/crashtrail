# CrashTrail dashboard

React, Vite and Tailwind frontend with a Convex backend. It has three tabs: Incidents, Playground and Plugin. Nothing needs a login. Signing in with WorkOS is optional, and only adds a "My runs" list to the Playground.

## Run without Convex

Needs Node 22 or later.

```bash
cd apps/dashboard
npm install
npm run dev
```

Incidents come from the seed data bundled with the frontend, and playground runs are simulated in the browser.

## Run with Convex

```bash
npm run dev:convex   # keep this running; the first run sets up a deployment
npm run seed         # in a second terminal
npm run dev          # restart it if it was already running
```

The first `dev:convex` run writes `VITE_CONVEX_URL` to `.env.local`. If it doesn't, add it yourself. The header shows whether Convex is connected. If it isn't, the dashboard falls back to the bundled data and simulated runs.

## Environment variables

All are optional. Without them, the dashboard uses seeded or simulated results and labels them that way.

| Variable | Where | Purpose |
| --- | --- | --- |
| `VITE_CONVEX_URL` | `.env.local` | Convex deployment URL |
| `VITE_WORKOS_CLIENT_ID` | `.env.local` | Turns on the WorkOS sign-in button. Needs `VITE_CONVEX_URL` too. |
| `VITE_WORKOS_REDIRECT_URI` | `.env.local` | Where WorkOS returns after sign-in. Defaults to the page's origin. |
| `WORKOS_CLIENT_ID` | Convex | The same client ID, so Convex can check sign-ins |
| `DEMO_TARGET_URL` | Convex | Base URL of [`apps/demo-target`](../demo-target), for live crashes. Convex must be able to reach it, so a cloud deployment needs a public URL. |
| `SENTRY_AUTH_TOKEN` | Convex | Read-only Sentry token with the `event:read` scope, for finding a live run's real event |
| `SENTRY_ORG` | Convex | Sentry organization slug. Defaults to `charancodes`. |
| `SENTRY_PROJECT` | Convex | Sentry project slug. Defaults to `crashtrail-demo`. It must be the project the demo target's `SENTRY_DSN` belongs to. |
| `SUPERMEMORY_API_KEY` | Convex | Stores and recalls crash patterns |
| `GEMINI_API_KEY` | Convex | Writes the root-cause summary |

Set the Convex ones on the deployment, not in a local file:

```bash
npx convex env set DEMO_TARGET_URL https://your-demo-target.example
```

## Sign-in

Sign-in uses WorkOS AuthKit, and is off until both client ID variables are set. Without `VITE_WORKOS_CLIENT_ID`, the button is a placeholder. Without `WORKOS_CLIENT_ID`, Convex accepts no sign-ins and treats everyone as a guest.

1. In WorkOS, add the dashboard's URL as a redirect URI, an allowed CORS origin and a sign-out redirect.
2. Set `WORKOS_CLIENT_ID` on the Convex deployment, then push again with `npm run dev:convex` or `npx convex deploy`.
3. Set `VITE_WORKOS_CLIENT_ID` for the frontend, then restart or rebuild it.

Runs started while signed in are saved with their owner, which Convex reads from the verified token. Guest runs have no owner, and signing in later doesn't claim them. "Recent runs" still shows everyone's runs, without saying whose they are.

There is no custom WorkOS auth domain, so AuthKit runs in `devMode` and keeps its refresh token in `localStorage`.

## Limits

In a live run, only the crash and the Sentry step can be live. The later steps use the seeded incident, apart from the optional Gemini and Supermemory results.

The Sentry step is live only when Convex finds that run's own event, matched by the hash of its fingerprint, `["demo", runId]`. It keeps looking for up to about 10 seconds. Without a token, or if the event doesn't show up or the API fails, the step is labelled simulated and says why. Simulated crashes are never looked up.

Starting runs is limited for everyone together: one every 3 seconds, and 10 per minute. The limits are at the top of `convex/playground.ts`.

## Checks

```bash
npm test
npm run typecheck
npm run build
```
