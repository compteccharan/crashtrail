import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { DaytonaSandboxRunner } from "../src/sandbox/daytona.js";
import { LocalSandboxRunner } from "../src/sandbox/local.js";

describe("sandbox runners", () => {
  it("reproduces a crash by running a failing test locally", async () => {
    const cwd = mkdtempSync(join(tmpdir(), "crashtrail-run-"));
    writeFileSync(join(cwd, "fail.js"), "process.exit(1);\n");
    const runner = new LocalSandboxRunner(cwd);
    const result = await runner.reproduce({ command: "node fail.js" });
    expect(result.runner).toBe("local");
    expect(result.reproduced).toBe(true);
    expect(result.exitCode).toBe(1);
  });

  it("requires DAYTONA_API_KEY before calling Daytona", async () => {
    const runner = new DaytonaSandboxRunner({ apiKey: "" });
    await expect(runner.reproduce({ command: "npm test" })).rejects.toThrow(/DAYTONA_API_KEY/);
  });
});
