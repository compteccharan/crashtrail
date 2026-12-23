import { v, type Infer } from "convex/values";
import { buildCrashRequest, type Scenario } from "./scenarios";

const TIMEOUT_MS = 8_000;

export const fallbackReasonValidator = v.union(
  v.literal("not_configured"),
  v.literal("invalid_url"),
  v.literal("unreachable"),
  v.literal("unexpected_status"),
);

export type CrashOutcome =
  | { mode: "live"; httpStatus: number }
  | { mode: "simulated"; fallbackReason: Infer<typeof fallbackReasonValidator>; httpStatus?: number };

/** Sends the crash payload to the demo target. Only a 500 counts as a live crash. Never throws. */
export async function callDemoTarget(
  baseUrl: string | undefined,
  scenario: Scenario,
  runId: string,
  fetchFn: typeof fetch = fetch,
): Promise<CrashOutcome> {
  const base = baseUrl?.trim().replace(/\/+$/, "");
  if (!base) {
    return { mode: "simulated", fallbackReason: "not_configured" };
  }
  const { path, body } = buildCrashRequest(scenario, runId);
  if (!/^https?:\/\//i.test(base) || !URL.canParse(base + path)) {
    return { mode: "simulated", fallbackReason: "invalid_url" };
  }

  try {
    const { status } = await fetchFn(base + path, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    return status === 500
      ? { mode: "live", httpStatus: status }
      : { mode: "simulated", fallbackReason: "unexpected_status", httpStatus: status };
  } catch {
    return { mode: "simulated", fallbackReason: "unreachable" };
  }
}
