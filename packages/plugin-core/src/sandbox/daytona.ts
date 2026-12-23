import type { FetchLike } from "../http.js";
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

    const created = await this.request<SandboxCreate>("/sandboxes", {
      method: "POST",
      body: JSON.stringify({}),
    });
    const sandbox = await this.waitUntilRunning(created.id);
    const toolbox = sandbox.toolbox_proxy_url ?? created.toolbox_proxy_url;
    if (!toolbox) {
      await this.destroy(sandbox.id);
      throw new Error("Daytona sandbox did not return toolbox_proxy_url");
    }

    try {
      if (request.cloneUrl) {
        await this.exec(toolbox, sandbox.id, cloneCommand(request.cloneUrl, request.cloneToken, request.commitSha), "/");
      }
      const cwd = request.cwd ?? (request.cloneUrl ? "/workspace/repo" : undefined);
      const result = await this.exec(toolbox, sandbox.id, request.command, cwd, request.timeoutMs);
      const exitCode = result.exitCode ?? result.exit_code ?? null;
      const stdout = result.stdout ?? (typeof result.logs === "object" ? result.logs?.stdout ?? "" : String(result.logs ?? ""));
      const stderr = result.stderr ?? (typeof result.logs === "object" ? result.logs?.stderr ?? "" : "");
      return {
        reproduced: exitCode !== 0,
        exitCode,
        stdout,
        stderr,
        runner: "daytona",
      };
    } finally {
      await this.destroy(sandbox.id);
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

function cloneCommand(cloneUrl: string, token: string | undefined, commitSha: string | undefined): string {
  const header = token
    ? `GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=http.extraHeader GIT_CONFIG_VALUE_0=${shellQuote(`Authorization: Bearer ${token}`)} `
    : "";
  const checkout = commitSha ? ` && git -C /workspace/repo checkout ${shellQuote(commitSha)}` : "";
  return `${header}git clone ${shellQuote(cloneUrl)} /workspace/repo${checkout}`;
}

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}
