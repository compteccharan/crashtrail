import type { Step } from "../../convex/lib/steps";
import type { Tone } from "../components/ui";
import type { Incident } from "../data/DashboardData";

export const REPRO_LABELS: Record<Incident["reproStatus"], { label: string; tone: Tone }> = {
  reproduced: { label: "Reproduced", tone: "success" },
  not_reproduced: { label: "Not reproduced", tone: "warning" },
  incomplete: { label: "Repro incomplete", tone: "warning" },
  not_attempted: { label: "Repro not attempted", tone: "neutral" },
};

/** "Trail #31" from its URL, or just "Trail" if the URL has no number. */
export function trailLabel(trailUrl: string): string {
  const number = /\/trails\/(\d+)/.exec(trailUrl)?.[1];
  return number ? `Trail #${number}` : "Trail";
}

export function timelineEntry(incident: Incident, step: Step): Incident["timeline"][number] {
  return incident.timeline.find((entry) => entry.step === step) ?? { step, status: "pending" };
}

/** Splits the prompt around the quoted snippet, so it can be highlighted in place. */
export function splitPrompt(prompt: string, snippet: string): { before: string; match: string; after: string } {
  const start = snippet ? prompt.indexOf(snippet) : -1;
  if (start < 0) {
    return { before: prompt, match: "", after: "" };
  }
  return { before: prompt.slice(0, start), match: snippet, after: prompt.slice(start + snippet.length) };
}
