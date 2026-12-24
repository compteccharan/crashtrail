import { convexTest } from "convex-test";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { api, internal } from "../convex/_generated/api";
import { SEED_INCIDENTS } from "../convex/lib/seedData";
import { describeSeededRepro, MAX_DAYTONA_RUNS_PER_DAY, utcDay } from "../convex/lib/repro";
import { fingerprintHash } from "../convex/lib/sentry";
import { STEPS } from "../convex/lib/steps";
import schema from "../convex/schema";
import { CRASH_OUTPUT, execResponse, fakeDaytona, sandboxResponse } from "./fake-daytona";

const SEEDED_VIP_OUTPUT = SEED_INCIDENTS.find((entry) => entry.scenario === "vip-coupon")!.reproOutput;
const modules = import.meta.glob("../convex/**/*.ts");
const setup = () => convexTest(schema, modules);

beforeEach(() => {
  vi.stubEnv("DEMO_TARGET_URL", "");
  vi.stubEnv("SUPERMEMORY_API_KEY", "");
  vi.stubEnv("GEMINI_API_KEY", "");
  vi.stubEnv("SENTRY_AUTH_TOKEN", "");
  vi.stubEnv("SENTRY_ORG", "");
  vi.stubEnv("SENTRY_PROJECT", "");
  vi.stubEnv("DAYTONA_API_KEY", "");
  vi.stubEnv("DAYTONA_API_URL", "");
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

test("incidents carry the full ordered timeline, and both crashes link real Sentry issues", async () => {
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
  expect(byScenario["guest-invoice"]).toMatchObject({
    sentryIssueId: "CRASHTRAIL-DEMO-15",
    sentryEventId: "d63ed06f46b041c5bc8eff1c86fa6390",
  });
  for (const incident of incidents) {
    expect(incident.sandboxRepro?.output).toContain("Reproduced in a Daytona sandbox");
    expect(incident.sandboxRepro?.runId).toMatch(new RegExp("^" + incident.scenario + "-"));
    // Fallback runs quote reproOutput, so it must not claim a sandbox.
    expect(incident.reproOutput).not.toContain("Daytona");
    expect(incident.timeline.find((entry) => entry.step === "reproduced")?.note).toBe("Reproduced in a Daytona sandbox");
  }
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

const SENTRY_TOKEN = "sntryu_secret";

/** A demo target that crashes, and a Sentry whose API answers with `sentry`. Returns the Sentry requests. */
function stubLiveCrash(sentry: (path: string, runId: string) => Response) {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.stubEnv("DEMO_TARGET_URL", "https://demo.test");
  const sentryUrls: string[] = [];
  let runId = "";
  vi.stubGlobal("fetch", async (input: string | URL, init?: RequestInit) => {
    const url = new URL(input);
    if (url.hostname === "demo.test") {
      runId = JSON.parse(String(init?.body)).runId;
      return new Response("{}", { status: 500 });
    }
    sentryUrls.push(url.href);
    return sentry(url.pathname, runId);
  });
  return sentryUrls;
}

const sentryStep = (run: Awaited<ReturnType<typeof trigger>>["run"]) =>
  run.updates.find(({ step }) => step === "sentry_caught")!;

test("a live crash found in Sentry makes that step live, with the real details", async () => {
  vi.stubEnv("SENTRY_AUTH_TOKEN", SENTRY_TOKEN);
  const sentryUrls = stubLiveCrash((path, runId) =>
    path.endsWith("/events/latest/")
      ? Response.json({
          eventID: "abc123",
          fingerprints: [fingerprintHash(["demo", runId])],
          metadata: { type: "TypeError", value: "boom" },
        })
      : Response.json([
          { id: "7", shortId: "CRASHTRAIL-DEMO-7", permalink: "https://charancodes.sentry.io/issues/7/" },
        ]),
  );
  const { run } = await trigger(setup(), "vip-coupon");
  expect(sentryUrls.map((url) => new URL(url).pathname)).toEqual([
    "/api/0/projects/charancodes/crashtrail-demo/issues/",
    "/api/0/organizations/charancodes/issues/7/events/latest/",
  ]);
  expect(sentryStep(run)).toMatchObject({
    source: "live",
    detail: "Sentry recorded this run's crash as CRASHTRAIL-DEMO-7. TypeError: boom",
  });
  expect(run).toMatchObject({
    status: "completed",
    sentryIssueId: "CRASHTRAIL-DEMO-7",
    sentryEventId: "abc123",
    sentryIssueUrl: "https://charancodes.sentry.io/issues/7/",
  });
  expect(JSON.stringify(run)).not.toContain(SENTRY_TOKEN);
});

test.each([
  ["there is no token", "", () => Response.json([]), "Simulated: no Sentry token on the server."],
  ["Sentry never shows the event", SENTRY_TOKEN, () => Response.json([]), "Simulated: Sentry didn't show this run's event yet."],
  [
    "the Sentry API fails",
    SENTRY_TOKEN,
    () => new Response(SENTRY_TOKEN, { status: 401 }),
    "Simulated: the Sentry API returned HTTP 401.",
  ],
])("a live crash keeps a simulated Sentry step when %s", async (_, token, sentry, reason) => {
  vi.stubEnv("SENTRY_AUTH_TOKEN", token);
  const sentryUrls = stubLiveCrash(sentry);
  const { run } = await trigger(setup(), "vip-coupon");
  expect(run).toMatchObject({ mode: "live", status: "completed" });
  expect(sentryStep(run).source).toBe("simulated");
  expect(sentryStep(run).detail).toContain(reason);
  expect(sentryStep(run).detail).toContain(`["demo", "${run.runId}"]`);
  expect(run).not.toHaveProperty("sentryIssueId");
  expect(run).not.toHaveProperty("sentryEventId");
  expect(sentryUrls.length > 0).toBe(token !== "");
  expect(JSON.stringify(run)).not.toContain(SENTRY_TOKEN);
});

test("a simulated crash never asks Sentry", async () => {
  vi.stubEnv("SENTRY_AUTH_TOKEN", SENTRY_TOKEN);
  const fetchFn = vi.fn<typeof fetch>();
  vi.stubGlobal("fetch", fetchFn);
  const { run } = await trigger(setup(), "vip-coupon");
  expect(sentryStep(run)).toMatchObject({
    source: "simulated",
    detail: "Simulated: the crash wasn't live, so Sentry wasn't checked.",
  });
  expect(fetchFn).not.toHaveBeenCalled();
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

const DAYTONA_KEY = "dtn_playground-secret";

function stubDaytona(exec?: (command: string) => Response) {
  const daytona = fakeDaytona({
    exec: ({ command }) =>
      exec?.(command) ?? (command.includes("git clone") ? execResponse(0) : execResponse(0, CRASH_OUTPUT)),
  });
  vi.stubGlobal("fetch", daytona.fetch);
  return daytona;
}

const reproducedStep = (run: Awaited<ReturnType<typeof trigger>>["run"]) =>
  run.updates.find(({ step }) => step === "reproduced")!;

test("a Daytona sandbox run labels reproduce live from the crash output, not the exit code", async () => {
  const t = setup();
  await t.mutation(internal.seed.seed, {});
  vi.stubEnv("DAYTONA_API_KEY", DAYTONA_KEY);
  const daytona = stubDaytona();
  const { run } = await trigger(t, "vip-coupon");
  expect(reproducedStep(run).source).toBe("live");
  expect(reproducedStep(run).detail).toContain("Reproduced in a Daytona sandbox at 8e8a785");
  expect(reproducedStep(run).detail).toContain("Crashed as expected");
  expect(run.updates.filter((update) => update.source === "live").map((update) => update.step)).toEqual(["reproduced"]);
  expect(run.updates.find((update) => update.step === "blamed")?.source).toBe("seeded");
  expect(run.updates.find((update) => update.step === "checkpoint_found")?.source).toBe("seeded");
  expect(run.updates.find((update) => update.step === "fix_ready")?.source).toBe("seeded");
  expect(daytona.execs[0]?.command).toContain("8e8a7852e2fbb2fc11d3335c98571573b1da9902");
  expect(daytona.execs[1]?.command).toContain("scripts/repro-coupon.mjs");
  expect(daytona.execs[1]?.command).not.toContain(run.runId);
  expect(daytona.sandboxDeletes()).toBe(1);
  expect(JSON.stringify(run)).not.toContain(DAYTONA_KEY);
  expect(run).not.toHaveProperty("progress");
});

test("a non-zero repro exit with crash markers is still live and reproduced", async () => {
  const t = setup();
  await t.mutation(internal.seed.seed, {});
  vi.stubEnv("DAYTONA_API_KEY", DAYTONA_KEY);
  stubDaytona((command) => (command.includes("git clone") ? execResponse(0) : execResponse(1, CRASH_OUTPUT)));
  const { run } = await trigger(t, "vip-coupon");
  expect(reproducedStep(run).source).toBe("live");
  expect(reproducedStep(run).detail).toContain("Reproduced in a Daytona sandbox");
});

test("a completed repro that did not crash stays live", async () => {
  const t = setup();
  await t.mutation(internal.seed.seed, {});
  vi.stubEnv("DAYTONA_API_KEY", DAYTONA_KEY);
  stubDaytona((command) =>
    command.includes("git clone")
      ? execResponse(0)
      : execResponse(1, "POST http://localhost:4000/checkout/apply-coupon\n200 {}\nExpected a 500. Is the server running the latest build?"),
  );
  const { run } = await trigger(t, "vip-coupon");
  expect(reproducedStep(run).source).toBe("live");
  expect(reproducedStep(run).detail).toContain("did not crash as expected");
});

test("a failed install falls back to the seeded error result", async () => {
  const t = setup();
  await t.mutation(internal.seed.seed, {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.stubEnv("DAYTONA_API_KEY", DAYTONA_KEY);
  stubDaytona((command) =>
    command.includes("git clone") ? execResponse(0) : execResponse(1, "npm error network registry timeout"),
  );
  const { run } = await trigger(t, "vip-coupon");
  expect(run.status).toBe("completed");
  expect(reproducedStep(run).source).toBe("seeded");
  expect(reproducedStep(run).detail).toBe(
    describeSeededRepro("error", SEED_INCIDENTS.find((incident) => incident.scenario === "vip-coupon")!.reproOutput),
  );
});

test("guest-invoice also reproduces live when the sandbox output shows the crash", async () => {
  const t = setup();
  await t.mutation(internal.seed.seed, {});
  vi.stubEnv("DAYTONA_API_KEY", DAYTONA_KEY);
  const daytona = stubDaytona((command) =>
    command.includes("git clone")
      ? execResponse(0)
      : execResponse(
          0,
          'POST http://localhost:4000/invoices/format-customer\n500 {"error":"Internal server error"}\nCrashed as expected.',
        ),
  );
  const { run } = await trigger(t, "guest-invoice");
  expect(reproducedStep(run)).toMatchObject({ source: "live" });
  expect(reproducedStep(run).detail).toContain("eb3eaed");
  expect(daytona.execs[0]?.command).toContain("eb3eaed1933a21af37099ca016496151b0a40bb0");
  expect(daytona.execs[1]?.command).toContain("scripts/repro-invoice.mjs");
});

test.each([
  ["there is no key", async () => {}, "no_key"],
  [
    "the sandbox fails",
    async () => {
      vi.stubEnv("DAYTONA_API_KEY", DAYTONA_KEY);
      stubDaytona(() => execResponse(1, `clone failed ${DAYTONA_KEY}`));
    },
    "error",
  ],
  [
    "the sandbox times out",
    async () => {
      vi.stubEnv("DAYTONA_API_KEY", DAYTONA_KEY);
      stubDaytona((command) =>
        command.includes("git clone") ? execResponse(0) : Response.json({ message: "timeout" }, { status: 504 }),
      );
    },
    "timeout",
  ],
] as const)("reproduce stays seeded and the run still finishes when %s", async (_name, arrange, reason) => {
  const t = setup();
  await t.mutation(internal.seed.seed, {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  await arrange();
  const { run } = await trigger(t, "vip-coupon");
  expect(run.status).toBe("completed");
  expect(reproducedStep(run).source).toBe("seeded");
  expect(reproducedStep(run).detail).toBe(
    describeSeededRepro(reason, SEED_INCIDENTS.find((incident) => incident.scenario === "vip-coupon")!.reproOutput),
  );
  expect(JSON.stringify(run)).not.toContain(DAYTONA_KEY);
});

test("the daily Daytona cap falls back to the seeded reproduce result", async () => {
  const t = setup();
  await t.mutation(internal.seed.seed, {});
  vi.stubEnv("DAYTONA_API_KEY", DAYTONA_KEY);
  const fetchFn = vi.fn<typeof fetch>();
  vi.stubGlobal("fetch", fetchFn);
  await t.run((ctx) =>
    ctx.db.insert("daytonaQuota", { key: "global", day: utcDay(), used: MAX_DAYTONA_RUNS_PER_DAY }),
  );
  const { run } = await trigger(t, "vip-coupon");
  expect(reproducedStep(run).source).toBe("seeded");
  expect(reproducedStep(run).detail).toContain("the daily Daytona sandbox limit was reached");
  expect(fetchFn).not.toHaveBeenCalled();
  expect(run.status).toBe("completed");
});

test("a second sandbox is refused while one is already running", async () => {
  const t = setup();
  await t.mutation(internal.seed.seed, {});
  vi.stubEnv("DAYTONA_API_KEY", DAYTONA_KEY);
  const fetchFn = vi.fn<typeof fetch>();
  vi.stubGlobal("fetch", fetchFn);
  await t.run((ctx) =>
    ctx.db.insert("daytonaQuota", {
      key: "global",
      day: utcDay(),
      used: 1,
      busyUntil: Date.now() + 60_000,
      busyRunId: "other-run",
    }),
  );
  const { run } = await trigger(t, "guest-invoice");
  expect(reproducedStep(run).source).toBe("seeded");
  expect(reproducedStep(run).detail).toContain("another Daytona sandbox is already running");
  expect(fetchFn).not.toHaveBeenCalled();
});

test("a hard timeout deletes the sandbox before the Daytona slot is released", async () => {
  const t = setup();
  await t.mutation(internal.seed.seed, {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.stubEnv("DAYTONA_API_KEY", DAYTONA_KEY);
  vi.useFakeTimers();

  let deleted = false;
  let releasedBeforeDelete = false;
  const daytona = fakeDaytona({
    exec: ({ command }) => (command.includes("git clone") ? execResponse(0) : execResponse(0, CRASH_OUTPUT)),
    remove: () => {
      deleted = true;
      return sandboxResponse({ state: "destroying" });
    },
  });
  vi.stubGlobal("fetch", (input: string | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith("/process/execute")) {
      const body = JSON.parse(String(init?.body)) as { command?: string };
      if (!body.command?.includes("git clone")) {
        return new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => reject(init.signal?.reason ?? new Error("aborted")));
        });
      }
    }
    if (url.includes("/sandbox/") && init?.method === "DELETE") {
      return t.run(async (ctx) => {
        const quota = await ctx.db
          .query("daytonaQuota")
          .withIndex("by_key", (q) => q.eq("key", "global"))
          .unique();
        if (!quota?.busyRunId) {
          releasedBeforeDelete = true;
        }
        deleted = true;
        return sandboxResponse({ state: "destroying" });
      });
    }
    return daytona.fetch(input, init);
  });

  const { runId } = await t.action(api.playground.triggerLiveCrash, { scenario: "vip-coupon" });
  if (runId === null) {
    throw new Error("The run was throttled");
  }
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  const run = (await t.query(api.playground.getRun, { runId }))!;
  expect(run.status).toBe("completed");
  expect(reproducedStep(run).source).toBe("seeded");
  expect(reproducedStep(run).detail).toContain("the Daytona sandbox timed out");
  expect(deleted).toBe(true);
  expect(releasedBeforeDelete).toBe(false);
  const quota = await t.run((ctx) =>
    ctx.db
      .query("daytonaQuota")
      .withIndex("by_key", (q) => q.eq("key", "global"))
      .unique(),
  );
  expect(quota?.busyRunId).toBeUndefined();
});

test("a failed sandbox is deleted and does not leak the Daytona key", async () => {
  const t = setup();
  await t.mutation(internal.seed.seed, {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.stubEnv("DAYTONA_API_KEY", DAYTONA_KEY);
  const daytona = stubDaytona(() => {
    throw new Error(`network down ${DAYTONA_KEY}`);
  });
  const { run } = await trigger(t, "vip-coupon");
  expect(reproducedStep(run).source).toBe("seeded");
  expect(daytona.deletes()).toBeGreaterThan(0);
  expect(JSON.stringify(run)).not.toContain(DAYTONA_KEY);
  expect(JSON.stringify(vi.mocked(console.warn).mock.calls)).not.toContain(DAYTONA_KEY);
});

test("a Sentry event that shows up late turns step 2 live in the background, with the real issue", async () => {
  vi.stubEnv("SENTRY_AUTH_TOKEN", SENTRY_TOKEN);
  let firstAskedAt: number | undefined;
  stubLiveCrash((path, runId) => {
    firstAskedAt ??= Date.now();
    // Sentry lists the new issue only 14 seconds after the first lookup.
    if (Date.now() - firstAskedAt < 14_000) {
      return Response.json([]);
    }
    return path.endsWith("/events/latest/")
      ? Response.json({
          eventID: "late123",
          fingerprints: [fingerprintHash(["demo", runId])],
          metadata: { type: "TypeError", value: "boom" },
        })
      : Response.json([{ id: "9", shortId: "CRASHTRAIL-DEMO-9", permalink: "https://charancodes.sentry.io/issues/9/" }]);
  });
  const t = setup();
  const { run } = await trigger(t, "vip-coupon");
  expect(run.status).toBe("completed");
  expect(sentryStep(run)).toMatchObject({
    source: "live",
    detail: "Sentry recorded this run's crash as CRASHTRAIL-DEMO-9. TypeError: boom",
  });
  expect(run).toMatchObject({
    sentryIssueId: "CRASHTRAIL-DEMO-9",
    sentryEventId: "late123",
    sentryIssueUrl: "https://charancodes.sentry.io/issues/9/",
  });
});

test("step 2 says it is still checking while it waits, and never turns live for another run's event", async () => {
  vi.stubEnv("SENTRY_AUTH_TOKEN", SENTRY_TOKEN);
  stubLiveCrash((path) =>
    path.endsWith("/events/latest/")
      ? Response.json({ eventID: "other", fingerprints: [fingerprintHash(["demo", "vip-coupon-someone-else"])] })
      : Response.json([{ id: "8", shortId: "CRASHTRAIL-DEMO-8", firstSeen: new Date().toISOString() }]),
  );
  const t = setup();
  vi.useFakeTimers();
  const { runId } = await t.action(api.playground.triggerLiveCrash, { scenario: "vip-coupon" });
  // Past the first lookup, before the background checks give up.
  await vi.advanceTimersByTimeAsync(14_000);
  const waiting = (await t.query(api.playground.getRun, { runId: runId! }))!;
  expect(sentryStep(waiting).source).toBe("simulated");
  expect(sentryStep(waiting).detail).toContain("Still checking Sentry");

  await t.finishAllScheduledFunctions(vi.runAllTimers);
  const run = (await t.query(api.playground.getRun, { runId: runId! }))!;
  expect(run.status).toBe("completed");
  expect(sentryStep(run).source).toBe("simulated");
  expect(sentryStep(run).detail).toContain("Simulated: Sentry didn't show this run's event yet.");
  expect(run).not.toHaveProperty("sentryIssueId");
});

test("a successful sandbox repro is recorded on the incident, and a failed one is not", async () => {
  const t = setup();
  await t.mutation(internal.seed.seed, {});
  vi.stubEnv("DAYTONA_API_KEY", DAYTONA_KEY);
  stubDaytona();
  const { run } = await trigger(t, "vip-coupon");
  const incident = async () =>
    (await t.query(api.incidents.list, {})).find((entry) => entry.scenario === "vip-coupon")!;
  let vip = await incident();
  expect(vip.sandboxRepro).toEqual({ output: reproducedStep(run).detail, runId: run.runId });
  expect(vip.reproOutput).toBe(SEEDED_VIP_OUTPUT);
  expect(vip.timeline.find((entry) => entry.step === "reproduced")?.note).toBe("Reproduced in a Daytona sandbox");

  await t.mutation(internal.seed.seed, {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  stubDaytona((command) =>
    command.includes("git clone") ? execResponse(0) : execResponse(1, "npm error network registry timeout"),
  );
  await trigger(t, "vip-coupon");
  vip = await incident();
  // Reseeding restores the recorded sandbox run, and the failed run leaves it alone.
  expect(vip.sandboxRepro).toEqual(SEED_INCIDENTS.find((entry) => entry.scenario === "vip-coupon")!.sandboxRepro);
});
