import type { FetchLike } from "../http.js";
import { DEFAULT_SETUP_COMMAND } from "./setup.js";
import type { ReproduceRequest, ReproduceResult, SandboxRunner } from "./types.js";

export type DaytonaSandboxRunnerOptions = {
  apiKey?: string;
  apiUrl?: string;
  fetch?: FetchLike;
};

type SandboxCreate = {
  id: string;
  status?: string;
  toolbox_proxy_url?: string;
};

type SandboxInfo = SandboxCreate & {
  status: string;
};

type ProcessResult = {
  exitCode?: number | null;
  exit_code?: number | null;
  stdout?: string;
  stderr?: string;
  logs?: { stdout?: string; stderr?: string } | string;
};

const SANDBOX_REPO_DIR = "/workspace/repo";

export class DaytonaSandboxRunner implements SandboxRunner {
  private readonly apiKey: string | undefined;
  private readonly apiUrl: string;
  private readonly fetchImpl: FetchLike;

  constructor(options: DaytonaSandboxRunnerOptions = {}) {
    this.apiKey = options.apiKey ?? process.env.DAYTONA_API_KEY;
    this.apiUrl = (options.apiUrl ?? process.env.DAYTONA_API_URL ?? "https://api.daytona.com").replace(/\/+$/, "");
    this.fetchImpl = options.fetch ?? fetch;
  }

  get ready(): boolean {
    return Boolean(this.apiKey);
  }

  async reproduce(request: ReproduceRequest): Promise<ReproduceResult> {
    if (!this.apiKey) {
      throw new Error("DAYTONA_API_KEY is not set");
    }
    if (!request.cloneUrl) {
      throw new Error("DaytonaSandboxRunner requires a repository clone URL");
    }
    if (!request.commitSha) {
      throw new Error("DaytonaSandboxRunner requires the culprit commit SHA");
    }

    const created = await this.request<SandboxCreate>("/sandboxes", {
      method: "POST",
      body: JSON.stringify({}),
    });

    try {
      const sandbox = await this.waitUntilRunning(created.id);
      const toolbox = sandbox.toolbox_proxy_url ?? created.toolbox_proxy_url;
      if (!toolbox) {
        throw new Error("Daytona sandbox did not return toolbox_proxy_url");
      }

      const clone = await this.exec(
        toolbox,
        sandbox.id,
        cloneCommand(request.cloneUrl, request.commitSha),
        "/",
        request.timeoutMs,
        cloneEnv(request.cloneUrl, request.cloneToken),
      );
      assertSucceeded(clone, "clone or checkout");

      const setup = await this.exec(
        toolbox,
        sandbox.id,
        request.setupCommand ?? DEFAULT_SETUP_COMMAND,
        SANDBOX_REPO_DIR,
        request.timeoutMs,
      );
      assertSucceeded(setup, "dependency setup");

      const result = await this.exec(toolbox, sandbox.id, request.command, SANDBOX_REPO_DIR, request.timeoutMs);
      const logs = processLogs(result);
      const exitCode = processExitCode(result);
      return {
        reproduced: exitCode !== null && exitCode !== 0,
        exitCode,
        stdout: logs.stdout,
        stderr: logs.stderr,
        runner: "daytona",
      };
    } finally {
      await this.destroy(created.id);
    }
  }

  private async waitUntilRunning(id: string): Promise<SandboxInfo> {
    const waited = await this.request<SandboxInfo>(`/sandboxes/${encodeURIComponent(id)}?wait=running&timeout_ms=60000`, {
      method: "GET",
    });
    if (waited.status !== "running") {
      throw new Error(`Daytona sandbox ${id} is ${waited.status}`);
    }
    return waited;
  }

  private async exec(
    toolbox: string,
    sandboxId: string,
    command: string,
    cwd?: string,
    timeoutMs?: number,
    env?: Record<string, string>,
  ): Promise<ProcessResult> {
    const waitMs = timeoutMs ?? 120_000;
    const url = `${toolbox.replace(/\/+$/, "")}/${encodeURIComponent(sandboxId)}/processes?waitMs=${waitMs}&logs=text`;
    const response = await this.fetchImpl(url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        kind: "exec",
        shellCommand: command,
        cwd,
        timeoutMs: waitMs,
        ...(env ? { env } : {}),
      }),
    });
    const text = await response.text();
    const body = text ? (JSON.parse(text) as ProcessResult) : {};
    if (!response.ok) {
      throw new Error(`Daytona process failed: HTTP ${response.status}`);
    }
    return body;
  }

  private async destroy(id: string): Promise<void> {
    await this.fetchImpl(`${this.apiUrl}/sandboxes/${encodeURIComponent(id)}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${this.apiKey}` },
    }).catch(() => undefined);
  }

  private async request<T>(path: string, init: RequestInit): Promise<T> {
    const response = await this.fetchImpl(`${this.apiUrl}${path}`, {
      ...init,
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        "Content-Type": "application/json",
        ...(init.headers ?? {}),
      },
    });
    const text = await response.text();
    const body = text ? (JSON.parse(text) as T) : ({} as T);
    if (!response.ok) {
      throw new Error(`Daytona API ${path} failed: HTTP ${response.status}`);
    }
    return body;
  }
}

function cloneCommand(cloneUrl: string, commitSha: string): string {
  return `git clone ${shellQuote(cloneUrl)} ${shellQuote(SANDBOX_REPO_DIR)} && git -C ${shellQuote(SANDBOX_REPO_DIR)} checkout ${shellQuote(commitSha)}`;
}

function cloneEnv(cloneUrl: string, token: string | undefined): Record<string, string> | undefined {
  if (!token) {
    return undefined;
  }
  return {
    GIT_CONFIG_COUNT: "1",
    GIT_CONFIG_KEY_0: `http.${cloneUrl}.extraHeader`,
    GIT_CONFIG_VALUE_0: `Authorization: Bearer ${token}`,
  };
}

function assertSucceeded(result: ProcessResult, step: string): void {
  const exitCode = processExitCode(result);
  if (exitCode === 0) {
    return;
  }
  const logs = processLogs(result);
  const status = exitCode === null ? "no exit code (it may have timed out)" : `exit ${exitCode}`;
  throw new Error(`Daytona ${step} failed: ${logs.stderr || logs.stdout || status}`);
}

function processExitCode(result: ProcessResult): number | null {
  return result.exitCode ?? result.exit_code ?? null;
}

function processLogs(result: ProcessResult): { stdout: string; stderr: string } {
  const stdout = result.stdout ?? (typeof result.logs === "object" ? result.logs?.stdout ?? "" : String(result.logs ?? ""));
  const stderr = result.stderr ?? (typeof result.logs === "object" ? result.logs?.stderr ?? "" : "");
  return { stdout, stderr };
}

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}
