import { generateKeyPairSync, sign, type KeyObject } from "node:crypto";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { execFileSync } from "node:child_process";
import type { GitBlame } from "../src/attribution/blame.js";
import { base64UrlEncode, sha256Base64Url } from "../src/crypto.js";

export function ed25519Pair(): { privateKey: KeyObject; publicKey: KeyObject; jwk: { kty: string; crv: string; x: string; kid: string } } {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const jwk = publicKey.export({ format: "jwk" }) as { kty: string; crv: string; x: string };
  return { privateKey, publicKey, jwk: { ...jwk, kid: "test-key" } };
}

export function signDeliveryJwt(options: {
  privateKey: KeyObject;
  slug: string;
  issuer: string;
  rawBody: Buffer;
  kid?: string;
  jti?: string;
  now?: number;
  aud?: string;
  iat?: number;
  exp?: number;
  bodySha256?: string;
}): string {
  const now = Math.floor((options.now ?? Date.now()) / 1000);
  const header = { alg: "EdDSA", typ: "JWT", kid: options.kid ?? "test-key" };
  const payload = {
    iss: options.issuer,
    aud: options.aud ?? options.slug,
    iat: options.iat ?? now - 5,
    exp: options.exp ?? now + 300,
    jti: options.jti ?? `jti-${Math.random().toString(16).slice(2)}`,
    body_sha256: options.bodySha256 ?? sha256Base64Url(options.rawBody),
  };
  const encodedHeader = base64UrlEncode(JSON.stringify(header));
  const encodedPayload = base64UrlEncode(JSON.stringify(payload));
  const signingInput = `${encodedHeader}.${encodedPayload}`;
  const signature = sign(null, Buffer.from(signingInput), options.privateKey);
  return `${signingInput}.${base64UrlEncode(signature)}`;
}

/** Blames every line on one commit, without a repository. */
export function fakeBlame(commitSha: string, content = "", files = ["src/checkout.ts"]): GitBlame {
  return {
    async resolveCommit() {
      return undefined;
    },
    async headCommit() {
      return commitSha;
    },
    async listFiles() {
      return new Set(files);
    },
    async blame(filePath, line) {
      return { commitSha, filePath, line, content };
    },
  };
}

export function createGitRepoWithBug(filePath = "src/checkout.ts"): {
  repoPath: string;
  commitSha: string;
  filePath: string;
  line: number;
} {
  const repoPath = mkdtempSync(join(tmpdir(), "crashtrail-"));
  execFileSync("git", ["init", "-b", "main"], { cwd: repoPath });
  execFileSync("git", ["config", "user.email", "dev@example.com"], { cwd: repoPath });
  execFileSync("git", ["config", "user.name", "CrashTrail Test"], { cwd: repoPath });
  const source = [
    "export function total(items: number[]): number {",
    "  return items.reduce((sum, item) => sum + item, 0);",
    "}",
    "",
    "export function checkout(items: number[]): number {",
    "  return total(items) / items.length;",
    "}",
    "",
  ].join("\n");
  mkdirSync(dirname(join(repoPath, filePath)), { recursive: true });
  writeFileSync(join(repoPath, filePath), source);
  execFileSync("git", ["add", filePath], { cwd: repoPath });
  execFileSync("git", ["commit", "-m", "Add checkout helper"], { cwd: repoPath });
  const commitSha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: repoPath, encoding: "utf8" }).trim();
  return { repoPath, commitSha, filePath, line: 6 };
}

export function createGitRepoWithMovedBug(): {
  repoPath: string;
  commitSha: string;
  originalPath: string;
  originalLine: number;
  currentPath: string;
  currentLine: number;
} {
  const repo = createGitRepoWithBug();
  const currentPath = "src/cart.ts";
  writeFileSync(
    join(repo.repoPath, repo.filePath),
    ["// inserted header", "// second inserted line", "", readCheckout(repo.repoPath, repo.filePath)].join("\n"),
  );
  execFileSync("git", ["mv", repo.filePath, currentPath], { cwd: repo.repoPath });
  execFileSync("git", ["add", currentPath], { cwd: repo.repoPath });
  execFileSync("git", ["commit", "-m", "Rename checkout helper"], { cwd: repo.repoPath });
  return {
    repoPath: repo.repoPath,
    commitSha: repo.commitSha,
    originalPath: repo.filePath,
    originalLine: repo.line,
    currentPath,
    currentLine: repo.line + 3,
  };
}

function readCheckout(repoPath: string, filePath: string): string {
  return execFileSync("cat", [join(repoPath, filePath)], { encoding: "utf8" });
}

export function entireDeliveryBody(): Buffer {
  return Buffer.from(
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
}
