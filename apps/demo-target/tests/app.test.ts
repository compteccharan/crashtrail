import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { postJson, startApp } from "./helpers.js";

let app: Awaited<ReturnType<typeof startApp>>;
beforeAll(async () => {
  app = await startApp();
});
afterAll(() => app.close());

describe("GET /", () => {
  it("returns an HTML page listing the endpoints and linking to the dashboard", async () => {
    const response = await fetch(`${app.url}/`);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("text/html");
    const html = await response.text();
    for (const text of [
      "GET /health",
      "POST /orders/split-total",
      "POST /checkout/apply-coupon",
      "POST /invoices/format-customer",
      'href="https://crashtrail.charancodes.com"',
    ]) {
      expect(html).toContain(text);
    }
  });

  it("leaves unknown paths as 404", async () => {
    const response = await fetch(`${app.url}/nope`);
    expect(response.status).toBe(404);
  });
});

describe("GET /health", () => {
  it("returns ok", async () => {
    const response = await fetch(`${app.url}/health`);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });
  });
});

describe("POST /orders/split-total", () => {
  it("splits an even total", async () => {
    const response = await postJson(`${app.url}/orders/split-total`, { total: 9000, parts: 3 });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ shares: [3000, 3000, 3000] });
  });

  it("gives leftover cents to the first people", async () => {
    const response = await postJson(`${app.url}/orders/split-total`, { total: 1001, parts: 3 });
    expect(await response.json()).toEqual({ shares: [334, 334, 333] });
  });

  it.each([
    { total: 1000, parts: 0 },
    { total: 1000, parts: 1.5 },
    { total: 1000, parts: 101 },
    { total: -1, parts: 2 },
    { total: 10.5, parts: 2 },
    { total: "1000", parts: 2 },
    { parts: 2 },
  ])("rejects %j", async (body) => {
    const response = await postJson(`${app.url}/orders/split-total`, body);
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: expect.any(String) });
  });

  it("rejects a missing body", async () => {
    const response = await fetch(`${app.url}/orders/split-total`, { method: "POST" });
    expect(response.status).toBe(400);
  });

  it("returns malformed JSON as a 400 JSON response", async () => {
    const response = await postJson(`${app.url}/orders/split-total`, "{nope");
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: expect.any(String) });
  });
});
