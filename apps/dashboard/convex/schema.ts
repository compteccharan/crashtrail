import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";
import { fallbackReasonValidator } from "./lib/demoTarget";
import { scenarioValidator } from "./lib/scenarios";
import { stepValidator } from "./lib/steps";

export const reproStatusValidator = v.union(
  v.literal("not_attempted"),
  v.literal("incomplete"),
  v.literal("not_reproduced"),
  v.literal("reproduced"),
);

export const incidentFields = {
  title: v.string(),
  scenario: scenarioValidator,
  // Set only when Sentry really recorded the crash.
  sentryIssueId: v.optional(v.string()),
  sentryEventId: v.optional(v.string()),
  sentryIssueUrl: v.optional(v.string()),
  errorType: v.string(),
  errorMessage: v.string(),
  endpoint: v.string(),
  frameFile: v.string(),
  frameLine: v.number(),
  frameCode: v.string(),
  blamedCommitSha: v.string(),
  blamedCommitMessage: v.string(),
  checkpointId: v.string(),
  trailUrl: v.string(),
  prUrl: v.optional(v.string()),
  culpritPrompt: v.string(),
  transcriptSnippet: v.string(),
  reproStatus: reproStatusValidator,
  reproOutput: v.string(),
  /** The latest successful Daytona sandbox reproduction, from a recorded playground run. */
  sandboxRepro: v.optional(v.object({ output: v.string(), runId: v.string() })),
  diagnosis: v.string(),
  fixProposal: v.object({ summary: v.string(), diff: v.string() }),
  timeline: v.array(
    v.object({
      step: stepValidator,
      status: v.union(v.literal("pending"), v.literal("done"), v.literal("skipped")),
      at: v.optional(v.number()), // Left out when the real time is not known.
      note: v.optional(v.string()),
    }),
  ),
};

export const patternFields = {
  key: v.string(),
  title: v.string(),
  description: v.string(),
  timesSeen: v.number(),
  scenarios: v.array(scenarioValidator),
};

export const runModeValidator = v.union(v.literal("live"), v.literal("simulated"));

/** Where a step's result came from: this run, the seeded incident, or nowhere (simulated). */
export const stepSourceValidator = v.union(v.literal("live"), v.literal("seeded"), v.literal("simulated"));

/** What a run learns as its steps complete. */
export const runResultFields = {
  mode: v.optional(runModeValidator),
  httpStatus: v.optional(v.number()),
  fallbackReason: v.optional(fallbackReasonValidator),
  // Set only when this run's event was found in Sentry.
  sentryIssueId: v.optional(v.string()),
  sentryEventId: v.optional(v.string()),
  sentryIssueUrl: v.optional(v.string()),
  incidentId: v.optional(v.id("incidents")),
  blamedCommitSha: v.optional(v.string()),
  blamedCommitMessage: v.optional(v.string()),
  checkpointId: v.optional(v.string()),
  trailUrl: v.optional(v.string()),
  diagnosis: v.optional(v.object({ text: v.string(), source: v.union(v.literal("gemini"), v.literal("seeded")) })),
  pattern: v.optional(
    v.object({
      key: v.string(),
      title: v.string(),
      text: v.string(),
      source: v.union(v.literal("supermemory"), v.literal("seeded")),
    }),
  ),
};

export default defineSchema({
  incidents: defineTable(incidentFields).index("by_scenario", ["scenario"]),

  crashRuns: defineTable({
    ...runResultFields,
    runId: v.string(),
    /** The `tokenIdentifier` of whoever started the run while signed in. Guest runs have none. Never sent to clients. */
    owner: v.optional(v.string()),
    scenario: scenarioValidator,
    mode: runModeValidator,
    status: v.union(v.literal("running"), v.literal("completed"), v.literal("failed")),
    /** The step in progress. Stays on the last step once the run completes. */
    currentStep: stepValidator,
    /** Completed steps, oldest first. */
    updates: v.array(
      v.object({ step: stepValidator, at: v.number(), source: stepSourceValidator, detail: v.string() }),
    ),
    /** Shown while the reproduce step is running a Daytona sandbox. Cleared when that step finishes. */
    progress: v.optional(v.string()),
  })
    .index("by_runId", ["runId"])
    .index("by_owner", ["owner"]),

  crashPatterns: defineTable(patternFields).index("by_key", ["key"]),

  /** One row that serializes playground Daytona sandboxes and counts them per UTC day. */
  daytonaQuota: defineTable({
    key: v.literal("global"),
    day: v.string(),
    used: v.number(),
    busyUntil: v.optional(v.number()),
    busyRunId: v.optional(v.string()),
  }).index("by_key", ["key"]),
});
