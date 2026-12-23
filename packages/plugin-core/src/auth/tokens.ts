import { bearer, requestJson, type FetchLike } from "../http.js";
import { signPluginJwt } from "./plugin-jwt.js";
import type { KeyObject } from "node:crypto";

export type PermissionSet = Record<string, string>;

export type MintTokenRequest = {
  repositoryId?: string;
  permissions: PermissionSet;
};

export type InstallationToken = {
  token: string;
  username: string;
  expires_at: string;
  permissions: PermissionSet;
};

export type TokenMinterOptions = {
  slug: string;
  installationId: string;
  coreUrl: string;
  privateKey: KeyObject | string;
  kid?: string;
  fetch?: FetchLike;
};

type CachedToken = {
  token: InstallationToken;
  expiresAtMs: number;
};

export class InstallationTokenClient {
  private readonly fetchImpl: FetchLike;
  private readonly cache = new Map<string, CachedToken>();

  constructor(private readonly options: TokenMinterOptions) {
    this.fetchImpl = options.fetch ?? fetch;
  }

  signPluginJwt(now?: number): string {
    return signPluginJwt({
      slug: this.options.slug,
      installationId: this.options.installationId,
      coreUrl: this.options.coreUrl,
      privateKey: this.options.privateKey,
      ...(this.options.kid ? { kid: this.options.kid } : {}),
      ...(now !== undefined ? { now } : {}),
    });
  }

  async mint(request: MintTokenRequest): Promise<InstallationToken> {
    const cacheKey = JSON.stringify({
      repositoryId: request.repositoryId ?? null,
      permissions: request.permissions,
    });
    const cached = this.cache.get(cacheKey);
    if (cached && cached.expiresAtMs - Date.now() > 60_000) {
      return cached.token;
    }

    const jwt = this.signPluginJwt();
    const core = this.options.coreUrl.replace(/\/+$/, "");
    const url = `${core}/api/v1/plugins/${encodeURIComponent(this.options.slug)}/installations/${encodeURIComponent(this.options.installationId)}/access-tokens`;
    const body: Record<string, unknown> = { permissions: request.permissions };
    if (request.repositoryId) {
      body.repository_id = request.repositoryId;
    }
    const minted = await requestJson<InstallationToken>(this.fetchImpl, url, {
      method: "POST",
      headers: {
        ...bearer(jwt),
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    });
    this.cache.set(cacheKey, {
      token: minted,
      expiresAtMs: Date.parse(minted.expires_at),
    });
    return minted;
  }
}
