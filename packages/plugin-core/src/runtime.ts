import { parsePemPrivateKey } from "./crypto.js";
import { InstallationTokenClient } from "./auth/tokens.js";
import { EntireApiClient } from "./entire/client.js";
import { LocalGitBlame } from "./attribution/blame.js";
import { UnresolvedFramePathError } from "./attribution/frame-path.js";
import { runCrashTrail, type CrashTrailDeps, type CrashTrailResult } from "./pipeline.js";
import { createSandboxRunner } from "./sandbox/index.js";
import { createPluginServer } from "./server.js";
import { EntireWebhookVerifier } from "./webhooks/entire.js";
import type { PluginConfig } from "./config.js";
import type { FetchLike } from "./http.js";
import type { SandboxRunner } from "./sandbox/types.js";
import type { ParsedCrash } from "./sentry/frames.js";
import type { EntireDelivery } from "./webhooks/entire.js";

export type CrashTrailRuntimeDeps = {
  /** HTTP transport for the Entire API. */
  fetch?: FetchLike;
  sandbox?: SandboxRunner;
};

export function createCrashTrailRuntime(config: PluginConfig, deps: CrashTrailRuntimeDeps = {}) {
  // Built once so the installation-token and repository caches survive between crashes.
  const pipeline = createPipelineDeps(config, deps);
  const verifier = new EntireWebhookVerifier({ slug: config.slug });

  const handleSentry = async (crash: ParsedCrash) => {
    if (crash.frames.length === 0) {
      console.log(`sentry ${crash.resource}.${crash.action} frames=0; skipping attribution`);
      return;
    }
    if (!pipeline) {
      console.error("CrashTrail pipeline is not configured; set private key, installation, repo path, and repo id");
      return;
    }
    try {
      const result = await runCrashTrail(crash, pipeline);
      // One line per crash, so an operator can see what a webhook produced.
      console.log(`crashtrail result ${JSON.stringify(summarizeResult(crash, result))}`);
    } catch (error) {
      if (!(error instanceof UnresolvedFramePathError)) {
        throw error;
      }
      const id = crash.eventId ?? crash.issueId ?? "unknown";
      console.warn(`sentry ${crash.resource}.${crash.action} ${id}: ${error.message}; skipping attribution`);
    }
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

/**
 * Picks fields explicitly so tokens, full transcripts and the raw Sentry payload stay out of the log.
 * The culprit prompt is logged, once: the check summary repeats it, so only the check title is included.
 */
function summarizeResult(crash: ParsedCrash, { attribution, check, trail }: CrashTrailResult) {
  return {
    eventId: crash.eventId,
    issueId: crash.issueId,
    file: `${attribution.filePath}:${attribution.line}`,
    commitSha: attribution.commitSha,
    blamedAt: attribution.revision,
    checkpointId: attribution.checkpoint.checkpointId,
    sessionId: attribution.sessionId ?? null,
    candidateSessionIds: attribution.candidateSessionIds ?? null,
    culpritPrompt: attribution.culpritPrompt,
    checkTitle: check.check_runs?.[0]?.output?.title ?? null,
    checkConclusion: check.check_suite.conclusion,
    trail: trail ?? null,
  };
}

function createPipelineDeps(config: PluginConfig, deps: CrashTrailRuntimeDeps): CrashTrailDeps | undefined {
  const { slug, coreUrl, privateKeyPem, installationId, repoPath, repoId } = config;
  if (!privateKeyPem || !installationId || !repoPath || !repoId) {
    return undefined;
  }
  const tokens = new InstallationTokenClient({
    slug,
    installationId,
    coreUrl,
    privateKey: parsePemPrivateKey(privateKeyPem),
    fetch: deps.fetch,
  });
  return {
    blame: new LocalGitBlame(repoPath),
    entire: new EntireApiClient({ tokens, slug, installationId, coreUrl, fetch: deps.fetch }),
    sandbox: deps.sandbox ?? createSandboxRunner({ repoPath }),
    options: {
      repoId,
      repoPath,
      branch: config.branch,
      deployedSha: config.deployedSha,
      testCommand: config.testCommand,
      setupCommand: config.setupCommand,
      trailNumber: config.trailNumber,
      openFixTrail: config.openFixTrail,
    },
  };
}
