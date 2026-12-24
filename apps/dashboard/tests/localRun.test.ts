import { convexTest } from "convex-test";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { api, internal } from "../convex/_generated/api";
import { STEPS } from "../convex/lib/steps";
import schema from "../convex/schema";
import { LOCAL_STEP_DELAY_MS, startLocalRun } from "../src/lib/localRun";
import type { Run } from "../src/lib/run";

const modules = import.meta.glob("../convex/**/*.ts");

beforeEach(() => {
  vi.stubEnv("DEMO_TARGET_URL", "");
  vi.stubEnv("SUPERMEMORY_API_KEY", "");
  vi.stubEnv("GEMINI_API_KEY", "");
  vi.stubEnv("SENTRY_AUTH_TOKEN", "");
  vi.stubEnv("DAYTONA_API_KEY", "");
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

test.each(["vip-coupon", "guest-invoice"] as const)(
  "a local %s run matches a simulated Convex run",
  async (scenario) => {
    const t = convexTest(schema, modules);
    await t.mutation(internal.seed.seed, {});
    const { runId } = await t.action(api.playground.triggerLiveCrash, { scenario });
    if (runId === null) {
      throw new Error("The run was throttled");
    }
    // Keeps firing timers while it waits. The pipeline can set its first one late, after a slow import.
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    const remote = (await t.query(api.playground.getRun, { runId }))!;

    let local!: Run;
    startLocalRun(scenario, (run) => (local = run));
    await vi.advanceTimersByTimeAsync(LOCAL_STEP_DELAY_MS * STEPS.length);

    const comparable = ({ updates, ...run }: Run) => ({
      status: run.status,
      mode: run.mode,
      currentStep: run.currentStep,
      blamedCommitSha: run.blamedCommitSha,
      blamedCommitMessage: run.blamedCommitMessage,
      checkpointId: run.checkpointId,
      trailUrl: run.trailUrl,
      diagnosis: run.diagnosis,
      pattern: run.pattern,
      sources: updates.map(({ step, source }) => [step, source]),
      // The first step and the reproduce step explain why this path is not a live sandbox.
      details: updates.filter(({ step }) => step !== "triggered" && step !== "reproduced").map(({ detail }) => detail),
    });
    expect(comparable(local)).toEqual(comparable(remote));
    expect(local.updates.find(({ step }) => step === "reproduced")?.detail).toContain(
      "simulated in this browser",
    );
    expect(local.updates.find(({ step }) => step === "reproduced")?.detail).not.toContain("on the server");
  },
);

test("a local run completes one step at a time and stops when asked", () => {
  const seen: Run[] = [];
  const stop = startLocalRun("vip-coupon", (run) => seen.push(run));
  expect(seen).toHaveLength(1);
  expect(seen[0]).toMatchObject({ status: "running", currentStep: "triggered", updates: [] });

  vi.advanceTimersByTime(LOCAL_STEP_DELAY_MS);
  expect(seen[1]!.updates.map(({ step }) => step)).toEqual(["triggered"]);
  expect(seen[1]!.currentStep).toBe("sentry_caught");

  stop();
  vi.advanceTimersByTime(60_000);
  expect(seen).toHaveLength(2);
});

test("every local run gets its own id", () => {
  const ids = Array.from({ length: 20 }, () => {
    let id = "";
    startLocalRun("vip-coupon", (run) => (id = run.runId))();
    return id;
  });
  expect(new Set(ids).size).toBe(20);
});
