import { createHash, createHmac, createPrivateKey, createPublicKey, sign, timingSafeEqual, verify, type KeyObject } from "node:crypto";

export function base64UrlEncode(input: Buffer | string): string {
  const buffer = typeof input === "string" ? Buffer.from(input) : input;
  return buffer.toString("base64url");
}

export function base64UrlDecode(input: string): Buffer {
  return Buffer.from(input, "base64url");
}

export function sha256Base64Url(raw: Buffer | string): string {
  return createHash("sha256").update(raw).digest("base64url");
}

export function sha256Hex(raw: Buffer | string): string {
  return createHash("sha256").update(raw).digest("hex");
}

export function hmacSha256Hex(secret: string, raw: Buffer | string): string {
  return createHmac("sha256", secret).update(raw).digest("hex");
}

export function parsePemPrivateKey(pem: string): KeyObject {
  return createPrivateKey(pem);
}

export function parsePemPublicKey(pem: string): KeyObject {
  return createPublicKey(pem);
}

export type JwtHeader = {
  alg: string;
  typ?: string;
  kid?: string;
};

export type ParsedJwt = {
  header: JwtHeader;
  payload: Record<string, unknown>;
  signingInput: string;
  signature: Buffer;
};

export function parseCompactJwt(token: string): ParsedJwt {
  const parts = token.split(".");
  if (parts.length !== 3 || !parts[0] || !parts[1] || !parts[2]) {
    throw new Error("invalid JWT");
  }
  const header = JSON.parse(base64UrlDecode(parts[0]).toString("utf8")) as JwtHeader;
  const payload = JSON.parse(base64UrlDecode(parts[1]).toString("utf8")) as Record<string, unknown>;
  return {
    header,
    payload,
    signingInput: `${parts[0]}.${parts[1]}`,
    signature: base64UrlDecode(parts[2]),
  };
}

export function signEd25519Jwt(
  payload: Record<string, unknown>,
  privateKey: KeyObject | string,
  header: JwtHeader = { alg: "EdDSA", typ: "JWT" },
): string {
  const key = typeof privateKey === "string" ? parsePemPrivateKey(privateKey) : privateKey;
  const encodedHeader = base64UrlEncode(JSON.stringify(header));
  const encodedPayload = base64UrlEncode(JSON.stringify(payload));
  const signingInput = `${encodedHeader}.${encodedPayload}`;
  const signature = sign(null, Buffer.from(signingInput), key);
  return `${signingInput}.${base64UrlEncode(signature)}`;
}

export function verifyEd25519Jwt(token: string, publicKey: KeyObject): ParsedJwt {
  const parsed = parseCompactJwt(token);
  if (parsed.header.alg !== "EdDSA") {
    throw new Error(`unexpected JWT alg ${parsed.header.alg}`);
  }
  const ok = verify(null, Buffer.from(parsed.signingInput), publicKey, parsed.signature);
  if (!ok) {
    throw new Error("invalid JWT signature");
  }
  return parsed;
}

export function publicKeyFromOkpJwk(jwk: { kty?: string; crv?: string; x?: string }): KeyObject {
  if (jwk.kty !== "OKP" || jwk.crv !== "Ed25519" || !jwk.x) {
    throw new Error("JWKS key is not Ed25519");
  }
  return createPublicKey({
    key: { kty: "OKP", crv: "Ed25519", x: jwk.x },
    format: "jwk",
  });
}

export function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  if (left.length !== right.length) {
    return false;
  }
  return timingSafeEqual(left, right);
}

export function nowSeconds(now = Date.now()): number {
  return Math.floor(now / 1000);
}
