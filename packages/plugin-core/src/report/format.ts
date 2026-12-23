import type { CulpritAttribution } from "../attribution/pipeline.js";
import type { BlamedRevision } from "../attribution/revision.js";
import type { CheckRun, CheckSuite, FindingComment, ReportChecksRequest } from "../entire/types.js";
import type { ParsedCrash } from "../sentry/frames.js";
import type { ReproduceResult } from "../sandbox/types.js";

export type CrashReportInput = {
  crash: ParsedCrash;
  attribution: CulpritAttribution;
  reproduction?: ReproduceResult;
  branch: string;
  attemptId: string;
  now?: Date;
};

export function formatFinding(input: CrashReportInput): FindingComment {
  const { crash, attribution } = input;
  const prompt = attribution.culpritPrompt.trim();
  const body = [
    attribution.candidateSessionIds
      ? "Sentry crash attributed to an Entire checkpoint, but the culprit session is ambiguous."
      : `Sentry crash attributed to Entire session \`${attribution.sessionId}\`.`,
    "",
    `- File: \`${attribution.filePath}:${attribution.line}\``,
    `- Commit: \`${attribution.commitSha}\``,
    `- Blamed at: ${describeRevision(attribution.revision)}`,
    `- Checkpoint: \`${attribution.checkpoint.checkpointId}\``,
    ...(attribution.candidateSessionIds
      ? [`- Candidate sessions: ${attribution.candidateSessionIds.map((id) => `\`${id}\``).join(", ")}`]
      : [`- Agent: ${attribution.session.agent}`, `- Culprit prompt: ${prompt || "(none recorded)"}`]),
    crash.exceptionType ? `- Exception: ${crash.exceptionType}: ${crash.exceptionValue ?? ""}`.trim() : undefined,
    `- Reproduction: ${describeReproduction(input.reproduction)}`,
  ]
    .filter((line): line is string => Boolean(line))
    .join("\n");

  return {
    client_id: `crashtrail:${crash.issueId ?? crash.eventId ?? attribution.commitSha}:${attribution.filePath}:${attribution.line}`,
    body,
    severity: "high",
    confidence: attribution.candidateSessionIds || attribution.revision.source === "head" ? 0.5 : 0.9,
    location: {
      granularity: "line",
      file_path: attribution.filePath,
      start_line: attribution.line,
      selected_text: attribution.blamedLine || attribution.frame.contextLine || attribution.filePath,
    },
  };
}

export function formatCheck(input: CrashReportInput): ReportChecksRequest {
  const now = (input.now ?? new Date()).toISOString();
  const { conclusion, title } = checkOutcome(input.reproduction);
  const suite: CheckSuite = {
    key: "crashtrail",
    name: "CrashTrail",
    external_id: input.attemptId,
    status: "completed",
    conclusion,
    external_updated_at: now,
  };
  const run: CheckRun = {
    key: "reproduce",
    name: "Reproduce crash",
    external_id: `${input.attemptId}/reproduce`,
    status: "completed",
    conclusion,
    external_updated_at: now,
    output: {
      title,
      summary: [
        `${input.attribution.filePath}:${input.attribution.line} last changed in ${input.attribution.commitSha}.`,
        `Blamed at ${describeRevision(input.attribution.revision)}.`,
        input.attribution.candidateSessionIds
          ? `Culprit session is ambiguous: ${input.attribution.candidateSessionIds.join(", ")}.`
          : `Culprit session ${input.attribution.sessionId}.`,
        input.attribution.culpritPrompt ? `Prompt: ${input.attribution.culpritPrompt}` : "",
      ]
        .filter(Boolean)
        .join("\n"),
    },
  };
  return {
    branch: input.branch,
    check_suite: suite,
    check_runs: [run],
  };
}

const REVISION_SOURCES = { configured: "CRASHTRAIL_DEPLOYED_SHA", release: "Sentry release" };

function describeRevision({ sha, source, name = "", unresolved }: BlamedRevision): string {
  const missing = unresolved.map(
    (entry) => `${REVISION_SOURCES[entry.source]} ${inlineCode(entry.name)} was not found in the local checkout`,
  );
  if (source === "head") {
    const reason = missing.join("; ") || "the Sentry event has no release and CRASHTRAIL_DEPLOYED_SHA is not set";
    return `\`${sha}\` (local HEAD, which may not be the deployed revision: ${reason})`;
  }
  const origin = `deployed revision, from ${REVISION_SOURCES[source]} ${inlineCode(name)}`;
  return `\`${sha}\` (${[origin, ...missing].join("; ")})`;
}

/** Release names come from the crashing client, so they must not be able to add markdown. */
function inlineCode(value: string): string {
  return `\`${value.replace(/[`\s]+/g, " ").trim()}\``;
}

function describeReproduction(reproduction: ReproduceResult | undefined): string {
  if (!reproduction) {
    return "not attempted";
  }
  if (reproduction.exitCode === null) {
    return `incomplete (no exit code) via ${reproduction.runner}`;
  }
  return `${reproduction.reproduced ? "failed as expected" : "did not fail"} via ${reproduction.runner}`;
}

function checkOutcome(reproduction: ReproduceResult | undefined): { conclusion: CheckSuite["conclusion"]; title: string } {
  if (!reproduction) {
    return { conclusion: "neutral", title: "Reproduction not attempted" };
  }
  if (reproduction.exitCode === null) {
    return { conclusion: "neutral", title: "Reproduction incomplete" };
  }
  return reproduction.reproduced
    ? { conclusion: "failure", title: "Crash reproduced" }
    : { conclusion: "success", title: "Crash did not reproduce" };
}

export function formatFixTrailTitle(crash: ParsedCrash, attribution: CulpritAttribution): string {
  const label = crash.exceptionType ?? crash.title ?? "Sentry crash";
  return `Fix ${label} in ${attribution.filePath}:${attribution.line}`;
}
