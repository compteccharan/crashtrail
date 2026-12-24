# CrashTrail

CrashTrail takes a Sentry crash and finds the agent session that wrote the broken line. It runs `git blame` on the crashing frame at the deployed commit, looks up that commit's [Entire](https://entire.io) checkpoint, and gets the prompt and transcript behind it. Then it reruns your test command at that commit and reports back to Entire as a finding and a check. It can also open a Fix Trail.

## Live demo

- Dashboard: https://crashtrail.charancodes.com
- Demo target API: https://crashtrail-demo-target.vercel.app ([health check](https://crashtrail-demo-target.vercel.app/health))

Open the Playground on the dashboard and hit "Trigger Live Crash" to watch a run go through the pipeline against the deployed demo target.

## Layout

| Path | What it is |
| --- | --- |
| [`packages/plugin-core`](packages/plugin-core) | The plugin: a webhook server and a TypeScript library |
| [`apps/demo-target`](apps/demo-target) | A small Express API with two deliberate bugs, for something to crash |
| [`apps/dashboard`](apps/dashboard) | React and Convex UI for browsing incidents and triggering demo crashes |

There is no root `package.json`. Each folder has its own dependencies and lockfile, so run commands from inside it. Node 22 or later works for all three.

## The plugin stands alone

`packages/plugin-core` only needs Entire, Sentry and a local git checkout. It has no runtime npm dependencies, imports nothing from `apps/`, and never talks to the dashboard. Delete `apps/` and it still works.

It goes the other way too: the dashboard doesn't import the plugin. It shows recorded incidents and labels each result as live, seeded or simulated. With `DAYTONA_API_KEY` on the Convex deployment, the playground's reproduce step checks out that scenario's culprit commit in a Daytona sandbox and labels the result live only when that run really happened. Without the key, or if the sandbox is limited, errors, or times out, the step stays seeded and says why.

## Quickstart

### Plugin

```bash
cd packages/plugin-core
npm install
cp .env.example .env   # add your Entire plugin key, repo and Sentry secret
npm run build
npm start              # http://localhost:8787
```

Point Entire at `/webhooks/entire` and Sentry at `/webhooks/sentry`. The [plugin README](packages/plugin-core/README.md) covers creating the key, permissions and Daytona sandboxes.

### Demo target

```bash
cd apps/demo-target
npm install
cp .env.example .env   # SENTRY_DSN is optional
npm run build
npm start              # http://localhost:4000
npm run repro:coupon   # in a second terminal: crash it
```

It also [deploys to Vercel](apps/demo-target/README.md#deploy-to-vercel).

### Dashboard

```bash
cd apps/dashboard
npm install
npm run dev
```

This works without a backend, using bundled data and simulated runs. For live data and real crashes, [connect Convex](apps/dashboard/README.md#run-with-convex).

## Checks

In any of the three folders:

```bash
npm test
npm run typecheck
npm run build
```

## License

[MIT](LICENSE)
