import { parsePemPrivateKey } from "./crypto.js";
import { InstallationTokenClient } from "./auth/tokens.js";
import { EntireApiClient } from "./entire/client.js";
import { LocalGitBlame } from "./attribution/blame.js";
import { runCrashTrail, type CrashTrailResult } from "./pipeline.js";
import { createSandboxRunner } from "./sandbox/index.js";
import { createPluginServer } from "./server.js";
import { EntireWebhookVerifier } from "./webhooks/entire.js";
import type { PluginConfig } from "./config.js";
import type { ParsedCrash } from "./sentry/frames.js";
import type { EntireDelivery } from "./webhooks/entire.js";

export type CrashTrailRuntimeOverrides = {
  runCrashTrail?: (crash: ParsedCrash) => Promise<CrashTrailResult>;
};

export function createCrashTrailRuntime(config: PluginConfig, overrides: CrashTrailRuntimeOverrides = {}) {
  const verifier = new EntireWebhookVerifier({ slug: config.slug });

  const handleSentry = async (crash: ParsedCrash) => {
    if (overrides.runCrashTrail) {
      await overrides.runCrashTrail(crash);
      return;
    }
    if (crash.frames.length === 0) {
      console.log(`sentry ${crash.resource}.${crash.action} frames=0; skipping attribution`);
      return;
    }
    if (!canRunPipeline(config)) {
      console.error("CrashTrail pipeline is not configured; set private key, installation, repo path, and repo id");
      return;
    }
    const tokens = new InstallationTokenClient({
      slug: config.slug,
      installationId: config.installationId!,
      coreUrl: config.coreUrl,
      privateKey: parsePemPrivateKey(config.privateKeyPem),
    });
    const entire = new EntireApiClient({
      tokens,
      slug: config.slug,
      installationId: config.installationId!,
      coreUrl: config.coreUrl,
    });
    await runCrashTrail(crash, {
      blame: new LocalGitBlame(config.repoPath!),
      entire,
      sandbox: createSandboxRunner({ repoPath: config.repoPath }),
      options: {
        repoId: config.repoId!,
        repoPath: config.repoPath!,
        branch: config.branch,
        testCommand: config.testCommand,
        ...(config.trailNumber !== undefined ? { trailNumber: config.trailNumber } : {}),
        openFixTrail: config.openFixTrail,
      },
    });
  };

  const handleEntire = async (delivery: EntireDelivery) => {
    console.log(`entire ${delivery.event.type} ${delivery.delivery_id}`);
  };

  const server = createPluginServer({
    slug: config.slug,
    ...(config.sentryClientSecret ? { sentryClientSecret: config.sentryClientSecret } : {}),
    entireVerifier: verifier,
    onEntire: handleEntire,
    onSentry: async (crash) => {
      console.log(`sentry ${crash.resource}.${crash.action} frames=${crash.frames.length}`);
      await handleSentry(crash);
    },
  });

  return { server, handleSentry, handleEntire };
}

function canRunPipeline(config: PluginConfig): boolean {
  return Boolean(config.privateKeyPem && config.installationId && config.repoPath && config.repoId);
}
