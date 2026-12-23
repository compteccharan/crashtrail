import { expect, test } from "vitest";
import { STEPS, nextStep } from "../convex/lib/steps";

test("steps run in the order the story is told", () => {
  expect(STEPS).toEqual(["triggered", "sentry_caught", "blamed", "checkpoint_found", "reproduced", "fix_ready"]);
});

test("nextStep walks every step once and then stops", () => {
  const walked = [];
  for (let step: ReturnType<typeof nextStep> = STEPS[0]; step; step = nextStep(step)) {
    walked.push(step);
  }
  expect(walked).toEqual([...STEPS]);
});
