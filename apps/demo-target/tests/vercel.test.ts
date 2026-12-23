import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import * as Sentry from "@sentry/node";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { postJson } from "./helpers.js";

// Loads the Vercel entry the way Vercel does, with a local server standing in for Sentry.

const envelopes: string[] = [];
let sentry: Server;
let app: Server;

async function listen(server: Server): Promise<number> {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return (server.address() as AddressInfo).port;
}
const appUrl = () => `http://127.0.0.1:${(app.address() as AddressInfo).port}`;

beforeAll(async () => {
  sentry = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) {
      body += chunk;
    }
    await new Promise((resolve) => setTimeout(resolve, 100)); // A real network is not instant.
    envelopes.push(body);
    res.end("{}");
  });
  vi.stubEnv("SENTRY_DSN", `http://public@127.0.0.1:${await listen(sentry)}/1`);
  vi.stubEnv("CRASHTRAIL_RELEASE", "abc1234");
  vi.stubEnv("VERCEL", "1");

  const { default: handler } = await import("../api/index.js");
  app = createServer(handler);
  await listen(app);
});
afterAll(async () => {
  await Sentry.close();
  app.close();
  sentry.close();
  vi.unstubAllEnvs();
});

it("serves the app", async () => {
  const response = await fetch(`${appUrl()}/health`);
  expect(await response.json()).toEqual({ ok: true });
});

it("has sent the crash to Sentry by the time it responds, since Vercel may freeze the function after that", async () => {
  const response = await postJson(`${appUrl()}/checkout/apply-coupon`, {
    cartTotal: 12000,
    coupon: { code: "VIP20" },
    runId: "vercel-run",
  });
  const sent = envelopes.flatMap((envelope) => envelope.split("\n")).filter((line) => line.includes('"exception"'));
  expect(response.status).toBe(500);
  expect(sent.map((line) => JSON.parse(line))).toMatchObject([
    { release: "abc1234", fingerprint: ["demo", "vercel-run"] },
  ]);
});
