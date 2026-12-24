import {
  DAYTONA_API_URL,
  DAYTONA_CLEANUP_TIMEOUT_MS,
  DAYTONA_SNAPSHOT,
  REPRO_TIMEOUT_MS,
  reproScriptRan,
} from "./repro";

// Plain fetch against Daytona's REST API, same approach as packages/plugin-core/src/sandbox/daytona.ts.
// Convex isolates cannot import that Node package, so this copy stays inside convex/.

export type DaytonaReproOptions = {
  apiKey: string;
  cloneUrl: string;
  commitSha: string;
  command: string;
  timeoutMs?: number;
  apiUrl?: string;
  snapshot?: string;
  fetch?: typeof fetch;
  onProgress?: (message: string) => Promise<void> | void;
};

export type DaytonaReproResult = {
  output: string;
  durationMs: number;
};

export class DaytonaTimeoutError extends Error {
  constructor(timeoutMs: number) {
    super(timeoutMessage(timeoutMs));
    this.name = "DaytonaTimeoutError";
  }
}

type Sandbox = {
  id: string;
  state?: string;
  errorReason?: string;
  toolboxProxyUrl?: string;
};

type ExecResult = {
  exitCode: number | null;
  output: string;
  timedOut?: boolean;
};

const SANDBOX_REPO_DIR = "/tmp/crashtrail-repo";
const START_TIMEOUT_MS = 60_000;
const POLL_INTERVAL_MS = 1_000;
const DELETE_ATTEMPTS = 10;
const REQUEST_TIMEOUT_MS = 60_000;
const EXEC_GRACE_MS = 10_000;
const FAILED_STATES = new Set(["error", "build_failed", "destroying", "destroyed"]);

/** Clones the fixed repo at the fixed commit, runs the fixed command, and always deletes the sandbox. */
export async function runDaytonaRepro(options: DaytonaReproOptions): Promise<DaytonaReproResult> {
  const apiKey = options.apiKey.trim();
  if (!apiKey) {
    throw new Error("DAYTONA_API_KEY is not set");
  }
  const startedAt = Date.now();
  const timeoutMs = options.timeoutMs ?? REPRO_TIMEOUT_MS;
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), timeoutMs);
  const runner = new DaytonaClient({
    apiKey,
    apiUrl: trimSlashes(options.apiUrl || DAYTONA_API_URL),
    snapshot: options.snapshot ?? DAYTONA_SNAPSHOT,
    fetchImpl: options.fetch ?? fetch,
    signal: abort.signal,
  });

  try {
    // `run` aborts in-flight work at the deadline, then waits until the sandbox is deleted.
    const output = await runner.run(options, timeoutMs, startedAt);
    return { output: redactSecret(output, apiKey), durationMs: Date.now() - startedAt };
  } catch (error) {
    if (abort.signal.aborted || error instanceof DaytonaTimeoutError) {
      throw new DaytonaTimeoutError(timeoutMs);
    }
    throw new Error(redactSecret(errorMessage(error), apiKey));
  } finally {
    clearTimeout(timer);
  }
}

class DaytonaClient {
  private readonly apiKey: string;
  private readonly apiUrl: string;
  private readonly snapshot: string;
  private readonly fetchImpl: typeof fetch;
  private readonly signal: AbortSignal;

  constructor(options: {
    apiKey: string;
    apiUrl: string;
    snapshot: string;
    fetchImpl: typeof fetch;
    signal: AbortSignal;
  }) {
    this.apiKey = options.apiKey;
    this.apiUrl = options.apiUrl;
    this.snapshot = options.snapshot;
    this.fetchImpl = options.fetchImpl;
    this.signal = options.signal;
  }

  async run(options: DaytonaReproOptions, timeoutMs: number, startedAt: number): Promise<string> {
    await reportProgress(options, "Starting a Daytona sandbox…");
    const created = await this.create(timeoutMs);
    try {
      this.throwIfAborted();
      const sandbox = await this.waitUntilStarted(created);
      const toolbox = await this.toolboxUrl(sandbox);

      await reportProgress(options, `Checking out ${options.commitSha.slice(0, 7)}…`);
      const clone = await this.exec(toolbox, {
        command: cloneCommand(options.cloneUrl, options.commitSha),
        cwd: "/tmp",
        timeoutMs: remaining(timeoutMs, startedAt),
      });
      if (clone.timedOut) {
        throw new DaytonaTimeoutError(timeoutMs);
      }
      assertSucceeded(clone, "clone or checkout", timeoutMs);

      await reportProgress(options, "Installing, building, and running the crash…");
      const result = await this.exec(toolbox, {
        command: options.command,
        cwd: SANDBOX_REPO_DIR,
        timeoutMs: remaining(timeoutMs, startedAt),
      });
      if (result.timedOut) {
        throw new DaytonaTimeoutError(timeoutMs);
      }
      if (result.exitCode === null) {
        throw new Error("Daytona crash command did not finish");
      }
      if (!reproScriptRan(result.output)) {
        throw new Error(`Daytona crash setup failed: ${result.output || `exit ${result.exitCode}`}`);
      }
      return result.output;
    } finally {
      await this.destroy(created.id);
      await reportProgress(options, "Deleting the Daytona sandbox…");
    }
  }

  private async create(timeoutMs: number): Promise<Sandbox> {
    const lifetimeMinutes = Math.ceil((timeoutMs + DAYTONA_CLEANUP_TIMEOUT_MS) / 60_000) + 10;
    const name = `crashtrail-play-${crypto.randomUUID()}`;
    let unauthorized = false;
    try {
      const response = await this.send("POST", `${this.apiUrl}/sandbox`, {
        name,
        snapshot: this.snapshot,
        autoDeleteInterval: 0,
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
      this.throwIfAborted();
      if (sandbox.state && FAILED_STATES.has(sandbox.state)) {
        const reason = sandbox.errorReason ? `: ${sandbox.errorReason}` : "";
        throw new Error(`Daytona sandbox ${created.id} is ${sandbox.state}${reason}`);
      }
      if (Date.now() >= deadline) {
        throw new Error(
          `Daytona sandbox ${created.id} did not start within ${START_TIMEOUT_MS / 1000}s (state: ${sandbox.state ?? "unknown"})`,
        );
      }
      await sleep(POLL_INTERVAL_MS, this.signal);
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
    options: { command: string; cwd: string; timeoutMs: number },
  ): Promise<ExecResult> {
    const body = {
      command: `/bin/sh -c ${shellQuote(options.command)} 2>&1`,
      cwd: options.cwd,
      timeout: Math.max(1, Math.ceil(options.timeoutMs / 1000)),
    };
    const response = await this.send("POST", `${toolbox}/process/execute`, body, options.timeoutMs + EXEC_GRACE_MS);
    if (response.status === 408 || response.status === 504) {
      return { exitCode: null, output: "", timedOut: true };
    }
    const result = await readJson<{ exitCode?: number | null; result?: string }>(response, "command");
    const exitCode = typeof result.exitCode === "number" && result.exitCode >= 0 ? result.exitCode : null;
    return { exitCode, output: result.result ?? "" };
  }

  /** Takes an id or a name. Uses its own timeout, never the aborted run signal. Never throws. */
  private async destroy(id: string): Promise<void> {
    const deadline = Date.now() + DAYTONA_CLEANUP_TIMEOUT_MS;
    let failure = "";
    for (let attempt = 1; attempt <= DELETE_ATTEMPTS; attempt += 1) {
      const remainingMs = deadline - Date.now();
      if (remainingMs <= 0) {
        break;
      }
      try {
        const response = await this.send("DELETE", `${this.apiUrl}${sandboxPath(id)}`, undefined, remainingMs, true);
        if (response.ok || response.status === 404) {
          return;
        }
        failure = `HTTP ${response.status}`;
      } catch (error) {
        failure = errorMessage(error);
      }
      if (attempt < DELETE_ATTEMPTS && Date.now() + POLL_INTERVAL_MS < deadline) {
        await sleep(POLL_INTERVAL_MS);
      }
    }
    console.warn(redactSecret(`Could not delete Daytona sandbox ${id} (${failure}); it expires on its own`, this.apiKey));
  }

  private async api<T>(method: string, path: string, body?: unknown): Promise<T> {
    return readJson<T>(await this.send(method, `${this.apiUrl}${path}`, body), `${method} ${path}`);
  }

  private send(
    method: string,
    url: string,
    body?: unknown,
    timeoutMs = REQUEST_TIMEOUT_MS,
    cleanup = false,
  ): Promise<Response> {
    const timeoutSignal = AbortSignal.timeout(Math.max(1, timeoutMs));
    return this.fetchImpl(url, {
      method,
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        Accept: "application/json",
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: cleanup ? timeoutSignal : combineSignals(this.signal, timeoutSignal),
    });
  }

  private throwIfAborted(): void {
    if (this.signal.aborted) {
      throw new Error("aborted");
    }
  }
}

function remaining(timeoutMs: number, startedAt: number): number {
  return Math.max(1_000, timeoutMs - (Date.now() - startedAt));
}

function combineSignals(left: AbortSignal, right: AbortSignal): AbortSignal {
  if (typeof AbortSignal.any === "function") {
    return AbortSignal.any([left, right]);
  }
  const controller = new AbortController();
  const abort = (signal: AbortSignal) => {
    if (!controller.signal.aborted) {
      controller.abort(signal.reason);
    }
  };
  if (left.aborted) {
    abort(left);
  } else if (right.aborted) {
    abort(right);
  } else {
    left.addEventListener("abort", () => abort(left), { once: true });
    right.addEventListener("abort", () => abort(right), { once: true });
  }
  return controller.signal;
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

async function reportProgress(options: DaytonaReproOptions, message: string): Promise<void> {
  try {
    await options.onProgress?.(message);
  } catch {
    // Progress is best effort. A failed mutation must not skip sandbox cleanup.
  }
}

/** Replaces `secret` in `text`. Shared by the Daytona client and the playground fallback path. */
export function redactSecret(text: string, secret: string | undefined): string {
  return secret ? text.replaceAll(secret, "[redacted]") : text;
}

function errorMessage(error: unknown): string {
  if (!(error instanceof Error)) {
    return String(error);
  }
  return error.cause instanceof Error && error.cause.message ? `${error.message}: ${error.cause.message}` : error.message;
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason ?? new Error("aborted"));
      return;
    }
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        reject(signal.reason ?? new Error("aborted"));
      },
      { once: true },
    );
  });
}

function trimSlashes(url: string): string {
  return url.replace(/\/+$/, "");
}

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}
