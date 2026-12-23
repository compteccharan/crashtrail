import { generateKeyPairSync, sign, type KeyObject } from "node:crypto";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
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
}): string {
  const now = Math.floor((options.now ?? Date.now()) / 1000);
  const header = { alg: "EdDSA", typ: "JWT", kid: options.kid ?? "test-key" };
  const payload = {
    iss: options.issuer,
    aud: options.slug,
    iat: now - 5,
    exp: now + 300,
    jti: options.jti ?? `jti-${Math.random().toString(16).slice(2)}`,
    body_sha256: sha256Base64Url(options.rawBody),
  };
  const encodedHeader = base64UrlEncode(JSON.stringify(header));
  const encodedPayload = base64UrlEncode(JSON.stringify(payload));
  const signingInput = `${encodedHeader}.${encodedPayload}`;
  const signature = sign(null, Buffer.from(signingInput), options.privateKey);
  return `${signingInput}.${base64UrlEncode(signature)}`;
}

export function createGitRepoWithBug(): { repoPath: string; commitSha: string; filePath: string; line: number } {
  const repoPath = mkdtempSync(join(tmpdir(), "crashtrail-"));
  execFileSync("git", ["init", "-b", "main"], { cwd: repoPath });
  execFileSync("git", ["config", "user.email", "dev@example.com"], { cwd: repoPath });
  execFileSync("git", ["config", "user.name", "CrashTrail Test"], { cwd: repoPath });
  const filePath = "src/checkout.ts";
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
  execFileSync("mkdir", ["-p", "src"], { cwd: repoPath });
  writeFileSync(join(repoPath, filePath), source);
  execFileSync("git", ["add", filePath], { cwd: repoPath });
  execFileSync("git", ["commit", "-m", "Add checkout helper"], { cwd: repoPath });
  const commitSha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: repoPath, encoding: "utf8" }).trim();
  return { repoPath, commitSha, filePath, line: 6 };
}
