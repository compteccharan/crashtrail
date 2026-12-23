import type { EntireApiClient } from "./entire/client.js";
import { attributeCrash, type CulpritAttribution } from "./attribution/pipeline.js";
import type { GitBlame } from "./attribution/blame.js";
import { formatCheck, formatFinding, formatFixTrailTitle } from "./report/format.js";
import type { ParsedCrash } from "./sentry/frames.js";
import type { ReproduceResult, SandboxRunner } from "./sandbox/types.js";
import type { FindingComment, ReportChecksRequest, TrailCreateResponse } from "./entire/types.js";

export type CrashTrailOptions = {
  repoId: string;
  repoPath: string;
  branch: string;
  /** Deployed commit SHA or tag to blame. Takes precedence over the Sentry release. */
  deployedSha?: string;
  testCommand: string;
  /** Replaces lockfile-based dependency install in the Daytona runner. */
  setupCommand?: string;
  trailNumber?: number;
  openFixTrail?: boolean;
};

export type CrashTrailResult = {
  attribution: CulpritAttribution;
  finding: FindingComment;
  check: ReportChecksRequest;
  trail?: TrailCreateResponse;
};

export type CrashTrailDeps = {
  blame: GitBlame;
  entire: EntireApiClient;
  sandbox: SandboxRunner;
  options: CrashTrailOptions;
};

export async function runCrashTrail(crash: ParsedCrash, deps: CrashTrailDeps): Promise<CrashTrailResult> {
  const attribution = await attributeCrash(crash, {
    blame: deps.blame,
    entire: deps.entire,
    repoId: deps.options.repoId,
    repoRootHints: [deps.options.repoPath],
    deployedSha: deps.options.deployedSha,
  });
  const source = await deps.entire.cloneSource(deps.options.repoId);
  const raw = await deps.sandbox.reproduce({
    command: deps.options.testCommand,
    setupCommand: deps.options.setupCommand,
    cwd: deps.options.repoPath,
    commitSha: attribution.commitSha,
    cloneUrl: source.cloneUrl,
    cloneToken: source.cloneToken,
  });
  const reproduction: ReproduceResult = {
    ...raw,
    reproduced: raw.exitCode !== null && raw.exitCode !== 0 && crashAppearsInOutput(crash, raw.stdout, raw.stderr),
  };
  const attemptId = `crashtrail-${crash.eventId ?? crash.issueId ?? attribution.commitSha}`;
  const finding = formatFinding({
    crash,
    attribution,
    reproduction,
    branch: deps.options.branch,
    attemptId,
  });
  const check = formatCheck({
    crash,
    attribution,
    reproduction,
    branch: deps.options.branch,
    attemptId,
  });

  await deps.entire.reportChecks(deps.options.repoId, attribution.commitSha, check);

  if (deps.options.trailNumber !== undefined) {
    const review = await deps.entire.startReview(
      deps.options.repoId,
      deps.options.trailNumber,
      attribution.commitSha,
      `${attemptId}-review`,
    );
    await deps.entire.publishFindings(
      deps.options.repoId,
      deps.options.trailNumber,
      review.review_id,
      { summary: finding.body ?? "", comments: [finding] },
      `${attemptId}-findings`,
    );
  }

  let trail: TrailCreateResponse | undefined;
  if (deps.options.openFixTrail) {
    trail = await deps.entire.createTrail(deps.options.repoId, {
      title: formatFixTrailTitle(crash, attribution),
      branch_name: `fix/crashtrail-${(crash.issueId ?? attribution.commitSha).slice(0, 12)}`,
      base: deps.options.branch,
      branch_action: "create",
      ready_for_review: false,
    });
  }

  return trail ? { attribution, finding, check, trail } : { attribution, finding, check };
}

export function crashAppearsInOutput(crash: ParsedCrash, stdout: string, stderr: string): boolean {
  const output = `${stdout}\n${stderr}`;
  const type = crash.exceptionType?.trim();
  const value = crash.exceptionValue?.trim();
  if (!type && !value) {
    return false;
  }
  if (type && !output.includes(type)) {
    return false;
  }
  if (value) {
    const firstLine = value.split("\n")[0]?.trim() ?? value;
    if (!output.includes(value) && !(firstLine && output.includes(firstLine))) {
      return false;
    }
  }
  return true;
}
