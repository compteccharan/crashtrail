import { ArrowUpRight, Check, Copy } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";

export type Tone = "neutral" | "danger" | "success" | "warning";

const BADGE_TONES: Record<Tone, string> = {
  neutral: "border-line-strong text-muted",
  danger: "border-danger/40 text-danger",
  success: "border-success/40 text-success",
  warning: "border-warning/40 text-warning",
};

export function Badge({ tone = "neutral", children }: { tone?: Tone; children: ReactNode }) {
  return (
    <span
      className={`inline-flex items-center rounded border px-1.5 py-0.5 text-xs leading-4 whitespace-nowrap ${BADGE_TONES[tone]}`}
    >
      {children}
    </span>
  );
}

export function CopyButton({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) {
      return;
    }
    const timer = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(timer);
  }, [copied]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
    } catch {
      // No clipboard access, for example on a plain http page. The text can still be selected.
    }
  };

  return (
    <button
      type="button"
      onClick={copy}
      aria-label={copied ? "Copied" : `Copy ${label}`}
      className="-my-1 inline-flex size-7 shrink-0 items-center justify-center rounded text-faint hover:bg-raised hover:text-fg"
    >
      {copied ? <Check size={14} className="text-success" /> : <Copy size={14} />}
    </button>
  );
}

export function ExternalLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className="inline-flex items-center gap-1 underline decoration-line-strong underline-offset-4 hover:decoration-fg"
    >
      {children}
      <ArrowUpRight size={13} aria-hidden className="text-faint" />
    </a>
  );
}

export function PageHeader({ title, children }: { title: string; children: ReactNode }) {
  return (
    <header className="mb-8 max-w-2xl">
      <h1 className="text-2xl font-semibold tracking-tight text-balance">{title}</h1>
      <p className="mt-2 text-[15px] leading-6 text-muted">{children}</p>
    </header>
  );
}

/** A label and value list. Values can hold long ids, so they wrap anywhere. */
export function Facts({ children }: { children: ReactNode }) {
  return <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-[7.5rem_minmax(0,1fr)] sm:gap-y-2.5">{children}</dl>;
}

export function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="contents">
      <dt className="-mb-2 text-faint sm:mb-0">{label}</dt>
      <dd className="min-w-0 wrap-anywhere">{children}</dd>
    </div>
  );
}

/** An id or SHA in full, with a copy button. */
export function Identifier({ value, label }: { value: string; label: string }) {
  return (
    <span className="inline-flex max-w-full items-center gap-1">
      <code className="min-w-0 font-mono text-[13px] break-all">{value}</code>
      <CopyButton value={value} label={label} />
    </span>
  );
}

export function CodeBlock({ code, label }: { code: string; label: string }) {
  return (
    <div className="relative rounded-md border border-line bg-bg">
      <pre tabIndex={0} aria-label={label} className="overflow-x-auto p-3 pr-11 font-mono text-[13px] leading-6">
        {code}
      </pre>
      <div className="absolute top-2.5 right-2">
        <CopyButton value={code} label={label} />
      </div>
    </div>
  );
}
