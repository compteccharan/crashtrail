import { readFileSync } from "node:fs";
import { parsePemPrivateKey } from "./crypto.js";

export type PluginConfig = {
  slug: string;
  privateKeyPem: string;
  coreUrl: string;
  installationId?: string;
  repoPath?: string;
  repoId?: string;
  branch: string;
  deployedSha?: string;
  testCommand: string;
  setupCommand?: string;
  sentryClientSecret?: string;
  port: number;
  trailNumber?: number;
  openFixTrail: boolean;
};

export function loadConfig(env: NodeJS.ProcessEnv = process.env): PluginConfig {
  const slug = env.ENTIRE_PLUGIN_SLUG ?? "crashtrail";
  const keyPath = env.ENTIRE_PLUGIN_PRIVATE_KEY_PATH;
  const inlineKey = env.ENTIRE_PLUGIN_PRIVATE_KEY;
  const privateKeyPem = inlineKey ?? (keyPath ? readFileSync(keyPath, "utf8") : "");
  if (privateKeyPem) {
    parsePemPrivateKey(privateKeyPem);
  }
  return {
    slug,
    privateKeyPem,
    coreUrl: env.ENTIRE_CORE_URL ?? "https://us.auth.entire.io",
    installationId: env.ENTIRE_INSTALLATION_ID,
    repoPath: env.CRASHTRAIL_REPO_PATH,
    repoId: env.CRASHTRAIL_REPO_ID,
    branch: env.CRASHTRAIL_BRANCH ?? "main",
    deployedSha: env.CRASHTRAIL_DEPLOYED_SHA?.trim() || undefined,
    testCommand: env.CRASHTRAIL_TEST_COMMAND ?? "npm test",
    setupCommand: env.CRASHTRAIL_SETUP_COMMAND?.trim() || undefined,
    sentryClientSecret: env.SENTRY_CLIENT_SECRET,
    port: Number(env.PORT ?? "8787"),
    trailNumber: env.CRASHTRAIL_TRAIL_NUMBER ? Number(env.CRASHTRAIL_TRAIL_NUMBER) : undefined,
    openFixTrail: env.CRASHTRAIL_OPEN_FIX_TRAIL === "1" || env.CRASHTRAIL_OPEN_FIX_TRAIL === "true",
  };
}
