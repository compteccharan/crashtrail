import { useEffect, useRef, useState } from "react";
import { useAccount, type Account } from "../auth/Account";

const BUTTON =
  "h-8 rounded-md border border-line-strong px-3 text-[13px] font-medium whitespace-nowrap hover:bg-raised disabled:opacity-60";

/** Optional WorkOS sign-in. Nothing in the dashboard needs it. */
export function SignInSlot() {
  const account = useAccount();
  return account ? <AccountControls account={account} /> : <SignInPlaceholder />;
}

function AccountControls({ account: { user, loading, signIn, signOut } }: { account: Account }) {
  if (user) {
    return (
      <div role="group" aria-label="Account" className="flex min-w-0 items-center gap-2">
        <span title={user.email} className="max-w-20 truncate text-[13px] text-muted sm:max-w-40">
          {user.name}
        </span>
        <button type="button" onClick={signOut} className={BUTTON}>
          Sign out
        </button>
      </div>
    );
  }
  return (
    <button type="button" disabled={loading} onClick={signIn} className={BUTTON}>
      Sign in <span className="hidden sm:inline">with WorkOS</span>
    </button>
  );
}

/** Shown when sign-in is not configured. */
function SignInPlaceholder() {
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
        className={BUTTON}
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
