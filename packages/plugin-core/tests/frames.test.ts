import { describe, expect, it } from "vitest";
import { repoRelativePath } from "../src/sentry/frames.js";

describe("repoRelativePath", () => {
  it("strips a local checkout root hint", () => {
    expect(
      repoRelativePath(
        { filename: "/home/dev/checkout/src/foo.ts", lineno: 1, inApp: true },
        ["/home/dev/checkout"],
      ),
    ).toBe("src/foo.ts");
  });

  it("maps container paths like /app/src/foo.ts to a repo-relative path", () => {
    expect(repoRelativePath({ filename: "/app/src/foo.ts", absPath: "/app/src/foo.ts", lineno: 4, inApp: true })).toBe(
      "src/foo.ts",
    );
  });

  it("prefers a relative Sentry filename over an unmatched absolute path", () => {
    expect(
      repoRelativePath({
        filename: "src/checkout.ts",
        absPath: "/app/src/checkout.ts",
        lineno: 6,
        inApp: true,
      }),
    ).toBe("src/checkout.ts");
  });
});
