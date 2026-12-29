import type { AgentEvent, LiveDelta } from './events.ts';
import type { Approval, Artifact, CompanySettings, Department, Employee, Floor, Id, Meeting, Notification, Project, ProviderInfo, Room, SessionRecord, Task, User } from './model.ts';

/** The entity collections that live in every client's store. */
export interface EntityMap {
  departments: Department;
  floors: Floor;
  rooms: Room;
  projects: Project;
  employees: Employee;
  sessions: SessionRecord;
  tasks: Task;
  approvals: Approval;
  artifacts: Artifact;
  notifications: Notification;
  meetings: Meeting;
  providers: ProviderInfo;
}
export type EntityName = keyof EntityMap;

export type Snapshot = { [K in EntityName]: EntityMap[K][] } & {
  settings: CompanySettings;
  /** Newest last. */
  events: AgentEvent[];
  seq: number;
};

export type ServerMessage =
  | { t: 'hello'; user: User; version: string; serverTime: string }
  | { t: 'snapshot'; snapshot: Snapshot }
  | { t: 'upsert'; entity: EntityName; items: EntityMap[EntityName][] }
  | { t: 'remove'; entity: EntityName; ids: Id[] }
  | { t: 'settings'; settings: CompanySettings }
  | { t: 'events'; items: AgentEvent[] }
  | { t: 'delta'; items: LiveDelta[] }
  | { t: 'pong' }
  | { t: 'bye'; reason: string };

export type ClientMessage =
  /** Live text is only streamed for the employees a client is looking at. */
  | { t: 'watch'; employeeIds: Id[] }
  | { t: 'ping' };

export interface ApiError {
  error: string;
  /** What the person can do about it. */
  hint?: string;
  code?: string;
}

/* ---------- the CEO's command line ---------- */

export type CommandAction =
  | { kind: 'create_project'; ref: string; name: string; description: string }
  | { kind: 'create_department'; name: string }
  | { kind: 'create_room'; name: string; roomKind: Room['kind'] }
  | { kind: 'hire'; name: string; title: string; provider: string | null; instructions: string }
  | { kind: 'assign_task'; ref: string; employeeId: Id; projectRef: string | null; title: string; details: string; priority: 0 | 1 | 2 | 3; after: string[] }
  | { kind: 'move_to_project'; employeeId: Id; projectRef: string }
  | { kind: 'message'; employeeId: Id; text: string; mode: 'instruction' | 'question' | 'report' }
  | { kind: 'control'; employeeId: Id; action: 'interrupt' | 'pause' | 'resume' }
  | { kind: 'meeting'; employeeIds: Id[]; topic: string }
  | { kind: 'show'; target: 'employee' | 'room' | 'dashboard'; id: Id | null };

export interface CommandPlan {
  source: 'rules' | 'ai';
  /** Which provider read the command, when an AI did. */
  provider: string | null;
  heard: string;
  actions: CommandAction[];
  /** Things the command mentioned that could not be matched. */
  problems: string[];
  needsConfirmation: boolean;
}

export interface CommandResult {
  index: number;
  ok: boolean;
  message: string;
}

/* ---------- voice ---------- */

export interface VoiceOptions {
  /** The server can speak, so voices can be placed in the room. */
  speech: boolean;
  /** The server can turn recordings into text. */
  transcription: boolean;
  voices: string[];
  detail: string;
}
export const SPEECH_SAMPLE_RATE = 24_000;
