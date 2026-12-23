export type Placement = {
  region: string;
  role: string;
  api_base_url?: string;
};

export type InstallationRepository = {
  id: string;
  full_name: string;
  path?: string;
  clone_url: string;
  entire_clone_url: string;
  placements: Placement[];
};

export type RepositoryList = {
  repositories: InstallationRepository[];
  next_cursor?: string;
};

export type CheckpointSessionInfo = {
  sessionId?: string;
  prompt: string | null;
  agent: string;
  model?: string;
  steps: number;
  displayName?: string;
};

export type CheckpointInfo = {
  checkpointId: string;
  commitSha: string;
  commitMessage: string;
  commitSubject: string;
  filesTouched: string[] | null;
  sessions: CheckpointSessionInfo[] | null;
  sessionCount: number;
};

export type RepoCheckpoints = {
  checkpoints: CheckpointInfo[] | null;
  repo_full_name: string;
};

export type TranscriptMessage = {
  id: string;
  role: string;
  content: string;
  timestamp: string;
  toolCalls?: Array<{
    id: string;
    name: string;
    input: Record<string, unknown>;
    timestamp: string;
  }> | null;
};

export type SessionTranscript = {
  sessionId: string;
  agent: string;
  messages: TranscriptMessage[] | null;
};

export type SessionTranscriptResponse = {
  sessionId: string;
  sessions: SessionTranscript[] | null;
  session: {
    agent: string;
    prompt?: string;
    displayName: string;
  };
};

export type CheckpointTranscriptResponse = {
  sessions?: SessionTranscript[] | null;
};

export type TrailCreateRequest = {
  title: string;
  branch_name: string;
  base?: string;
  branch_action?: "create" | "link";
  ready_for_review?: boolean;
  status?: "open" | "closed";
};

export type TrailCreateResponse = {
  trail: {
    id: string;
    number?: number;
    title?: string;
    branch?: string | null;
  };
  has_new_branch: boolean;
};

export type FindingComment = {
  client_id: string;
  body?: string;
  severity?: "high" | "medium" | "low";
  confidence?: number;
  location: {
    granularity: "line" | "range" | "file" | "whole_change";
    file_path?: string;
    start_line?: number;
    end_line?: number;
    selected_text?: string;
  };
};

export type PublishFindingsRequest = {
  summary?: string;
  conclusion?: "success" | "in_progress" | "failure";
  comments: FindingComment[];
};

export type CheckSuite = {
  key: string;
  name: string;
  external_id: string;
  details_url?: string;
  status: "queued" | "in_progress" | "completed";
  conclusion?: "success" | "failure" | "neutral" | "cancelled" | "skipped" | "timed_out" | "action_required";
  external_updated_at: string;
};

export type CheckRun = {
  key: string;
  name: string;
  external_id: string;
  status: CheckSuite["status"];
  conclusion?: CheckSuite["conclusion"];
  external_updated_at: string;
  details_url?: string;
  output?: {
    title: string;
    summary: string;
  };
};

export type ReportChecksRequest = {
  branch: string;
  check_suite: CheckSuite;
  check_runs?: CheckRun[];
};
