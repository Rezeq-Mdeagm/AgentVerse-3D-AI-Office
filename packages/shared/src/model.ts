import type { Appearance } from './appearance.ts';
import type { EmployeeStatus } from './status.ts';

export type Id = string;
export type IsoTime = string;

/* ---------- people and places ---------- */

export type Role = 'owner' | 'manager' | 'viewer';

export interface User {
  id: Id;
  username: string;
  displayName: string;
  role: Role;
}

export interface Department {
  id: Id;
  name: string;
  color: string;
}

export type RoomKind = 'ceo' | 'team' | 'project' | 'private' | 'meeting' | 'kitchen' | 'recreation' | 'lounge';
export type Side = 'n' | 's' | 'e' | 'w';
export type FloorFinish = 'oak' | 'walnut' | 'carpet' | 'tile' | 'concrete';

export interface Room {
  id: Id;
  name: string;
  kind: RoomKind;
  departmentId: Id | null;
  projectId: Id | null;
  /** North-west corner and size, in metres. x grows east, z grows south. */
  x: number;
  z: number;
  w: number;
  d: number;
  doorSide: Side;
  /** Door centre along its wall, 0..1. */
  doorAt: number;
  color: string;
  floor: FloorFinish;
  desks: number;
}

export interface DeskStyle {
  top: 'oak' | 'walnut' | 'white' | 'black';
  extra: 'plant' | 'lamp' | 'books' | 'figurine' | 'none';
  mat: string;
}

/* ---------- agents ---------- */

export type ProviderId = string;

/** How much an agent may do before asking. */
export type Autonomy = 'plan' | 'ask' | 'edits' | 'full';
export const AUTONOMY_LABEL: Record<Autonomy, string> = {
  plan: 'Read and plan only',
  ask: 'Ask before every change',
  edits: 'Edit files freely, ask before commands',
  full: 'Do everything without asking',
};

export interface VoiceProfile {
  enabled: boolean;
  /** Browser voice URI, or a server voice name. Empty picks a voice automatically. */
  voice: string;
  pitch: number;
  rate: number;
  volume: number;
}

export interface EmployeeStats {
  tasksDone: number;
  tasksFailed: number;
  turns: number;
  toolCalls: number;
  filesChanged: number;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
  /** True when some usage came from a model without a known price. */
  costIncomplete: boolean;
  busyMs: number;
}

export interface Employee {
  id: Id;
  name: string;
  title: string;
  departmentId: Id | null;
  projectId: Id | null;
  roomId: Id | null;
  desk: number | null;
  appearance: Appearance;
  deskStyle: DeskStyle;
  personality: string;
  humor: 'cheerful' | 'dry' | 'dramatic' | 'shy' | 'grumpy';
  responsibilities: string;
  voice: VoiceProfile;
  provider: ProviderId;
  model: string | null;
  autonomy: Autonomy;
  /** The session currently attached to this employee, if any. */
  sessionId: Id | null;
  status: EmployeeStatus;
  /** One line of truth about what is happening, taken from the latest event. */
  statusDetail: string;
  statusSince: IsoTime;
  currentTaskId: Id | null;
  currentTool: string | null;
  stats: EmployeeStats;
  createdAt: IsoTime;
}

export type SessionOrigin = 'launched' | 'attached' | 'observed';
export type SessionState = 'starting' | 'ready' | 'running' | 'paused' | 'disconnected' | 'ended' | 'failed';

export interface Usage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
}
export const EMPTY_USAGE: Usage = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 };

export interface SessionRecord {
  id: Id;
  employeeId: Id;
  provider: ProviderId;
  model: string | null;
  /** The runtime's own session id, e.g. a Claude Code session UUID. */
  providerSessionId: string | null;
  origin: SessionOrigin;
  state: SessionState;
  cwd: string;
  title: string;
  error: string | null;
  usage: Usage;
  costUsd: number;
  createdAt: IsoTime;
  lastActiveAt: IsoTime;
  endedAt: IsoTime | null;
}

/** A session that already exists in an agent runtime and can be attached. */
/** Someone who left. Their session and files were kept, so they can come back. */
export interface FormerEmployee {
  id: Id;
  name: string;
  title: string;
  appearance: Appearance;
  provider: ProviderId;
  leftAt: IsoTime;
  tasksDone: number;
  hasSession: boolean;
}

export interface ExternalSession {
  id: string;
  title: string;
  cwd: string | null;
  gitBranch: string | null;
  lastModified: IsoTime;
  sizeBytes: number | null;
  /** Set when an employee already holds this session. */
  employeeId: Id | null;
}

export interface ProviderCapabilities {
  /** Runs real tools: files, commands. */
  tools: boolean;
  interrupt: boolean;
  /** 'between-steps' means the pause takes effect before the next tool or model call. */
  pause: 'between-steps' | false;
  resumeSessions: boolean;
  attachExisting: boolean;
  observe: boolean;
  switchModel: boolean;
  approvals: boolean;
  /** Can answer a question from the session's context without disturbing the running work. */
  asides: boolean;
  webSearch: boolean;
}

export type ProviderState = 'ready' | 'needs_setup' | 'unavailable' | 'error' | 'checking';

export interface ProviderInfo {
  id: ProviderId;
  label: string;
  description: string;
  state: ProviderState;
  detail: string;
  /** What to do to make it work, in order. */
  setup: string[];
  docsUrl: string | null;
  capabilities: ProviderCapabilities;
  /** True for the scripted provider: nothing it does comes from an AI model. */
  demo: boolean;
  /** Which settings the UI may edit. */
  fields: { key: 'apiKey' | 'baseUrl' | 'defaultModel'; label: string; secret: boolean; value: string | null; placeholder: string }[];
  defaultModel: string | null;
  checkedAt: IsoTime | null;
}

export interface ModelOption {
  id: string;
  label: string;
  note?: string;
}

/* ---------- work ---------- */

export type ProjectStatus = 'active' | 'paused' | 'done';
export interface Project {
  id: Id;
  name: string;
  description: string;
  status: ProjectStatus;
  color: string;
  /** Absolute folder the agents work in. */
  workspacePath: string;
  createdAt: IsoTime;
}

export type TaskStatus = 'backlog' | 'queued' | 'running' | 'review' | 'blocked' | 'done' | 'failed' | 'cancelled';
export type Priority = 0 | 1 | 2 | 3;
export const PRIORITY_LABEL: Record<Priority, string> = { 0: 'Low', 1: 'Normal', 2: 'High', 3: 'Urgent' };

export interface PlanStep {
  id: string;
  title: string;
  status: 'pending' | 'active' | 'done';
}

export interface Task {
  id: Id;
  title: string;
  details: string;
  projectId: Id | null;
  employeeId: Id | null;
  priority: Priority;
  status: TaskStatus;
  dependsOn: Id[];
  /** When true the CEO has to approve the result before it counts as done. */
  requiresReview: boolean;
  steps: PlanStep[];
  result: string | null;
  error: string | null;
  blocker: string | null;
  createdByEmployeeId: Id | null;
  sessionId: Id | null;
  usage: Usage;
  costUsd: number;
  createdAt: IsoTime;
  startedAt: IsoTime | null;
  finishedAt: IsoTime | null;
}

export type ApprovalKind = 'tool' | 'question' | 'plan' | 'handoff';
export type ApprovalStatus = 'pending' | 'approved' | 'denied' | 'answered' | 'expired';

export interface ApprovalQuestion {
  question: string;
  header?: string;
  multiSelect?: boolean;
  options: { label: string; description?: string }[];
}

export interface Approval {
  id: Id;
  employeeId: Id;
  sessionId: Id | null;
  taskId: Id | null;
  kind: ApprovalKind;
  toolName: string | null;
  title: string;
  detail: {
    reason?: string;
    command?: string;
    path?: string;
    diff?: string;
    plan?: string;
    input?: Record<string, unknown>;
    questions?: ApprovalQuestion[];
    toEmployeeId?: Id;
  };
  canAlwaysAllow: boolean;
  status: ApprovalStatus;
  note: string | null;
  createdAt: IsoTime;
  decidedAt: IsoTime | null;
}

export type ArtifactKind = 'code' | 'image' | 'document' | 'report' | 'web' | 'data' | 'audio' | 'video' | 'file';
export type ReviewStatus = 'unreviewed' | 'approved' | 'rejected' | 'changes_requested';

export interface Artifact {
  id: Id;
  employeeId: Id;
  sessionId: Id | null;
  taskId: Id | null;
  projectId: Id | null;
  kind: ArtifactKind;
  title: string;
  /** Path relative to the workspace. */
  path: string;
  mime: string;
  size: number;
  version: number;
  /** Set when the agent handed this in deliberately, rather than just touching the file. */
  submitted: boolean;
  summary: string | null;
  reviewStatus: ReviewStatus;
  reviewNote: string | null;
  createdAt: IsoTime;
  updatedAt: IsoTime;
}

export interface ArtifactVersion {
  version: number;
  size: number;
  createdAt: IsoTime;
  taskId: Id | null;
}

export type NotificationKind = 'task_done' | 'error' | 'input_needed' | 'approval' | 'blocked' | 'idle' | 'milestone' | 'review' | 'system';
export interface Notification {
  id: Id;
  kind: NotificationKind;
  title: string;
  body: string;
  employeeId: Id | null;
  taskId: Id | null;
  createdAt: IsoTime;
  readAt: IsoTime | null;
}

export type MeetingStatus = 'gathering' | 'active' | 'ended' | 'failed';
export interface MeetingTurn {
  employeeId: Id | null;
  text: string;
  at: IsoTime;
}
export interface Meeting {
  id: Id;
  topic: string;
  roomId: Id | null;
  projectId: Id | null;
  participantIds: Id[];
  status: MeetingStatus;
  /** Whose turn it is to speak right now. */
  speakingId: Id | null;
  turns: MeetingTurn[];
  summary: string | null;
  error: string | null;
  createdAt: IsoTime;
  endedAt: IsoTime | null;
}

/* ---------- settings ---------- */

export interface CompanySettings {
  companyName: string;
  /** 'ask' puts every agent-to-agent handoff in front of the CEO first. */
  handoffPolicy: 'ask' | 'auto';
  /** Only deliverables the CEO approved may be shared between employees. */
  shareOnlyApproved: boolean;
  idleAlertMinutes: number;
  /** Open the sessions again that were connected when the server stopped. */
  reconnectOnStart: boolean;
  /** Continue interrupted tasks by themselves after a server restart. */
  resumeAfterRestart: boolean;
  monthlyBudgetUsd: number | null;
}
export const DEFAULT_SETTINGS: CompanySettings = {
  companyName: 'AgentVerse',
  handoffPolicy: 'ask',
  shareOnlyApproved: true,
  idleAlertMinutes: 30,
  reconnectOnStart: true,
  resumeAfterRestart: false,
  monthlyBudgetUsd: null,
};

export interface UsageBucket {
  key: string;
  label: string;
  usage: Usage;
  costUsd: number;
  costIncomplete: boolean;
  turns: number;
}
export interface UsageReport {
  sinceDays: number;
  total: UsageBucket;
  byProvider: UsageBucket[];
  byEmployee: UsageBucket[];
  byDay: UsageBucket[];
  tasks: { done: number; failed: number; cancelled: number; averageMs: number | null; longest: { taskId: Id; title: string; ms: number }[] };
}
