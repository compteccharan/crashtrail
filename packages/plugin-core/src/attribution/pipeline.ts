import type { EntireApiClient } from "../entire/client.js";
import type { CheckpointInfo, CheckpointSessionInfo, SessionTranscriptResponse, TranscriptMessage } from "../entire/types.js";
import { pickCulpritFrame, repoRelativePath, type ParsedCrash, type StackFrame } from "../sentry/frames.js";
import type { GitBlame } from "./blame.js";

export type CulpritAttribution = {
  frame: StackFrame;
  filePath: string;
  line: number;
  commitSha: string;
  blamedLine: string;
  checkpoint: CheckpointInfo;
  session: CheckpointSessionInfo;
  sessionId: string;
  culpritPrompt: string;
  transcript: SessionTranscriptResponse;
};

export type AttributionDeps = {
  blame: GitBlame;
  entire: Pick<
    EntireApiClient,
    | "checkpointsForCommit"
    | "getCommit"
    | "getCheckpoint"
    | "getCheckpointTranscript"
    | "getSession"
    | "getSessionTranscript"
  >;
  repoId: string;
  repoRootHints?: string[];
};

export async function attributeCrash(crash: ParsedCrash, deps: AttributionDeps): Promise<CulpritAttribution> {
  const frame = pickCulpritFrame(crash.frames);
  if (!frame) {
    throw new Error("Sentry crash has no stack frames with file and line");
  }
  const currentPath = repoRelativePath(frame, deps.repoRootHints);
  const blamed = await deps.blame.blame(currentPath, frame.lineno);
  await deps.entire.getCommit(deps.repoId, blamed.commitSha);
  const checkpoints = await deps.entire.checkpointsForCommit(deps.repoId, blamed.commitSha);
  const listed = pickCheckpoint(checkpoints.checkpoints ?? [], blamed.filePath, currentPath);
  if (!listed) {
    throw new Error(`no Entire checkpoint linked to commit ${blamed.commitSha}`);
  }
  const checkpoint = await deps.entire.getCheckpoint(deps.repoId, listed.checkpointId);
  const session = pickSession(checkpoint, blamed.filePath, currentPath);
  if (!session?.sessionId) {
    throw new Error(`checkpoint ${checkpoint.checkpointId} has no agent session`);
  }
  await deps.entire.getSession(deps.repoId, session.sessionId);
  let transcript = await deps.entire.getSessionTranscript(deps.repoId, session.sessionId);
  const sessionMessages = transcript.sessions?.flatMap((entry) => entry.messages ?? []) ?? [];
  if (sessionMessages.length === 0) {
    const checkpointTranscript = await deps.entire.getCheckpointTranscript(deps.repoId, checkpoint.checkpointId);
    if (checkpointTranscript.sessions?.length) {
      transcript = {
        sessionId: session.sessionId,
        sessions: checkpointTranscript.sessions,
        session: transcript.session,
      };
    }
  }
  const culpritPrompt = extractCulpritPrompt(session.prompt, transcript, blamed.filePath, currentPath);
  return {
    frame,
    filePath: blamed.filePath,
    line: blamed.line,
    commitSha: blamed.commitSha,
    blamedLine: blamed.content,
    checkpoint,
    session,
    sessionId: session.sessionId,
    culpritPrompt,
    transcript,
  };
}

function pickCheckpoint(checkpoints: CheckpointInfo[], ...filePaths: string[]): CheckpointInfo | undefined {
  return (
    checkpoints.find((checkpoint) => filePaths.some((filePath) => checkpoint.filesTouched?.includes(filePath))) ??
    checkpoints[0]
  );
}

function pickSession(checkpoint: CheckpointInfo, ...filePaths: string[]): CheckpointSessionInfo | undefined {
  const sessions = checkpoint.sessions ?? [];
  return (
    sessions.find((session) => session.sessionId && filePaths.some((filePath) => session.prompt?.includes(filePath))) ??
    sessions.find((session) => session.sessionId) ??
    sessions[0]
  );
}

export function extractCulpritPrompt(
  sessionPrompt: string | null | undefined,
  transcript: SessionTranscriptResponse,
  ...filePaths: string[]
): string {
  const messages = transcript.sessions?.flatMap((session) => session.messages ?? []) ?? [];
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
    const edited = (message.toolCalls ?? []).some((call) => toolEditsFile(call.name, call.input, filePaths));
    if (edited && lastUser) {
      lastEdit = lastUser;
    }
  }
  return lastEdit;
}

const READ_TOOLS = /^(read|grep|glob|search|ls|list|cat|head|tail|semanticsearch|codesearch)$/i;
const EDIT_TOOLS = /^(write|edit|strreplace|multiedit|applypatch|delete|notebookedit|search_replace|editnotebook)$/i;

function toolEditsFile(name: string, input: Record<string, unknown>, filePaths: string[]): boolean {
  if (READ_TOOLS.test(name)) {
    return false;
  }
  if (!toolTouchesFile(input, filePaths)) {
    return false;
  }
  if (EDIT_TOOLS.test(name)) {
    return true;
  }
  return ["contents", "content", "new_string", "old_string", "newText", "diff", "patch"].some((key) => key in input);
}

function toolTouchesFile(input: Record<string, unknown>, filePaths: string[]): boolean {
  const values = collectStrings(input);
  return values.some((value) => filePaths.some((filePath) => value.includes(filePath)));
}

function collectStrings(value: unknown): string[] {
  if (typeof value === "string") {
    return [value];
  }
  if (Array.isArray(value)) {
    return value.flatMap((entry) => collectStrings(entry));
  }
  if (value && typeof value === "object") {
    return Object.values(value).flatMap((entry) => collectStrings(entry));
  }
  return [];
}
