import { spawn } from "node:child_process";
import { existsSync, lstatSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { sandboxEnv } from "./env.js";
import type { ReproduceRequest, ReproduceResult, SandboxRunner } from "./types.js";

const execFileAsync = promisify(execFile);

export class LocalSandboxRunner implements SandboxRunner {
  constructor(private readonly defaultCwd?: string) {}

  async reproduce(request: ReproduceRequest): Promise<ReproduceResult> {
    const repoPath = request.cwd ?? this.defaultCwd;
    if (!repoPath) {
      throw new Error("LocalSandboxRunner needs a working directory");
    }
    if (!request.commitSha) {
      throw new Error("LocalSandboxRunner requires the culprit commit SHA");
    }

    const worktree = await addWorktree(repoPath, request.commitSha);
    try {
      const timeoutMs = request.timeoutMs ?? 120_000;
      const { exitCode, stdout, stderr } = await runShell(request.command, worktree, request.env, timeoutMs);
      return {
        reproduced: exitCode !== null && exitCode !== 0,
        exitCode,
        stdout,
        stderr,
        runner: "local",
      };
    } finally {
      await removeWorktree(repoPath, worktree);
    }
  }
}

async function addWorktree(repoPath: string, commitSha: string): Promise<string> {
  const worktree = mkdtempSync(join(tmpdir(), "crashtrail-worktree-"));
  rmSync(worktree, { recursive: true, force: true });
  await execFileAsync("git", ["-C", repoPath, "worktree", "add", "--detach", worktree, commitSha], {
    encoding: "utf8",
  });
  // Symlink targets resolve from the link's directory, so a relative repoPath would point back into the worktree.
  const modules = resolve(repoPath, "node_modules");
  if (existsSync(modules) && !existsSync(join(worktree, "node_modules"))) {
    symlinkSync(modules, join(worktree, "node_modules"), lstatSync(modules).isDirectory() ? "dir" : "file");
  }
  return worktree;
}

async function removeWorktree(repoPath: string, worktree: string): Promise<void> {
  try {
    await execFileAsync("git", ["-C", repoPath, "worktree", "remove", "--force", worktree], { encoding: "utf8" });
  } catch {
    rmSync(worktree, { recursive: true, force: true });
    await execFileAsync("git", ["-C", repoPath, "worktree", "prune"], { encoding: "utf8" }).catch(() => undefined);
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
      env: sandboxEnv(env),
      shell: true,
      detached: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      killProcessGroup(child.pid);
    }, timeoutMs);
    child.stdout?.on("data", (chunk: Buffer) => {
      stdout += chunk.toString("utf8");
    });
    child.stderr?.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf8");
    });
    child.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on("close", (exitCode) => {
      clearTimeout(timer);
      if (timedOut) {
        resolve({ exitCode: null, stdout, stderr: `${stderr}\ncommand timed out after ${timeoutMs}ms`.trimStart() });
        return;
      }
      resolve({ exitCode, stdout, stderr });
    });
  });
}

function killProcessGroup(pid: number | undefined): void {
  if (!pid) {
    return;
  }
  try {
    process.kill(-pid, "SIGKILL");
  } catch {
    try {
      process.kill(pid, "SIGKILL");
    } catch {
      // Process already exited.
    }
  }
}
