import type { EntireApiClient } from "./entire/client.js";
import { attributeCrash, type CulpritAttribution } from "./attribution/pipeline.js";
import type { GitBlame } from "./attribution/blame.js";
import { formatCheck, formatFinding, formatFixTrailTitle } from "./report/format.js";
import type { ParsedCrash } from "./sentry/frames.js";
import type { SandboxRunner } from "./sandbox/types.js";
import type { FindingComment, ReportChecksRequest, TrailCreateResponse } from "./entire/types.js";

export type CrashTrailOptions = {
  repoId: string;
  repoPath: string;
  branch: string;
  testCommand: string;
  trailNumber?: number;
  openFixTrail?: boolean;
};

export type CrashTrailResult = {
  attribution: CulpritAttribution;
  finding: FindingComment;
  check: ReportChecksRequest;
  trail?: TrailCreateResponse;
};

export async function runCrashTrail(
  crash: ParsedCrash,
  deps: {
    blame: GitBlame;
    entire: EntireApiClient;
    sandbox: SandboxRunner;
    options: CrashTrailOptions;
  },
): Promise<CrashTrailResult> {
  const attribution = await attributeCrash(crash, {
    blame: deps.blame,
    entire: deps.entire,
    repoId: deps.options.repoId,
    repoRootHints: [deps.options.repoPath],
  });
  const reproduction = await deps.sandbox.reproduce({
    command: deps.options.testCommand,
    cwd: deps.options.repoPath,
    commitSha: attribution.commitSha,
  });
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
