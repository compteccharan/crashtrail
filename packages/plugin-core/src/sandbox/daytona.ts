import { randomUUID } from "node:crypto";
import type { FetchLike } from "../http.js";
import { DEFAULT_SETUP_COMMAND } from "./setup.js";
import type { ReproduceRequest, ReproduceResult, SandboxRunner } from "./types.js";

// Plain fetch against Daytona's REST API: @daytona/sdk needs a newer Node and pulls in the AWS SDK and OpenTelemetry.
// Specs: https://www.daytona.io/docs/openapi.json and https://www.daytona.io/docs/toolbox-openapi.json

export type DaytonaSandboxRunnerOptions = {
  apiKey?: string;
  apiUrl?: string;
  /** Snapshot to create sandboxes from; it also sets their size. Defaults to `daytona-small` (1 vCPU, 1 GiB RAM, 3 GiB disk). */
  snapshot?: string;
  fetch?: FetchLike;
};

type Sandbox = {
  id: string;
  state?: string;
  errorReason?: string;
  toolboxProxyUrl?: string;
};

type ExecResult = {
  /** `null` when the command never finished. */
  exitCode: number | null;
  output: string;
  timedOut?: boolean;
};

const DEFAULT_API_URL = "https://app.daytona.io/api";
const DEFAULT_SNAPSHOT = "daytona-small";
/** Under /tmp because the sandbox user may not be root. */
const SANDBOX_REPO_DIR = "/tmp/crashtrail-repo";
const DEFAULT_TIMEOUT_MS = 120_000;
const START_TIMEOUT_MS = 60_000;
const POLL_INTERVAL_MS = 1_000;
/** Daytona refuses to delete a sandbox (HTTP 409) while it is still changing state, for example starting. */
const DELETE_ATTEMPTS = 10;
/** Deadline for API requests, so that a stalled one cannot keep the sandbox from being deleted. */
const REQUEST_TIMEOUT_MS = 60_000;
/** Extra time for a command's response beyond the command's own time limit. */
const EXEC_GRACE_MS = 10_000;
const FAILED_STATES = new Set(["error", "build_failed", "destroying", "destroyed"]);

export class DaytonaSandboxRunner implements SandboxRunner {
  private readonly apiKey: string | undefined;
  private readonly apiUrl: string;
  private readonly snapshot: string;
  private readonly fetchImpl: FetchLike;

  constructor(options: DaytonaSandboxRunnerOptions = {}) {
    this.apiKey = (options.apiKey ?? process.env.DAYTONA_API_KEY)?.trim();
    this.apiUrl = trimSlashes(options.apiUrl || process.env.DAYTONA_API_URL || DEFAULT_API_URL);
    this.snapshot = options.snapshot ?? DEFAULT_SNAPSHOT;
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

    try {
      const result = await this.run(request, request.cloneUrl, request.commitSha);
      return {
        ...result,
        stdout: this.redact(result.stdout, request.cloneToken),
        stderr: this.redact(result.stderr, request.cloneToken),
      };
    } catch (error) {
      // A new error without `cause`, so callers that log the whole error cannot print a secret.
      throw new Error(this.redact(errorMessage(error), request.cloneToken));
    }
  }

  private async run(request: ReproduceRequest, cloneUrl: string, commitSha: string): Promise<ReproduceResult> {
    const timeoutMs = request.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    const created = await this.create(timeoutMs);
    try {
      const sandbox = await this.waitUntilStarted(created);
      const toolbox = await this.toolboxUrl(sandbox);

      const clone = await this.exec(toolbox, {
        command: cloneCommand(cloneUrl, commitSha),
        cwd: "/tmp",
        envs: cloneEnv(cloneUrl, request.cloneToken),
        timeoutMs,
      });
      assertSucceeded(clone, "clone or checkout", timeoutMs);

      const setup = await this.exec(toolbox, {
        command: request.setupCommand ?? DEFAULT_SETUP_COMMAND,
        cwd: SANDBOX_REPO_DIR,
        timeoutMs,
      });
      assertSucceeded(setup, "dependency setup", timeoutMs);

      const result = await this.exec(toolbox, { command: request.command, cwd: SANDBOX_REPO_DIR, timeoutMs });
      return {
        reproduced: result.exitCode !== null && result.exitCode !== 0,
        exitCode: result.exitCode,
        stdout: result.output,
        stderr: result.timedOut ? timeoutMessage(timeoutMs) : "",
        runner: "daytona",
      };
    } finally {
      await this.destroy(created.id);
    }
  }

  private async create(timeoutMs: number): Promise<Sandbox> {
    // Backstop for when this process dies before deleting the sandbox: time for all three commands plus 10 minutes.
    const lifetimeMinutes = Math.ceil((3 * timeoutMs) / 60_000) + 10;
    const name = `crashtrail-${randomUUID()}`;
    let unauthorized = false;
    try {
      const response = await this.send("POST", `${this.apiUrl}/sandbox`, {
        name,
        snapshot: this.snapshot,
        autoDeleteInterval: 0, // delete as soon as it stops
        autoStopInterval: lifetimeMinutes,
        ttlMinutes: lifetimeMinutes,
      });
      unauthorized = response.status === 401 || response.status === 403;
      const sandbox = await readJson<Sandbox>(response, "POST /sandbox");
      if (!sandbox.id) {
        throw new Error("Daytona did not return a sandbox id");
      }
      return sandbox;
    } catch (error) {
      // Daytona answers only once the sandbox has started or failed to, so it can exist despite the error.
      if (!unauthorized) {
        await this.destroy(name);
      }
      throw error;
    }
  }

  private async waitUntilStarted(created: Sandbox): Promise<Sandbox> {
    const deadline = Date.now() + START_TIMEOUT_MS;
    let sandbox = created;
    while (sandbox.state !== "started") {
      if (sandbox.state && FAILED_STATES.has(sandbox.state)) {
        const reason = sandbox.errorReason ? `: ${sandbox.errorReason}` : "";
        throw new Error(`Daytona sandbox ${created.id} is ${sandbox.state}${reason}`);
      }
      if (Date.now() >= deadline) {
        throw new Error(
          `Daytona sandbox ${created.id} did not start within ${START_TIMEOUT_MS / 1000}s (state: ${sandbox.state ?? "unknown"})`,
        );
      }
      await sleep(POLL_INTERVAL_MS);
      sandbox = await this.api<Sandbox>("GET", sandboxPath(created.id));
    }
    return { ...sandbox, id: created.id };
  }

  /** Base URL of the sandbox's toolbox, the service inside it that runs commands. */
  private async toolboxUrl(sandbox: Sandbox): Promise<string> {
    const proxyUrl =
      sandbox.toolboxProxyUrl ||
      (await this.api<{ url?: string }>("GET", `${sandboxPath(sandbox.id)}/toolbox-proxy-url`)).url;
    if (!proxyUrl) {
      throw new Error(`Daytona sandbox ${sandbox.id} has no toolbox URL`);
    }
    return `${trimSlashes(proxyUrl)}/${encodeURIComponent(sandbox.id)}`;
  }

  private async exec(
    toolbox: string,
    options: { command: string; cwd: string; envs?: Record<string, string>; timeoutMs: number },
  ): Promise<ExecResult> {
    const body = {
      // The toolbox runs commands with the sandbox's own shell (often zsh) and returns only stdout.
      // Use sh like the local runner, and merge stderr because that is where crashes are printed.
      command: `/bin/sh -c ${shellQuote(options.command)} 2>&1`,
      cwd: options.cwd,
      ...(options.envs ? { envs: options.envs } : {}),
      timeout: Math.max(1, Math.ceil(options.timeoutMs / 1000)), // seconds; 0 would mean no limit
    };
    const response = await this.send("POST", `${toolbox}/process/execute`, body, options.timeoutMs + EXEC_GRACE_MS);
    if (response.status === 408 || response.status === 504) {
      return { exitCode: null, output: "", timedOut: true };
    }
    const result = await readJson<{ exitCode?: number | null; result?: string }>(response, "command");
    // A negative exit code means the command was killed by a signal.
    const exitCode = typeof result.exitCode === "number" && result.exitCode >= 0 ? result.exitCode : null;
    return { exitCode, output: result.result ?? "" };
  }

  /** Takes an id or a name. Never throws, so that it cannot hide the result or the original error. */
  private async destroy(id: string): Promise<void> {
    let failure = "";
    for (let attempt = 1; attempt <= DELETE_ATTEMPTS; attempt += 1) {
      try {
        const response = await this.send("DELETE", `${this.apiUrl}${sandboxPath(id)}`);
        if (response.ok || response.status === 404) {
          return;
        }
        failure = `HTTP ${response.status}`;
      } catch (error) {
        failure = errorMessage(error);
      }
      if (attempt < DELETE_ATTEMPTS) {
        await sleep(POLL_INTERVAL_MS);
      }
    }
    console.warn(this.redact(`Could not delete Daytona sandbox ${id} (${failure}); it expires on its own`));
  }

  private async api<T>(method: string, path: string, body?: unknown): Promise<T> {
    return readJson<T>(await this.send(method, `${this.apiUrl}${path}`, body), `${method} ${path}`);
  }

  private send(method: string, url: string, body?: unknown, timeoutMs = REQUEST_TIMEOUT_MS): Promise<Response> {
    return this.fetchImpl(url, {
      method,
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        Accept: "application/json",
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(timeoutMs),
    });
  }

  private redact(text: string, cloneToken?: string): string {
    return [this.apiKey, cloneToken].reduce<string>(
      (result, secret) => (secret ? result.replaceAll(secret, "[redacted]") : result),
      text,
    );
  }
}

async function readJson<T>(response: Response, action: string): Promise<T> {
  const text = await response.text();
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    body = undefined;
  }
  if (!response.ok) {
    const message = (body as { message?: unknown } | null | undefined)?.message;
    throw new Error(
      `Daytona ${action} failed: HTTP ${response.status}${typeof message === "string" && message ? `: ${message}` : ""}`,
    );
  }
  if (typeof body !== "object" || body === null) {
    throw new Error(`Daytona ${action} returned an invalid response`);
  }
  return body as T;
}

function sandboxPath(id: string): string {
  return `/sandbox/${encodeURIComponent(id)}`;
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

function assertSucceeded(result: ExecResult, step: string, timeoutMs: number): void {
  if (result.exitCode === 0) {
    return;
  }
  const status = result.timedOut
    ? timeoutMessage(timeoutMs)
    : result.exitCode === null
      ? "no exit code (it may have been killed)"
      : `exit ${result.exitCode}`;
  throw new Error(`Daytona ${step} failed: ${result.output || status}`);
}

function timeoutMessage(timeoutMs: number): string {
  return `command timed out after ${timeoutMs}ms`;
}

/** Includes the cause's message, because fetch reports network failures as just "fetch failed". */
function errorMessage(error: unknown): string {
  if (!(error instanceof Error)) {
    return String(error);
  }
  return error.cause instanceof Error && error.cause.message ? `${error.message}: ${error.cause.message}` : error.message;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function trimSlashes(url: string): string {
  return url.replace(/\/+$/, "");
}

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}
