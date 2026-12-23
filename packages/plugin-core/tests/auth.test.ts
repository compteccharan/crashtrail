import { describe, expect, it } from "vitest";
import { parseCompactJwt, verifyEd25519Jwt } from "../src/crypto.js";
import { signPluginJwt } from "../src/auth/plugin-jwt.js";
import { InstallationTokenClient } from "../src/auth/tokens.js";
import { ed25519Pair } from "./helpers.js";

describe("Entire plugin JWT auth", () => {
  it("signs an EdDSA plugin JWT with the documented claims", () => {
    const keys = ed25519Pair();
    const now = Date.parse("2026-12-23T00:00:00Z");
    const token = signPluginJwt({
      slug: "crashtrail",
      installationId: "ins_01TEST",
      coreUrl: "https://us.auth.entire.io",
      privateKey: keys.privateKey,
      now,
    });
    const parsed = verifyEd25519Jwt(token, keys.publicKey);
    expect(parsed.header.alg).toBe("EdDSA");
    expect(parsed.payload.iss).toBe("urn:entire:plugin:crashtrail");
    expect(parsed.payload.aud).toBe("https://us.auth.entire.io/api/authz/sts");
    expect(parsed.payload.plugin_id).toBe("crashtrail");
    expect(parsed.payload.installation_id).toBe("ins_01TEST");
    expect(parsed.payload.iat).toBe(Math.floor(now / 1000) - 30);
    expect(parsed.payload.exp).toBe((parsed.payload.iat as number) + 300);
  });

  it("exchanges the plugin JWT for an installation token", async () => {
    const keys = ed25519Pair();
    const calls: Array<{ url: string; auth: string; body: unknown }> = [];
    const fetchMock: typeof fetch = async (input, init) => {
      calls.push({
        url: String(input),
        auth: String((init?.headers as Record<string, string>).Authorization),
        body: JSON.parse(String(init?.body)),
      });
      return new Response(
        JSON.stringify({
          token: "inst_token",
          username: "x-access-token",
          expires_at: new Date(Date.now() + 45 * 60_000).toISOString(),
          permissions: { contents: "read", installations: "read" },
        }),
        { status: 201, headers: { "Content-Type": "application/json" } },
      );
    };

    const client = new InstallationTokenClient({
      slug: "crashtrail",
      installationId: "ins_01TEST",
      coreUrl: "https://us.auth.entire.io",
      privateKey: keys.privateKey,
      fetch: fetchMock,
    });
    const minted = await client.mint({
      repositoryId: "repo_01TEST",
      permissions: { contents: "read" },
    });
    expect(minted.token).toBe("inst_token");
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe(
      "https://us.auth.entire.io/api/v1/plugins/crashtrail/installations/ins_01TEST/access-tokens",
    );
    expect(calls[0]?.body).toEqual({
      repository_id: "repo_01TEST",
      permissions: { contents: "read" },
    });
    const jwt = calls[0]?.auth.replace("Bearer ", "") ?? "";
    expect(parseCompactJwt(jwt).payload.installation_id).toBe("ins_01TEST");
  });
});
