import { nowSeconds, parseCompactJwt, publicKeyFromOkpJwk, sha256Base64Url, verifyEd25519Jwt } from "../crypto.js";
import type { FetchLike } from "../http.js";

export const PRODUCTION_DELIVERY_ISSUERS = [
  "https://us-east-2.entire-ci-webhooks.entire.io",
  "https://eu-central-1.entire-ci-webhooks.entire.io",
  "https://eu-west-2.entire-ci-webhooks.entire.io",
  "https://ap-south-1.entire-ci-webhooks.entire.io",
  "https://ap-southeast-1.entire-ci-webhooks.entire.io",
  "https://ap-southeast-2.entire-ci-webhooks.entire.io",
  "https://sa-east-1.entire-ci-webhooks.entire.io",
] as const;

export const HANDLED_EVENT_GROUPS = ["ref", "trail_change", "trail_change_gates"] as const;

export type EntireEventType =
  | "ref.created"
  | "ref.updated"
  | "ref.deleted"
  | "trail.change.opened"
  | "trail.change.updated"
  | "trail.change.closed"
  | "trail.change.reopened"
  | "trail.change.merged"
  | "trail.change.gates.updated"
  | string;

export type EntireDelivery = {
  delivery_id: string;
  plugin_id: string;
  installation_id: string;
  core_url: string;
  api_url: string;
  event: {
    id: string;
    type: EntireEventType;
    time: string;
    payload: Record<string, unknown>;
  };
};

export type EntireWebhookHeaders = {
  authorization?: string;
};

export type ReplayStore = {
  seen(jti: string): boolean;
  remember(jti: string): void;
};

export class MemoryReplayStore implements ReplayStore {
  private readonly ids = new Set<string>();
  seen(jti: string): boolean {
    return this.ids.has(jti);
  }
  remember(jti: string): void {
    this.ids.add(jti);
  }
}

export class EntireWebhookError extends Error {
  constructor(
    message: string,
    readonly status: 401 | 400 | 503,
  ) {
    super(message);
    this.name = "EntireWebhookError";
  }
}

type Jwk = { kid?: string; kty?: string; crv?: string; x?: string; alg?: string };
type Jwks = { keys?: Jwk[] };

export type EntireWebhookVerifierOptions = {
  slug: string;
  trustedIssuers?: readonly string[];
  fetch?: FetchLike;
  replayStore?: ReplayStore;
  now?: () => number;
  jwksUrlForIssuer?: (issuer: string) => string;
};

export class EntireWebhookVerifier {
  private readonly fetchImpl: FetchLike;
  private readonly issuers: Set<string>;
  private readonly replay: ReplayStore;
  private readonly jwksCache = new Map<string, { keys: Jwk[]; fetchedAt: number }>();

  constructor(private readonly options: EntireWebhookVerifierOptions) {
    this.fetchImpl = options.fetch ?? fetch;
    this.issuers = new Set(options.trustedIssuers ?? PRODUCTION_DELIVERY_ISSUERS);
    this.replay = options.replayStore ?? new MemoryReplayStore();
  }

  async verify(rawBody: Buffer, headers: EntireWebhookHeaders): Promise<EntireDelivery> {
    const token = bearerToken(headers.authorization);
    if (!token) {
      throw new EntireWebhookError("missing webhook bearer token", 401);
    }

    let unverified;
    try {
      unverified = parseCompactJwt(token);
    } catch {
      throw new EntireWebhookError("malformed webhook token", 401);
    }
    if (unverified.header.alg !== "EdDSA") {
      throw new EntireWebhookError("webhook token alg must be EdDSA", 401);
    }

    const issuer = stringClaim(unverified.payload.iss);
    if (!issuer || !this.issuers.has(issuer)) {
      throw new EntireWebhookError("untrusted webhook issuer", 401);
    }

    const kid = unverified.header.kid;
    if (!kid) {
      throw new EntireWebhookError("webhook token missing kid", 401);
    }

    let publicKey;
    try {
      publicKey = await this.publicKey(issuer, kid);
    } catch (error) {
      if (error instanceof EntireWebhookError) {
        throw error;
      }
      throw new EntireWebhookError("unable to fetch webhook JWKS", 503);
    }

    let verified;
    try {
      verified = verifyEd25519Jwt(token, publicKey);
    } catch {
      throw new EntireWebhookError("invalid webhook signature", 401);
    }

    if (stringClaim(verified.payload.aud) !== this.options.slug) {
      throw new EntireWebhookError("webhook audience mismatch", 401);
    }

    const now = nowSeconds(this.options.now?.() ?? Date.now());
    const iat = numberClaim(verified.payload.iat);
    const exp = numberClaim(verified.payload.exp);
    if (iat === undefined || exp === undefined || now < iat || now >= exp) {
      throw new EntireWebhookError("webhook token expired or not yet valid", 401);
    }

    const bodyHash = stringClaim(verified.payload.body_sha256);
    if (!bodyHash || bodyHash !== sha256Base64Url(rawBody)) {
      throw new EntireWebhookError("webhook body hash mismatch", 401);
    }

    const jti = stringClaim(verified.payload.jti);
    if (!jti) {
      throw new EntireWebhookError("webhook token missing jti", 401);
    }
    if (this.replay.seen(jti)) {
      throw new EntireWebhookError("replayed webhook token", 401);
    }
    this.replay.remember(jti);

    let delivery: EntireDelivery;
    try {
      delivery = JSON.parse(rawBody.toString("utf8")) as EntireDelivery;
    } catch {
      throw new EntireWebhookError("webhook body is not JSON", 400);
    }
    if (!delivery?.event?.type || !delivery.delivery_id) {
      throw new EntireWebhookError("webhook body missing delivery fields", 400);
    }
    return delivery;
  }

  isHandledEvent(type: string): boolean {
    const group = type.startsWith("trail.change.gates.")
      ? "trail_change_gates"
      : type.startsWith("trail.change.")
        ? "trail_change"
        : type.startsWith("ref.")
          ? "ref"
          : undefined;
    return group !== undefined && (HANDLED_EVENT_GROUPS as readonly string[]).includes(group);
  }

  private async publicKey(issuer: string, kid: string) {
    const cached = this.jwksCache.get(issuer);
    const fresh = cached && Date.now() - cached.fetchedAt < 5 * 60_000;
    let keys = fresh ? cached.keys : undefined;
    if (!keys || !keys.some((key) => key.kid === kid)) {
      keys = await this.fetchJwks(issuer);
      this.jwksCache.set(issuer, { keys, fetchedAt: Date.now() });
    }
    const jwk = keys.find((key) => key.kid === kid);
    if (!jwk) {
      throw new EntireWebhookError(`unknown webhook kid ${kid}`, 401);
    }
    return publicKeyFromOkpJwk(jwk);
  }

  private async fetchJwks(issuer: string): Promise<Jwk[]> {
    const url = this.options.jwksUrlForIssuer?.(issuer) ?? `${issuer.replace(/\/+$/, "")}/.well-known/jwks.json`;
    const response = await this.fetchImpl(url);
    if (!response.ok) {
      throw new EntireWebhookError("unable to fetch webhook JWKS", 503);
    }
    const body = (await response.json()) as Jwks;
    return body.keys ?? [];
  }
}

function bearerToken(authorization: string | undefined): string | undefined {
  if (!authorization) {
    return undefined;
  }
  const match = /^Bearer\s+(.+)$/i.exec(authorization.trim());
  return match?.[1];
}

function stringClaim(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function numberClaim(value: unknown): number | undefined {
  return typeof value === "number" ? value : undefined;
}
