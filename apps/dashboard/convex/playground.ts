import { v, type Infer } from "convex/values";
import { api, internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import {
  action,
  internalAction,
  internalMutation,
  query,
  type ActionCtx,
  type MutationCtx,
} from "./_generated/server";
import { recallPattern, storePattern, summarizeRootCause } from "./lib/ai";
import { DaytonaTimeoutError, redactSecret, runDaytonaRepro } from "./lib/daytona";
import { callDemoTarget, type CrashOutcome } from "./lib/demoTarget";
import {
  crashedAsExpected,
  cleanReproOutput,
  DAYTONA_LOCK_MS,
  describeLiveRepro,
  describeSeededRepro,
  MAX_DAYTONA_RUNS_PER_DAY,
  REPRO_TIMEOUT_MS,
  reproRequest,
  utcDay,
  type ReproFallbackReason,
} from "./lib/repro";
import { scenarioValidator, type Scenario } from "./lib/scenarios";
import { findRunEvent, type SentryLookup } from "./lib/sentry";
import { nextStep, STEPS, stepValidator, type Step } from "./lib/steps";
import { runModeValidator, runResultFields, stepSourceValidator } from "./schema";

/** Pause between steps, so people can follow along. */
const STEP_DELAY_MS = 900;

/** Limits on starting runs, shared by everyone. `triggerLiveCrash` is public, and each run costs API quota. */
const RUN_COOLDOWN_MS = 3_000;
const RUN_WINDOW_MS = 60_000;
const MAX_RUNS_PER_WINDOW = 10;

const MY_RUNS_LIMIT = 20;

const runResultValidator = v.object(runResultFields);
type RunResult = Infer<typeof runResultValidator>;
type StepSource = Infer<typeof stepSourceValidator>;

/** No `runId` means the run was throttled and nothing started. */
export type TriggerResult = { runId: string } | { runId: null; retryAfterMs: number };

/**
 * Starts a playground run and returns its id right away. The steps run in the background:
 * subscribe to `getRun` to watch them. Starts nothing when runs are coming in too fast.
 */
export const triggerLiveCrash = action({
  args: { scenario: scenarioValidator },
  handler: async (ctx, { scenario }): Promise<TriggerResult> => {
    const runId = `${scenario}-${crypto.randomUUID()}`;
    const mode = process.env.DEMO_TARGET_URL?.trim() ? "live" : "simulated";
    const retryAfterMs = await ctx.runMutation(internal.playground.startRun, { runId, scenario, mode });
    return retryAfterMs > 0 ? { runId: null, retryAfterMs } : { runId };
  },
});

export const getRun = query({
  args: { runId: v.string() },
  handler: async (ctx, { runId }) => {
    const run = await ctx.db
      .query("crashRuns")
      .withIndex("by_runId", (q) => q.eq("runId", runId))
      .unique();
    return run && withoutOwner(run);
  },
});

/** The latest runs, newest first. */
export const listRuns = query({
  args: {},
  handler: async (ctx) => (await ctx.db.query("crashRuns").order("desc").take(8)).map(withoutOwner),
});

/** The caller's own latest runs, newest first. Empty when nobody is signed in. */
export const myRuns = query({
  args: {},
  handler: async (ctx) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) {
      return [];
    }
    const runs = await ctx.db
      .query("crashRuns")
      .withIndex("by_owner", (q) => q.eq("owner", identity.tokenIdentifier))
      .order("desc")
      .take(MY_RUNS_LIMIT);
    return runs.map(withoutOwner);
  },
});

/**
 * Starts the run and returns 0, or returns how many ms to wait if it is throttled. The check and the insert
 * share a transaction, so simultaneous triggers can't both get through.
 *
 * The owner comes from the caller's verified token, which Convex passes along when an action runs a mutation.
 * It is deliberately not an argument.
 */
export const startRun = internalMutation({
  args: { runId: v.string(), scenario: scenarioValidator, mode: runModeValidator },
  handler: async (ctx, { runId, scenario, mode }): Promise<number> => {
    const latest = await ctx.db.query("crashRuns").order("desc").take(MAX_RUNS_PER_WINDOW);
    const retryAfterMs = throttleMs(latest.map((run) => run._creationTime), Date.now());
    if (retryAfterMs > 0) {
      return retryAfterMs;
    }

    const identity = await ctx.auth.getUserIdentity();
    await ctx.db.insert("crashRuns", {
      runId,
      ...(identity && { owner: identity.tokenIdentifier }),
      scenario,
      mode,
      status: "running",
      currentStep: STEPS[0],
      updates: [],
    });
    await ctx.scheduler.runAfter(0, internal.playground.runPipeline, { runId, scenario });
    return 0;
  },
});

export const runPipeline = internalAction({
  args: { runId: v.string(), scenario: scenarioValidator },
  handler: async (ctx, { runId, scenario }) => {
    const complete = async (step: Step, source: StepSource, detail: string, result: RunResult = {}) => {
      await ctx.runMutation(internal.playground.completeStep, { runId, step, source, detail, result });
      if (nextStep(step)) {
        await new Promise((resolve) => setTimeout(resolve, STEP_DELAY_MS));
      }
    };

    try {
      const startedAt = Date.now();
      const outcome = await callDemoTarget(process.env.DEMO_TARGET_URL, scenario, runId);
      await complete("triggered", outcome.mode, describeOutcome(outcome), outcome);

      if (outcome.mode === "live") {
        const lookup = await findRunEvent({
          token: process.env.SENTRY_AUTH_TOKEN,
          org: process.env.SENTRY_ORG,
          project: process.env.SENTRY_PROJECT,
          runId,
          startedAt,
        });
        if (lookup.status === "found") {
          const { issueId, issueUrl, eventId, error } = lookup.event;
          await complete("sentry_caught", "live", `Sentry recorded this run's crash as ${issueId}. ${error}`, {
            sentryIssueId: issueId,
            sentryEventId: eventId,
            sentryIssueUrl: issueUrl,
          });
        } else {
          const worthRechecking = lookup.status !== "no_token" && !isPermanentApiError(lookup);
          await complete(
            "sentry_caught",
            "simulated",
            worthRechecking ? describePendingEvent(runId) : describeMissingEvent(lookup, runId),
          );
          if (worthRechecking) {
            // Sentry often lists a new issue 5 to 15 seconds after the crash, sometimes after the first lookup ends.
            await ctx.scheduler.runAfter(RECHECK_WAIT_MS, internal.playground.recheckSentry, {
              runId,
              startedAt,
            });
          }
        }
      } else {
        await complete("sentry_caught", "simulated", "Simulated: the crash wasn't live, so Sentry wasn't checked.");
      }

      const incident = await ctx.runQuery(internal.incidents.byScenario, { scenario });
      if (!incident) {
        for (const step of STEPS.slice(2)) {
          await complete(step, "simulated", "No seeded incident for this scenario. Run the seed to see real details.");
        }
        return;
      }

      await complete(
        "blamed",
        "seeded",
        `${incident.frameFile}:${incident.frameLine} was last changed in ${incident.blamedCommitSha.slice(0, 7)}.`,
        {
          incidentId: incident._id,
          blamedCommitSha: incident.blamedCommitSha,
          blamedCommitMessage: incident.blamedCommitMessage,
        },
      );
      await complete("checkpoint_found", "seeded", `Entire checkpoint ${incident.checkpointId}.`, {
        checkpointId: incident.checkpointId,
        trailUrl: incident.trailUrl,
      });
      await reproduce(ctx, runId, scenario, incident.reproOutput);
      await complete("fix_ready", "seeded", incident.fixProposal.summary, await analyze(ctx, incident));
    } catch (error) {
      await ctx.runMutation(internal.playground.failRun, { runId });
      throw error; // Keeps the error in the Convex logs.
    }
  },
});

/** How long after the run started the background Sentry checks keep going. */
const RECHECK_UNTIL_MS = 90_000;
const RECHECK_WAIT_MS = 3_000;
/** One background check: a single pass over the newest issues, plus a retry if that pass fails. */
const RECHECK_LOOKUP_MS = 6_000;

/**
 * Keeps looking for a run's Sentry event after step 2 gave up waiting, while the rest of the run carries on.
 * Marks the step live only when this run's own event is found. Otherwise tries again, and once the time is up
 * leaves the step simulated with the usual fallback text.
 */
export const recheckSentry = internalAction({
  args: { runId: v.string(), startedAt: v.number() },
  handler: async (ctx, { runId, startedAt }) => {
    const lookup = await findRunEvent({
      token: process.env.SENTRY_AUTH_TOKEN,
      org: process.env.SENTRY_ORG,
      project: process.env.SENTRY_PROJECT,
      runId,
      startedAt,
      totalMs: RECHECK_LOOKUP_MS,
    });
    if (lookup.status === "found") {
      await ctx.runMutation(internal.playground.confirmSentryEvent, { runId, event: lookup.event });
      return;
    }
    if (
      lookup.status === "no_token" ||
      isPermanentApiError(lookup) ||
      Date.now() + RECHECK_WAIT_MS >= startedAt + RECHECK_UNTIL_MS
    ) {
      await ctx.runMutation(internal.playground.giveUpOnSentryEvent, {
        runId,
        detail: describeMissingEvent(lookup, runId),
      });
      return;
    }
    await ctx.scheduler.runAfter(RECHECK_WAIT_MS, internal.playground.recheckSentry, {
      runId,
      startedAt,
    });
  },
});

const sentryEventValidator = v.object({
  issueId: v.string(),
  issueUrl: v.string(),
  eventId: v.string(),
  error: v.string(),
});


/** The run and the index of its Sentry step, if that step is still simulated and waiting for the real event. */
async function waitingSentryStep(ctx: MutationCtx, runId: string) {
  const run = await ctx.db
    .query("crashRuns")
    .withIndex("by_runId", (q) => q.eq("runId", runId))
    .unique();
  const index = run?.updates.findIndex((update) => update.step === "sentry_caught") ?? -1;
  if (!run || index < 0 || run.updates[index]!.source !== "simulated" || run.sentryIssueId) {
    return null;
  }
  return { run, index, updates: [...run.updates] };
}

/** Turns a still-simulated Sentry step live, with the real issue. Does nothing if the step isn't waiting. */
export const confirmSentryEvent = internalMutation({
  args: { runId: v.string(), event: sentryEventValidator },
  handler: async (ctx, { runId, event }) => {
    const waiting = await waitingSentryStep(ctx, runId);
    if (!waiting) {
      return;
    }
    const { run, index, updates } = waiting;
    const { issueId, issueUrl, eventId, error } = event;
    updates[index] = {
      ...updates[index]!,
      at: Date.now(),
      source: "live",
      detail: "Sentry recorded this run's crash as " + issueId + ". " + error,
    };
    await ctx.db.patch(run._id, { updates, sentryIssueId: issueId, sentryEventId: eventId, sentryIssueUrl: issueUrl });
  },
});

/** Stops waiting for Sentry and writes the fallback text. Leaves a step that already turned live alone. */
export const giveUpOnSentryEvent = internalMutation({
  args: { runId: v.string(), detail: v.string() },
  handler: async (ctx, { runId, detail }) => {
    const waiting = await waitingSentryStep(ctx, runId);
    if (!waiting) {
      return;
    }
    const { run, index, updates } = waiting;
    updates[index] = { ...updates[index]!, detail };
    await ctx.db.patch(run._id, { updates });
  },
});

function isPermanentApiError(lookup: SentryLookup): boolean {
  return (
    lookup.status === "api_error" &&
    lookup.httpStatus !== undefined &&
    lookup.httpStatus < 500 &&
    lookup.httpStatus !== 429
  );
}

function describePendingEvent(runId: string): string {
  return (
    "Still checking Sentry for this run's event. Sentry can take a few more seconds to list a new issue. " +
    'Fingerprint ["demo", "' + runId + '"].'
  );
}

/** Saves a finished step and moves the run to the next one. Ignores steps that are not current. */
export const completeStep = internalMutation({
  args: {
    runId: v.string(),
    step: stepValidator,
    source: stepSourceValidator,
    detail: v.string(),
    result: runResultValidator,
  },
  handler: async (ctx, { runId, step, source, detail, result }) => {
    const run = await ctx.db
      .query("crashRuns")
      .withIndex("by_runId", (q) => q.eq("runId", runId))
      .unique();
    if (!run || run.status !== "running" || run.currentStep !== step) {
      return;
    }

    const next = nextStep(step);
    await ctx.db.patch(run._id, {
      ...result,
      currentStep: next ?? step,
      status: next ? "running" : "completed",
      progress: undefined,
      updates: [...run.updates, { step, at: Date.now(), source, detail }],
    });

    if (!next && run.mode === "live") {
      const patterns = await ctx.db.query("crashPatterns").take(100);
      for (const pattern of patterns.filter(({ scenarios }) => scenarios.includes(run.scenario))) {
        await ctx.db.patch(pattern._id, { timesSeen: pattern.timesSeen + 1 });
      }
    }
  },
});

export const failRun = internalMutation({
  args: { runId: v.string() },
  handler: async (ctx, { runId }) => {
    const run = await ctx.db
      .query("crashRuns")
      .withIndex("by_runId", (q) => q.eq("runId", runId))
      .unique();
    if (run?.status === "running") {
      await ctx.db.patch(run._id, { status: "failed", progress: undefined });
    }
  },
});

/** Updates the in-progress reproduce message. Ignores runs that have already left that step. */
export const setProgress = internalMutation({
  args: { runId: v.string(), progress: v.string() },
  handler: async (ctx, { runId, progress }) => {
    const run = await ctx.db
      .query("crashRuns")
      .withIndex("by_runId", (q) => q.eq("runId", runId))
      .unique();
    if (!run || run.status !== "running" || run.currentStep !== "reproduced") {
      return;
    }
    await ctx.db.patch(run._id, { progress });
  },
});

/**
 * Takes the global Daytona slot, or returns why this run must use the seeded result.
 * The check and the increment share a transaction, so two runs cannot both start a sandbox.
 */
export const claimDaytonaSlot = internalMutation({
  args: { runId: v.string() },
  handler: async (ctx, { runId }): Promise<{ ok: true } | { ok: false; reason: ReproFallbackReason }> => {
    const now = Date.now();
    const day = utcDay(now);
    const quota = await ctx.db
      .query("daytonaQuota")
      .withIndex("by_key", (q) => q.eq("key", "global"))
      .unique();
    const used = quota && quota.day === day ? quota.used : 0;
    if (quota?.busyUntil && quota.busyUntil > now && quota.busyRunId !== runId) {
      return { ok: false, reason: "busy" };
    }
    if (used >= MAX_DAYTONA_RUNS_PER_DAY) {
      return { ok: false, reason: "daily_limit" };
    }
    const next = { key: "global" as const, day, used: used + 1, busyUntil: now + DAYTONA_LOCK_MS, busyRunId: runId };
    if (quota) {
      await ctx.db.patch(quota._id, next);
    } else {
      await ctx.db.insert("daytonaQuota", next);
    }
    return { ok: true };
  },
});

/** Releases the Daytona slot if this run still holds it. */
export const releaseDaytonaSlot = internalMutation({
  args: { runId: v.string() },
  handler: async (ctx, { runId }) => {
    const quota = await ctx.db
      .query("daytonaQuota")
      .withIndex("by_key", (q) => q.eq("key", "global"))
      .unique();
    if (quota?.busyRunId === runId) {
      await ctx.db.patch(quota._id, { busyUntil: undefined, busyRunId: undefined });
    }
  },
});

/** The run queries are public, so they must not reveal who started a run. */
function withoutOwner({ owner: _owner, ...run }: Doc<"crashRuns">) {
  return run;
}

/** How long until another run may start. `startTimes` are the latest runs, newest first. */
function throttleMs(startTimes: number[], now: number): number {
  const newest = startTimes[0] ?? -Infinity;
  const oldestInFullWindow = startTimes[MAX_RUNS_PER_WINDOW - 1] ?? -Infinity;
  return Math.max(0, newest + RUN_COOLDOWN_MS - now, oldestInFullWindow + RUN_WINDOW_MS - now);
}

/**
 * Runs the scenario's crash in a Daytona sandbox when that is allowed, and otherwise keeps the seeded result.
 * Commands, the clone URL, and the commit come only from `reproRequest`.
 */
async function reproduce(ctx: ActionCtx, runId: string, scenario: Scenario, seededOutput: string) {
  const finish = async (source: StepSource, detail: string) => {
    await ctx.runMutation(internal.playground.completeStep, {
      runId,
      step: "reproduced",
      source,
      detail,
      result: {},
    });
    await new Promise((resolve) => setTimeout(resolve, STEP_DELAY_MS));
  };

  const apiKey = process.env.DAYTONA_API_KEY?.trim();
  if (!apiKey) {
    await finish("seeded", describeSeededRepro("no_key", seededOutput));
    return;
  }

  const claim = await ctx.runMutation(internal.playground.claimDaytonaSlot, { runId });
  if (!claim.ok) {
    await finish("seeded", describeSeededRepro(claim.reason, seededOutput));
    return;
  }

  const request = reproRequest(scenario);
  try {
    const live = await runDaytonaRepro({
      apiKey,
      cloneUrl: request.cloneUrl,
      commitSha: request.commitSha,
      command: request.command,
      timeoutMs: REPRO_TIMEOUT_MS,
      apiUrl: process.env.DAYTONA_API_URL,
      onProgress: async (progress) => {
        await ctx.runMutation(internal.playground.setProgress, { runId, progress });
      },
    });
    const output = cleanReproOutput(live.output);
    const crashed = crashedAsExpected(live.output);
    const detail = describeLiveRepro({ commitSha: request.commitSha, durationMs: live.durationMs, crashed, output });
    if (crashed) {
      await ctx.runMutation(internal.incidents.recordSandboxRepro, { scenario, runId, detail });
    }
    await finish("live", detail);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const reason: ReproFallbackReason = error instanceof DaytonaTimeoutError ? "timeout" : "error";
    console.warn(redactSecret(`Playground Daytona reproduce failed: ${message}`, apiKey));
    await finish("seeded", describeSeededRepro(reason, seededOutput));
  } finally {
    await ctx.runMutation(internal.playground.releaseDaytonaSlot, { runId });
  }
}

/** Uses Gemini and Supermemory when their keys are set, and the seeded diagnosis and pattern otherwise. */
async function analyze(ctx: ActionCtx, incident: Doc<"incidents">): Promise<RunResult> {
  const patterns: Doc<"crashPatterns">[] = await ctx.runQuery(api.patterns.list, {});
  const seeded = patterns.find((pattern) => pattern.scenarios.includes(incident.scenario));
  const { errorType, errorMessage, frameFile, frameLine, frameCode, culpritPrompt } = incident;

  const [summary, recalled] = await Promise.all([
    summarizeRootCause(process.env.GEMINI_API_KEY, {
      errorType,
      errorMessage,
      frameFile,
      frameLine,
      frameCode,
      culpritPrompt,
    }),
    recallPattern(
      process.env.SUPERMEMORY_API_KEY,
      `${errorType}: ${errorMessage} at ${frameCode}`,
      patterns.map((pattern) => pattern.key),
    ),
  ]);
  if (seeded) {
    await storePattern(process.env.SUPERMEMORY_API_KEY, seeded);
  }

  const match = patterns.find((pattern) => pattern.key === recalled?.key);
  const result: RunResult = {
    diagnosis: summary ? { text: summary, source: "gemini" } : { text: incident.diagnosis, source: "seeded" },
  };
  if (match && recalled) {
    result.pattern = { key: match.key, title: match.title, text: recalled.text, source: "supermemory" };
  } else if (seeded) {
    result.pattern = { key: seeded.key, title: seeded.title, text: seeded.description, source: "seeded" };
  }
  return result;
}

function describeMissingEvent(lookup: Exclude<SentryLookup, { status: "found" }>, runId: string): string {
  const expected = `With SENTRY_DSN set, the demo target reports this crash with fingerprint ["demo", "${runId}"].`;
  switch (lookup.status) {
    case "no_token":
      return `Simulated: no Sentry token on the server. Not checked in Sentry. ${expected}`;
    case "not_found":
      return `Simulated: Sentry didn't show this run's event yet. ${expected}`;
    case "api_error": {
      const problem = lookup.httpStatus ? `returned HTTP ${lookup.httpStatus}` : "could not be read";
      return `Simulated: the Sentry API ${problem}. Not confirmed in Sentry. ${expected}`;
    }
  }
}

function describeOutcome(outcome: CrashOutcome): string {
  if (outcome.mode === "live") {
    return `The demo target crashed with HTTP ${outcome.httpStatus}.`;
  }
  switch (outcome.fallbackReason) {
    case "not_configured":
      return "Simulated: DEMO_TARGET_URL is not set.";
    case "invalid_url":
      return "Simulated: DEMO_TARGET_URL is not a valid http(s) URL.";
    case "unreachable":
      return "Simulated: the demo target could not be reached.";
    case "unexpected_status":
      return `Simulated: the demo target returned HTTP ${outcome.httpStatus} instead of crashing.`;
  }
}
