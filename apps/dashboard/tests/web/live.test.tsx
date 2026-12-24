import { act, fireEvent, render, screen, within } from "@testing-library/react";
import type { ConvexReactClient } from "convex/react";
import { beforeEach, expect, test, vi } from "vitest";
import { SEED_INCIDENTS } from "../../convex/lib/seedData";
import type { TriggerResult } from "../../convex/playground";
import { App } from "../../src/App";
import { DashboardProvider } from "../../src/data/DashboardData";
import type { Run } from "../../src/lib/run";

// The dashboard with Convex. The Convex hooks are mocked, so each test decides what the server says.

const convex = vi.hoisted(() => ({
  socket: { isWebSocketConnected: true, hasEverConnected: true, connectionRetries: 0 },
  results: {} as Record<string, unknown>,
  queries: {} as Record<string, { args: unknown }>,
  trigger: vi.fn<(args: { scenario: string }) => Promise<TriggerResult>>(),
}));

vi.mock("convex/react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("convex/react")>()),
  ConvexProvider: ({ children }: { children: React.ReactNode }) => children,
  useConvexConnectionState: () => convex.socket,
  useAction: () => convex.trigger,
  useQueries: (queries: typeof convex.queries) => {
    convex.queries = queries;
    return convex.results;
  },
}));

const app = () => (
  <DashboardProvider setup={{ client: {} as ConvexReactClient }}>
    <App />
  </DashboardProvider>
);

const RUN: Run = {
  runId: "vip-coupon-1",
  scenario: "vip-coupon",
  mode: "live",
  status: "running",
  currentStep: "triggered",
  updates: [],
};

beforeEach(() => {
  convex.socket = { isWebSocketConnected: true, hasEverConnected: true, connectionRetries: 0 };
  convex.results = {};
  convex.trigger.mockReset();
});

test.each([
  ["loading", undefined, /while Convex loads/],
  ["failing", new Error("boom"), /could not load the incidents/],
  ["empty", [], /has no incidents yet/],
])("a %s incidents query falls back to the bundled seed", (_, incidents, note) => {
  convex.results = { incidents };
  render(app());
  for (const { title } of SEED_INCIDENTS) {
    expect(screen.getByRole("heading", { name: title })).toBeInTheDocument();
  }
  expect(screen.getByText(note)).toBeInTheDocument();
});

test("incidents from Convex replace the bundled ones", () => {
  convex.results = { incidents: [{ ...SEED_INCIDENTS[0]!, title: "From the server" }] };
  render(app());
  expect(screen.getAllByRole("heading", { level: 2 }).map((heading) => heading.textContent)).toEqual([
    "From the server",
  ]);
  expect(screen.getByText("Loaded from Convex.")).toBeInTheDocument();
});

test("a playground run streams from its Convex row", async () => {
  window.location.hash = "#/playground";
  convex.trigger.mockResolvedValue({ runId: RUN.runId });
  const { rerender } = render(app());
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Trigger Live Crash" })));

  expect(convex.trigger).toHaveBeenCalledWith({ scenario: "vip-coupon" });
  expect(convex.queries.run?.args).toEqual({ runId: RUN.runId });
  expect(screen.getByText(RUN.runId)).toBeInTheDocument();
  expect(screen.getByText("via Convex")).toBeInTheDocument();

  convex.results = { run: RUN };
  rerender(app());
  expect(screen.getByText("Trying live crash")).toBeInTheDocument();

  convex.results = {
    run: {
      ...RUN,
      currentStep: "sentry_caught",
      updates: [{ step: "triggered", at: 1, source: "live", detail: "The demo target crashed with HTTP 500." }],
    },
  };
  rerender(app());
  expect(screen.getByText("Live crash")).toBeInTheDocument();
  expect(screen.getByText("live")).toBeInTheDocument();
  expect(screen.getByText("The demo target crashed with HTTP 500.")).toBeInTheDocument();
});

test("the reproduce step shows sandbox progress while it is running", async () => {
  window.location.hash = "#/playground";
  convex.trigger.mockResolvedValue({ runId: RUN.runId });
  convex.results = {
    run: {
      ...RUN,
      currentStep: "reproduced",
      progress: "Installing, building, and running the crash…",
      updates: [
        { step: "triggered", at: 1, source: "live", detail: "Crashed." },
        { step: "sentry_caught", at: 2, source: "simulated", detail: "Simulated." },
        { step: "blamed", at: 3, source: "seeded", detail: "Blamed." },
        { step: "checkpoint_found", at: 4, source: "seeded", detail: "Checkpoint." },
      ],
    },
  };
  render(app());
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Trigger Live Crash" })));
  expect(screen.getAllByText("Installing, building, and running the crash…").length).toBeGreaterThan(0);
  expect(screen.getByText("Reproduced")).toBeInTheDocument();
});

test("a run found in Sentry links to its issue and shows the event id", async () => {
  window.location.hash = "#/playground";
  convex.trigger.mockResolvedValue({ runId: RUN.runId });
  const sentryIssueUrl = "https://charancodes.sentry.io/issues/7/";
  convex.results = {
    run: {
      ...RUN,
      currentStep: "blamed",
      sentryIssueId: "CRASHTRAIL-DEMO-7",
      sentryEventId: "abc123",
      sentryIssueUrl,
      updates: [
        { step: "triggered", at: 1, source: "live", detail: "Crashed." },
        { step: "sentry_caught", at: 2, source: "live", detail: "Recorded." },
      ],
    },
  };
  render(app());
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Trigger Live Crash" })));
  expect(screen.getByRole("link", { name: /CRASHTRAIL-DEMO-7/ })).toHaveAttribute("href", sentryIssueUrl);
  expect(screen.getByText("abc123")).toBeInTheDocument();
});

test("a run that Convex can't start is simulated in the browser, and says so", async () => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  window.location.hash = "#/playground";
  convex.trigger.mockRejectedValue(new Error("offline"));
  render(app());
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Trigger Live Crash" })));
  expect(screen.getByRole("alert")).toHaveTextContent("simulated in your browser");
  expect(screen.getByText(/^local-vip-coupon-/)).toBeInTheDocument();
});

test("while Convex is unreachable, a run starts locally without waiting for it", async () => {
  convex.socket = { isWebSocketConnected: false, hasEverConnected: false, connectionRetries: 5 };
  window.location.hash = "#/playground";
  render(app());
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Trigger Live Crash" })));
  expect(convex.trigger).not.toHaveBeenCalled();
  expect(screen.getByText(/^local-vip-coupon-/)).toBeInTheDocument();
});

test("a throttled run says to slow down, keeps the current run, and is not simulated", async () => {
  window.location.hash = "#/playground";
  convex.trigger.mockResolvedValueOnce({ runId: RUN.runId });
  render(app());
  const button = screen.getByRole("button", { name: "Trigger Live Crash" });
  await act(async () => fireEvent.click(button));

  convex.trigger.mockResolvedValueOnce({ runId: null, retryAfterMs: 2100 });
  await act(async () => fireEvent.click(button));
  expect(screen.getByRole("alert")).toHaveTextContent("Slow down a little. Try again in 3 seconds.");
  expect(screen.getByText(RUN.runId)).toBeInTheDocument();
  expect(screen.queryByText(/^local-/)).not.toBeInTheDocument();
  expect(button).toBeEnabled();
});

test("recent runs show each run's scenario, mode, status and time, and update live", () => {
  window.location.hash = "#/playground";
  const startedAt = Date.parse("2026-12-23T04:00:00Z");
  const recent = { ...RUN, _id: "1", _creationTime: startedAt };
  convex.results = { recentRuns: [] };
  const { rerender } = render(app());
  const list = within(screen.getByRole("region", { name: "Recent runs" }));
  expect(list.getByText("No runs yet.")).toBeInTheDocument();

  convex.results = { recentRuns: [recent] };
  rerender(app());
  expect(list.getByText("VIP Coupon Missing Discount")).toBeInTheDocument();
  expect(list.getByText("Trying live crash")).toBeInTheDocument();
  expect(list.getByText("Running")).toBeInTheDocument();
  expect(list.getByRole("time")).toHaveAttribute("datetime", "2026-12-23T04:00:00.000Z");

  convex.results = { recentRuns: [{ ...recent, mode: "simulated", status: "completed" }] };
  rerender(app());
  expect(list.getByText("Simulated run")).toBeInTheDocument();
  expect(list.getByText("Completed")).toBeInTheDocument();
});

test("a failing recent runs query only hides the list", () => {
  window.location.hash = "#/playground";
  convex.results = { recentRuns: new Error("boom") };
  render(app());
  expect(screen.queryByRole("region", { name: "Recent runs" })).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Trigger Live Crash" })).toBeEnabled();
});
