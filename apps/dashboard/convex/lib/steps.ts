import { v, type Infer } from "convex/values";

/** The pipeline steps, in order. */
export const STEPS = ["triggered", "sentry_caught", "blamed", "checkpoint_found", "reproduced", "fix_ready"] as const;

export const stepValidator = v.union(
  v.literal("triggered"),
  v.literal("sentry_caught"),
  v.literal("blamed"),
  v.literal("checkpoint_found"),
  v.literal("reproduced"),
  v.literal("fix_ready"),
);

export type Step = Infer<typeof stepValidator>;

/** The step after `step`, or `null` after the last one. */
export function nextStep(step: Step): Step | null {
  return STEPS[STEPS.indexOf(step) + 1] ?? null;
}
