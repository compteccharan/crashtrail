import { convexTest } from "convex-test";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { api } from "../convex/_generated/api";
import schema from "../convex/schema";

const modules = import.meta.glob("../convex/**/*.ts");

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubEnv("DEMO_TARGET_URL", "");
  vi.stubEnv("SUPERMEMORY_API_KEY", "");
  vi.stubEnv("GEMINI_API_KEY", "");
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const ISSUER = "https://api.workos.com/user_management/client_test";
const ALICE = { issuer: ISSUER, subject: "user_alice", tokenIdentifier: `${ISSUER}|user_alice` };
const BOB = { issuer: ISSUER, subject: "user_bob", tokenIdentifier: `${ISSUER}|user_bob` };

/** One run each by a guest, Alice and Bob, spaced out so that none is throttled. */
async function startRuns() {
  const t = convexTest(schema, modules);
  const callers = { guest: t, alice: t.withIdentity(ALICE), bob: t.withIdentity(BOB) };
  const start = async (caller: Pick<typeof t, "action">) => {
    vi.setSystemTime(Date.now() + 5000);
    const { runId } = await caller.action(api.playground.triggerLiveCrash, { scenario: "vip-coupon" });
    return runId!;
  };
  const runIds = {
    guest: await start(callers.guest),
    alice: await start(callers.alice),
    bob: await start(callers.bob),
  };
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  return { t, ...callers, runIds, start };
}

test("a run's owner is the caller's token identifier, and guest runs have none", async () => {
  const { t, runIds } = await startRuns();
  const rows = await t.run((ctx) => ctx.db.query("crashRuns").collect());
  const owners = Object.fromEntries(rows.map((row) => [row.runId, row.owner]));
  expect(owners).toEqual({
    [runIds.guest]: undefined,
    [runIds.alice]: ALICE.tokenIdentifier,
    [runIds.bob]: BOB.tokenIdentifier,
  });
  expect(rows.every((row) => row.status === "completed")).toBe(true);
});

test("the client can't choose an owner", async () => {
  const t = convexTest(schema, modules);
  const args = { scenario: "vip-coupon", owner: ALICE.tokenIdentifier } as { scenario: "vip-coupon" };
  await expect(t.action(api.playground.triggerLiveCrash, args)).rejects.toThrow();
  expect(await t.withIdentity(ALICE).query(api.playground.myRuns, {})).toEqual([]);
});

test("myRuns returns only the caller's runs, and nothing when signed out", async () => {
  const { guest, alice, bob, runIds } = await startRuns();
  const mine = async (caller: Pick<typeof guest, "query">) =>
    (await caller.query(api.playground.myRuns, {})).map((run) => run.runId);
  expect(await mine(guest)).toEqual([]);
  expect(await mine(alice)).toEqual([runIds.alice]);
  expect(await mine(bob)).toEqual([runIds.bob]);
});

test("myRuns lists the newest run first", async () => {
  const { t, alice, runIds, start } = await startRuns();
  const second = await start(alice);
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  expect((await alice.query(api.playground.myRuns, {})).map((run) => run.runId)).toEqual([second, runIds.alice]);
});

test("guests still see every run, but no query reveals an owner", async () => {
  const { guest, alice, runIds } = await startRuns();
  const recent = await guest.query(api.playground.listRuns, {});
  expect(recent.map((run) => run.runId)).toEqual([runIds.bob, runIds.alice, runIds.guest]);
  const opened = await guest.query(api.playground.getRun, { runId: runIds.alice });
  expect(opened).toMatchObject({ runId: runIds.alice, status: "completed" });
  for (const run of [...recent, opened, ...(await alice.query(api.playground.myRuns, {}))]) {
    expect(run).not.toHaveProperty("owner");
  }
});

async function loadAuthConfig() {
  vi.resetModules();
  return (await import("../convex/auth.config")).default;
}

test("the auth config accepts only tokens for the configured WorkOS client", async () => {
  vi.stubEnv("WORKOS_CLIENT_ID", "client_test");
  const jwks = "https://api.workos.com/sso/jwks/client_test";
  expect((await loadAuthConfig()).providers).toEqual([
    {
      type: "customJwt",
      issuer: "https://api.workos.com/",
      algorithm: "RS256",
      jwks,
      applicationID: "client_test",
    },
    { type: "customJwt", issuer: ISSUER, algorithm: "RS256", jwks },
  ]);
});

test("without WORKOS_CLIENT_ID, the auth config loads and accepts nothing", async () => {
  vi.stubEnv("WORKOS_CLIENT_ID", "");
  expect(await loadAuthConfig()).toEqual({ providers: [] });

  // Convex throws on reading an unset variable while it evaluates the auth config.
  const env = new Proxy({}, {
    get: () => {
      throw new Error("Environment variable is used in auth config file but its value was not set");
    },
  });
  vi.stubGlobal("process", { env });
  const config = await loadAuthConfig();
  vi.unstubAllGlobals();
  expect(config).toEqual({ providers: [] });
});
