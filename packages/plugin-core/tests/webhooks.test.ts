import { describe, expect, it } from "vitest";
import { EntireWebhookVerifier } from "../src/webhooks/entire.js";
import { receiveSentryWebhook } from "../src/sentry/webhook.js";
import { hmacSha256Hex } from "../src/crypto.js";
import { ed25519Pair, entireDeliveryBody, signDeliveryJwt } from "./helpers.js";

const issuer = "https://us-east-2.entire-ci-webhooks.entire.io";

function jwksFetch(jwk: unknown): typeof fetch {
  return async () =>
    new Response(JSON.stringify({ keys: [jwk] }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
}

describe("Entire webhook verifier", () => {
  it("accepts a signed ref.updated delivery and rejects a replayed jti", async () => {
    const keys = ed25519Pair();
    const body = entireDeliveryBody();
    const token = signDeliveryJwt({
      privateKey: keys.privateKey,
      slug: "crashtrail",
      issuer,
      rawBody: body,
      jti: "jti-1",
    });
    const verifier = new EntireWebhookVerifier({
      slug: "crashtrail",
      trustedIssuers: [issuer],
      fetch: jwksFetch(keys.jwk),
    });
    const delivery = await verifier.verify(body, { authorization: `Bearer ${token}` });
    expect(delivery.event.type).toBe("ref.updated");
    await expect(verifier.verify(body, { authorization: `Bearer ${token}` })).rejects.toThrow(/replayed/);
  });

  it("handles trail_change and trail_change_gates event types", () => {
    const verifier = new EntireWebhookVerifier({ slug: "crashtrail" });
    expect(verifier.isHandledEvent("trail.change.opened")).toBe(true);
    expect(verifier.isHandledEvent("trail.change.gates.updated")).toBe(true);
    expect(verifier.isHandledEvent("installation.created")).toBe(false);
  });

  it("rejects a bad signature", async () => {
    const keys = ed25519Pair();
    const other = ed25519Pair();
    const body = entireDeliveryBody();
    const token = signDeliveryJwt({
      privateKey: other.privateKey,
      slug: "crashtrail",
      issuer,
      rawBody: body,
    });
    const verifier = new EntireWebhookVerifier({
      slug: "crashtrail",
      trustedIssuers: [issuer],
      fetch: jwksFetch(keys.jwk),
    });
    await expect(verifier.verify(body, { authorization: `Bearer ${token}` })).rejects.toThrow(/signature/);
  });

  it("rejects the wrong audience", async () => {
    const keys = ed25519Pair();
    const body = entireDeliveryBody();
    const token = signDeliveryJwt({
      privateKey: keys.privateKey,
      slug: "crashtrail",
      issuer,
      rawBody: body,
      aud: "other-plugin",
    });
    const verifier = new EntireWebhookVerifier({
      slug: "crashtrail",
      trustedIssuers: [issuer],
      fetch: jwksFetch(keys.jwk),
    });
    await expect(verifier.verify(body, { authorization: `Bearer ${token}` })).rejects.toThrow(/audience/);
  });

  it("rejects a body hash mismatch", async () => {
    const keys = ed25519Pair();
    const body = entireDeliveryBody();
    const token = signDeliveryJwt({
      privateKey: keys.privateKey,
      slug: "crashtrail",
      issuer,
      rawBody: body,
      bodySha256: "not-the-real-hash",
    });
    const verifier = new EntireWebhookVerifier({
      slug: "crashtrail",
      trustedIssuers: [issuer],
      fetch: jwksFetch(keys.jwk),
    });
    await expect(verifier.verify(body, { authorization: `Bearer ${token}` })).rejects.toThrow(/body hash/);
  });

  it("rejects an untrusted issuer", async () => {
    const keys = ed25519Pair();
    const body = entireDeliveryBody();
    const token = signDeliveryJwt({
      privateKey: keys.privateKey,
      slug: "crashtrail",
      issuer: "https://evil.example",
      rawBody: body,
    });
    const verifier = new EntireWebhookVerifier({
      slug: "crashtrail",
      trustedIssuers: [issuer],
      fetch: jwksFetch(keys.jwk),
    });
    await expect(verifier.verify(body, { authorization: `Bearer ${token}` })).rejects.toThrow(/issuer/);
  });

  it("rejects an expired token", async () => {
    const keys = ed25519Pair();
    const body = entireDeliveryBody();
    const now = Date.parse("2026-12-23T00:00:00Z");
    const token = signDeliveryJwt({
      privateKey: keys.privateKey,
      slug: "crashtrail",
      issuer,
      rawBody: body,
      now,
      iat: Math.floor(now / 1000) - 400,
      exp: Math.floor(now / 1000) - 10,
    });
    const verifier = new EntireWebhookVerifier({
      slug: "crashtrail",
      trustedIssuers: [issuer],
      fetch: jwksFetch(keys.jwk),
      now: () => now,
    });
    await expect(verifier.verify(body, { authorization: `Bearer ${token}` })).rejects.toThrow(/expired/);
  });
});

describe("Sentry webhook receiver", () => {
  const payload = {
    action: "created",
    data: {
      error: {
        event_id: "evt_1",
        issue_id: "99",
        exception: {
          values: [
            {
              type: "Error",
              value: "boom",
              stacktrace: {
                frames: [{ filename: "src/app.ts", lineno: 12, in_app: true }],
              },
            },
          ],
        },
      },
    },
  };

  it("verifies the HMAC and parses error.created stack frames", () => {
    const secret = "sentry-secret";
    const raw = Buffer.from(JSON.stringify(payload));
    const crash = receiveSentryWebhook(
      raw,
      {
        "sentry-hook-signature": hmacSha256Hex(secret, raw),
        "sentry-hook-resource": "error",
      },
      secret,
    );
    expect(crash.frames).toEqual([
      expect.objectContaining({ filename: "src/app.ts", lineno: 12, inApp: true }),
    ]);
  });

  it("rejects a bad Sentry HMAC", () => {
    const raw = Buffer.from(JSON.stringify(payload));
    expect(() =>
      receiveSentryWebhook(
        raw,
        {
          "sentry-hook-signature": hmacSha256Hex("wrong-secret", raw),
          "sentry-hook-resource": "error",
        },
        "sentry-secret",
      ),
    ).toThrow(/signature/);
  });
});
