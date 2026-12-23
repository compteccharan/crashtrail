import { convexTest } from "convex-test";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { api, internal } from "../convex/_generated/api";
import { SEED_INCIDENTS } from "../convex/lib/seedData";
import { STEPS } from "../convex/lib/steps";
import schema from "../convex/schema";

const modules = import.meta.glob("../convex/**/*.ts");
const setup = () => convexTest(schema, modules);

beforeEach(() => {
  vi.stubEnv("DEMO_TARGET_URL", "");
  vi.stubEnv("SUPERMEMORY_API_KEY", "");
  vi.stubEnv("GEMINI_API_KEY", "");
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

/** Triggers a crash and runs its scheduled pipeline to the end. */
async function trigger(t: ReturnType<typeof setup>, scenario: "vip-coupon" | "guest-invoice") {
  vi.useFakeTimers();
  const { runId } = await t.action(api.playground.triggerLiveCrash, { scenario });
  if (runId === null) {
    throw new Error("The run was throttled");
  }
  const started = await t.query(api.playground.getRun, { runId });
  // Keeps firing timers while it waits. The pipeline can set its first one late, after a slow import.
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  return { started, run: (await t.query(api.playground.getRun, { runId }))! };
}

async function sha256(text: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

test("culprit prompts are the exact recorded prompts, and snippets quote them", async () => {
  expect(await Promise.all(SEED_INCIDENTS.map((incident) => sha256(incident.culpritPrompt)))).toEqual([
    "9e4afc5c87240650023b52365b9fa889c372e0d2d5ee0c0b4b146d3cbbc81544",
    "5274ad157d8ced926059710c4a822746ed187a88de2ec4b64fba0a773ca52ccd",
  ]);
  for (const incident of SEED_INCIDENTS) {
    expect(incident.culpritPrompt).toContain(incident.transcriptSnippet);
  }
});

test("seeding twice keeps one row per incident and pattern", async () => {
  const t = setup();
  await t.mutation(internal.seed.seed, {});
  const first = await t.query(api.incidents.list, {});
  await t.mutation(internal.seed.seed, {});
  expect(await t.query(api.incidents.list, {})).toEqual(first);
  expect(first).toHaveLength(2);
  expect(await t.query(api.patterns.list, {})).toHaveLength(1);
});

test("incidents carry the full ordered timeline, and only the coupon crash has Sentry ids", async () => {
  const t = setup();
  await t.mutation(internal.seed.seed, {});
  const incidents = await t.query(api.incidents.list, {});
  for (const incident of incidents) {
    expect(incident.timeline.map((entry) => entry.step)).toEqual([...STEPS]);
  }
  const byScenario = Object.fromEntries(incidents.map((incident) => [incident.scenario, incident]));
  expect(byScenario["vip-coupon"]).toMatchObject({
    sentryIssueId: "CRASHTRAIL-DEMO-1",
    sentryEventId: "7d87ff87513c4921909b6cb6b197b3c5",
  });
  expect(byScenario["guest-invoice"]).not.toHaveProperty("sentryIssueId");
  expect(byScenario["guest-invoice"]).not.toHaveProperty("sentryEventId");
});

test("without a demo target, a run is simulated through every step", async () => {
  const t = setup();
  await t.mutation(internal.seed.seed, {});
  const { started, run } = await trigger(t, "guest-invoice");
  expect(started).toMatchObject({ mode: "simulated", status: "running", currentStep: "triggered", updates: [] });
  expect(run).toMatchObject({
    mode: "simulated",
    fallbackReason: "not_configured",
    status: "completed",
    currentStep: "fix_ready",
    blamedCommitSha: "eb3eaed1933a21af37099ca016496151b0a40bb0",
    checkpointId: "01MAGGBYB36CWJ5973Z3050C4P",
    diagnosis: { source: "seeded" },
    pattern: { source: "seeded" },
  });
  expect(run.updates.map((update) => update.step)).toEqual([...STEPS]);
  expect(run.updates.some((update) => update.source === "live")).toBe(false);
  expect((await t.query(api.patterns.list, {}))[0]!.timesSeen).toBe(2);
});

test("a live crash records the status, counts the pattern, and survives reseeding", async () => {
  const t = setup();
  await t.mutation(internal.seed.seed, {});
  vi.stubEnv("DEMO_TARGET_URL", "https://demo.test");
  const fetchFn = vi.fn<typeof fetch>(async () => new Response("{}", { status: 500 }));
  vi.stubGlobal("fetch", fetchFn);
  const { run } = await trigger(t, "vip-coupon");
  expect(run).toMatchObject({ mode: "live", httpStatus: 500, status: "completed" });
  expect(run.updates.filter((update) => update.source === "live").map((update) => update.step)).toEqual(["triggered"]);
  expect(JSON.parse(String(fetchFn.mock.calls[0]![1]?.body)).runId).toBe(run.runId);

  await t.mutation(internal.seed.seed, {});
  expect((await t.query(api.patterns.list, {}))[0]!.timesSeen).toBe(3);
});

test("an unreachable demo target and failing AI services still finish the run", async () => {
  const t = setup();
  await t.mutation(internal.seed.seed, {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.stubEnv("DEMO_TARGET_URL", "https://demo.test");
  vi.stubEnv("SUPERMEMORY_API_KEY", "test");
  vi.stubEnv("GEMINI_API_KEY", "test");
  vi.stubGlobal("fetch", async () => {
    throw new TypeError("fetch failed");
  });
  const { started, run } = await trigger(t, "vip-coupon");
  expect(started!.mode).toBe("live");
  expect(run).toMatchObject({
    mode: "simulated",
    fallbackReason: "unreachable",
    status: "completed",
    diagnosis: { source: "seeded" },
    pattern: { source: "seeded" },
  });
});

test("a run finishes without seeded incidents and invents nothing", async () => {
  const { run } = await trigger(setup(), "vip-coupon");
  expect(run.status).toBe("completed");
  expect(run).not.toHaveProperty("blamedCommitSha");
  expect(run).not.toHaveProperty("checkpointId");
});

test("a second run within 3 seconds is throttled, whatever the scenario", async () => {
  vi.useFakeTimers();
  const t = setup();
  const first = await t.action(api.playground.triggerLiveCrash, { scenario: "vip-coupon" });
  expect(first.runId).toEqual(expect.any(String));

  vi.setSystemTime(Date.now() + 1000);
  const second = await t.action(api.playground.triggerLiveCrash, { scenario: "guest-invoice" });
  expect(second.runId).toBeNull();
  const { retryAfterMs } = second as { retryAfterMs: number };
  expect(retryAfterMs).toBeGreaterThan(1900);
  expect(retryAfterMs).toBeLessThanOrEqual(2001);
  expect(await t.query(api.playground.listRuns, {})).toHaveLength(1);
  expect(await t.run((ctx) => ctx.db.system.query("_scheduled_functions").collect())).toHaveLength(1);

  vi.setSystemTime(Date.now() + 2100);
  const third = await t.action(api.playground.triggerLiveCrash, { scenario: "guest-invoice" });
  expect(third.runId).toEqual(expect.any(String));
  await t.finishAllScheduledFunctions(vi.runAllTimers);
});

test("at most 10 runs start per minute", async () => {
  vi.useFakeTimers();
  const t = setup();
  const start = Date.now();
  const triggerAt = async (ms: number) => {
    vi.setSystemTime(start + ms);
    return await t.action(api.playground.triggerLiveCrash, { scenario: "vip-coupon" });
  };
  for (let run = 0; run < 10; run++) {
    expect((await triggerAt(run * 4000)).runId).not.toBeNull();
  }
  expect((await triggerAt(45_000)).runId).toBeNull();
  expect((await triggerAt(61_000)).runId).not.toBeNull(); // The first run is over a minute old.
  await t.finishAllScheduledFunctions(vi.runAllTimers);
});

test("a step that is not current is ignored", async () => {
  const t = setup();
  await t.run((ctx) =>
    ctx.db.insert("crashRuns", {
      runId: "r",
      scenario: "vip-coupon",
      mode: "simulated",
      status: "running",
      currentStep: "triggered",
      updates: [],
    }),
  );
  await t.mutation(internal.playground.completeStep, {
    runId: "r",
    step: "blamed",
    source: "simulated",
    detail: "early",
    result: {},
  });
  expect(await t.query(api.playground.getRun, { runId: "r" })).toMatchObject({ currentStep: "triggered", updates: [] });
});
