import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ConvexReactClient } from "convex/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { TriggerResult } from "../../convex/playground";
import { App } from "../../src/App";
import { restoreRoute } from "../../src/auth/Account";
import { readAuthKitConfig } from "../../src/auth/config";
import { DashboardProvider } from "../../src/data/DashboardData";
import type { Run } from "../../src/lib/run";

// The dashboard with sign-in configured. The AuthKit SDK and the Convex auth provider are real. Only WorkOS's
// HTTP API, the Convex server and the two calls that leave the page are faked.

const fake = vi.hoisted(() => ({
  results: {} as Record<string, unknown>,
  queries: {} as Record<string, unknown>,
  convexAcceptsToken: true,
  trigger: vi.fn<(args: { scenario: string }) => Promise<TriggerResult>>(),
  signIn: vi.fn<(options: unknown) => Promise<void>>(),
  signOut: vi.fn<(options: unknown) => void>(),
  endSession: async () => {},
}));

vi.mock("convex/react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("convex/react")>()),
  useConvexConnectionState: () => ({ isWebSocketConnected: true, hasEverConnected: true, connectionRetries: 0 }),
  useAction: () => fake.trigger,
  useQueries: (queries: typeof fake.queries) => {
    fake.queries = queries;
    return fake.results;
  },
}));

vi.mock("@workos-inc/authkit-react", async (importOriginal) => {
  const original = await importOriginal<typeof import("@workos-inc/authkit-react")>();
  const useAuth = () => {
    const auth = original.useAuth();
    fake.endSession = async () => await auth.signOut({ navigate: false });
    return { ...auth, signIn: fake.signIn, signOut: fake.signOut };
  };
  return { ...original, useAuth };
});

const convexClient = {
  setAuth: (fetchToken: () => Promise<string | null>, onChange: (authenticated: boolean) => void) =>
    void fetchToken().then((token) => onChange(token !== null && fake.convexAcceptsToken)),
  clearAuth: () => {},
} as unknown as ConvexReactClient;

const app = () => (
  <DashboardProvider setup={{ client: convexClient }} authKit={readAuthKitConfig("client_test", undefined)}>
    <App />
  </DashboardProvider>
);

const RUN = {
  _id: "1",
  _creationTime: Date.parse("2026-12-23T04:00:00Z"),
  runId: "guest-invoice-1",
  scenario: "guest-invoice",
  mode: "simulated",
  status: "completed",
  currentStep: "fix_ready",
  updates: [{ step: "triggered", at: 1, source: "simulated", detail: "Saved detail" }],
} satisfies Run & { _id: string; _creationTime: number };

const encode = (value: unknown) => btoa(JSON.stringify(value)).replace(/=+$/, "");

/** Loads the page the way WorkOS sends the browser back: the code is on the root URL, and there is no hash. */
function returnFromWorkOS(state: unknown, user = { first_name: "Ada", last_name: "Lovelace" } as object) {
  const now = Math.floor(Date.now() / 1000);
  const claims = { sub: "user_1", sid: "session_1", iat: now, exp: now + 300 };
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async () =>
      Response.json({
        user: { object: "user", id: "user_1", email: "ada@example.com", ...user },
        access_token: `${encode({ alg: "none" })}.${encode(claims)}.x`,
        refresh_token: "refresh",
      }),
    ),
  );
  sessionStorage.setItem("workos:code-verifier", "verifier");
  window.history.replaceState({}, "", `/?code=abc&state=${encodeURIComponent(JSON.stringify(state))}`);
}

beforeEach(() => {
  fake.results = {};
  fake.convexAcceptsToken = true;
  fake.trigger.mockReset();
  fake.signIn.mockReset().mockResolvedValue();
  fake.signOut.mockReset();
});
afterEach(async () => {
  // AuthKit keeps the session in memory, which a real page load would clear. Rejects when there is none.
  await fake.endSession().catch(() => {});
  vi.unstubAllGlobals();
  sessionStorage.clear();
  window.history.replaceState({}, "", "/");
});

test("sign-in is off without a client ID, and the redirect defaults to the page's origin", () => {
  expect(readAuthKitConfig(undefined, "https://x.test")).toBeNull();
  expect(readAuthKitConfig("  ", undefined)).toBeNull();
  expect(readAuthKitConfig("client_test", "")).toEqual({
    clientId: "client_test",
    redirectUri: window.location.origin,
  });
  expect(readAuthKitConfig("client_test", "https://x.test")?.redirectUri).toBe("https://x.test");
});

test("without Convex, a client ID alone keeps the placeholder", () => {
  render(
    <DashboardProvider
      setup={{ client: null, reason: "not_configured" }}
      authKit={{ clientId: "client_test", redirectUri: "https://x.test" }}
    >
      <App />
    </DashboardProvider>,
  );
  fireEvent.click(screen.getByRole("button", { name: /Sign in/ }));
  expect(screen.getByText("You don't need an account")).toBeInTheDocument();
});

test("a guest can use the playground, and sees no My runs", async () => {
  window.location.hash = "#/playground";
  fake.trigger.mockResolvedValue({ runId: RUN.runId });
  fake.results = { recentRuns: [RUN] };
  render(app());
  const trigger = screen.getByRole("button", { name: "Trigger Live Crash" });
  expect(trigger).toBeEnabled(); // Before AuthKit has even loaded.
  await waitFor(() => expect(screen.getByRole("button", { name: "Sign in with WorkOS" })).toBeEnabled());

  await act(async () => fireEvent.click(trigger));
  expect(fake.trigger).toHaveBeenCalledWith({ scenario: "vip-coupon" });
  expect(screen.getByText(RUN.runId)).toBeInTheDocument();
  expect(screen.getByRole("region", { name: "Recent runs" })).toBeInTheDocument();
  expect(screen.queryByRole("region", { name: "My runs" })).not.toBeInTheDocument();
  expect(fake.queries).not.toHaveProperty("myRuns");
});

test("signing in sends the current route along", async () => {
  window.location.hash = "#/incidents/vip-coupon";
  render(app());
  const button = await screen.findByRole("button", { name: "Sign in with WorkOS" });
  await waitFor(() => expect(button).toBeEnabled());
  fireEvent.click(button);
  expect(fake.signIn).toHaveBeenCalledWith({ state: { hash: "#/incidents/vip-coupon" } });
});

test("the callback signs in, restores the route, and clears the code from the URL", async () => {
  returnFromWorkOS({ hash: "#/playground" });
  fake.results = { myRuns: [RUN], recentRuns: [] };
  render(app());

  expect(await screen.findByRole("heading", { level: 1, name: "Playground" })).toBeInTheDocument();
  expect(await screen.findByText("Ada Lovelace")).toHaveAttribute("title", "ada@example.com");
  await waitFor(() => expect(window.location.search).toBe(""));
  expect(window.location.hash).toBe("#/playground");

  const mine = within(await screen.findByRole("region", { name: "My runs" }));
  expect(mine.getByText("Simulated run")).toBeInTheDocument();
  expect(mine.getByText("Completed")).toBeInTheDocument();
  expect(mine.getByRole("time")).toHaveAttribute("datetime", "2026-12-23T04:00:00.000Z");

  fireEvent.click(mine.getByRole("button", { name: "Guest Checkout Null Timezone" }));
  const panel = within(screen.getByRole("region", { name: "Guest Checkout Null Timezone" }));
  expect(panel.getByText(RUN.runId)).toBeInTheDocument();
  expect(panel.getByText("Saved detail")).toBeInTheDocument();
  expect(fake.queries.run).toMatchObject({ args: { runId: RUN.runId } });

  fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
  expect(fake.signOut).toHaveBeenCalledWith({ returnTo: window.location.origin });
});

test("a user without a name is shown by email", async () => {
  returnFromWorkOS({}, { first_name: null, last_name: null });
  render(app());
  expect(await screen.findByText("ada@example.com")).toBeInTheDocument();
});

test("a failed code exchange leaves a working guest page", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  returnFromWorkOS({ hash: "#/playground" });
  vi.stubGlobal("fetch", async () => Response.json({ error: "invalid_grant" }, { status: 400 }));
  render(app());
  await waitFor(() => expect(screen.getByRole("button", { name: "Sign in with WorkOS" })).toBeEnabled());
  expect(window.location.search).toBe("");
  expect(screen.getByRole("heading", { level: 1 })).toBeInTheDocument();
});

test("when Convex rejects the sign-in, the playground says runs aren't saved and still works", async () => {
  fake.convexAcceptsToken = false;
  returnFromWorkOS({ hash: "#/playground" });
  render(app());
  expect(await screen.findByText(/Convex didn't accept the sign-in/)).toBeInTheDocument();
  expect(screen.queryByRole("region", { name: "My runs" })).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Trigger Live Crash" })).toBeEnabled();
  expect(screen.getByRole("button", { name: "Sign out" })).toBeInTheDocument();
});

test("a callback state that isn't a dashboard route is ignored", () => {
  for (const state of [undefined, null, "x", { hash: 1 }, { hash: "https://evil.test" }]) {
    window.history.replaceState({}, "", "/?code=abc");
    restoreRoute(state);
    expect(window.location.href).toBe(`${window.location.origin}/`);
  }
});
