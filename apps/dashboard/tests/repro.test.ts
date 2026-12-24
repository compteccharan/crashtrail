import { expect, test } from "vitest";
import {
  crashedAsExpected,
  cleanReproOutput,
  describeLiveRepro,
  describeSeededRepro,
  REPRO_CLONE_URL,
  REPRO_SCENARIOS,
  reproRequest,
  reproScriptRan,
} from "../convex/lib/repro";

test("a failed install does not continue on to the health wait or the repro script", async () => {
  const { spawnSync } = await import("node:child_process");
  const command = reproRequest("vip-coupon").command.replace("npm ci --include=dev", "false").replace("npm run build", "echo built");
  const result = spawnSync("/bin/sh", ["-c", command], { encoding: "utf8" });
  expect(result.status).not.toBe(0);
  expect(result.stdout + result.stderr).not.toContain("built");
  expect(result.stdout + result.stderr).not.toContain("POST ");
});

test("each scenario's command, repo, and commit come only from the fixed config", () => {
  expect(reproRequest("vip-coupon")).toEqual({
    cloneUrl: REPRO_CLONE_URL,
    commitSha: "8e8a7852e2fbb2fc11d3335c98571573b1da9902",
    command: expect.stringContaining("scripts/repro-coupon.mjs"),
  });
  expect(reproRequest("guest-invoice")).toEqual({
    cloneUrl: REPRO_CLONE_URL,
    commitSha: "eb3eaed1933a21af37099ca016496151b0a40bb0",
    command: expect.stringContaining("scripts/repro-invoice.mjs"),
  });
  expect(reproRequest("vip-coupon").command).toContain("apps/demo-target");
  expect(reproRequest("vip-coupon").command).not.toContain("repro-invoice");
  expect(reproRequest("guest-invoice").command).not.toContain("repro-coupon");
  expect(REPRO_SCENARIOS["vip-coupon"].commitSha).toBe("8e8a7852e2fbb2fc11d3335c98571573b1da9902");
  expect(REPRO_CLONE_URL).toBe("https://github.com/compteccharan/crashtrail.git");
});

test("reproduced is decided from the 500 output, even when the script exits 0", () => {
  const output = '500 {"error":"Internal server error"}\nCrashed as expected. Sentry fingerprint: ["demo", "x"]';
  expect(crashedAsExpected(output)).toBe(true);
  expect(crashedAsExpected("Expected a 500. Is the server running the latest build?")).toBe(false);
  expect(crashedAsExpected("exit 0")).toBe(false);
});

test("the repro script counts as having run only when it reached the server", () => {
  expect(reproScriptRan('POST http://localhost:4000/checkout\n500 {}\nCrashed as expected.')).toBe(true);
  expect(reproScriptRan("Expected a 500. Is the server running the latest build?")).toBe(true);
  expect(reproScriptRan("Request failed: ECONNREFUSED. Start the server with npm start.")).toBe(false);
  expect(reproScriptRan("npm error network registry timeout")).toBe(false);
});

test("cleaned output keeps the crash lines and drops secrets", () => {
  const secret = "dtn_super-secret";
  const cleaned = cleanReproOutput(
    `npm notice\nPOST http://localhost:4000/checkout/apply-coupon\n500 {"error":"Internal server error"}\nCrashed as expected. ${secret}\n`,
    [secret],
  );
  expect(cleaned).toContain("500");
  expect(cleaned).toContain("Crashed as expected");
  expect(cleaned).not.toContain(secret);
});

test("live and seeded descriptions say what happened", () => {
  expect(
    describeLiveRepro({
      commitSha: "8e8a7852e2fbb2fc11d3335c98571573b1da9902",
      durationMs: 18400,
      crashed: true,
      output: "500 crashed",
    }),
  ).toContain("Reproduced in a Daytona sandbox at 8e8a785 in 18.4s.");
  expect(describeSeededRepro("no_key", "saved output")).toBe(
    "Seeded: no Daytona API key on the server. saved output",
  );
});
