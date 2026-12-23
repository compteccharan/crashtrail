# CrashTrail plugin-core

Standalone TypeScript core for the CrashTrail Entire + Sentry plugin. It signs Entire plugin JWTs, verifies Entire and Sentry webhooks, attributes a Sentry stack frame to an Entire checkpoint and agent session, reproduces the crash, and formats findings, checks, and Fix Trail payloads.

This package does not depend on a web dashboard.

## What it does

1. Sign an Ed25519 plugin JWT and exchange it for an installation token.
2. Verify Entire EdDSA webhook deliveries for `ref`, `trail_change`, and `trail_change_gates`.
3. Read a commit's Entire checkpoints, their sessions, and message-tree transcripts.
4. Receive Sentry `error.created` and `issue.created` webhooks, parse stack frames, and map `file:line` through git blame to the Entire commit, checkpoint, culprit prompt, and session transcript.
5. Reproduce the crash with `LocalSandboxRunner`, or with `DaytonaSandboxRunner` when `DAYTONA_API_KEY` is set.
6. Write findings (`findings:write`), checks (`checks:write`), and trails (`trails:write`).

Auth, webhook, and API details follow [Entire plugin docs](https://docs.entire.com/guides/api/plugins/overview).

## Setup

```bash
cd packages/plugin-core
npm install
```

Generate a plugin key and register the public key in Entire (Settings → Plugins):

```bash
openssl genpkey -algorithm ed25519 -out plugin-key.pem
openssl pkey -in plugin-key.pem -pubout
```

Copy `.env.example` to `.env` and fill in values. The CLI loads `.env` from the directory you start it in (Node 20.12 or later); variables already set in the environment take precedence. Do not commit `.env` or `plugin-key.pem`.

Register these plugin permissions:

- `contents:read` — blame checkout, checkpoints, sessions
- `contents:write` — create a Fix Trail (Entire currently requires push permission to create a trail)
- `findings:write`
- `checks:write`
- `trails:write`
- `trails:read` if you want trail change webhooks

Subscribe the webhook URL to event groups `ref`, `trail_change`, and `trail_change_gates`.

## Run

```bash
npm run typecheck
npm test
npm run build
npm start
```

The server listens on `PORT` (default `8787`):

- `GET /health`
- `POST /webhooks/entire`
- `POST /webhooks/sentry`

Slow work is intended to run after the 2xx response. Entire expects a 2xx within 10 seconds; failed verification returns 401.

## Library usage

```ts
import {
  InstallationTokenClient,
  EntireApiClient,
  EntireWebhookVerifier,
  receiveSentryWebhook,
  LocalGitBlame,
  attributeCrash,
  LocalSandboxRunner,
  DaytonaSandboxRunner,
  formatFinding,
  formatCheck,
} from "@crashtrail/plugin-core";
```

Pick a runner:

```ts
import { createSandboxRunner } from "@crashtrail/plugin-core";

const sandbox = createSandboxRunner({ repoPath: process.env.CRASHTRAIL_REPO_PATH });
```

The local runner checks out the blamed commit in an isolated git worktree and copies the checkout's installed `node_modules` into it. Workspace links point inside the worktree, so workspace imports use the blamed commit's source. Nothing is installed or built: third-party versions are the checkout's, and packages that import from gitignored build output need the build in the test command. The Daytona runner clones the installation repository, checks out that commit, installs dependencies, runs the test command, and always destroys the sandbox.

Daytona picks the install command from the lockfile at the repository root: `pnpm-lock.yaml`, `yarn.lock`, `bun.lock`/`bun.lockb`, then `package-lock.json`/`npm-shrinkwrap.json` (`npm ci`). Without a lockfile it runs `npm install`, and without a root `package.json` it installs nothing. Set `CRASHTRAIL_SETUP_COMMAND` to override this, for example when the package lives in a subdirectory. If setup fails, the run errors and no reproduction is reported.

Daytona configuration:

- `DAYTONA_API_KEY` turns the Daytona runner on. Create the key at [app.daytona.io](https://app.daytona.io).
- `DAYTONA_API_URL` overrides the API base URL, which defaults to `https://app.daytona.io/api`. The runner uses the API at that address (`/sandbox`), not Daytona's v2 API at `https://api.daytona.com` (`/sandboxes`), so remove that value if your `.env` still has it.

Sandboxes use the `daytona-small` snapshot (1 vCPU, 1 GiB RAM, 3 GiB disk). If a repository needs more, pass `snapshot` to `DaytonaSandboxRunner`, for example `daytona-medium` (2 vCPU, 4 GiB RAM, 8 GiB disk). Each sandbox is also created with a time limit, so Daytona removes it even if the plugin stops before deleting it. Daytona returns a single output stream, so the command's stderr is merged into `stdout`.

Blame runs at the deployed revision, not at whatever the checkout has moved on to:

1. `CRASHTRAIL_DEPLOYED_SHA`, if set to a commit SHA or tag. It applies to every crash, so update it on each deploy.
2. Otherwise the Sentry event's release, if it is a commit SHA (7 or more characters) or a tag. For `package@version`, the part after `@` is tried too, with and without a leading `v`.
3. Otherwise the checkout's `HEAD`. The finding and check then say that it may not be the deployed revision and why, and the finding's confidence is lower.

Branch names are never accepted, because they move. The commit or tag must exist in the local checkout, so keep it fetched (including tags). The finding and check always name the revision that was blamed.

A build may report paths relative to its own package, such as `src/checkout.ts` for `apps/demo-target/src/checkout.ts`. If the frame path does not exist in the blamed revision, CrashTrail uses the one file there that ends with it on a folder boundary. If no file or several files match, it logs why and skips attribution.

`issue.created` payloads often omit stack frames. Prefer `error.created` when the Sentry plan includes it. If an issue payload has no frames, attribution cannot start until frames are available.

If the test command never returns an exit code (it timed out or was killed), the run is incomplete: the check is `neutral` with the title "Reproduction incomplete", not reproduced and not a success.

When a checkpoint has several sessions, the culprit is the only session whose transcript edits the blamed file. If none or several do, it is the only one of those candidates whose prompt mentions the file. Otherwise the finding and check say the session is ambiguous and list the candidates.

## Tests

`npm test` covers:

- plugin JWT claims and installation-token exchange
- Entire and Sentry webhook verification, including rejected signatures, audience, issuer, expiry, body hash, and HMAC
- end-to-end Sentry frame → git blame → checkpoint → culprit session attribution
- blaming the deployed revision from `CRASHTRAIL_DEPLOYED_SHA` or the Sentry release
- finding and check payload formatting
- local and Daytona crash reproduction at the culprit commit
- Daytona API requests, sandbox cleanup, secret redaction, and dependency setup
- CLI `.env` loading
- `runCrashTrail` wiring, webhook body limits, and CLI pipeline startup
