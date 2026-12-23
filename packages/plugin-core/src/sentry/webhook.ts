import { hmacSha256Hex, safeEqual } from "../crypto.js";
import { parseSentryWebhook, type ParsedCrash } from "./frames.js";

export class SentryWebhookError extends Error {
  constructor(
    message: string,
    readonly status: 401 | 400,
  ) {
    super(message);
    this.name = "SentryWebhookError";
  }
}

export type SentryWebhookHeaders = {
  "sentry-hook-signature"?: string;
  "sentry-hook-resource"?: string;
};

export function verifySentrySignature(rawBody: Buffer, signature: string | undefined, clientSecret: string): boolean {
  if (!signature) {
    return false;
  }
  const digest = hmacSha256Hex(clientSecret, rawBody);
  return safeEqual(digest, signature);
}

export function receiveSentryWebhook(
  rawBody: Buffer,
  headers: SentryWebhookHeaders,
  clientSecret: string,
): ParsedCrash {
  if (!verifySentrySignature(rawBody, headers["sentry-hook-signature"], clientSecret)) {
    throw new SentryWebhookError("invalid Sentry signature", 401);
  }
  const resource = headers["sentry-hook-resource"];
  if (!resource) {
    throw new SentryWebhookError("missing Sentry-Hook-Resource", 400);
  }
  let body: unknown;
  try {
    body = JSON.parse(rawBody.toString("utf8")) as unknown;
  } catch {
    throw new SentryWebhookError("Sentry body is not JSON", 400);
  }
  const parsed = parseSentryWebhook(resource, body);
  if (!parsed) {
    throw new SentryWebhookError(`unsupported Sentry webhook ${resource}`, 400);
  }
  return parsed;
}
