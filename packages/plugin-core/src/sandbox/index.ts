export type { ReproduceRequest, ReproduceResult, SandboxRunner } from "./types.js";
export { LocalSandboxRunner } from "./local.js";
export { DaytonaSandboxRunner, type DaytonaSandboxRunnerOptions } from "./daytona.js";
export { sandboxEnv } from "./env.js";

import { DaytonaSandboxRunner } from "./daytona.js";
import { LocalSandboxRunner } from "./local.js";
import type { SandboxRunner } from "./types.js";

export function createSandboxRunner(options: { repoPath?: string; preferDaytona?: boolean } = {}): SandboxRunner {
  if (options.preferDaytona !== false && process.env.DAYTONA_API_KEY) {
    return new DaytonaSandboxRunner();
  }
  return new LocalSandboxRunner(options.repoPath);
}
