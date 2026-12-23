# CrashTrail dashboard

React, Vite and Tailwind frontend with a Convex backend. It has three tabs: Incidents, Playground and Plugin. Nothing needs a login: the WorkOS sign-in button is a placeholder.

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
| `DEMO_TARGET_URL` | Convex | Base URL of [`apps/demo-target`](../demo-target), for live crashes. Convex must be able to reach it, so a cloud deployment needs a public URL. |
| `SUPERMEMORY_API_KEY` | Convex | Stores and recalls crash patterns |
| `GEMINI_API_KEY` | Convex | Writes the root-cause summary |

Set the Convex ones on the deployment, not in a local file:

```bash
npx convex env set DEMO_TARGET_URL https://your-demo-target.example
```

In a live run, only the crash itself is live. The Sentry step is always simulated, and the later steps use the seeded incident, apart from the optional Gemini and Supermemory results.

Starting runs is limited for everyone together: one every 3 seconds, and 10 per minute. The limits are at the top of `convex/playground.ts`.

## Checks

```bash
npm test
npm run typecheck
npm run build
```
