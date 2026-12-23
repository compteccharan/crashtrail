import { ChevronRight } from "lucide-react";
import { IncidentSourceNote } from "../components/IncidentSourceNote";
import { Badge, PageHeader } from "../components/ui";
import { useDashboard, type Incident } from "../data/DashboardData";
import { REPRO_LABELS, timelineEntry } from "../lib/incident";
import { incidentHref } from "../lib/router";

export function IncidentsPage() {
  const { incidents } = useDashboard();
  return (
    <>
      <PageHeader title="Incidents">
        Each crash is traced to the line that threw, the commit that wrote it, and the agent prompt behind that commit.
      </PageHeader>
      <ul className="divide-y divide-line overflow-hidden rounded-lg border border-line bg-surface">
        {incidents.map((incident) => (
          <IncidentRow key={incident.scenario} incident={incident} />
        ))}
      </ul>
      <IncidentSourceNote />
    </>
  );
}

function IncidentRow({ incident }: { incident: Incident }) {
  const repro = REPRO_LABELS[incident.reproStatus];
  return (
    <li>
      <a
        href={incidentHref(incident.scenario)}
        className="group flex items-center gap-4 p-4 -outline-offset-2 hover:bg-raised sm:px-5"
      >
        <div className="min-w-0 flex-1">
          <h2 className="text-[15px] font-medium text-pretty">{incident.title}</h2>
          <p className="mt-1.5 font-mono text-[13px] leading-5 wrap-anywhere text-danger">
            {incident.errorType}: {incident.errorMessage}
          </p>
          <p className="mt-2 flex flex-wrap gap-x-4 gap-y-1 font-mono text-xs leading-5 text-muted">
            <span className="wrap-anywhere">{incident.endpoint}</span>
            <span className="wrap-anywhere">
              {incident.frameFile}:{incident.frameLine}
            </span>
            <span>{incident.blamedCommitSha.slice(0, 7)}</span>
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            {incident.sentryIssueId ? <Badge>{incident.sentryIssueId}</Badge> : <Badge tone="warning">No Sentry issue yet</Badge>}
            <Badge tone={repro.tone}>{timelineEntry(incident, "reproduced").note ?? repro.label}</Badge>
            <Badge>Fix proposed</Badge>
          </div>
        </div>
        <ChevronRight size={16} aria-hidden className="shrink-0 text-faint group-hover:text-fg" />
      </a>
    </li>
  );
}
