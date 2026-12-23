import { spawn } from "node:child_process";
import type { ReproduceRequest, ReproduceResult, SandboxRunner } from "./types.js";

export class LocalSandboxRunner implements SandboxRunner {
  constructor(private readonly defaultCwd?: string) {}

  async reproduce(request: ReproduceRequest): Promise<ReproduceResult> {
    const cwd = request.cwd ?? this.defaultCwd;
    if (!cwd) {
      throw new Error("LocalSandboxRunner needs a working directory");
    }
    const timeoutMs = request.timeoutMs ?? 120_000;
    const { exitCode, stdout, stderr } = await runShell(request.command, cwd, request.env, timeoutMs);
    return {
      reproduced: exitCode !== 0,
      exitCode,
      stdout,
      stderr,
      runner: "local",
    };
  }
}

function runShell(
  command: string,
  cwd: string,
  env: Record<string, string> | undefined,
  timeoutMs: number,
): Promise<{ exitCode: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, {
      cwd,
      env: { ...process.env, ...env },
      shell: true,
    });
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error(`command timed out after ${timeoutMs}ms`));
    }, timeoutMs);
    child.stdout.on("data", (chunk: Buffer) => {
      stdout += chunk.toString("utf8");
    });
    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf8");
    });
    child.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on("close", (exitCode) => {
      clearTimeout(timer);
      resolve({ exitCode, stdout, stderr });
    });
  });
}
