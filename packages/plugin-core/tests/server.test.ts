import { createServer, request as httpRequest } from "node:http";
import { describe, expect, it } from "vitest";
import { EntireWebhookVerifier } from "../src/webhooks/entire.js";
import { createPluginServer } from "../src/server.js";
import { hmacSha256Hex } from "../src/crypto.js";

describe("plugin server webhook limits", () => {
  it("returns 413 when Content-Length exceeds 1 MB", async () => {
    const server = createPluginServer({
      slug: "crashtrail",
      sentryClientSecret: "sentry-secret",
      entireVerifier: new EntireWebhookVerifier({ slug: "crashtrail" }),
    });
    const { port, close } = await listen(server);
    try {
      const status = await new Promise<number>((resolve, reject) => {
        const req = httpRequest(
          {
            hostname: "127.0.0.1",
            port,
            path: "/webhooks/sentry",
            method: "POST",
            headers: {
              "content-type": "application/json",
              "content-length": "1048577",
              "sentry-hook-signature": "abc",
              "sentry-hook-resource": "error",
            },
          },
          (res) => {
            res.resume();
            resolve(res.statusCode ?? 0);
          },
        );
        req.on("error", reject);
        req.end("x");
      });
      expect(status).toBe(413);
    } finally {
      await close();
    }
  });

  it("returns 413 when the streamed body exceeds 1 MB", async () => {
    const server = createPluginServer({
      slug: "crashtrail",
      sentryClientSecret: "sentry-secret",
      entireVerifier: new EntireWebhookVerifier({ slug: "crashtrail" }),
    });
    const { port, close } = await listen(server);
    try {
      const body = Buffer.alloc(1_048_577, 97);
      const response = await fetch(`http://127.0.0.1:${port}/webhooks/entire`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body,
      });
      expect(response.status).toBe(413);
    } finally {
      await close();
    }
  });

  it("returns 401 for a bad Sentry HMAC", async () => {
    const server = createPluginServer({
      slug: "crashtrail",
      sentryClientSecret: "sentry-secret",
      entireVerifier: new EntireWebhookVerifier({ slug: "crashtrail" }),
    });
    const { port, close } = await listen(server);
    try {
      const raw = Buffer.from(JSON.stringify({ action: "created", data: {} }));
      const response = await fetch(`http://127.0.0.1:${port}/webhooks/sentry`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "sentry-hook-signature": hmacSha256Hex("wrong", raw),
          "sentry-hook-resource": "error",
        },
        body: raw,
      });
      expect(response.status).toBe(401);
    } finally {
      await close();
    }
  });
});

function listen(server: ReturnType<typeof createServer>): Promise<{ port: number; close: () => Promise<void> }> {
  return new Promise((resolve, reject) => {
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (!address || typeof address === "string") {
        reject(new Error("server did not bind"));
        return;
      }
      resolve({
        port: address.port,
        close: () =>
          new Promise((closeResolve, closeReject) => {
            server.close((error) => (error ? closeReject(error) : closeResolve()));
          }),
      });
    });
  });
}
