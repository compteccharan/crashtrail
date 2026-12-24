import { md5 } from "./md5";

const API_URL = "https://sentry.io/api/0";
const DEFAULT_ORG = "charancodes";
const DEFAULT_PROJECT = "crashtrail-demo";

/** Limits for the whole lookup. Sentry usually takes a few seconds to index an event. */
const TOTAL_MS = 10_000;
const REQUEST_TIMEOUT_MS = 4_000;
const RETRY_WAIT_MS = 1_500;

/** Allows for clocks that disagree when skipping issues older than the run. */
const CLOCK_SKEW_MS = 60_000;

export type SentryEvent = {
  /** The short id, such as CRASHTRAIL-DEMO-1. */
  issueId: string;
  issueUrl: string;
  eventId: string;
  /** The error type and message. */
  error: string;
};

export type SentryLookup =
  | { status: "found"; event: SentryEvent }
  | { status: "no_token" }
  | { status: "not_found" }
  | { status: "api_error"; httpStatus?: number };

type LookupOptions = {
  /** Needs only the `event:read` scope. */
  token: string | undefined;
  org?: string;
  project?: string;
  runId: string;
  /** When the run started, in ms. */
  startedAt: number;
  /** How long to keep retrying, in ms. Defaults to TOTAL_MS. */
  totalMs?: number;
};

type Issue = { id: string; shortId: string; title?: string; permalink?: string; firstSeen?: string };
type IssueEvent = {
  eventID: string;
  fingerprints?: string[];
  metadata?: { type?: string; value?: string };
};

class HttpError extends Error {
  constructor(readonly status: number) {
    super(`HTTP ${status}`);
  }
}

/**
 * Finds the event the demo target reported for a run. Never throws, and never logs or returns the token.
 *
 * Sentry has no search by fingerprint. Each run gets its own issue, though, and an event lists its grouping
 * hashes, so this checks the project's newest issues for the hash of `["demo", runId]`.
 */
export async function findRunEvent(options: LookupOptions, fetchFn: typeof fetch = fetch): Promise<SentryLookup> {
  const token = options.token?.trim();
  if (!token) {
    return { status: "no_token" };
  }
  const org = options.org?.trim() || DEFAULT_ORG;
  const project = options.project?.trim() || DEFAULT_PROJECT;
  // Both paths accept slugs. An empty `statsPeriod` leaves out stats; this endpoint rejects most other values.
  const newestIssues = `/projects/${encodeURIComponent(org)}/${encodeURIComponent(project)}/issues/?${new URLSearchParams({ query: "", sort: "new", statsPeriod: "", limit: "10" })}`;
  const latestEvent = (issueId: string) =>
    `/organizations/${encodeURIComponent(org)}/issues/${encodeURIComponent(issueId)}/events/latest/`;
  const hash = fingerprintHash(["demo", options.runId]);
  const deadline = Date.now() + (options.totalMs ?? TOTAL_MS);
  const otherRuns = new Set<string>();

  const get = async (path: string): Promise<unknown> => {
    const response = await fetchFn(API_URL + path, {
      headers: { authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(Math.max(1, Math.min(REQUEST_TIMEOUT_MS, deadline - Date.now()))),
    });
    if (!response.ok) {
      throw new HttpError(response.status);
    }
    return await response.json();
  };

  const check = async (): Promise<SentryEvent | null> => {
    const issues = (await get(newestIssues)) as Issue[];
    for (const issue of issues) {
      const isOld = Date.parse(issue.firstSeen ?? "") < options.startedAt - CLOCK_SKEW_MS;
      if (isOld || otherRuns.has(issue.id)) {
        continue;
      }
      const event = (await get(latestEvent(issue.id)).catch((error) => {
        if (error instanceof HttpError && error.status === 404) {
          return null; // The issue is listed, but its event isn't indexed yet.
        }
        throw error;
      })) as IssueEvent | null;
      if (event?.fingerprints?.includes(hash)) {
        return describe(issue, event, org);
      }
      if (event) {
        otherRuns.add(issue.id);
      }
    }
    return null;
  };

  let checked = false;
  while (true) {
    let failure: SentryLookup | undefined;
    try {
      const event = await check();
      if (event) {
        return { status: "found", event };
      }
      checked = true;
    } catch (error) {
      // Timers can fire a little early, hence the margin.
      if (checked && !(error instanceof HttpError) && Date.now() >= deadline - 50) {
        return { status: "not_found" }; // Our own time limit cut this check off. Earlier ones worked.
      }
      const httpStatus = error instanceof HttpError ? error.status : undefined;
      // Only the status or error name: a fetch error's message can quote the authorization header.
      console.warn(`Sentry lookup failed: ${httpStatus ? `HTTP ${httpStatus}` : error instanceof Error ? error.name : "unknown error"}`);
      failure = { status: "api_error", ...(httpStatus && { httpStatus }) };
      if (httpStatus && httpStatus < 500 && httpStatus !== 429) {
        return failure; // A bad token, org or project. Retrying won't help.
      }
    }
    if (Date.now() + RETRY_WAIT_MS >= deadline) {
      return failure ?? { status: "not_found" };
    }
    await new Promise((resolve) => setTimeout(resolve, RETRY_WAIT_MS));
  }
}

/** The grouping hash Sentry gives a custom fingerprint: the md5 of its values, joined with nothing between them. */
export function fingerprintHash(values: string[]): string {
  return md5(values.join(""));
}

function describe(issue: Issue, event: IssueEvent, org: string): SentryEvent {
  const { type, value } = event.metadata ?? {};
  return {
    issueId: issue.shortId,
    // The dashboard renders this as a link, so only accept https.
    issueUrl: issue.permalink?.startsWith("https://")
      ? issue.permalink
      : `https://${org}.sentry.io/issues/${encodeURIComponent(issue.id)}/`,
    eventId: event.eventID,
    error: [type, value].filter(Boolean).join(": ") || issue.title || "Unknown error",
  };
}
