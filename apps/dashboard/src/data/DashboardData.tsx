import { ConvexProvider, useAction, useConvexConnectionState, useQueries, type RequestForQueries } from "convex/react";
import type { WithoutSystemFields } from "convex/server";
import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { api } from "../../convex/_generated/api";
import type { Doc } from "../../convex/_generated/dataModel";
import type { Scenario } from "../../convex/lib/scenarios";
import { SEED_INCIDENTS } from "../../convex/lib/seedData";
import type { TriggerResult } from "../../convex/playground";
import type { ConvexSetup } from "../lib/convexClient";
import { startLocalRun } from "../lib/localRun";
import type { Run } from "../lib/run";

export type Incident = WithoutSystemFields<Doc<"incidents">>;

export type Connection =
  | "not_configured"
  | "invalid_url"
  | "connecting"
  | "unreachable"
  | "reconnecting"
  | "connected";

/** Where the incidents on screen come from, and why they are not from Convex if they are not. */
export type IncidentSource = "convex" | "convex_empty" | "convex_error" | Exclude<Connection, "connected">;

export type Playground = {
  /** The run on screen. `run` stays empty until its first snapshot arrives. */
  active: { scenario: Scenario; origin: "convex" | "local"; runId?: string; run?: Run } | null;
  starting: boolean;
  notice: string | null;
  /** The latest runs by anyone, newest first. `null` when Convex has not provided them. */
  recentRuns: Doc<"crashRuns">[] | null;
  trigger: (scenario: Scenario) => Promise<void>;
};

type DashboardData = {
  connection: Connection;
  incidents: Incident[];
  incidentSource: IncidentSource;
  playground: Playground;
};

const TRIGGER_TIMEOUT_MS = 10_000;

/** Same order as `incidents.list`: newest first. */
const BUNDLED_INCIDENTS: Incident[] = [...SEED_INCIDENTS].reverse();

const DashboardContext = createContext<DashboardData | null>(null);

export function useDashboard(): DashboardData {
  const data = useContext(DashboardContext);
  if (!data) {
    throw new Error("useDashboard needs a DashboardProvider");
  }
  return data;
}

export function DashboardProvider({ setup, children }: { setup: ConvexSetup; children: ReactNode }) {
  if (!setup.client) {
    return <BundledProvider reason={setup.reason}>{children}</BundledProvider>;
  }
  return (
    <ConvexProvider client={setup.client}>
      <LiveProvider>{children}</LiveProvider>
    </ConvexProvider>
  );
}

function BundledProvider({ reason, children }: { reason: "not_configured" | "invalid_url"; children: ReactNode }) {
  const { state, trigger } = useRunController(null);
  return (
    <DashboardContext
      value={{
        connection: reason,
        incidents: BUNDLED_INCIDENTS,
        incidentSource: reason,
        playground: { ...state, recentRuns: null, trigger },
      }}
    >
      {children}
    </DashboardContext>
  );
}

function LiveProvider({ children }: { children: ReactNode }) {
  const socket = useConvexConnectionState();
  const connection: Connection = socket.isWebSocketConnected
    ? "connected"
    : socket.hasEverConnected
      ? "reconnecting"
      : socket.connectionRetries > 1
        ? "unreachable"
        : "connecting";

  const triggerLiveCrash = useAction(api.playground.triggerLiveCrash);
  const { state, trigger } = useRunController(connection === "connected" ? triggerLiveCrash : null);
  const remoteRunId = state.active?.origin === "convex" ? state.active.runId : undefined;

  // `useQueries` returns errors instead of throwing them, so a failing query can't blank the page.
  const queries = useMemo<RequestForQueries>(
    () => ({
      incidents: { query: api.incidents.list, args: {} },
      recentRuns: { query: api.playground.listRuns, args: {} },
      ...(remoteRunId && { run: { query: api.playground.getRun, args: { runId: remoteRunId } } }),
    }),
    [remoteRunId],
  );
  const results = useQueries(queries);
  const incidents: Incident[] | Error | undefined = results.incidents;
  const run: Run | Error | null | undefined = results.run;
  const recentRuns: Doc<"crashRuns">[] | Error | undefined = results.recentRuns;

  let incidentSource: IncidentSource;
  if (incidents instanceof Error) {
    incidentSource = "convex_error";
  } else if (incidents) {
    incidentSource = incidents.length > 0 ? "convex" : "convex_empty";
  } else {
    incidentSource = connection === "connected" ? "connecting" : connection;
  }

  const playground: Playground = {
    ...state,
    recentRuns: recentRuns instanceof Error ? null : (recentRuns ?? null),
    trigger,
  };
  if (state.active && remoteRunId) {
    if (run instanceof Error) {
      playground.notice = "Convex could not load this run. Trigger another crash to try again.";
    } else if (run) {
      playground.active = { ...state.active, run };
    }
  }

  return (
    <DashboardContext
      value={{
        connection,
        incidents: incidentSource === "convex" ? (incidents as Incident[]) : BUNDLED_INCIDENTS,
        incidentSource,
        playground,
      }}
    >
      {children}
    </DashboardContext>
  );
}

type StartRemote = (args: { scenario: Scenario }) => Promise<TriggerResult>;

/**
 * Starts runs on Convex when `startRemote` is given, and in the browser otherwise or when that fails.
 * A throttled run does not start at all.
 */
function useRunController(startRemote: StartRemote | null) {
  const [state, setState] = useState<Omit<Playground, "trigger" | "recentRuns">>({
    active: null,
    starting: false,
    notice: null,
  });
  const attempt = useRef(0);
  const stopLocalRun = useRef<(() => void) | null>(null);

  useEffect(
    () => () => {
      attempt.current++;
      stopLocalRun.current?.();
    },
    [],
  );

  const trigger = async (scenario: Scenario) => {
    const id = ++attempt.current;
    stopLocalRun.current?.();
    let notice: string | null = null;

    if (startRemote) {
      // A throttled trigger puts this run back on screen. A local run can't resume: it was just stopped.
      const previous = state.active?.origin === "convex" ? state.active : null;
      setState({ active: null, starting: true, notice: null });
      try {
        const result = await withTimeout(startRemote({ scenario }), TRIGGER_TIMEOUT_MS);
        if (id !== attempt.current) {
          return;
        }
        if (result.runId === null) {
          setState({ active: previous, starting: false, notice: slowDownNotice(result.retryAfterMs) });
        } else {
          setState({ active: { scenario, origin: "convex", runId: result.runId }, starting: false, notice: null });
        }
        return;
      } catch (error) {
        if (id !== attempt.current) {
          return;
        }
        console.warn("Convex could not start the run", error);
        notice = "Convex did not start the run, so this one is simulated in your browser.";
      }
    }

    stopLocalRun.current = startLocalRun(scenario, (run) =>
      setState({ active: { scenario, origin: "local", runId: run.runId, run }, starting: false, notice }),
    );
  };

  return { state, trigger };
}

function slowDownNotice(retryAfterMs: number): string {
  const seconds = Math.ceil(retryAfterMs / 1000);
  return `Slow down a little. Try again in ${seconds} ${seconds === 1 ? "second" : "seconds"}.`;
}

async function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`No answer after ${ms} ms`)), ms);
  });
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    clearTimeout(timer);
  }
}
