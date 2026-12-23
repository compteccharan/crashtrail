import { describe, expect, it } from "vitest";
import { EntireWebhookVerifier } from "../src/webhooks/entire.js";
import { receiveSentryWebhook } from "../src/sentry/webhook.js";
import { hmacSha256Hex } from "../src/crypto.js";
import { ed25519Pair, signDeliveryJwt } from "./helpers.js";

const issuer = "https://us-east-2.entire-ci-webhooks.entire.io";

describe("Entire webhook verifier", () => {
  it("accepts a signed ref.updated delivery and rejects a replayed jti", async () => {
    const keys = ed25519Pair();
    const body = Buffer.from(
      JSON.stringify({
        delivery_id: "dlv_1",
        plugin_id: "crashtrail",
        installation_id: "ins_01TEST",
        core_url: "https://us.auth.entire.io",
        api_url: "https://aws-us-east-2.api.entire.io",
        event: {
          id: "evt_1",
          type: "ref.updated",
          time: "2026-12-23T00:00:00Z",
          payload: { ref: "refs/heads/main", after: "abc" },
        },
      }),
    );
    const token = signDeliveryJwt({
      privateKey: keys.privateKey,
      slug: "crashtrail",
      issuer,
      rawBody: body,
      jti: "jti-1",
    });
    const fetchMock: typeof fetch = async () =>
      new Response(JSON.stringify({ keys: [keys.jwk] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    const verifier = new EntireWebhookVerifier({
      slug: "crashtrail",
      trustedIssuers: [issuer],
      fetch: fetchMock,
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
});

describe("Sentry webhook receiver", () => {
  it("verifies the HMAC and parses error.created stack frames", () => {
    const secret = "sentry-secret";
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
});
