import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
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

  it("keeps the monorepo package path when the deploy root differs from the checkout", () => {
    // src/runtime.ts also exists at the root, so the more specific match has to win.
    const checkout = checkoutWith("packages/plugin-core/src/runtime.ts", "src/runtime.ts");
    const filename = "/srv/deploy/packages/plugin-core/src/runtime.ts";
    expect(repoRelativePath({ filename, lineno: 1, inApp: true }, [checkout])).toBe("packages/plugin-core/src/runtime.ts");
  });

  it("finds workspace directories that are not named packages", () => {
    const checkout = checkoutWith("apps/web/src/page.ts");
    expect(repoRelativePath({ filename: "/srv/deploy/apps/web/src/page.ts", lineno: 1, inApp: true }, [checkout])).toBe(
      "apps/web/src/page.ts",
    );
  });

  it("uses the absolute path when a package-relative filename is not in the checkout", () => {
    const checkout = checkoutWith("packages/api/src/x.ts");
    expect(
      repoRelativePath(
        { filename: "src/x.ts", absPath: "/home/ci/packages/api/src/x.ts", lineno: 1, inApp: true },
        [checkout],
      ),
    ).toBe("packages/api/src/x.ts");
  });

  it("does not match an unrelated root file by basename alone", () => {
    const checkout = checkoutWith("index.ts");
    expect(repoRelativePath({ filename: "/srv/deploy/packages/gone/index.ts", lineno: 1, inApp: true }, [checkout])).toBe(
      "packages/gone/index.ts",
    );
  });

  it("keeps the package path without a checkout to compare against", () => {
    expect(repoRelativePath({ filename: "/home/ci/packages/api/src/x.ts", lineno: 1, inApp: true })).toBe(
      "packages/api/src/x.ts",
    );
  });

  it.each([
    ["a drive-letter path", "C:\\deploy\\src\\app.ts"],
    ["a lowercase drive with forward slashes", "c:/deploy/src/app.ts"],
    ["a file URL with a drive letter", "file:///C:/deploy/src/app.ts"],
    ["a UNC path", "\\\\server\\share\\deploy\\src\\app.ts"],
    ["a POSIX path with a doubled leading slash", "//deploy/src/app.ts"],
  ])("maps %s to the repo path", (_label, filename) => {
    const checkout = checkoutWith("src/app.ts");
    expect(repoRelativePath({ filename, lineno: 1, inApp: true }, [checkout])).toBe("src/app.ts");
    expect(repoRelativePath({ filename, lineno: 1, inApp: true })).toBe("src/app.ts");
  });

  it.each([
    ["drive-letter", "D:\\build\\packages\\api\\src\\x.ts"],
    ["UNC", "\\\\server\\share\\packages\\api\\src\\x.ts"],
  ])("uses a %s absolute path when the relative filename is not in the checkout", (_label, absPath) => {
    const checkout = checkoutWith("packages/api/src/x.ts");
    expect(repoRelativePath({ filename: "src\\x.ts", absPath, lineno: 1, inApp: true }, [checkout])).toBe(
      "packages/api/src/x.ts",
    );
  });

  it.each([
    ["drive-letter", "C:\\deploy\\lib\\src\\app.ts"],
    ["UNC", "\\\\server\\share\\lib\\src\\app.ts"],
  ])("prefers a relative filename over an unmatched %s path", (_label, absPath) => {
    expect(repoRelativePath({ filename: "web\\app.ts", absPath, lineno: 1, inApp: true })).toBe("web/app.ts");
  });

  it.each([
    ["drive-letter", "c:\\deploy\\tools\\run.ts", "C:\\deploy\\"],
    ["UNC", "\\\\server\\share\\deploy\\tools\\run.ts", "\\\\server\\share\\deploy"],
  ])("strips a %s checkout root hint", (_label, filename, hint) => {
    expect(repoRelativePath({ filename, lineno: 1, inApp: true }, [hint])).toBe("tools/run.ts");
  });

  it.each([
    ["drive-letter", "C:\\app\\server\\main.ts"],
    ["UNC", "\\\\host\\share\\app\\server\\main.ts"],
  ])("strips a container prefix from a %s path", (_label, filename) => {
    expect(repoRelativePath({ filename, lineno: 1, inApp: true })).toBe("server/main.ts");
  });

  it.each([
    ["drive letter", "C:\\main.ts"],
    ["UNC server and share", "\\\\server\\share\\main.ts"],
  ])("never treats the %s as repo directories", (_label, filename) => {
    const checkout = checkoutWith("share/main.ts");
    expect(repoRelativePath({ filename, lineno: 1, inApp: true }, [checkout])).toBe("main.ts");
  });
});

function checkoutWith(...files: string[]): string {
  const root = mkdtempSync(join(tmpdir(), "crashtrail-frames-"));
  for (const file of files) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), "");
  }
  return root;
}
