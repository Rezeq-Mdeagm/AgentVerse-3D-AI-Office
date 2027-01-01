import type { z } from 'zod';
import type { AgentFile, ApprovalKind, Approval, Attachment, Autonomy, FoundSession, MessageMode, ModelOption, PlanStep, ProviderCapabilities, ProviderInfo, Usage } from '@agentverse/shared';
import type { Log } from '../lib/log.ts';

/**
 * The contract between the office and any agent runtime. An adapter turns its
 * runtime's own stream into ProviderEvents; everything else (storage, status,
 * tasks, approvals, 3D) is built on these and never on a specific vendor.
 */
export type ProviderEvent =
  | { type: 'ready'; providerSessionId: string; model?: string | null }
  | { type: 'turn-start' }
  /** Something the person wrote to the agent in another program. */
  | { type: 'prompt'; text: string }
  | { type: 'text-delta'; id: string; text: string }
  | { type: 'text'; id: string; text: string; subagent?: string }
  | { type: 'reasoning-delta'; id: string; text: string }
  | { type: 'reasoning'; id: string; text: string }
  /** Raw JSON of a tool call while the model is still writing it. */
  | { type: 'tool-input-delta'; callId: string; name: string; json: string }
  | { type: 'tool-start'; callId: string; name: string; input: Record<string, unknown>; subagent?: string }
  | { type: 'tool-output-delta'; callId: string; text: string }
  | { type: 'tool-end'; callId: string; ok: boolean; output: string; exitCode?: number | null }
  /** A subagent begins or ends its work. */
  | { type: 'helper'; id: string; name: string; running: boolean }
  | { type: 'file'; path: string; op: 'create' | 'edit' | 'delete'; diff: string; added: number; removed: number }
  | { type: 'plan'; steps: PlanStep[] }
  /** `calls` says how many requests to the model this covers. One when it is left out. */
  | { type: 'usage'; usage: Usage; model: string | null; costUsd: number | null; calls?: number }
  | { type: 'turn-end'; outcome: 'success' | 'interrupted' | 'error' | 'limit'; text: string; error?: string }
  | { type: 'pause-effective' }
  /** How full the memory of this conversation is. */
  | { type: 'context'; used: number; max: number }
  /** The runtime itself changed what the agent may do, e.g. after a plan was approved. */
  | { type: 'autonomy'; autonomy: Autonomy }
  | { type: 'notice'; level: 'info' | 'warning' | 'error'; text: string }
  | { type: 'closed'; error?: string; hint?: string };

export interface ApprovalRequest {
  kind: ApprovalKind;
  toolName: string | null;
  title: string;
  detail: Approval['detail'];
  canAlwaysAllow: boolean;
}
export interface ApprovalAnswer {
  decision: 'approved' | 'denied' | 'answered' | 'expired';
  note?: string;
  always?: boolean;
  answers?: Record<string, string>;
  /** The CEO wrote a new message instead of answering. The agent gets it right after this. */
  instead?: boolean;
}

/** What the agent hears when it may not do something. */
export function refusal(a: ApprovalAnswer): string {
  if (a.instead) return 'The CEO did not answer this request and wrote a new message instead, which follows. The request is closed and nothing was done. Do what the message says, and only ask again if it is still needed.';
  if (a.decision === 'expired') return 'Nobody answered the approval request.';
  return `The CEO did not allow this.${a.note ? ` They said: ${a.note}` : ''}`;
}

/** A capability the office itself gives every agent, e.g. handing work to a colleague. */
export interface OfficeTool {
  name: string;
  description: string;
  schema: z.ZodObject;
  run(args: Record<string, unknown>, signal?: AbortSignal): Promise<{ ok: boolean; text: string }>;
}

/** A file from the CEO, stored where the agent can read it. */
export interface GivenFile extends Attachment {
  path: string;
}

export interface AgentInput {
  id: string;
  text: string;
  mode: MessageMode;
  files: GivenFile[];
}

/** Conversation storage for runtimes that do not keep their own. */
export interface HistoryStore {
  load(): Promise<unknown[]>;
  append(items: unknown[]): Promise<void>;
  replace(items: unknown[]): Promise<void>;
}

export interface SessionContext {
  /** AgentVerse's id for the session. */
  sessionId: string;
  employeeName: string;
  title: string;
  cwd: string;
  /** Where files from the CEO are kept. The agent may read there. */
  filesDir: string;
  model: string | null;
  effort: string | null;
  autonomy: Autonomy;
  /** Set for a name the tool should keep with the session. Otherwise it finds one itself. */
  sessionTitle: string | null;
  systemPrompt: string;
  tools: OfficeTool[];
  /** The runtime's session id to continue, or null for a new one. */
  resumeId: string | null;
  history: HistoryStore;
  emit(e: ProviderEvent): void;
  approve(req: ApprovalRequest, signal?: AbortSignal): Promise<ApprovalAnswer>;
  log: Log;
}

export interface AsideResult {
  text: string;
  usage: Usage;
  model: string | null;
  costUsd: number | null;
}

export interface AgentSession {
  /** Starts a turn, or joins the one that is running. Rejects when the runtime refuses it. */
  send(input: AgentInput): Promise<void>;
  /** Stops the current turn. The session stays usable. */
  interrupt(): Promise<void>;
  pause?(): Promise<void>;
  resume?(): Promise<void>;
  setModel?(model: string | null): Promise<void>;
  /** Applies to the next turn. */
  setEffort?(effort: string | null): Promise<void>;
  /** Sums up the conversation to make room. */
  compact?(): Promise<void>;
  /** For a watched session: whether the program that owns it is working, idle, or gone. */
  owner?(state: 'busy' | 'idle' | null): void;
  setAutonomy?(a: Autonomy): Promise<void>;
  /** Answers from the session's own context without adding to it or stopping it. */
  aside?(question: string, onText: (t: string) => void, signal: AbortSignal): Promise<AsideResult>;
  /** Ends the process or connection. The conversation stays stored and can be reopened. */
  close(): Promise<void>;
}

export type StoredSession = Omit<FoundSession, 'provider' | 'open' | 'employeeId' | 'formerly'> & {
  /** Started by a script and not by a person. */
  byProgram?: boolean;
};
export type CheckResult = Pick<ProviderInfo, 'state' | 'detail' | 'setup'> & Partial<Pick<ProviderInfo, 'action' | 'limits'>>;

/** `done` settles when it is worth looking at the tool again. */
export interface Prepared {
  url: string | null;
  text: string;
  done: Promise<void>;
}

export interface AgentProvider {
  readonly id: string;
  readonly label: string;
  readonly description: string;
  readonly capabilities: ProviderCapabilities;
  readonly lead: ProviderInfo['lead'];
  readonly docsUrl: string | null;
  readonly fields: ProviderInfo['fields'][number]['key'][];
  /** Another connection whose saved key this one uses too. */
  readonly keyFrom?: string | null;
  /** Looks at the real runtime and says honestly whether it can be used. */
  check(): Promise<CheckResult>;
  /** Does what `action` offered: installs the tool, or starts a sign-in and returns the page to open. */
  prepare?(kind: 'install' | 'signIn'): Promise<Prepared>;
  models(): Promise<ModelOption[]>;
  open(ctx: SessionContext): Promise<AgentSession>;
  /** Watches a session that another program is running. */
  observe?(ctx: SessionContext & { resumeId: string }): Promise<AgentSession>;
  /** Sessions the tool keeps on this computer, newest first. */
  existingSessions?(limit: number): Promise<StoredSession[]>;
  /** Which of them another program has open at this moment. */
  openElsewhere?(): Promise<Map<string, 'busy' | 'idle'>>;
  /** Reads what happened in a stored session after `since`, oldest first. */
  readPast?(providerSessionId: string, cwd: string, since: number | null, emit: (e: ProviderEvent, at: string) => void): Promise<void>;
  rename?(providerSessionId: string, title: string): Promise<void>;
  /** Agents described in files, everywhere and in one folder. */
  agentFiles?(cwd: string | null): Promise<AgentFile[]>;
  /** One structured answer outside any session. With `quick`, a small model is enough. */
  completeJson?(prompt: string, schema: Record<string, unknown>, signal: AbortSignal, quick?: boolean): Promise<unknown>;
  /** Ends programs that run for the provider as a whole. */
  close?(): Promise<void>;
}

/** Reads a provider's saved settings. Values from the UI win over environment variables. */
export interface ProviderSettings {
  get(field: 'apiKey' | 'baseUrl' | 'defaultModel'): Promise<string | null>;
}
