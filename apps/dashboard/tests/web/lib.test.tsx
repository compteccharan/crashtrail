import { expect, test, vi } from "vitest";
import { SEED_INCIDENTS } from "../../convex/lib/seedData";
import { createConvexClient } from "../../src/lib/convexClient";
import { parseDiff } from "../../src/lib/diff";
import { splitPrompt, trailLabel } from "../../src/lib/incident";
import { parseRoute } from "../../src/lib/router";
import { runMode, runSteps, type Run } from "../../src/lib/run";

const RUN: Run = {
  runId: "r",
  scenario: "vip-coupon",
  mode: "live",
  status: "running",
  currentStep: "triggered",
  updates: [],
};

test("routes parse, and unknown ones land on incidents", () => {
  expect(parseRoute("")).toEqual({ page: "incidents" });
  expect(parseRoute("#/incidents/vip-coupon")).toEqual({ page: "incident", scenario: "vip-coupon" });
  expect(parseRoute("#/playground")).toEqual({ page: "playground" });
  expect(parseRoute("#/plugin")).toEqual({ page: "plugin" });
  expect(parseRoute("#/nope")).toEqual({ page: "incidents" });
});

test("diff lines get the right kind and number", () => {
  const lines = parseDiff("--- a/x\n+++ b/x\n@@ -5,3 +5,3 @@\n keep\n-old\n+new\n last\n");
  expect(lines).toEqual([
    { kind: "meta", text: "--- a/x" },
    { kind: "meta", text: "+++ b/x" },
    { kind: "hunk", text: "@@ -5,3 +5,3 @@" },
    { kind: "context", text: "keep", oldLine: 5, newLine: 5 },
    { kind: "remove", text: "old", oldLine: 6 },
    { kind: "add", text: "new", newLine: 6 },
    { kind: "context", text: "last", oldLine: 7, newLine: 7 },
  ]);
});

test("the crashing line has the same number in the seeded guest diff", () => {
  const incident = SEED_INCIDENTS.find(({ scenario }) => scenario === "guest-invoice")!;
  const removed = parseDiff(incident.fixProposal.diff).find(({ kind }) => kind === "remove")!;
  expect(removed.oldLine).toBe(incident.frameLine);
  expect(removed.text.trim()).toBe(incident.frameCode);
});

test("splitPrompt highlights the snippet and never loses text", () => {
  expect(splitPrompt("a b c", "b")).toEqual({ before: "a ", match: "b", after: " c" });
  expect(splitPrompt("a b c", "z")).toEqual({ before: "a b c", match: "", after: "" });
  expect(splitPrompt("a b c", "")).toEqual({ before: "a b c", match: "", after: "" });
});

test("trailLabel reads the number from the URL", () => {
  expect(trailLabel(SEED_INCIDENTS[0]!.trailUrl)).toBe("Trail #31");
  expect(trailLabel("https://entire.com/")).toBe("Trail");
});

test("runSteps marks done, active, failed and pending steps", () => {
  const states = (run?: Run) => runSteps(run).map(({ state }) => state);
  const update = { step: "triggered", at: 1, source: "live", detail: "" } as const;
  expect(new Set(states())).toEqual(new Set(["pending"]));
  expect(states({ ...RUN, currentStep: "sentry_caught", updates: [update] }).slice(0, 3)).toEqual([
    "done",
    "active",
    "pending",
  ]);
  expect(states({ ...RUN, status: "failed", currentStep: "sentry_caught", updates: [update] })[1]).toBe("failed");
});

test("a run is not called live until its first step proves it", () => {
  expect(runMode(RUN)).toBe("attempting");
  expect(runMode({ ...RUN, updates: [{ step: "triggered", at: 1, source: "live", detail: "" }] })).toBe("live");
  expect(runMode({ ...RUN, mode: "simulated" })).toBe("simulated");
});

test("a missing or broken Convex URL never throws", () => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  expect(createConvexClient(undefined)).toEqual({ client: null, reason: "not_configured" });
  expect(createConvexClient("  ")).toEqual({ client: null, reason: "not_configured" });
  expect(createConvexClient("not a url")).toEqual({ client: null, reason: "invalid_url" });
});
