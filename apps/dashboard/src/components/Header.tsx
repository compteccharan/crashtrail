import { Moon, Sun } from "lucide-react";
import { useDashboard, type Connection } from "../data/DashboardData";
import type { Route } from "../lib/router";
import { useTheme } from "../lib/theme";
import { SignInSlot } from "./SignInSlot";

const TABS = [
  { label: "Incidents", href: "#/incidents", pages: ["incidents", "incident"] },
  { label: "Playground", href: "#/playground", pages: ["playground"] },
  { label: "Plugin", href: "#/plugin", pages: ["plugin"] },
];

const CONNECTION_LABELS: Record<Connection, string> = {
  connected: "Convex connected",
  connecting: "Connecting to Convex",
  reconnecting: "Reconnecting to Convex",
  unreachable: "Convex unreachable",
  not_configured: "Convex not configured",
  invalid_url: "Convex URL invalid",
};

const CONNECTION_DOTS: Record<Connection, string> = {
  connected: "bg-success",
  connecting: "bg-warning",
  reconnecting: "bg-warning",
  unreachable: "bg-danger",
  not_configured: "bg-faint",
  invalid_url: "bg-danger",
};

export function Header({ route }: { route: Route }) {
  const { connection } = useDashboard();
  const { theme, toggle } = useTheme();
  const nextTheme = theme === "dark" ? "light" : "dark";

  return (
    <header className="sticky top-0 z-10 border-b border-line bg-bg">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-6 px-4 sm:h-14 sm:flex-nowrap sm:px-6">
        <a href="#/incidents" className="flex h-14 items-center gap-2 text-[15px] font-semibold tracking-tight">
          <img src="/favicon.svg" alt="" className="size-5" />
          CrashTrail
        </a>

        <nav aria-label="Main" className="order-last -mx-2 flex w-full gap-1 sm:order-none sm:mx-0 sm:h-full sm:w-auto">
          {TABS.map(({ label, href, pages }) => {
            const current = pages.includes(route.page);
            return (
              <a
                key={href}
                href={href}
                aria-current={current ? "page" : undefined}
                className={`-mb-px flex h-10 items-center border-b px-2 font-medium sm:h-auto ${
                  current ? "border-fg text-fg" : "border-transparent text-muted hover:text-fg"
                }`}
              >
                {label}
              </a>
            );
          })}
        </nav>

        <div className="ml-auto flex items-center gap-2">
          <span
            role="status"
            title={CONNECTION_LABELS[connection]}
            className="flex items-center gap-2 px-1 text-[13px] text-muted"
          >
            <span aria-hidden className={`size-1.5 rounded-full ${CONNECTION_DOTS[connection]}`} />
            <span className="sr-only lg:not-sr-only">{CONNECTION_LABELS[connection]}</span>
          </span>
          <button
            type="button"
            onClick={toggle}
            aria-label={`Switch to ${nextTheme} mode`}
            className="inline-flex size-8 items-center justify-center rounded-md text-muted hover:bg-raised hover:text-fg"
          >
            {theme === "dark" ? <Sun size={16} /> : <Moon size={16} />}
          </button>
          <SignInSlot />
        </div>
      </div>
    </header>
  );
}
