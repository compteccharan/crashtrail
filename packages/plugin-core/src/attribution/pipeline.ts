import type { EntireApiClient } from "../entire/client.js";
import type { CheckpointInfo, CheckpointSessionInfo, SessionTranscriptResponse, TranscriptMessage } from "../entire/types.js";
import { pickCulpritFrame, type ParsedCrash, type StackFrame } from "../sentry/frames.js";
import type { GitBlame } from "./blame.js";
import { resolveFramePath } from "./frame-path.js";
import { resolveBlamedRevision, type BlamedRevision } from "./revision.js";

type CrashLocation = {
  frame: StackFrame;
  /** The revision git blame ran against, as opposed to `commitSha`, which last changed the line. */
  revision: BlamedRevision;
  filePath: string;
  line: number;
  commitSha: string;
  blamedLine: string;
  checkpoint: CheckpointInfo;
};

type ResolvedSession = {
  session: CheckpointSessionInfo;
  sessionId: string;
  culpritPrompt: string;
  transcript: SessionTranscriptResponse;
  candidateSessionIds?: undefined;
};

/** Several sessions could have written the line and nothing singles one out. */
type AmbiguousSession = {
  candidateSessionIds: string[];
  culpritPrompt: "";
  session?: undefined;
  sessionId?: undefined;
  transcript?: undefined;
};

export type CulpritAttribution = CrashLocation & (ResolvedSession | AmbiguousSession);

export type AttributionDeps = {
  blame: GitBlame;
  entire: Pick<
    EntireApiClient,
    | "checkpointsForCommit"
    | "getCheckpoint"
    | "getCheckpointTranscript"
    | "getSessionTranscript"
  >;
  repoId: string;
  repoRootHints?: string[];
  /** Commit SHA or tag that is deployed. Takes precedence over the Sentry release. */
  deployedSha?: string;
};

/** Throws `UnresolvedFramePathError` when the frame does not match exactly one file in the blamed revision. */
export async function attributeCrash(crash: ParsedCrash, deps: AttributionDeps): Promise<CulpritAttribution> {
  const frame = pickCulpritFrame(crash.frames);
  if (!frame) {
    throw new Error("Sentry crash has no stack frames with file and line");
  }
  const revision = await resolveBlamedRevision(deps.blame, { configured: deps.deployedSha, release: crash.release });
  const files = await deps.blame.listFiles(revision.sha);
  const deployedPath = resolveFramePath(frame, files, revision.sha, deps.repoRootHints);
  const blamed = await deps.blame.blame(deployedPath, frame.lineno, revision.sha);
  const checkpoints = await deps.entire.checkpointsForCommit(deps.repoId, blamed.commitSha);
  const listed = pickCheckpoint(checkpoints.checkpoints ?? [], blamed.filePath, deployedPath);
  if (!listed) {
    throw new Error(`no Entire checkpoint linked to commit ${blamed.commitSha}`);
  }
  const checkpoint = await deps.entire.getCheckpoint(deps.repoId, listed.checkpointId);
  const location: CrashLocation = {
    frame,
    revision,
    filePath: blamed.filePath,
    line: blamed.line,
    commitSha: blamed.commitSha,
    blamedLine: blamed.content,
    checkpoint,
  };
  return { ...location, ...(await resolveSession(checkpoint, [blamed.filePath, deployedPath], deps)) };
}

type IdentifiedSession = CheckpointSessionInfo & { sessionId: string };

async function resolveSession(
  checkpoint: CheckpointInfo,
  filePaths: string[],
  deps: AttributionDeps,
): Promise<ResolvedSession | AmbiguousSession> {
  const all = checkpoint.sessions ?? [];
  const sessions = all.filter((session): session is IdentifiedSession => Boolean(session.sessionId));
  if (sessions.length === 0) {
    throw new Error(`checkpoint ${checkpoint.checkpointId} has no agent session`);
  }
  const resolved = (session: IdentifiedSession, transcript: SessionTranscriptResponse): ResolvedSession => ({
    session,
    sessionId: session.sessionId,
    culpritPrompt: extractCulpritPrompt(session.prompt, transcript, ...filePaths),
    transcript,
  });

  const loaded: ResolvedSession[] = [];
  for (const session of sessions) {
    loaded.push(resolved(session, await loadTranscript(checkpoint, session.sessionId, deps)));
  }
  const [only] = loaded;
  if (only && all.length === 1) {
    return only;
  }

  // A prompt can mention a file it only wants read, so edits decide first and mentions only break ties.
  const editors = loaded.filter(({ transcript }) => transcriptEditsFile(transcript, filePaths));
  const candidates = editors.length > 0 ? editors : loaded;
  const mentioned = candidates.filter(({ session }) =>
    filePaths.some((filePath) => session.prompt?.includes(filePath)),
  );
  const [culprit] = editors.length === 1 ? editors : mentioned.length === 1 ? mentioned : [];
  return culprit ?? { candidateSessionIds: candidates.map(({ sessionId }) => sessionId), culpritPrompt: "" };
}

async function loadTranscript(
  checkpoint: CheckpointInfo,
  sessionId: string,
  deps: AttributionDeps,
): Promise<SessionTranscriptResponse> {
  const transcript = await deps.entire.getSessionTranscript(deps.repoId, sessionId);
  if (transcriptMessages(transcript).length > 0) {
    return transcript;
  }
  const checkpointTranscript = await deps.entire.getCheckpointTranscript(deps.repoId, checkpoint.checkpointId);
  // A checkpoint can hold several sessions; only this one's messages may be used.
  const sessions = checkpointTranscript.sessions?.filter((entry) => entry.sessionId === sessionId) ?? [];
  return sessions.length > 0 ? { ...transcript, sessions } : transcript;
}

function transcriptMessages(transcript: SessionTranscriptResponse): TranscriptMessage[] {
  return transcript.sessions?.flatMap((session) => session.messages ?? []) ?? [];
}

function transcriptEditsFile(transcript: SessionTranscriptResponse, filePaths: string[]): boolean {
  return transcriptMessages(transcript).some((message) => messageEditsFile(message, filePaths));
}

function pickCheckpoint(checkpoints: CheckpointInfo[], ...filePaths: string[]): CheckpointInfo | undefined {
  return (
    checkpoints.find((checkpoint) => filePaths.some((filePath) => checkpoint.filesTouched?.includes(filePath))) ??
    checkpoints[0]
  );
}

export function extractCulpritPrompt(
  sessionPrompt: string | null | undefined,
  transcript: SessionTranscriptResponse,
  ...filePaths: string[]
): string {
  const messages = transcriptMessages(transcript);
  const edit = findEditPrompt(messages, filePaths.filter(Boolean));
  if (edit) {
    return edit;
  }
  if (sessionPrompt && sessionPrompt.trim().length > 0) {
    return sessionPrompt;
  }
  if (transcript.session.prompt && transcript.session.prompt.trim().length > 0) {
    return transcript.session.prompt;
  }
  const firstUser = messages.find((message) => message.role === "user" && message.content.trim().length > 0);
  return firstUser?.content ?? "";
}

function findEditPrompt(messages: TranscriptMessage[], filePaths: string[]): string | undefined {
  let lastUser: string | undefined;
  let lastEdit: string | undefined;
  for (const message of messages) {
    if (message.role === "user" && message.content.trim()) {
      lastUser = message.content;
    }
    if (lastUser && messageEditsFile(message, filePaths)) {
      lastEdit = lastUser;
    }
  }
  return lastEdit;
}

const READ_TOOLS = /^(read|grep|glob|search|ls|list|cat|head|tail|semanticsearch|codesearch)$/i;
const EDIT_TOOLS = /^(write|edit|strreplace|multiedit|applypatch|delete|notebookedit|search_replace|editnotebook)$/i;

const CONTENT_KEYS = ["contents", "content", "new_string", "old_string", "newText", "diff", "patch"];
const PATH_KEY = /^(path|file|file_?path|file_?name|target_?file|notebook_?path|target_?notebook)$/i;
const PATCH_HEADER = /^(?:\*\*\* (?:Add|Update|Delete) File: |(?:---|\+\+\+) (?:[ab]\/)?)(\S.*?)\s*$/gm;

function messageEditsFile(message: TranscriptMessage, filePaths: string[]): boolean {
  return (message.toolCalls ?? []).some((call) => toolEditsFile(call.name, call.input, filePaths));
}

function toolEditsFile(name: string, input: Record<string, unknown>, filePaths: string[]): boolean {
  if (READ_TOOLS.test(name)) {
    return false;
  }
  const isEdit = EDIT_TOOLS.test(name) || CONTENT_KEYS.some((key) => key in input);
  return collectStrings(input).some(([key, value]) => {
    if (PATH_KEY.test(key)) {
      return isEdit && isBlamedFile(value, filePaths);
    }
    // File contents can quote a patch, so only the patch itself counts.
    if (CONTENT_KEYS.includes(key) && key !== "diff" && key !== "patch") {
      return false;
    }
    return [...value.matchAll(PATCH_HEADER)].some((match) => isBlamedFile(match[1] ?? "", filePaths));
  });
}

/** Only absolute paths may match by suffix: `packages/a/src/x.ts` is not `src/x.ts`. */
function isBlamedFile(path: string, filePaths: string[]): boolean {
  const normalized = path.replace(/\\/g, "/").replace(/^(\.\/)+/, "");
  const absolute = /^(\/|[a-z]:\/)/i.test(normalized);
  return filePaths.some((filePath) => normalized === filePath || (absolute && normalized.endsWith(`/${filePath}`)));
}

/** Flattens a tool input to strings, each with its nearest object key. */
function collectStrings(value: unknown, key = ""): Array<[key: string, value: string]> {
  if (typeof value === "string") {
    return [[key, value]];
  }
  if (Array.isArray(value)) {
    return value.flatMap((entry) => collectStrings(entry, key));
  }
  if (value && typeof value === "object") {
    return Object.entries(value).flatMap(([childKey, entry]) => collectStrings(entry, childKey));
  }
  return [];
}
