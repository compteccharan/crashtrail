import { parseDiff, type DiffLine } from "../lib/diff";

const LINE_STYLES: Record<DiffLine["kind"], string> = {
  meta: "text-faint",
  hunk: "bg-raised text-muted",
  add: "bg-success/10",
  remove: "bg-danger/10",
  context: "text-muted",
};
const MARKS: Partial<Record<DiffLine["kind"], string>> = { add: "+", remove: "-" };

export function DiffView({ diff }: { diff: string }) {
  return (
    <div
      role="region"
      aria-label="Proposed diff"
      tabIndex={0}
      className="overflow-x-auto rounded-md border border-line bg-bg py-1.5 font-mono text-[13px] leading-6"
    >
      <div className="w-max min-w-full">
        {parseDiff(diff).map((line, index) => (
          <div key={index} className={`flex pr-4 ${LINE_STYLES[line.kind]}`}>
            <span aria-hidden className="w-10 shrink-0 pr-2 text-right text-faint select-none">
              {line.newLine ?? line.oldLine}
            </span>
            <span
              className={`w-5 shrink-0 text-center select-none ${line.kind === "add" ? "text-success" : "text-danger"}`}
            >
              {MARKS[line.kind]}
            </span>
            <span className="whitespace-pre">{line.text}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
