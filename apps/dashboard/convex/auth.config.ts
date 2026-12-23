import type { AuthConfig } from "convex/server";

/**
 * Checks WorkOS AuthKit tokens. Without WORKOS_CLIENT_ID there are no providers, so no token is accepted
 * and everyone is a guest.
 */
const clientId = readClientId();

/** While Convex evaluates this file, just reading an unset variable throws and fails the whole deploy. */
function readClientId(): string | undefined {
  try {
    return process.env.WORKOS_CLIENT_ID?.trim();
  } catch {
    return undefined;
  }
}

export default {
  providers: clientId
    ? [
        {
          type: "customJwt",
          issuer: "https://api.workos.com/",
          algorithm: "RS256",
          jwks: `https://api.workos.com/sso/jwks/${clientId}`,
          applicationID: clientId, // Every WorkOS app shares this issuer, so the audience has to match too.
        },
        {
          type: "customJwt",
          issuer: `https://api.workos.com/user_management/${clientId}`,
          algorithm: "RS256",
          jwks: `https://api.workos.com/sso/jwks/${clientId}`,
        },
      ]
    : [],
} satisfies AuthConfig;
