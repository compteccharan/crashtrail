import { repoRelativePath, type StackFrame } from "../sentry/frames.js";

const MAX_LISTED_MATCHES = 10;

/** The frame does not identify exactly one file in the deployed revision, so there is nothing safe to blame. */
export class UnresolvedFramePathError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UnresolvedFramePathError";
  }
}

/**
 * Finds the frame's file in `files`, the deployed revision's file list. Builds run from a workspace
 * report paths relative to it, so a path that does not exist may be the end of exactly one that does,
 * provided it includes at least one folder.
 */
export function resolveFramePath(
  frame: StackFrame,
  files: ReadonlySet<string>,
  revision: string,
  repoRootHints?: string[],
): string {
  const path = repoRelativePath(frame, repoRootHints, (candidate) => files.has(candidate));
  if (files.has(path)) {
    return path;
  }
  // As in frames.ts, a bare basename is too weak to match, even when only one file has that name.
  if (!path.includes("/")) {
    throw new UnresolvedFramePathError(
      `no file at ${revision} is exactly frame path ${JSON.stringify(path)}, which has no folder to match by`,
    );
  }
  const matches = [...files].filter((file) => file.endsWith(`/${path}`)).sort();
  const [match] = matches;
  if (match === undefined) {
    throw new UnresolvedFramePathError(`no file at ${revision} matches frame path ${JSON.stringify(path)}`);
  }
  if (matches.length > 1) {
    const listed = matches.slice(0, MAX_LISTED_MATCHES).map((file) => JSON.stringify(file));
    const more = matches.length > listed.length ? `, and ${matches.length - listed.length} more` : "";
    throw new UnresolvedFramePathError(
      `${matches.length} files at ${revision} match frame path ${JSON.stringify(path)}: ${listed.join(", ")}${more}`,
    );
  }
  return match;
}
