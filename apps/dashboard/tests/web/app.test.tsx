import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, test, vi } from "vitest";
import { SEED_INCIDENTS } from "../../convex/lib/seedData";
import { STEPS } from "../../convex/lib/steps";
import { App } from "../../src/App";
import { DashboardProvider } from "../../src/data/DashboardData";
import { LOCAL_STEP_DELAY_MS } from "../../src/lib/localRun";

// The dashboard without Convex. live.test.tsx covers it with Convex.

function renderApp(hash = "") {
  window.location.hash = hash;
  return render(
    <DashboardProvider setup={{ client: null, reason: "not_configured" }}>
      <App />
    </DashboardProvider>,
  );
}

test("the landing view shows the bundled incidents on the first render", () => {
  renderApp();
  for (const { title } of SEED_INCIDENTS) {
    expect(screen.getByRole("heading", { name: title })).toBeInTheDocument();
  }
  expect(screen.getByText(/bundled seed data/)).toBeInTheDocument();
});

test("an incident opens the full trace, in order, with the real values", async () => {
  renderApp();
  const incident = SEED_INCIDENTS.find(({ scenario }) => scenario === "vip-coupon")!;
  await userEvent.click(screen.getByRole("link", { name: new RegExp(incident.title) }));

  expect((await screen.findAllByRole("heading", { level: 2 })).map((heading) => heading.textContent)).toEqual([
    "Sentry Error",
    "Stack Frame & git blame",
    "Entire Commit & Trail #31",
    "Checkpoint & Culprit AI Prompt",
    "Sandbox Repro",
    "Fix Trail Proposal",
  ]);
  const main = screen.getByRole("main");
  for (const value of [
    incident.sentryIssueId!,
    incident.blamedCommitSha,
    incident.checkpointId,
    incident.culpritPrompt.trim(),
    incident.sandboxRepro!.output,
    incident.sandboxRepro!.runId,
    incident.diagnosis,
    incident.fixProposal.summary,
  ]) {
    expect(main.textContent).toContain(value);
  }
  expect(screen.getByRole("region", { name: "Proposed diff" })).toHaveTextContent("if (!coupon.discount) {");
});

test("the guest incident links its real Sentry issue and shows the sandbox repro", () => {
  renderApp("#/incidents/guest-invoice");
  expect(screen.getByRole("link", { name: "CRASHTRAIL-DEMO-15" })).toHaveAttribute(
    "href",
    "https://charancodes.sentry.io/issues/170519171/",
  );
  expect(screen.getByText("Sentry issue CRASHTRAIL-DEMO-15")).toBeInTheDocument();
  expect(screen.queryByText("No Sentry issue yet")).not.toBeInTheDocument();
  expect(screen.queryByText(/locally/)).not.toBeInTheDocument();
  expect(screen.getByText("Reproduced in a Daytona sandbox")).toBeInTheDocument();
  expect(screen.getByText("Proposal only, not applied")).toBeInTheDocument();
});

test("an unknown incident gets a message and a way back", () => {
  renderApp("#/incidents/nope");
  expect(screen.getByRole("heading", { name: "Incident not found" })).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "All incidents" })).toHaveAttribute("href", "#/incidents");
});

test("without Convex, the playground simulates all six steps one at a time", () => {
  vi.useFakeTimers();
  renderApp("#/playground");
  fireEvent.click(screen.getByRole("radio", { name: "Guest Checkout Null Timezone" }));
  fireEvent.click(screen.getByRole("button", { name: "Trigger Live Crash" }));

  const panel = within(screen.getByRole("region", { name: "Guest Checkout Null Timezone" }));
  const states = () => panel.getAllByRole("listitem").map((item) => item.dataset.state);
  expect(panel.getByText(/^local-guest-invoice-/)).toBeInTheDocument();
  expect(panel.getByText("Simulated run")).toBeInTheDocument();

  for (let done = 0; done < STEPS.length; done++) {
    expect(states()).toEqual(STEPS.map((_, index) => (index < done ? "done" : index === done ? "active" : "pending")));
    act(() => void vi.advanceTimersByTime(LOCAL_STEP_DELAY_MS));
  }
  expect(new Set(states())).toEqual(new Set(["done"]));
  expect(panel.queryByText("live")).not.toBeInTheDocument();
  expect(panel.getByRole("link", { name: "Open the full trace" })).toHaveAttribute("href", "#/incidents/guest-invoice");
});

test("a run keeps going while another tab is open", async () => {
  vi.useFakeTimers();
  renderApp("#/playground");
  fireEvent.click(screen.getByRole("button", { name: "Trigger Live Crash" }));
  const goTo = (hash: string) =>
    act(() => {
      window.location.hash = hash;
      window.dispatchEvent(new HashChangeEvent("hashchange"));
    });

  goTo("#/plugin");
  expect(screen.getByRole("heading", { name: "Standalone plugin" })).toBeInTheDocument();
  act(() => void vi.advanceTimersByTime(LOCAL_STEP_DELAY_MS * STEPS.length));
  goTo("#/playground");
  expect(screen.getByRole("link", { name: "Open the full trace" })).toBeInTheDocument();
});

test("the WorkOS slot explains itself and blocks nothing", async () => {
  renderApp();
  await userEvent.click(screen.getByRole("button", { name: /Sign in/ }));
  expect(screen.getByText("You don't need an account")).toBeInTheDocument();
  expect(screen.getByRole("heading", { name: SEED_INCIDENTS[0]!.title })).toBeInTheDocument();

  await userEvent.keyboard("{Escape}");
  expect(screen.queryByText("You don't need an account")).not.toBeInTheDocument();
});

test("the theme starts dark, toggles, and is remembered", async () => {
  const { unmount } = renderApp();
  await userEvent.click(screen.getByRole("button", { name: "Switch to light mode" }));
  expect(document.documentElement.dataset.theme).toBe("light");
  expect(localStorage.getItem("crashtrail-theme")).toBe("light");

  unmount();
  renderApp();
  await userEvent.click(screen.getByRole("button", { name: "Switch to dark mode" }));
  expect(document.documentElement.dataset.theme).toBe("dark");
});
