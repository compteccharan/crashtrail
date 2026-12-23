export type ReproduceRequest = {
  command: string;
  /**
   * Runs in a fresh clone before `command`. Defaults to an install picked from the lockfile.
   * The local runner ignores it because it copies the checkout's installed `node_modules`.
   */
  setupCommand?: string;
  cwd?: string;
  cloneUrl?: string;
  cloneToken?: string;
  commitSha?: string;
  env?: Record<string, string>;
  timeoutMs?: number;
};

export type ReproduceResult = {
  reproduced: boolean;
  /** `null` means the command never finished (timed out or killed), so the run is incomplete. */
  exitCode: number | null;
  stdout: string;
  stderr: string;
  runner: "local" | "daytona";
};

export interface SandboxRunner {
  reproduce(request: ReproduceRequest): Promise<ReproduceResult>;
}
