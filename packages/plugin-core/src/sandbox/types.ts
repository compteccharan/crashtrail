export type ReproduceRequest = {
  command: string;
  cwd?: string;
  cloneUrl?: string;
  cloneToken?: string;
  commitSha?: string;
  env?: Record<string, string>;
  timeoutMs?: number;
};

export type ReproduceResult = {
  reproduced: boolean;
  exitCode: number | null;
  stdout: string;
  stderr: string;
  runner: "local" | "daytona";
};

export interface SandboxRunner {
  reproduce(request: ReproduceRequest): Promise<ReproduceResult>;
}
