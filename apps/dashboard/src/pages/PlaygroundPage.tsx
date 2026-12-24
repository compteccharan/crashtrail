import { ArrowRight, Play } from "lucide-react";
import { useState } from "react";
import { buildCrashRequest, type Scenario } from "../../convex/lib/scenarios";
import type { Step } from "../../convex/lib/steps";
import { useAccount } from "../auth/Account";
import { StepMarker } from "../components/StepMarker";
import { Badge, ExternalLink, Fact, Facts, Identifier, PageHeader, type Tone } from "../components/ui";
import { useDashboard, type Playground } from "../data/DashboardData";
import { trailLabel } from "../lib/incident";
import { incidentHref } from "../lib/router";
import { runMode, runSteps, STEP_LABELS, type Run, type RunStep, type RunUpdate } from "../lib/run";

const SCENARIOS: { id: Scenario; title: string; description: string }[] = [
  {
    id: "vip-coupon",
    title: "VIP Coupon Missing Discount",
    description: "A VIP coupon arrives without its discount object.",
  },
  {
    id: "guest-invoice",
    title: "Guest Checkout Null Timezone",
    description: "A guest has no billing profile, so there is no timezone to read.",
  },
];

const MODES: Record<ReturnType<typeof runMode>, { label: string; tone: Tone }> = {
  live: { label: "Live crash", tone: "success" },
  attempting: { label: "Trying live crash", tone: "neutral" },
  simulated: { label: "Simulated run", tone: "warning" },
};

const STATUSES: Record<Run["status"], { label: string; tone: Tone }> = {
  running: { label: "Running", tone: "neutral" },
  completed: { label: "Completed", tone: "success" },
  failed: { label: "Failed", tone: "danger" },
};

const RUN_TIME = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

const SOURCES: Record<RunUpdate["source"], { label: string; tone: Tone }> = {
  live: { label: "live", tone: "success" },
  seeded: { label: "seeded", tone: "neutral" },
  simulated: { label: "simulated", tone: "warning" },
};

export function PlaygroundPage() {
  const { connection, playground } = useDashboard();
  const account = useAccount();
  const [scenario, setScenario] = useState<Scenario>(playground.active?.scenario ?? "vip-coupon");
  const request = buildCrashRequest(scenario, "<runId>");

  return (
    <>
      <PageHeader title="Playground">
        Send a crashing request and follow it through the pipeline. Each step says whether its result is live, seeded or
        simulated.
      </PageHeader>

      <div className="grid gap-8 lg:grid-cols-[22rem_minmax(0,1fr)] lg:gap-12">
        <div className="min-w-0">
          <fieldset>
            <legend className="mb-3 font-medium">Scenario</legend>
            <div className="space-y-2">
              {SCENARIOS.map(({ id, title, description }) => (
                <label
                  key={id}
                  className="flex gap-3 rounded-lg border border-line bg-surface p-3.5 hover:border-line-strong has-checked:border-fg"
                >
                  <input
                    type="radio"
                    name="scenario"
                    value={id}
                    checked={scenario === id}
                    onChange={() => setScenario(id)}
                    aria-label={title}
                    aria-describedby={`about-${id}`}
                    className="mt-1 accent-fg"
                  />
                  <span>
                    <span className="font-medium">{title}</span>
                    <span id={`about-${id}`} className="mt-0.5 block text-[13px] leading-5 text-muted">
                      {description}
                    </span>
                  </span>
                </label>
              ))}
            </div>
          </fieldset>

          <button
            type="button"
            disabled={playground.starting}
            onClick={() => void playground.trigger(scenario)}
            className="mt-4 flex h-10 w-full items-center justify-center gap-2 rounded-md bg-fg font-medium text-bg hover:opacity-90 disabled:opacity-60"
          >
            <Play size={14} aria-hidden />
            {playground.starting ? "Starting…" : "Trigger Live Crash"}
          </button>
          {connection !== "connected" && (
            <p className="mt-3 text-[13px] leading-5 text-muted">
              Convex isn't connected, so the run is simulated in your browser. No request is sent.
            </p>
          )}

          <h2 className="mt-8 mb-2 font-medium">Crash request</h2>
          <pre
            tabIndex={0}
            aria-label="Crash request"
            className="overflow-x-auto rounded-md border border-line bg-surface p-3 font-mono text-xs leading-5 text-muted"
          >
            {`POST ${request.path}\n\n${JSON.stringify(request.body, null, 2)}`}
          </pre>

          {account?.convexAuth === "rejected" && (
            <p className="mt-8 text-[13px] leading-5 text-warning">
              You're signed in, but Convex didn't accept the sign-in, so your runs aren't being saved to "My runs".
            </p>
          )}
          {playground.myRuns && (
            <RunList
              id="my-runs"
              title="My runs"
              empty="No runs yet. Runs you start while signed in show up here."
              runs={playground.myRuns}
              activeRunId={playground.active?.runId}
              onOpen={(run) => {
                playground.open(run);
                // The run panel can be off screen, for example below this list on a phone.
                document.getElementById("run-title")?.scrollIntoView?.({ block: "nearest" });
              }}
            />
          )}
          {playground.recentRuns && (
            <RunList id="recent-runs" title="Recent runs" empty="No runs yet." runs={playground.recentRuns} />
          )}
        </div>

        <RunPanel playground={playground} />
      </div>
    </>
  );
}

function scenarioTitle(scenario: Scenario): string {
  return SCENARIOS.find(({ id }) => id === scenario)?.title ?? scenario;
}

type ListedRun = NonNullable<Playground["recentRuns"]>[number];

function RunList({
  id,
  title,
  empty,
  runs,
  activeRunId,
  onOpen,
}: {
  id: string;
  title: string;
  empty: string;
  runs: ListedRun[];
  activeRunId?: string;
  /** Makes the runs openable. */
  onOpen?: (run: ListedRun) => void;
}) {
  return (
    <section aria-labelledby={id} className="mt-8">
      <h2 id={id} className="mb-2 font-medium">
        {title}
      </h2>
      {runs.length === 0 ? (
        <p className="text-[13px] text-muted">{empty}</p>
      ) : (
        <ul className="divide-y divide-line rounded-md border border-line bg-surface">
          {runs.map((run) => {
            const mode = MODES[runMode(run)];
            const status = STATUSES[run.status];
            return (
              <li key={run._id} className="px-3 py-2.5 text-[13px]">
                {onOpen ? (
                  <button
                    type="button"
                    onClick={() => onOpen(run)}
                    aria-current={run.runId === activeRunId ? "true" : undefined}
                    className="text-left underline decoration-line-strong underline-offset-4 hover:decoration-fg aria-[current]:font-medium"
                  >
                    {scenarioTitle(run.scenario)}
                  </button>
                ) : (
                  <p>{scenarioTitle(run.scenario)}</p>
                )}
                <div className="mt-1.5 flex flex-wrap items-center gap-2">
                  <Badge tone={mode.tone}>{mode.label}</Badge>
                  <Badge tone={status.tone}>{status.label}</Badge>
                  <time dateTime={new Date(run._creationTime).toISOString()} className="ml-auto text-xs text-faint">
                    {RUN_TIME.format(run._creationTime)}
                  </time>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

function RunPanel({ playground }: { playground: Playground }) {
  const { active, starting, notice } = playground;
  const run = active?.run;
  const steps = runSteps(run);
  const mode = run && MODES[runMode(run)];
  const title = active && scenarioTitle(active.scenario);

  return (
    <section aria-labelledby="run-title" className="min-w-0">
      <div className="mb-5 border-b border-line pb-4">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <h2 id="run-title" className="scroll-mt-28 font-medium">
            {title ?? (starting ? "Starting the run" : "No run yet")}
          </h2>
          {mode && <Badge tone={mode.tone}>{mode.label}</Badge>}
          {active && <Badge>{active.origin === "convex" ? "via Convex" : "in this browser"}</Badge>}
        </div>
        <div className="mt-1.5 min-h-7 text-[13px] text-muted">
          {active?.runId ? (
            <Identifier value={active.runId} label="run ID" />
          ) : (
            !starting && "Pick a scenario and trigger a crash to fill in these steps."
          )}
        </div>
        {notice && (
          <p role="alert" className="mt-2 text-[13px] text-warning">
            {notice}
          </p>
        )}
      </div>

      <p className="sr-only" role="status">
        {announce(run)}
      </p>

      <ol>
        {steps.map((entry, index) => (
          <PipelineStep
            key={entry.step}
            entry={entry}
            number={index + 1}
            last={index === steps.length - 1}
            startedAt={run?.updates[0]?.at}
            progress={entry.state === "active" ? run?.progress : undefined}
          >
            {run && entry.state === "done" && <StepResult step={entry.step} run={run} />}
          </PipelineStep>
        ))}
      </ol>

      {run?.status === "failed" && (
        <p className="mt-4 text-danger">The run failed at this step. Trigger another crash to try again.</p>
      )}
      {run?.status === "completed" && (
        <a
          href={incidentHref(run.scenario)}
          className="mt-6 inline-flex h-9 items-center gap-2 rounded-md border border-line-strong px-3 font-medium hover:bg-raised"
        >
          Open the full trace
          <ArrowRight size={14} aria-hidden />
        </a>
      )}
    </section>
  );
}

function PipelineStep({
  entry: { step, state, update },
  number,
  last,
  startedAt,
  progress,
  children,
}: {
  entry: RunStep;
  number: number;
  last: boolean;
  startedAt?: number;
  progress?: string;
  children: React.ReactNode;
}) {
  const source = update && SOURCES[update.source];
  return (
    <li data-state={state} className="relative flex gap-4 pb-6 last:pb-0">
      {!last && (
        <span
          aria-hidden
          className={`absolute top-7 bottom-0 left-3.5 w-px transition-colors duration-500 ${
            state === "done" ? "bg-success/50" : "bg-line-strong"
          }`}
        />
      )}
      <StepMarker state={state} number={number} />
      <div className="min-w-0 flex-1 pt-0.5">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <h3 className={`font-medium ${state === "pending" ? "text-faint" : ""}`}>{STEP_LABELS[step]}</h3>
          <code className="font-mono text-xs text-faint">{step}</code>
          {source && <Badge tone={source.tone}>{source.label}</Badge>}
          {update && startedAt !== undefined && (
            <span className="ml-auto font-mono text-xs text-faint tabular-nums">
              +{((update.at - startedAt) / 1000).toFixed(1)}s
            </span>
          )}
        </div>
        {update && <p className="mt-1.5 leading-6 wrap-anywhere text-muted">{update.detail}</p>}
        {progress && <p className="mt-1.5 leading-6 wrap-anywhere text-muted">{progress}</p>}
        {children}
      </div>
    </li>
  );
}

/** What the run learned at a step, beyond the one-line detail. */
function StepResult({ step, run }: { step: Step; run: Run }) {
  if (step === "sentry_caught" && run.sentryIssueId && run.sentryIssueUrl) {
    return (
      <div className="mt-3">
        <Facts>
          <Fact label="Issue">
            <ExternalLink href={run.sentryIssueUrl}>{run.sentryIssueId}</ExternalLink>
          </Fact>
          {run.sentryEventId && (
            <Fact label="Event">
              <Identifier value={run.sentryEventId} label="event ID" />
            </Fact>
          )}
        </Facts>
      </div>
    );
  }
  if (step === "blamed" && run.blamedCommitSha) {
    return (
      <div className="mt-3">
        <Facts>
          <Fact label="Commit">
            <Identifier value={run.blamedCommitSha} label="commit SHA" />
          </Fact>
          {run.blamedCommitMessage && <Fact label="Message">{run.blamedCommitMessage}</Fact>}
        </Facts>
      </div>
    );
  }
  if (step === "checkpoint_found" && run.trailUrl) {
    return (
      <p className="mt-2">
        <ExternalLink href={run.trailUrl}>{trailLabel(run.trailUrl)}</ExternalLink>
      </p>
    );
  }
  if (step === "fix_ready" && (run.diagnosis || run.pattern)) {
    return (
      <div className="mt-3 space-y-4 rounded-lg border border-line bg-surface p-4 leading-6">
        {run.diagnosis && (
          <div>
            <h4 className="flex items-center gap-2 font-medium">
              Diagnosis <Badge>{run.diagnosis.source === "gemini" ? "Gemini" : "seeded"}</Badge>
            </h4>
            <p className="mt-1 text-muted">{run.diagnosis.text}</p>
          </div>
        )}
        {run.pattern && (
          <div>
            <h4 className="flex flex-wrap items-center gap-2 font-medium">
              Pattern: {run.pattern.title}
              <Badge>{run.pattern.source === "supermemory" ? "Supermemory" : "seeded"}</Badge>
            </h4>
            <p className="mt-1 text-muted">{run.pattern.text}</p>
          </div>
        )}
      </div>
    );
  }
  return null;
}

function announce(run: Run | undefined): string {
  if (!run) {
    return "";
  }
  if (run.status === "failed") {
    return `Run failed at: ${STEP_LABELS[run.currentStep]}`;
  }
  if (run.progress) {
    return run.progress;
  }
  const latest = run.updates.at(-1);
  return latest ? `${STEP_LABELS[latest.step]} (${latest.source})` : "Run started";
}
