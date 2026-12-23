import { statSync } from "node:fs";
import { join, resolve } from "node:path";

export type StackFrame = {
  filename: string;
  absPath?: string;
  function?: string;
  lineno: number;
  colno?: number;
  inApp: boolean;
  contextLine?: string;
};

export type ParsedCrash = {
  resource: "error" | "issue";
  action: string;
  issueId?: string;
  eventId?: string;
  title?: string;
  exceptionType?: string;
  exceptionValue?: string;
  release?: string;
  frames: StackFrame[];
  raw: unknown;
};

type SentryFrame = {
  filename?: string | null;
  abs_path?: string | null;
  function?: string | null;
  lineno?: number | null;
  colno?: number | null;
  in_app?: boolean | null;
  context_line?: string | null;
};

type ExceptionValue = {
  type?: string;
  value?: string;
  stacktrace?: { frames?: SentryFrame[] | null } | null;
};

export function parseSentryWebhook(resource: string, body: unknown): ParsedCrash | undefined {
  if (!body || typeof body !== "object") {
    return undefined;
  }
  const payload = body as Record<string, unknown>;
  const action = typeof payload.action === "string" ? payload.action : "";
  const data = (payload.data ?? {}) as Record<string, unknown>;

  if (resource === "error" && action === "created") {
    const error = (data.error ?? {}) as Record<string, unknown>;
    return crashFromError("error", action, error, body);
  }

  if (resource === "issue" && action === "created") {
    const issue = (data.issue ?? {}) as Record<string, unknown>;
    const category = typeof issue.issueCategory === "string" ? issue.issueCategory.toLowerCase() : "error";
    if (category !== "error") {
      return {
        resource: "issue",
        action,
        issueId: stringish(issue.id),
        title: stringish(issue.title),
        frames: [],
        raw: body,
      };
    }
    const nestedError = (issue.error ?? data.error ?? issue) as Record<string, unknown>;
    const parsed = crashFromError("issue", action, nestedError, body);
    parsed.issueId = parsed.issueId ?? stringish(issue.id);
    parsed.title = parsed.title ?? stringish(issue.title);
    if (parsed.frames.length === 0) {
      const metadata = (issue.metadata ?? {}) as Record<string, unknown>;
      const filename = stringish(metadata.filename);
      const lineno = typeof metadata.lineno === "number" ? metadata.lineno : undefined;
      if (filename && lineno) {
        parsed.frames = [{ filename, lineno, inApp: true }];
      }
    }
    return parsed;
  }

  return undefined;
}

function crashFromError(
  resource: "error" | "issue",
  action: string,
  error: Record<string, unknown>,
  raw: unknown,
): ParsedCrash {
  const exception = (error.exception ?? {}) as { values?: ExceptionValue[] | null };
  const values = exception.values ?? [];
  const last = values[values.length - 1];
  const frames = flattenFrames(values);
  return {
    resource,
    action,
    issueId: stringish(error.issue_id),
    eventId: stringish(error.event_id),
    title: stringish(error.title),
    exceptionType: last?.type,
    exceptionValue: last?.value,
    release: releaseOf(error),
    frames,
    raw,
  };
}

/** `release` is a string or `{ version }`; tags are `[key, value]` pairs or `{ key, value }`. */
function releaseOf(error: Record<string, unknown>): string | undefined {
  const release = error.release as { version?: unknown } | string | null | undefined;
  const tags = Array.isArray(error.tags) ? (error.tags as unknown[]) : [];
  const tagged = tags
    .map((tag) => (Array.isArray(tag) ? { key: tag[0], value: tag[1] } : (tag as { key?: unknown; value?: unknown } | null)))
    .find((tag) => tag?.key === "release");
  const version = typeof release === "object" ? release?.version : release;
  return stringish(version)?.trim() || stringish(tagged?.value)?.trim() || undefined;
}

function flattenFrames(values: ExceptionValue[]): StackFrame[] {
  const frames: StackFrame[] = [];
  for (const value of values) {
    for (const frame of value.stacktrace?.frames ?? []) {
      const filename = frame.filename ?? frame.abs_path ?? "";
      const lineno = frame.lineno ?? 0;
      if (!filename || lineno < 1) {
        continue;
      }
      frames.push({
        filename,
        absPath: frame.abs_path ?? undefined,
        function: frame.function ?? undefined,
        lineno,
        colno: frame.colno ?? undefined,
        inApp: Boolean(frame.in_app),
        contextLine: frame.context_line ?? undefined,
      });
    }
  }
  return frames;
}

/** Sentry frames are oldest → newest. Prefer the newest in-app frame. */
export function pickCulpritFrame(frames: StackFrame[]): StackFrame | undefined {
  for (let i = frames.length - 1; i >= 0; i -= 1) {
    const frame = frames[i];
    if (frame?.inApp) {
      return frame;
    }
  }
  return frames[frames.length - 1];
}

const CONTAINER_PREFIXES = ["/usr/src/app/", "/usr/app/", "/opt/app/", "/var/task/", "/workspace/", "/app/"];

/**
 * Map a frame to a path in the repository. Prefer the most specific candidate that exists, and fall
 * back to path conventions when none does. Existence is checked in the local checkout unless
 * `exists` looks elsewhere, such as in the deployed revision.
 */
export function repoRelativePath(
  frame: StackFrame,
  repoRootHints: string[] = [],
  exists: (path: string) => boolean = (path) => repoRootHints.some((root) => isFile(join(root, path))),
): string {
  const candidates = [frame.filename, frame.absPath].filter((value): value is string => Boolean(value));
  const existing = findExisting(candidates.map(normalizeFramePath), repoRootHints, exists);
  if (existing) {
    return existing;
  }

  const relative = candidates
    .map((candidate) => normalizeFramePath(candidate))
    .find((path) => path.length > 0 && !isAbsolutePath(path));
  if (relative) {
    return relative;
  }

  for (const candidate of candidates) {
    const fullPath = normalizeFramePath(candidate);
    for (const hint of repoRootHints) {
      const normalized = normalizeFramePath(hint).replace(/\/+$/, "");
      if (fullPath.startsWith(`${normalized}/`)) {
        return fullPath.slice(normalized.length + 1);
      }
    }
    const path = stripVolume(fullPath);
    const stripped = stripContainerPrefix(path);
    if (stripped !== path) {
      return stripped;
    }
    if (path.startsWith("/")) {
      const parts = path.split("/").filter(Boolean);
      const marker = repoMarker(parts);
      if (marker >= 0) {
        return parts.slice(marker).join("/");
      }
      return parts.slice(-3).join("/");
    }
    if (path) {
      return path;
    }
  }
  return frame.filename;
}

/** Uses forward slashes throughout. Only UNC paths keep a leading `//`, and drive letters are uppercase. */
function normalizeFramePath(candidate: string): string {
  return candidate
    .replace(/^(?:file|webpack):\/\//, "")
    .replace(/^\/{2,}/, "/")
    .replace(/\\/g, "/")
    .replace(/^\.\//, "")
    .replace(/^\/?([a-z]):\//i, (_match, drive: string) => `${drive.toUpperCase()}:/`);
}

function isAbsolutePath(path: string): boolean {
  return stripVolume(path).startsWith("/");
}

/** Drops a drive letter or UNC server and share, so the rest reads like a Unix absolute path. */
function stripVolume(path: string): string {
  return path.replace(/^(?:[A-Z]:|\/\/[^/]+\/[^/]+)(?=\/)/, "");
}

function stripContainerPrefix(path: string): string {
  for (const prefix of CONTAINER_PREFIXES) {
    if (path.startsWith(prefix)) {
      return path.slice(prefix.length);
    }
  }
  return path;
}

function findExisting(
  paths: string[],
  repoRoots: string[],
  exists: (path: string) => boolean,
): string | undefined {
  const roots = repoRoots.map((root) => resolve(root));
  return paths
    .flatMap((path) => checkoutCandidates(path, roots))
    .sort((a, b) => b.split("/").length - a.split("/").length)
    .find(exists);
}

function checkoutCandidates(fullPath: string, roots: string[]): string[] {
  const path = stripVolume(fullPath);
  const parts = path.split("/").filter((part) => part !== "" && part !== ".");
  if (parts.length === 0 || parts.includes("..")) {
    return [];
  }
  if (!path.startsWith("/")) {
    return [parts.join("/")];
  }
  // A bare basename such as index.ts is too weak to match unless a known root was stripped.
  const suffixes = parts.slice(0, -1).map((_, index) => parts.slice(index).join("/"));
  const stripped = roots
    .map(normalizeFramePath)
    .filter((root) => fullPath.startsWith(`${root}/`))
    .map((root) => fullPath.slice(root.length + 1));
  const withoutContainer = stripContainerPrefix(path);
  return [...suffixes, ...stripped, ...(withoutContainer !== path ? [withoutContainer] : [])];
}

function isFile(path: string): boolean {
  return statSync(path, { throwIfNoEntry: false })?.isFile() ?? false;
}

/** The outermost packages directory, otherwise the innermost src or lib. */
function repoMarker(parts: string[]): number {
  const packages = parts.indexOf("packages");
  return packages >= 0 ? packages : Math.max(parts.lastIndexOf("src"), parts.lastIndexOf("lib"));
}

function stringish(value: unknown): string | undefined {
  if (typeof value === "string" && value.length > 0) {
    return value;
  }
  if (typeof value === "number") {
    return String(value);
  }
  return undefined;
}
