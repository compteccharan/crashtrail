import type { WithoutSystemFields } from "convex/server";
import type { Doc } from "../../convex/_generated/dataModel";
import { STEPS, type Step } from "../../convex/lib/steps";

export type Run = WithoutSystemFields<Doc<"crashRuns">>;
export type RunUpdate = Run["updates"][number];
export type StepState = "pending" | "active" | "done" | "failed";

export const STEP_LABELS: Record<Step, string> = {
  triggered: "Crash triggered",
  sentry_caught: "Sentry caught it",
  blamed: "Line blamed",
  checkpoint_found: "Checkpoint found",
  reproduced: "Reproduced",
  fix_ready: "Fix ready",
};

export type RunStep = { step: Step; state: StepState; update?: RunUpdate };

/** The state of all six steps, including the ones that have not started. */
export function runSteps(run: Run | undefined): RunStep[] {
  return STEPS.map((step) => {
    const update = run?.updates.find((entry) => entry.step === step);
    if (update) {
      return { step, state: "done", update };
    }
    if (run?.currentStep === step && run.status !== "completed") {
      return { step, state: run.status === "failed" ? "failed" : "active" };
    }
    return { step, state: "pending" };
  });
}

/**
 * Whether the crash itself was live. A run starts as "live" when a demo target is configured,
 * but only the first step proves it, so until then it is an attempt.
 */
export function runMode(run: Run): "live" | "attempting" | "simulated" {
  if (run.mode === "simulated") {
    return "simulated";
  }
  return run.updates.length > 0 ? "live" : "attempting";
}
