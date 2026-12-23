import { useEffect, useRef, useState } from "react";

/** A place for WorkOS AuthKit later. Nothing in the dashboard depends on it. */
export function SignInSlot() {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) {
      return;
    }
    const onPointerDown = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
        button.current?.focus();
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  return (
    <div ref={root} className="relative">
      <button
        ref={button}
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="h-8 rounded-md border border-line-strong px-3 text-[13px] font-medium whitespace-nowrap hover:bg-raised"
      >
        Sign in<span className="hidden sm:inline"> with WorkOS</span>
      </button>
      {open && (
        <div
          role="status"
          className="absolute top-10 right-0 z-20 w-64 rounded-md border border-line-strong bg-surface p-3 text-[13px] leading-5 shadow-lg"
        >
          <p className="font-medium">You don't need an account</p>
          <p className="mt-1 text-muted">WorkOS sign-in isn't connected yet. Every page works without it.</p>
        </div>
      )}
    </div>
  );
}
