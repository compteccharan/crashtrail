import { describe, expect, it } from "vitest";
import { resolveRunId } from "../src/report-error.js";

describe("resolveRunId", () => {
  it("prefers the body over the header", () => {
    expect(resolveRunId({ runId: "body" }, "header")).toBe("body");
  });

  it("falls back to the header when the body has no usable runId", () => {
    expect(resolveRunId({ runId: "  " }, "header")).toBe("header");
    expect(resolveRunId({ runId: { nested: true } }, "header")).toBe("header");
    expect(resolveRunId(undefined, "header")).toBe("header");
  });

  it("accepts numeric ids such as Date.now()", () => {
    expect(resolveRunId({ runId: 1766460000000 }, undefined)).toBe("1766460000000");
  });

  it("is undefined when neither is set", () => {
    expect(resolveRunId({}, undefined)).toBeUndefined();
  });
});
