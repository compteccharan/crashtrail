import { ArrowLeft } from "lucide-react";
import type { ReactNode } from "react";
import type { Step } from "../../convex/lib/steps";
import { DiffView } from "../components/DiffView";
import { IncidentSourceNote } from "../components/IncidentSourceNote";
import { StepMarker } from "../components/StepMarker";
import { Badge, ExternalLink, Fact, Facts, Identifier } from "../components/ui";
import { useDashboard, type Incident } from "../data/DashboardData";
import { REPRO_LABELS, splitPrompt, timelineEntry, trailLabel } from "../lib/incident";

export function IncidentPage({ scenario }: { scenario: string }) {
  const { incidents } = useDashboard();
  const incident = incidents.find((entry) => entry.scenario === scenario);

  return (
    <>
      <a href="#/incidents" className="mb-6 inline-flex items-center gap-1.5 text-[13px] text-muted hover:text-fg">
        <ArrowLeft size={14} aria-hidden />
        All incidents
      </a>
      {incident ? (
        <Trace incident={incident} />
      ) : (
        <>
          <h1 className="text-2xl font-semibold tracking-tight">Incident not found</h1>
          <p className="mt-2 text-muted">There is no incident called "{scenario}".</p>
        </>
      )}
    </>
  );
}

type TraceStep = { id: string; title: string; step: Step; body: ReactNode };

function Trace({ incident }: { incident: Incident }) {
  const trail = trailLabel(incident.trailUrl);
  const steps: TraceStep[] = [
    { id: "sentry", title: "Sentry Error", step: "sentry_caught", body: <SentryError incident={incident} /> },
    { id: "blame", title: "Stack Frame & git blame", step: "blamed", body: <Blame incident={incident} /> },
    {
      id: "commit",
      title: `Entire Commit & ${trail}`,
      step: "checkpoint_found",
      body: <Commit incident={incident} trail={trail} />,
    },
    {
      id: "prompt",
      title: "Checkpoint & Culprit AI Prompt",
      step: "checkpoint_found",
      body: <Prompt incident={incident} />,
    },
    { id: "repro", title: "Sandbox Repro", step: "reproduced", body: <Repro incident={incident} /> },
    { id: "fix", title: "Fix Trail Proposal", step: "fix_ready", body: <Fix incident={incident} /> },
  ];

  return (
    <>
      <header className="mb-10 max-w-3xl">
        <h1 className="text-2xl font-semibold tracking-tight text-balance">{incident.title}</h1>
        <p className="mt-3 font-mono text-[13px] leading-5 wrap-anywhere text-danger">
          {incident.errorType}: {incident.errorMessage}
        </p>
      </header>

      <div className="lg:grid lg:grid-cols-[13rem_minmax(0,1fr)] lg:gap-12">
        <nav aria-label="Trace steps" className="hidden lg:block">
          <ol className="sticky top-24 space-y-1 text-[13px]">
            {steps.map(({ id, title }, index) => (
              <li key={id}>
                {/* A button, not a link: the URL hash belongs to the router. */}
                <button
                  type="button"
                  onClick={() => document.getElementById(`trace-${id}`)?.scrollIntoView({ behavior: "smooth" })}
                  className="flex w-full gap-3 rounded py-1 text-left leading-5 text-muted hover:text-fg"
                >
                  <span className="font-mono text-faint">{index + 1}</span>
                  {title}
                </button>
              </li>
            ))}
          </ol>
        </nav>

        <ol>
          {steps.map(({ id, title, step, body }, index) => {
            const { status, note } = timelineEntry(incident, step);
            return (
              <li key={id} id={`trace-${id}`} className="relative flex scroll-mt-28 gap-3 pb-6 last:pb-0 sm:scroll-mt-20 sm:gap-5">
                {index < steps.length - 1 && (
                  <span aria-hidden className="absolute top-7 bottom-0 left-3.5 w-px bg-line-strong" />
                )}
                <StepMarker state={status} number={index + 1} />
                <section aria-labelledby={`title-${id}`} className="min-w-0 flex-1 rounded-lg border border-line bg-surface">
                  <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-line px-4 py-3">
                    <h2 id={`title-${id}`} className="font-medium">
                      {title}
                    </h2>
                    {note && <Badge tone={status === "skipped" ? "warning" : "neutral"}>{note}</Badge>}
                  </div>
                  <div className="space-y-4 p-4 leading-6">{body}</div>
                </section>
              </li>
            );
          })}
        </ol>
      </div>
      <IncidentSourceNote />
    </>
  );
}

function SentryError({ incident }: { incident: Incident }) {
  const triggerNote = timelineEntry(incident, "triggered").note;
  return (
    <>
      <p className="font-mono text-[13px] wrap-anywhere text-danger">
        {incident.errorType}: {incident.errorMessage}
      </p>
      <Facts>
        <Fact label="Endpoint">
          <code className="font-mono text-[13px]">{incident.endpoint}</code>
        </Fact>
        <Fact label="Issue">
          {incident.sentryIssueId && incident.sentryIssueUrl ? (
            <ExternalLink href={incident.sentryIssueUrl}>{incident.sentryIssueId}</ExternalLink>
          ) : (
            (incident.sentryIssueId ?? <span className="text-warning">No Sentry issue yet</span>)
          )}
        </Fact>
        {incident.sentryEventId && (
          <Fact label="Event">
            <Identifier value={incident.sentryEventId} label="event ID" />
          </Fact>
        )}
        {triggerNote && <Fact label="Trigger">{triggerNote}</Fact>}
      </Facts>
    </>
  );
}

function Blame({ incident }: { incident: Incident }) {
  return (
    <>
      <figure className="overflow-hidden rounded-md border border-line bg-bg font-mono text-[13px]">
        <figcaption className="border-b border-line px-3 py-2 text-xs wrap-anywhere text-muted">
          {incident.frameFile}:{incident.frameLine}
        </figcaption>
        <pre tabIndex={0} aria-label="Crashing line" className="overflow-x-auto bg-danger/10 px-3 py-2 leading-6">
          <span aria-hidden className="mr-4 text-faint select-none">
            {incident.frameLine}
          </span>
          {incident.frameCode}
        </pre>
      </figure>
      <Facts>
        <Fact label="Last changed in">
          <Identifier value={incident.blamedCommitSha} label="commit SHA" />
        </Fact>
      </Facts>
    </>
  );
}

function Commit({ incident, trail }: { incident: Incident; trail: string }) {
  return (
    <>
      <p className="font-medium">{incident.blamedCommitMessage}</p>
      <Facts>
        <Fact label="Commit">
          <Identifier value={incident.blamedCommitSha} label="commit SHA" />
        </Fact>
        <Fact label="Trail">
          <ExternalLink href={incident.trailUrl}>{trail}</ExternalLink>
        </Fact>
        {incident.prUrl && (
          <Fact label="Pull request">
            <ExternalLink href={incident.prUrl}>{incident.prUrl.replace("https://github.com/", "")}</ExternalLink>
          </Fact>
        )}
      </Facts>
    </>
  );
}

function Prompt({ incident }: { incident: Incident }) {
  const { before, match, after } = splitPrompt(incident.culpritPrompt.trim(), incident.transcriptSnippet);
  return (
    <>
      <Facts>
        <Fact label="Checkpoint">
          <Identifier value={incident.checkpointId} label="checkpoint ID" />
        </Fact>
      </Facts>
      <blockquote className="rounded-md border border-line bg-bg p-4 font-mono text-[13px] leading-6 wrap-anywhere whitespace-pre-wrap text-muted">
        {before}
        {match && <mark className="rounded-sm bg-warning/20 text-fg">{match}</mark>}
        {after}
      </blockquote>
      {!match && incident.transcriptSnippet && (
        <p className="text-muted">Transcript excerpt: "{incident.transcriptSnippet}"</p>
      )}
    </>
  );
}

function Repro({ incident }: { incident: Incident }) {
  const { label, tone } = REPRO_LABELS[incident.reproStatus];
  return (
    <>
      <Badge tone={tone}>{label}</Badge>
      <p className="rounded-md border border-line bg-bg p-3 font-mono text-[13px] leading-6 wrap-anywhere">
        {incident.sandboxRepro?.output ?? incident.reproOutput}
      </p>
      {incident.sandboxRepro && (
        <Facts>
          <Fact label="Playground run">
            <Identifier value={incident.sandboxRepro.runId} label="run ID" />
          </Fact>
        </Facts>
      )}
    </>
  );
}

function Fix({ incident }: { incident: Incident }) {
  return (
    <>
      <div>
        <h3 className="font-medium">Diagnosis</h3>
        <p className="mt-1 max-w-prose text-muted">{incident.diagnosis}</p>
      </div>
      <div>
        <h3 className="font-medium">Proposed change</h3>
        <p className="mt-1 max-w-prose text-muted">{incident.fixProposal.summary}</p>
      </div>
      <DiffView diff={incident.fixProposal.diff} />
    </>
  );
}
