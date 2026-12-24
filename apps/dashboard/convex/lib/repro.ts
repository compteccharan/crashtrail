import type { Scenario } from "./scenarios";

/** Public clone of this repo. Visitors never choose the URL or the commit. */
export const REPRO_CLONE_URL = "https://github.com/compteccharan/crashtrail.git";

export const DAYTONA_API_URL = "https://app.daytona.io/api";
export const DAYTONA_SNAPSHOT = "daytona-small";

/** Work deadline for sandbox start, clone, install, and the crash command. */
export const REPRO_TIMEOUT_MS = 90_000;

/** Extra time after the work deadline to delete the sandbox. The slot stays held until this finishes. */
export const DAYTONA_CLEANUP_TIMEOUT_MS = 15_000;

/** Live sandbox runs allowed for everyone together, per UTC day. */
export const MAX_DAYTONA_RUNS_PER_DAY = 20;

/** After this many ms a leftover lock is treated as expired, so a crashed action cannot block forever. */
export const DAYTONA_LOCK_MS = REPRO_TIMEOUT_MS + DAYTONA_CLEANUP_TIMEOUT_MS;

type ReproScenario = {
  commitSha: string;
  script: "repro-coupon.mjs" | "repro-invoice.mjs";
};

/**
 * Fixed server-side config. The playground may only pick a scenario id; the command, repo, and commit
 * always come from this table.
 */
export const REPRO_SCENARIOS: Record<Scenario, ReproScenario> = {
  "vip-coupon": {
    commitSha: "8e8a7852e2fbb2fc11d3335c98571573b1da9902",
    script: "repro-coupon.mjs",
  },
  "guest-invoice": {
    commitSha: "eb3eaed1933a21af37099ca016496151b0a40bb0",
    script: "repro-invoice.mjs",
  },
};

export type ReproFallbackReason = "no_key" | "daily_limit" | "busy" | "timeout" | "error";

export type ReproRequest = {
  cloneUrl: string;
  commitSha: string;
  command: string;
};

/** Looks up the clone URL, commit, and command for a known scenario. Never interpolates visitor input. */
export function reproRequest(scenario: Scenario): ReproRequest {
  const config = REPRO_SCENARIOS[scenario];
  return {
    cloneUrl: REPRO_CLONE_URL,
    commitSha: config.commitSha,
    command: crashCommand(config.script),
  };
}

/**
 * Installs, builds, starts the demo target at the checked-out commit, and runs that scenario's crash script.
 * `scripts/repro.mjs` exits 0 when the crash happens, so the caller must read the output, not the exit code.
 */
function crashCommand(script: ReproScenario["script"]): string {
  // Newlines plus set -e, so a failed install, build, or server start cannot fall through to the repro script.
  // The health wait and the repro script run with set +e: curl is expected to fail until the server is up,
  // and the repro script exits 1 when the crash did not happen.
  return [
    "set -e",
    "cd apps/demo-target",
    "npm ci --include=dev",
    "npm run build",
    "(node dist/index.js >/tmp/crashtrail-demo.log 2>&1 & echo $! >/tmp/crashtrail-demo.pid)",
    "set +e",
    'n=0; while [ "$n" -lt 25 ]; do curl -sf http://127.0.0.1:4000/health >/dev/null && break; n=$((n+1)); sleep 0.2; done',
    `node scripts/${script}`,
    "code=$?",
    'if [ -f /tmp/crashtrail-demo.pid ]; then kill "$(cat /tmp/crashtrail-demo.pid)" >/dev/null 2>&1 || true; fi',
    "exit $code",
  ].join("\n");
}

/** True when the crash script itself ran, whether or not the process crashed. */
export function reproScriptRan(output: string): boolean {
  if (output.includes("Request failed")) {
    return false;
  }
  return /(?:^|\n)POST /.test(output) || output.includes("Expected a 500") || output.includes("Crashed as expected");
}

/** True when the crash script's real output shows the expected 500. The exit code is ignored. */
export function crashedAsExpected(output: string): boolean {
  return /(?:^|\n)500\b/.test(output) && output.includes("Crashed as expected");
}

/** A short, cleaned slice of the crash script output for the playground. */
export function cleanReproOutput(output: string, secrets: Array<string | undefined> = []): string {
  let text = output.replace(/\r\n/g, "\n");
  for (const secret of secrets) {
    if (secret) {
      text = text.replaceAll(secret, "[redacted]");
    }
  }
  const lines = text
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => /^(POST |500\b|Crashed as expected)/.test(line) || line.includes("Internal server error"));
  const cleaned = (lines.length > 0 ? lines : text.split("\n").map((line) => line.trim()).filter(Boolean).slice(-6)).join(" ");
  return cleaned.length > 280 ? `${cleaned.slice(0, 277)}...` : cleaned;
}

export function describeLiveRepro(options: {
  commitSha: string;
  durationMs: number;
  crashed: boolean;
  output: string;
}): string {
  const seconds = (options.durationMs / 1000).toFixed(1);
  const short = options.commitSha.slice(0, 7);
  const snippet = options.output ? ` ${options.output}` : "";
  if (options.crashed) {
    return `Reproduced in a Daytona sandbox at ${short} in ${seconds}s.${snippet}`;
  }
  return `The Daytona sandbox ran the crash at ${short} in ${seconds}s, but it did not crash as expected.${snippet}`;
}

export function describeSeededRepro(reason: ReproFallbackReason, seededOutput: string): string {
  return `Seeded: ${fallbackReasonText(reason)} ${seededOutput}`;
}

function fallbackReasonText(reason: ReproFallbackReason): string {
  switch (reason) {
    case "no_key":
      return "no Daytona API key on the server.";
    case "daily_limit":
      return "the daily Daytona sandbox limit was reached.";
    case "busy":
      return "another Daytona sandbox is already running.";
    case "timeout":
      return "the Daytona sandbox timed out.";
    case "error":
      return "the Daytona sandbox failed.";
  }
}

export function utcDay(now = Date.now()): string {
  return new Date(now).toISOString().slice(0, 10);
}
