import type { Scenario } from "../../convex/lib/scenarios";
import { SEED_INCIDENTS, SEED_PATTERNS } from "../../convex/lib/seedData";
import { nextStep, STEPS, type Step } from "../../convex/lib/steps";
import type { Run, RunUpdate } from "./run";

export const LOCAL_STEP_DELAY_MS = 900; // Same pace as convex/playground.ts.

/**
 * Plays a simulated run in the browser, for when Convex is not connected. It mirrors the simulated
 * path of `runPipeline` in convex/playground.ts, and tests/localRun.test.ts keeps the two in step.
 * Returns a function that stops it.
 */
export function startLocalRun(scenario: Scenario, onChange: (run: Run) => void): () => void {
  const incident = SEED_INCIDENTS.find((entry) => entry.scenario === scenario)!;
  const pattern = SEED_PATTERNS.find((entry) => entry.scenarios.includes(scenario))!;

  const results: Record<Step, Omit<RunUpdate, "step" | "at"> & { result?: Partial<Run> }> = {
    triggered: {
      source: "simulated",
      detail: "Simulated in this browser. No request was sent to the demo target.",
    },
    sentry_caught: { source: "simulated", detail: "Simulated: the crash wasn't live, so Sentry wasn't checked." },
    blamed: {
      source: "seeded",
      detail: `${incident.frameFile}:${incident.frameLine} was last changed in ${incident.blamedCommitSha.slice(0, 7)}.`,
      result: { blamedCommitSha: incident.blamedCommitSha, blamedCommitMessage: incident.blamedCommitMessage },
    },
    checkpoint_found: {
      source: "seeded",
      detail: `Entire checkpoint ${incident.checkpointId}.`,
      result: { checkpointId: incident.checkpointId, trailUrl: incident.trailUrl },
    },
    reproduced: {
      source: "seeded",
      detail: `Seeded: this run is simulated in this browser, so no sandbox was used. ${incident.reproOutput}`,
    },
    fix_ready: {
      source: "seeded",
      detail: incident.fixProposal.summary,
      result: {
        diagnosis: { text: incident.diagnosis, source: "seeded" },
        pattern: { key: pattern.key, title: pattern.title, text: pattern.description, source: "seeded" },
      },
    },
  };

  let run: Run = {
    runId: `local-${scenario}-${randomId()}`,
    scenario,
    mode: "simulated",
    status: "running",
    currentStep: STEPS[0],
    updates: [],
  };
  onChange(run);

  const timer = setInterval(() => {
    const step = run.currentStep;
    const next = nextStep(step);
    const { result, source, detail } = results[step];
    run = {
      ...run,
      ...result,
      currentStep: next ?? step,
      status: next ? "running" : "completed",
      updates: [...run.updates, { step, at: Date.now(), source, detail }],
    };
    if (!next) {
      clearInterval(timer);
    }
    onChange(run);
  }, LOCAL_STEP_DELAY_MS);

  return () => clearInterval(timer);
}

/** `crypto.randomUUID` is missing on plain http pages, such as a phone opening the dev server by IP. */
function randomId(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(8)), (byte) => byte.toString(16).padStart(2, "0")).join("");
}
