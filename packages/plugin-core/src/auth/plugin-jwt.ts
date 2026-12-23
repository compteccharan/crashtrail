import { nowSeconds, signEd25519Jwt, type JwtHeader } from "../crypto.js";
import type { KeyObject } from "node:crypto";

export type PluginJwtInput = {
  slug: string;
  installationId: string;
  coreUrl: string;
  privateKey: KeyObject | string;
  kid?: string;
  now?: number;
};

export type PluginJwtClaims = {
  iss: string;
  aud: string;
  plugin_id: string;
  installation_id: string;
  iat: number;
  exp: number;
};

/**
 * Sign a short-lived Entire plugin JWT.
 * iat is now minus 30 seconds (Core allows no clock skew). Lifetime is 5 minutes.
 */
export function signPluginJwt(input: PluginJwtInput): string {
  const now = input.now ?? Date.now();
  const iat = nowSeconds(now) - 30;
  const claims: PluginJwtClaims = {
    iss: `urn:entire:plugin:${input.slug}`,
    aud: `${trimSlash(input.coreUrl)}/api/authz/sts`,
    plugin_id: input.slug,
    installation_id: input.installationId,
    iat,
    exp: iat + 5 * 60,
  };
  const header: JwtHeader = { alg: "EdDSA", typ: "JWT" };
  if (input.kid) {
    header.kid = input.kid;
  }
  return signEd25519Jwt(claims, input.privateKey, header);
}

function trimSlash(url: string): string {
  return url.replace(/\/+$/, "");
}
