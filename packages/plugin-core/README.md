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

Copy `.env.example` to `.env` and fill in values. Do not commit `.env` or `plugin-key.pem`.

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
ENTIRE_PLUGIN_PRIVATE_KEY_PATH=./plugin-key.pem \
SENTRY_CLIENT_SECRET=... \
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

The local runner checks out the blamed commit in an isolated git worktree. The Daytona runner clones the installation repository, checks out that commit, and always destroys the sandbox.

`issue.created` payloads often omit stack frames. Prefer `error.created` when the Sentry plan includes it. If an issue payload has no frames, attribution cannot start until frames are available.

## Tests

`npm test` covers:

- plugin JWT claims and installation-token exchange
- Entire and Sentry webhook verification, including rejected signatures, audience, issuer, expiry, body hash, and HMAC
- end-to-end Sentry frame → git blame → checkpoint → culprit session attribution
- finding and check payload formatting
- local and Daytona crash reproduction at the culprit commit
- `runCrashTrail` wiring, webhook body limits, and CLI pipeline startup
