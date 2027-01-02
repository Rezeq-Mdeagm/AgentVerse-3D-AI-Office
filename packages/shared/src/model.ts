import type { Appearance, Head } from './appearance.ts';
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

export interface Floor {
  id: Id;
  name: string;
  /** 0 is the ground floor, with the front desk. */
  level: number;
}

/** A project room belongs to one folder on disk. The lobby has no walls: it is where the leads stand. */
export type RoomKind = 'ceo' | 'team' | 'project' | 'private' | 'meeting' | 'kitchen' | 'recreation' | 'lounge' | 'lobby';
export type Side = 'n' | 's' | 'e' | 'w';
export type FloorFinish = 'oak' | 'walnut' | 'carpet' | 'tile' | 'concrete';

export interface Room {
  id: Id;
  name: string;
  kind: RoomKind;
  floorId: Id;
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

/**
 * staff: hired by you. session: stands for a session that lives in a folder.
 * lead: stands at the front desk for one connected tool, chats with you and calls the others.
 */
export type EmployeeRole = 'staff' | 'session' | 'lead';

/** A subagent at work. It comes with a job and leaves when the job is done. */
export interface Helper {
  id: string;
  /** Counts up within a session, so each of them keeps its colour. */
  n: number;
  name: string;
  /** What it does right now, once that is known. */
  doing: string;
}

export interface Employee {
  id: Id;
  role: EmployeeRole;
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
  /** How hard the model thinks, in the words of its provider. Null leaves it to the model. */
  effort: string | null;
  autonomy: Autonomy;
  /** The session currently attached to this employee, if any. */
  sessionId: Id | null;
  status: EmployeeStatus;
  /** One line of truth about what is happening, taken from the latest event. */
  statusDetail: string;
  statusSince: IsoTime;
  currentTaskId: Id | null;
  currentTool: string | null;
  /** Subagents that work for them. Known while the session is open, never stored. */
  helpers?: Helper[];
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

/** A message that has the words somebody searched for. */
export interface SaidFound {
  seq: number;
  at: IsoTime;
  employeeId: Id;
  sessionId: Id | null;
  /** The title of the conversation it was said in. */
  title: string;
  /** True when you wrote it, false when they did. */
  mine: boolean;
  snippet: string;
}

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
  gitBranch: string | null;
  /** The conversation this one goes on from, when another tool had it before. */
  continues: Id | null;
  /** Another program has this session open right now, for example a terminal. */
  elsewhere: 'busy' | 'idle' | null;
  /** How much of the model's memory for this conversation is used, in tokens. */
  context: { used: number; max: number } | null;
  error: string | null;
  usage: Usage;
  costUsd: number;
  createdAt: IsoTime;
  lastActiveAt: IsoTime;
  endedAt: IsoTime | null;
}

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

/** A session that a tool keeps on this computer. */
export interface FoundSession {
  provider: ProviderId;
  id: string;
  title: string;
  cwd: string | null;
  gitBranch: string | null;
  lastModified: IsoTime;
  sizeBytes: number | null;
  archived: boolean;
  /** Another program has it open right now. */
  open: 'busy' | 'idle' | null;
  /** Who stands for this session in the office. */
  employeeId: Id | null;
  /** Someone here worked in it before, but has another session now or has left. */
  formerly: string | null;
}

/** Everything found in one folder. Each folder can have a room. */
export interface FolderSessions {
  /** Null for sessions whose folder is not known. */
  path: string | null;
  name: string;
  /** False when the folder is gone from the disk. Its sessions can be read, not continued. */
  exists: boolean;
  /** You took its room away, so it does not come back by itself. */
  hidden: boolean;
  projectId: Id | null;
  roomId: Id | null;
  sessions: FoundSession[];
}
export interface Library {
  folders: FolderSessions[];
  scannedAt: IsoTime | null;
}

/** An agent described in a file, as Claude Code reads them from its agents folders. */
export interface AgentFile {
  provider: ProviderId;
  name: string;
  title: string;
  description: string;
  instructions: string;
  model: string | null;
  effort: string | null;
  /** 'you' for the agents you have everywhere, 'folder' for those that come with a project. */
  from: 'you' | 'folder';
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
  /** Can be told how hard to think. */
  effort: boolean;
  /** Sessions have a title that the tool itself keeps. */
  rename: boolean;
  /** Can sum up a long conversation to make room. */
  compact: boolean;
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
  /** How its lead at the front desk is called and looks. */
  lead: { name: string; head: Head; color: string };
  /** Something the office can do itself to get this tool ready. */
  action: { kind: 'install' | 'signIn'; label: string; note: string } | null;
  /** How much of your plan is used, where the tool says so. */
  limits: { label: string; usedPercent: number; resetsAt: IsoTime | null }[];
  /** Which settings the UI may edit. */
  fields: { key: 'apiKey' | 'baseUrl' | 'defaultModel'; label: string; secret: boolean; value: string | null; placeholder: string }[];
  defaultModel: string | null;
  checkedAt: IsoTime | null;
}

export interface ModelOption {
  id: string;
  label: string;
  note?: string;
  /** The effort levels this model knows, from quick to thorough. Left out when it has none. */
  efforts?: string[];
  defaultEffort?: string;
}
/** Used when a provider does not say which levels a model knows. */
export const COMMON_EFFORTS = ['low', 'medium', 'high'];
export const EFFORT_LABEL: Record<string, string> = { none: 'None', minimal: 'Minimal', low: 'Low', medium: 'Medium', high: 'High', xhigh: 'Extra high', max: 'Maximum', ultra: 'Ultra', persistent: 'Persistent' };
export const effortLabel = (e: string): string => EFFORT_LABEL[e] ?? e.charAt(0).toUpperCase() + e.slice(1);

/** A file you gave to an agent along with a message or a task. */
export interface Attachment {
  id: Id;
  name: string;
  mime: string;
  size: number;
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
  /** Only for this task. Null uses what the employee usually has. */
  effort: string | null;
  attachments: Attachment[];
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
  /** The AI that spoke. Whoever it was may have been switched to another one since. */
  provider?: ProviderId;
  text: string;
  at: IsoTime;
}
/** The answer you liked most in a council, and the AIs it was compared with (itself included). */
export interface BestAnswer {
  employeeId: Id;
  provider: ProviderId;
  among: ProviderId[];
}
/** How one AI has done in your councils. */
export interface Score {
  provider: ProviderId;
  /** How often its answer was the best one. */
  wins: number;
  /** In how many councils with a winner it took part. */
  councils: number;
}
export interface Meeting {
  id: Id;
  /** A talk goes round the table. In a council everybody answers the same question on their own. */
  kind: 'talk' | 'council';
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
  /** A council in which you only learn who said what after you have chosen. */
  blind: boolean;
  best: BestAnswer | null;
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
  /** Bring in the sessions that Claude Code and Codex keep on this computer. */
  showSessions: boolean;
  /** Sessions that rested longer than this stay in the list, without a desk. */
  sessionDays: number;
  sessionsPerRoom: number;
}
export const DEFAULT_SETTINGS: CompanySettings = {
  companyName: 'AgentVerse',
  handoffPolicy: 'ask',
  shareOnlyApproved: true,
  idleAlertMinutes: 30,
  reconnectOnStart: true,
  resumeAfterRestart: false,
  monthlyBudgetUsd: null,
  showSessions: true,
  sessionDays: 30,
  sessionsPerRoom: 6,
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
