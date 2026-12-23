import { describe, expect, it } from "vitest";
import { EntireApiClient } from "../src/entire/client.js";
import { InstallationTokenClient } from "../src/auth/tokens.js";
import { HttpError } from "../src/http.js";
import { ed25519Pair } from "./helpers.js";

describe("EntireApiClient.createTrail", () => {
  it("posts to the documented trails endpoint and does not fall back on 404", async () => {
    const keys = ed25519Pair();
    const calls: string[] = [];
    const fetchMock: typeof fetch = async (input) => {
      const url = String(input);
      calls.push(url);
      if (url.includes("/access-tokens")) {
        return new Response(
          JSON.stringify({
            token: "inst_token",
            username: "x-access-token",
            expires_at: new Date(Date.now() + 45 * 60_000).toISOString(),
            permissions: { trails: "write", contents: "write" },
          }),
          { status: 201, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.includes("/repositories")) {
        return new Response(
          JSON.stringify({
            repositories: [
              {
                id: "repo_01TEST",
                full_name: "acme/checkout",
                clone_url: "https://aws-us-east-2.entire.io/et/acme/checkout.git",
                entire_clone_url: "entire://aws-us-east-2.entire.io/et/acme/checkout",
                placements: [
                  {
                    region: "aws-us-east-2",
                    role: "processing_primary",
                    api_base_url: "https://aws-us-east-2.api.entire.io",
                  },
                ],
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(JSON.stringify({ detail: "not found" }), {
        status: 404,
        headers: { "Content-Type": "application/json" },
      });
    };

    const tokens = new InstallationTokenClient({
      slug: "crashtrail",
      installationId: "ins_01TEST",
      coreUrl: "https://us.auth.entire.io",
      privateKey: keys.privateKey,
      fetch: fetchMock,
    });
    const client = new EntireApiClient({
      tokens,
      slug: "crashtrail",
      installationId: "ins_01TEST",
      coreUrl: "https://us.auth.entire.io",
      fetch: fetchMock,
    });

    await expect(
      client.createTrail("repo_01TEST", {
        title: "Fix crash",
        branch_name: "fix/crashtrail",
      }),
    ).rejects.toBeInstanceOf(HttpError);

    const trailCalls = calls.filter((url) => url.includes("/trails") || url.includes("/changes"));
    expect(trailCalls).toHaveLength(1);
    expect(trailCalls[0]).toMatch(/\/api\/v1\/repos\/repo_01TEST\/(trails|changes)$/);
  });
});
