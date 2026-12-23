import { InstallationTokenClient, type PermissionSet } from "../auth/tokens.js";
import { bearer, requestJson, type FetchLike } from "../http.js";
import type {
  CheckpointInfo,
  CheckpointTranscriptResponse,
  InstallationRepository,
  PublishFindingsRequest,
  ReportChecksRequest,
  RepoCheckpoints,
  RepositoryList,
  SessionTranscriptResponse,
  TrailCreateRequest,
  TrailCreateResponse,
} from "./types.js";

export type EntireApiClientOptions = {
  tokens: InstallationTokenClient;
  slug: string;
  installationId: string;
  coreUrl: string;
  fetch?: FetchLike;
};

export class EntireApiClient {
  private readonly fetchImpl: FetchLike;
  private repositories = new Map<string, InstallationRepository>();

  constructor(private readonly options: EntireApiClientOptions) {
    this.fetchImpl = options.fetch ?? fetch;
  }

  async listRepositories(): Promise<InstallationRepository[]> {
    const jwt = this.options.tokens.signPluginJwt();
    const core = this.options.coreUrl.replace(/\/+$/, "");
    const collected: InstallationRepository[] = [];
    let cursor: string | undefined;
    do {
      const url = new URL(
        `${core}/api/v1/plugins/${encodeURIComponent(this.options.slug)}/installations/${encodeURIComponent(this.options.installationId)}/repositories`,
      );
      if (cursor) {
        url.searchParams.set("cursor", cursor);
      }
      const page = await requestJson<RepositoryList>(this.fetchImpl, url.toString(), {
        method: "GET",
        headers: bearer(jwt),
      });
      collected.push(...(page.repositories ?? []));
      cursor = page.next_cursor;
    } while (cursor);

    for (const repo of collected) {
      this.repositories.set(repo.id, repo);
    }
    return collected;
  }

  processingApiBase(repo: InstallationRepository): string {
    const primary = repo.placements.find((placement) => placement.role === "processing_primary");
    if (!primary?.api_base_url) {
      throw new Error(`repository ${repo.id} has no processing_primary api_base_url`);
    }
    return primary.api_base_url.replace(/\/+$/, "");
  }

  async getCommit(repoId: string, sha: string): Promise<unknown> {
    return this.regionGet(repoId, { contents: "read" }, `/api/v1/repos/${encodeURIComponent(repoId)}/commits/${encodeURIComponent(sha)}`);
  }

  async checkpointsForCommit(repoId: string, sha: string): Promise<RepoCheckpoints> {
    return this.regionGet(
      repoId,
      { contents: "read" },
      `/api/v1/repos/${encodeURIComponent(repoId)}/commits/${encodeURIComponent(sha)}/checkpoints`,
    );
  }

  async getCheckpoint(repoId: string, checkpointId: string): Promise<CheckpointInfo> {
    return this.regionGet(
      repoId,
      { contents: "read" },
      `/api/v1/repos/${encodeURIComponent(repoId)}/checkpoints/${encodeURIComponent(checkpointId)}`,
    );
  }

  async getCheckpointTranscript(repoId: string, checkpointId: string): Promise<CheckpointTranscriptResponse> {
    return this.regionGet(
      repoId,
      { contents: "read" },
      `/api/v1/repos/${encodeURIComponent(repoId)}/checkpoints/${encodeURIComponent(checkpointId)}/transcript`,
    );
  }

  async getSession(repoId: string, sessionId: string): Promise<unknown> {
    return this.regionGet(
      repoId,
      { contents: "read" },
      `/api/v1/repos/${encodeURIComponent(repoId)}/sessions/${encodeURIComponent(sessionId)}`,
    );
  }

  async getSessionTranscript(repoId: string, sessionId: string): Promise<SessionTranscriptResponse> {
    return this.regionGet(
      repoId,
      { contents: "read" },
      `/api/v1/repos/${encodeURIComponent(repoId)}/sessions/${encodeURIComponent(sessionId)}/transcript`,
    );
  }

  async startReview(repoId: string, trailNumber: number, headSha: string, idempotencyKey: string): Promise<{ review_id: string }> {
    return this.regionSend(repoId, { findings: "write" }, "POST", `/api/v1/repos/${encodeURIComponent(repoId)}/trails/${trailNumber}/reviews`, {
      head_sha: headSha,
    }, { "Idempotency-Key": idempotencyKey });
  }

  async publishFindings(
    repoId: string,
    trailNumber: number,
    reviewId: string,
    body: PublishFindingsRequest,
    idempotencyKey: string,
  ): Promise<unknown> {
    return this.regionSend(
      repoId,
      { findings: "write" },
      "POST",
      `/api/v1/repos/${encodeURIComponent(repoId)}/trails/${trailNumber}/reviews/${encodeURIComponent(reviewId)}/comments`,
      body,
      { "Idempotency-Key": idempotencyKey },
    );
  }

  async reportChecks(repoId: string, sha: string, body: ReportChecksRequest): Promise<unknown> {
    return this.regionSend(
      repoId,
      { checks: "write" },
      "POST",
      `/api/v1/repos/${encodeURIComponent(repoId)}/commits/${encodeURIComponent(sha)}/check-runs`,
      body,
    );
  }

  async createTrail(repoId: string, body: TrailCreateRequest): Promise<TrailCreateResponse> {
    try {
      return await this.regionSend(
        repoId,
        { trails: "write", contents: "write" },
        "POST",
        `/api/v1/repos/${encodeURIComponent(repoId)}/trails`,
        body,
      );
    } catch (error) {
      const status = typeof error === "object" && error && "status" in error ? Number((error as { status: number }).status) : 0;
      if (status !== 404 && status !== 405) {
        throw error;
      }
      return this.regionSend(
        repoId,
        { trails: "write", contents: "write" },
        "POST",
        `/api/v1/repos/${encodeURIComponent(repoId)}/changes`,
        body,
      );
    }
  }

  private async regionGet<T>(repoId: string, permissions: PermissionSet, path: string): Promise<T> {
    return this.regionSend(repoId, permissions, "GET", path);
  }

  private async regionSend<T>(
    repoId: string,
    permissions: PermissionSet,
    method: string,
    path: string,
    body?: unknown,
    extraHeaders?: Record<string, string>,
  ): Promise<T> {
    const repo = await this.lookupRepo(repoId);
    const token = await this.options.tokens.mint({ repositoryId: repoId, permissions });
    const url = `${this.processingApiBase(repo)}${path}`;
    const headers: Record<string, string> = {
      ...bearer(token.token),
      ...extraHeaders,
    };
    const init: RequestInit = { method, headers };
    if (body !== undefined) {
      headers["Content-Type"] = "application/json";
      init.body = JSON.stringify(body);
    }
    return requestJson<T>(this.fetchImpl, url, init);
  }

  private async lookupRepo(repoId: string): Promise<InstallationRepository> {
    const cached = this.repositories.get(repoId);
    if (cached) {
      return cached;
    }
    await this.listRepositories();
    const found = this.repositories.get(repoId);
    if (!found) {
      throw new Error(`repository ${repoId} is not covered by this installation`);
    }
    return found;
  }
}
