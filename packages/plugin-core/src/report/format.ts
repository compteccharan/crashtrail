import type { CulpritAttribution } from "../attribution/pipeline.js";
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
    `Sentry crash attributed to Entire session \`${attribution.sessionId}\`.`,
    "",
    `- File: \`${attribution.filePath}:${attribution.line}\``,
    `- Commit: \`${attribution.commitSha}\``,
    `- Checkpoint: \`${attribution.checkpoint.checkpointId}\``,
    `- Agent: ${attribution.session.agent}`,
    `- Culprit prompt: ${prompt || "(none recorded)"}`,
    crash.exceptionType ? `- Exception: ${crash.exceptionType}: ${crash.exceptionValue ?? ""}`.trim() : undefined,
    input.reproduction
      ? `- Reproduction: ${input.reproduction.reproduced ? "failed as expected" : "did not fail"} via ${input.reproduction.runner}`
      : "- Reproduction: not attempted",
  ]
    .filter((line): line is string => Boolean(line))
    .join("\n");

  return {
    client_id: `crashtrail:${crash.issueId ?? crash.eventId ?? attribution.commitSha}:${attribution.filePath}:${attribution.line}`,
    body,
    severity: "high",
    confidence: 0.9,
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
  const attempted = input.reproduction !== undefined;
  const reproduced = input.reproduction?.reproduced === true;
  const conclusion: CheckSuite["conclusion"] = !attempted ? "neutral" : reproduced ? "failure" : "success";
  const title = !attempted ? "Reproduction not attempted" : reproduced ? "Crash reproduced" : "Crash did not reproduce";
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
        `Culprit session ${input.attribution.sessionId}.`,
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

export function formatFixTrailTitle(crash: ParsedCrash, attribution: CulpritAttribution): string {
  const label = crash.exceptionType ?? crash.title ?? "Sentry crash";
  return `Fix ${label} in ${attribution.filePath}:${attribution.line}`;
}
