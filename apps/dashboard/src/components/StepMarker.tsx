import { Check, LoaderCircle, Minus, X } from "lucide-react";
import type { StepState } from "../lib/run";

const STYLES: Record<StepState | "skipped", string> = {
  done: "border-success/50 text-success",
  active: "border-fg text-fg",
  failed: "border-danger/60 text-danger",
  pending: "border-line-strong text-faint",
  skipped: "border-dashed border-warning/70 text-warning",
};

const LABELS: Record<StepState | "skipped", string> = {
  done: "Done",
  active: "In progress",
  failed: "Failed",
  pending: "Not started",
  skipped: "Skipped",
};

/** The round marker on a pipeline line. Its background hides the line behind it. */
export function StepMarker({ state, number }: { state: StepState | "skipped"; number: number }) {
  return (
    <span
      className={`relative flex size-7 shrink-0 items-center justify-center rounded-full border bg-bg font-mono text-xs transition-colors duration-300 ${STYLES[state]}`}
    >
      <span className="sr-only">{LABELS[state]}</span>
      <span aria-hidden>
        {state === "done" && <Check size={14} />}
        {state === "active" && <LoaderCircle size={14} className="animate-spin" />}
        {state === "failed" && <X size={14} />}
        {state === "skipped" && <Minus size={14} />}
        {state === "pending" && number}
      </span>
    </span>
  );
}
