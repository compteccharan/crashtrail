// Copied from packages/plugin-core (README.md, .env.example, src/server.ts) on purpose: importing it
// would couple the two packages. tests/web/plugin.test.tsx fails when this copy goes out of date.

export const INSTALL_COMMANDS = `cd packages/plugin-core
npm install`;

export const KEY_COMMANDS = `openssl genpkey -algorithm ed25519 -out plugin-key.pem
openssl pkey -in plugin-key.pem -pubout`;

export const RUN_COMMANDS = `npm run typecheck
npm test
npm run build
npm start`;

export const DEFAULT_PORT = 8787;

export const ENDPOINTS = [
  {
    method: "GET",
    path: "/health",
    purpose: "Liveness check.",
    auth: "None",
    response: '200 {"ok":true}',
  },
  {
    method: "POST",
    path: "/webhooks/entire",
    purpose: "Entire deliveries for ref, trail_change and trail_change_gates.",
    auth: "EdDSA-signed token",
    response: "200 accepted, 401 if verification fails",
  },
  {
    method: "POST",
    path: "/webhooks/sentry",
    purpose: "Sentry error.created and issue.created. Starts the attribution pipeline.",
    auth: "HMAC-SHA256 signature",
    response: "200 accepted, 401 if verification fails, 503 without SENTRY_CLIENT_SECRET",
  },
] as const;

export const ENV_GROUPS = [
  {
    title: "Entire",
    vars: [
      { name: "ENTIRE_PLUGIN_SLUG", note: "Defaults to crashtrail" },
      { name: "ENTIRE_PLUGIN_PRIVATE_KEY_PATH", note: "Path to plugin-key.pem. Never commit the key" },
      { name: "ENTIRE_CORE_URL", note: "Defaults to https://us.auth.entire.io" },
      { name: "ENTIRE_INSTALLATION_ID", note: "The installation to get tokens for" },
    ],
  },
  {
    title: "Sentry",
    vars: [{ name: "SENTRY_CLIENT_SECRET", note: "Verifies webhook signatures" }],
  },
  {
    title: "Repository",
    vars: [
      { name: "CRASHTRAIL_REPO_PATH", note: "Local checkout used for blame and local repro" },
      { name: "CRASHTRAIL_REPO_ID", note: "Entire repository id" },
      { name: "CRASHTRAIL_BRANCH", note: "Defaults to main" },
      { name: "CRASHTRAIL_DEPLOYED_SHA", note: "Optional. Overrides the Sentry release" },
      { name: "CRASHTRAIL_TEST_COMMAND", note: "Defaults to npm test" },
      { name: "CRASHTRAIL_SETUP_COMMAND", note: "Optional. Daytona only" },
      { name: "CRASHTRAIL_TRAIL_NUMBER", note: "Optional" },
      { name: "CRASHTRAIL_OPEN_FIX_TRAIL", note: "Optional. Set to 1 or true to open Fix Trails" },
    ],
  },
  {
    title: "Sandbox and server",
    vars: [
      { name: "DAYTONA_API_KEY", note: "Optional. Without it, repro runs in a local git worktree" },
      { name: "DAYTONA_API_URL", note: "Defaults to https://app.daytona.io/api" },
      { name: "PORT", note: "Defaults to 8787" },
    ],
  },
] as const;

export const PERMISSIONS = [
  { name: "contents:read", note: "Blame checkout, checkpoints, sessions" },
  { name: "contents:write", note: "Create a Fix Trail" },
  { name: "findings:write", note: "Write findings" },
  { name: "checks:write", note: "Write checks" },
  { name: "trails:write", note: "Write trails" },
  { name: "trails:read", note: "Optional. For trail change webhooks" },
] as const;
