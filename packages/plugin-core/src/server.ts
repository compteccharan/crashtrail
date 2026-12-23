import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { EntireWebhookVerifier, type EntireDelivery } from "./webhooks/entire.js";
import { receiveSentryWebhook, SentryWebhookError } from "./sentry/webhook.js";
import { EntireWebhookError } from "./webhooks/entire.js";

export type PluginServerOptions = {
  slug: string;
  sentryClientSecret?: string;
  entireVerifier: EntireWebhookVerifier;
  onEntire?: (delivery: EntireDelivery) => Promise<void> | void;
  onSentry?: (crash: ReturnType<typeof receiveSentryWebhook>) => Promise<void> | void;
};

export function createPluginServer(options: PluginServerOptions) {
  return createServer(async (req, res) => {
    try {
      if (req.method === "GET" && req.url === "/health") {
        return json(res, 200, { ok: true });
      }
      if (req.method === "POST" && req.url === "/webhooks/entire") {
        const raw = await readBody(req);
        const delivery = await options.entireVerifier.verify(raw, {
          authorization: header(req, "authorization"),
        });
        json(res, 200, { accepted: true, delivery_id: delivery.delivery_id });
        if (options.entireVerifier.isHandledEvent(delivery.event.type)) {
          try {
            await options.onEntire?.(delivery);
          } catch (error) {
            console.error("entire webhook handler failed", error);
          }
        }
        return;
      }
      if (req.method === "POST" && req.url === "/webhooks/sentry") {
        if (!options.sentryClientSecret) {
          return json(res, 503, { error: "SENTRY_CLIENT_SECRET is not set" });
        }
        const raw = await readBody(req);
        const crash = receiveSentryWebhook(
          raw,
          {
            "sentry-hook-signature": header(req, "sentry-hook-signature"),
            "sentry-hook-resource": header(req, "sentry-hook-resource"),
          },
          options.sentryClientSecret,
        );
        json(res, 200, { accepted: true, frames: crash.frames.length });
        try {
          await options.onSentry?.(crash);
        } catch (error) {
          console.error("sentry webhook handler failed", error);
        }
        return;
      }
      json(res, 404, { error: "not found" });
    } catch (error) {
      if (error instanceof EntireWebhookError || error instanceof SentryWebhookError) {
        return json(res, error.status, { error: error.message });
      }
      json(res, 500, { error: "internal error" });
    }
  });
}

function header(req: IncomingMessage, name: string): string | undefined {
  const value = req.headers[name];
  return Array.isArray(value) ? value[0] : value;
}

function readBody(req: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

function json(res: ServerResponse, status: number, body: unknown): void {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json");
  res.end(JSON.stringify(body));
}
