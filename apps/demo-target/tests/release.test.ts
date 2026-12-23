import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { resolveRelease } from "../src/release.js";

describe("resolveRelease", () => {
  it("uses CRASHTRAIL_RELEASE when set", () => {
    expect(resolveRelease({ CRASHTRAIL_RELEASE: "abc1234" })).toBe("abc1234");
  });

  it.each([{}, { CRASHTRAIL_RELEASE: "" }])("falls back to the current git SHA for %j", (env) => {
    const head = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
    expect(resolveRelease(env)).toBe(head);
  });
});
