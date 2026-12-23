import { useDashboard, type IncidentSource } from "../data/DashboardData";

const NOTES: Record<IncidentSource, string> = {
  convex: "Loaded from Convex.",
  convex_empty: "Convex has no incidents yet, so these come from the bundled seed data. Run npm run seed to add them.",
  convex_error: "Convex could not load the incidents, so these come from the bundled seed data.",
  connecting: "These come from the bundled seed data while Convex loads.",
  reconnecting: "These come from the bundled seed data while Convex reconnects.",
  unreachable: "Convex can't be reached, so these come from the bundled seed data.",
  not_configured: "These come from the bundled seed data. Set VITE_CONVEX_URL to load them from Convex.",
  invalid_url: "VITE_CONVEX_URL isn't a valid URL, so these come from the bundled seed data.",
};

export function IncidentSourceNote() {
  const { incidentSource } = useDashboard();
  return <p className="mt-4 text-[13px] text-faint">{NOTES[incidentSource]}</p>;
}
