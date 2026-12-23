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
    "checkpointsForCommit" | "getCheckpointTranscript" | "getSessionTranscript"
  >;
  repoId: string;
  repoRootHints?: string[];
};

export async function attributeCrash(crash: ParsedCrash, deps: AttributionDeps): Promise<CulpritAttribution> {
  const frame = pickCulpritFrame(crash.frames);
  if (!frame) {
    throw new Error("Sentry crash has no stack frames with file and line");
  }
  const filePath = repoRelativePath(frame, deps.repoRootHints);
  const blamed = await deps.blame.blame(filePath, frame.lineno);
  const checkpoints = await deps.entire.checkpointsForCommit(deps.repoId, blamed.commitSha);
  const checkpoint = pickCheckpoint(checkpoints.checkpoints ?? [], filePath);
  if (!checkpoint) {
    throw new Error(`no Entire checkpoint linked to commit ${blamed.commitSha}`);
  }
  const session = pickSession(checkpoint, filePath);
  if (!session?.sessionId) {
    throw new Error(`checkpoint ${checkpoint.checkpointId} has no agent session`);
  }
  const transcript = await deps.entire.getSessionTranscript(deps.repoId, session.sessionId);
  const culpritPrompt = extractCulpritPrompt(session.prompt, transcript, filePath);
  return {
    frame,
    filePath,
    line: frame.lineno,
    commitSha: blamed.commitSha,
    blamedLine: blamed.content,
    checkpoint,
    session,
    sessionId: session.sessionId,
    culpritPrompt,
    transcript,
  };
}

function pickCheckpoint(checkpoints: CheckpointInfo[], filePath: string): CheckpointInfo | undefined {
  return (
    checkpoints.find((checkpoint) => checkpoint.filesTouched?.includes(filePath)) ??
    checkpoints[0]
  );
}

function pickSession(checkpoint: CheckpointInfo, filePath: string): CheckpointSessionInfo | undefined {
  const sessions = checkpoint.sessions ?? [];
  return (
    sessions.find((session) => session.sessionId && session.prompt?.includes(filePath)) ??
    sessions.find((session) => session.sessionId) ??
    sessions[0]
  );
}

export function extractCulpritPrompt(
  sessionPrompt: string | null | undefined,
  transcript: SessionTranscriptResponse,
  filePath: string,
): string {
  const messages = transcript.sessions?.flatMap((session) => session.messages ?? []) ?? [];
  const edit = findEditPrompt(messages, filePath);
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

function findEditPrompt(messages: TranscriptMessage[], filePath: string): string | undefined {
  let lastUser: string | undefined;
  for (const message of messages) {
    if (message.role === "user" && message.content.trim()) {
      lastUser = message.content;
    }
    const touched = (message.toolCalls ?? []).some((call) => toolTouchesFile(call.input, filePath));
    if (touched && lastUser) {
      return lastUser;
    }
  }
  return undefined;
}

function toolTouchesFile(input: Record<string, unknown>, filePath: string): boolean {
  const values = Object.values(input).flatMap((value) => (typeof value === "string" ? [value] : []));
  return values.some((value) => value.includes(filePath));
}
