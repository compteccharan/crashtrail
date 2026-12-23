import { describe, expect, it } from "vitest";
import { EntireApiClient } from "../src/entire/client.js";
import { InstallationTokenClient } from "../src/auth/tokens.js";
import { HttpError } from "../src/http.js";
import type { CheckpointInfo } from "../src/entire/types.js";
import { ed25519Pair } from "./helpers.js";

describe("EntireApiClient.createTrail", () => {
  it("posts to the documented trails endpoint and does not fall back on 404", async () => {
    const { client, calls } = createClient();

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

describe("EntireApiClient.getCheckpoint", () => {
  const path = "/api/v1/repos/repo_01TEST/checkpoints/cp_1";
  const checkpoint: CheckpointInfo = {
    checkpointId: "cp_1",
    commitSha: "a".repeat(40),
    commitMessage: "Add checkout helper",
    commitSubject: "Add checkout helper",
    filesTouched: ["src/checkout.ts"],
    sessionCount: 1,
    sessions: [{ sessionId: "session_1", prompt: "add a checkout helper", agent: "cursor", steps: 1 }],
  };

  it("returns the inner checkpoint when the response wraps it", async () => {
    const { client } = createClient({ [path]: { checkpoint_id: "cp_1", branches: ["main"], checkpoint } });

    expect(await client.getCheckpoint("repo_01TEST", "cp_1")).toEqual(checkpoint);
  });

  it("returns the body when the checkpoint fields are at the top level", async () => {
    const { client } = createClient({ [path]: checkpoint });

    expect(await client.getCheckpoint("repo_01TEST", "cp_1")).toEqual(checkpoint);
  });
});

/** Answers region API paths from `responses`, and everything else there with a 404. */
function createClient(responses: Record<string, unknown> = {}) {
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
    const body = responses[new URL(url).pathname];
    if (body) {
      return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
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

  return { client, calls };
}
