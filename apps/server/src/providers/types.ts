import type { z } from 'zod';
import type { ApprovalKind, Approval, Autonomy, ExternalSession, MessageMode, ModelOption, PlanStep, ProviderCapabilities, ProviderInfo, Usage } from '@agentverse/shared';
import type { Log } from '../lib/log.ts';

/**
 * The contract between the office and any agent runtime. An adapter turns its
 * runtime's own stream into ProviderEvents; everything else (storage, status,
 * tasks, approvals, 3D) is built on these and never on a specific vendor.
 */
export type ProviderEvent =
  | { type: 'ready'; providerSessionId: string; model?: string | null }
  | { type: 'turn-start' }
  | { type: 'text-delta'; id: string; text: string }
  | { type: 'text'; id: string; text: string; subagent?: string }
  | { type: 'reasoning-delta'; id: string; text: string }
  | { type: 'reasoning'; id: string; text: string }
  /** Raw JSON of a tool call while the model is still writing it. */
  | { type: 'tool-input-delta'; callId: string; name: string; json: string }
  | { type: 'tool-start'; callId: string; name: string; input: Record<string, unknown>; subagent?: string }
  | { type: 'tool-output-delta'; callId: string; text: string }
  | { type: 'tool-end'; callId: string; ok: boolean; output: string; exitCode?: number | null }
  | { type: 'file'; path: string; op: 'create' | 'edit' | 'delete'; diff: string; added: number; removed: number }
  | { type: 'plan'; steps: PlanStep[] }
  /** `calls` says how many requests to the model this covers. One when it is left out. */
  | { type: 'usage'; usage: Usage; model: string | null; costUsd: number | null; calls?: number }
  | { type: 'turn-end'; outcome: 'success' | 'interrupted' | 'error' | 'limit'; text: string; error?: string }
  | { type: 'pause-effective' }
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
}

/** A capability the office itself gives every agent, e.g. handing work to a colleague. */
export interface OfficeTool {
  name: string;
  description: string;
  schema: z.ZodObject;
  run(args: Record<string, unknown>, signal?: AbortSignal): Promise<{ ok: boolean; text: string }>;
}

export interface AgentInput {
  id: string;
  text: string;
  mode: MessageMode;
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
  model: string | null;
  autonomy: Autonomy;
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
  setAutonomy?(a: Autonomy): Promise<void>;
  /** Answers from the session's own context without adding to it or stopping it. */
  aside?(question: string, onText: (t: string) => void, signal: AbortSignal): Promise<AsideResult>;
  /** Ends the process or connection. The conversation stays stored and can be reopened. */
  close(): Promise<void>;
}

export interface HistoryMessage {
  role: 'user' | 'assistant';
  text: string;
  at: string | null;
}

export interface AgentProvider {
  readonly id: string;
  readonly label: string;
  readonly description: string;
  readonly capabilities: ProviderCapabilities;
  readonly demo: boolean;
  readonly docsUrl: string | null;
  readonly fields: ProviderInfo['fields'][number]['key'][];
  /** Looks at the real runtime and says honestly whether it can be used. */
  check(): Promise<Pick<ProviderInfo, 'state' | 'detail' | 'setup'>>;
  models(): Promise<ModelOption[]>;
  open(ctx: SessionContext): Promise<AgentSession>;
  /** Watches a session that another program is running. */
  observe?(ctx: SessionContext & { resumeId: string }): Promise<AgentSession>;
  existingSessions?(limit: number): Promise<Omit<ExternalSession, 'employeeId'>[]>;
  readHistory?(providerSessionId: string, limit: number): Promise<HistoryMessage[]>;
  /** One structured answer outside any session. Used to read CEO commands. */
  completeJson?(prompt: string, schema: Record<string, unknown>, signal: AbortSignal): Promise<unknown>;
}

/** Reads a provider's saved settings. Values from the UI win over environment variables. */
export interface ProviderSettings {
  get(field: 'apiKey' | 'baseUrl' | 'defaultModel'): Promise<string | null>;
}
