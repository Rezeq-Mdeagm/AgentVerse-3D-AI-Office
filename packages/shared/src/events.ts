import type { ArtifactKind, Attachment, Autonomy, Id, IsoTime, PlanStep, ProviderId, ReviewStatus, SessionOrigin, Usage } from './model.ts';
import type { ToolCategory } from './status.ts';
import { effortLabel } from './model.ts';
import { formatTokens, formatUsd, inWords } from './text.ts';

export type MessageMode = 'instruction' | 'question' | 'feedback' | 'report' | 'task' | 'handoff' | 'meeting';
export type Sender = { kind: 'ceo'; name: string } | { kind: 'employee'; id: Id; name: string } | { kind: 'system'; name: string };

/** Everything that is written to the activity log. The office is drawn from these. */
export type EventBody =
  | { type: 'session.started'; provider: ProviderId; model: string | null; providerSessionId: string | null; origin: SessionOrigin; cwd: string }
  | { type: 'session.ended'; reason: string }
  | { type: 'session.disconnected'; reason: string }
  | { type: 'session.failed'; message: string; hint?: string }
  | { type: 'session.history'; imported: number }
  | { type: 'turn.started'; mode: MessageMode }
  | { type: 'turn.ended'; outcome: 'success' | 'interrupted' | 'error' | 'limit'; error?: string; usage: Usage; costUsd: number | null; durationMs: number; model?: string | null; modelCalls?: number }
  | { type: 'message.sent'; text: string; from: Sender; mode: MessageMode; voice?: boolean; attachments?: Attachment[]; delivery: 'now' | 'queued' | 'aside' }
  | { type: 'message.reply'; messageId: string; text: string; aside?: boolean; subagent?: string }
  | { type: 'reasoning.summary'; text: string }
  | { type: 'tool.started'; callId: string; name: string; category: ToolCategory; summary: string; input: Record<string, unknown>; subagent?: string }
  | { type: 'tool.ended'; callId: string; name: string; category: ToolCategory; ok: boolean; output: string; exitCode?: number | null; durationMs: number }
  | { type: 'file.changed'; path: string; op: 'create' | 'edit' | 'delete'; diff: string; added: number; removed: number }
  | { type: 'plan.updated'; steps: PlanStep[] }
  | { type: 'approval.requested'; approvalId: Id; title: string }
  | { type: 'approval.decided'; approvalId: Id; title: string; decision: 'approved' | 'denied' | 'answered' | 'expired'; note?: string }
  | { type: 'artifact.saved'; artifactId: Id; title: string; kind: ArtifactKind; path: string; version: number; submitted: boolean }
  | { type: 'artifact.reviewed'; artifactId: Id; title: string; status: ReviewStatus; note?: string }
  | { type: 'task.created'; title: string; toEmployeeId: Id | null; byEmployeeId: Id | null }
  | { type: 'task.started'; title: string }
  | { type: 'task.finished'; title: string; status: 'done' | 'review' | 'failed' | 'cancelled' | 'blocked'; note?: string; durationMs: number | null }
  | { type: 'blocker.reported'; reason: string; needs: string }
  | { type: 'handoff'; toEmployeeId: Id; toName: string; title: string }
  | { type: 'colleague.asked'; toEmployeeId: Id; toName: string; question: string; answer: string | null }
  | { type: 'artifact.shared'; artifactId: Id; title: string; toEmployeeId: Id; toName: string }
  | { type: 'meeting.started'; meetingId: Id; topic: string; participantIds: Id[] }
  | { type: 'meeting.spoke'; meetingId: Id; text: string }
  | { type: 'meeting.ended'; meetingId: Id; topic: string; summary: string | null }
  | { type: 'control'; action: 'interrupt' | 'pause' | 'pause.effective' | 'resume' | 'stop' | 'model' | 'effort' | 'autonomy' | 'compact'; detail?: string; autonomy?: Autonomy }
  | { type: 'employee.changed'; what: string }
  | { type: 'notice'; level: 'info' | 'warning' | 'error'; text: string };

export type EventType = EventBody['type'];

export interface EventMeta {
  seq: number;
  at: IsoTime;
  employeeId: Id | null;
  sessionId: Id | null;
  taskId: Id | null;
  /** True when it happened before the session came into this office, and was read from its history. */
  past: boolean;
}

export type AgentEvent = EventMeta & EventBody;
export type EventOf<T extends EventType> = EventMeta & Extract<EventBody, { type: T }>;

/** Streaming fragments. Sent live, never stored: the finished message or tool call is. */
export type LiveDelta =
  | { kind: 'text'; employeeId: Id; id: string; text: string }
  | { kind: 'reasoning'; employeeId: Id; id: string; text: string }
  | { kind: 'code'; employeeId: Id; id: string; path: string | null; text: string }
  | { kind: 'command'; employeeId: Id; id: string; text: string }
  | { kind: 'output'; employeeId: Id; id: string; text: string }
  | { kind: 'end'; employeeId: Id; id: string };

/** One readable line per event, used by feeds, monitors and speech. */
export function describeEvent(e: EventBody): string {
  switch (e.type) {
    case 'session.started':
      return e.origin === 'launched' ? 'Started a new session' : e.origin === 'attached' ? 'Connected to an existing session' : 'Watching a session that runs elsewhere';
    case 'session.ended':
      return `Session ended: ${e.reason}`;
    case 'session.disconnected':
      return `Disconnected: ${e.reason}`;
    case 'session.failed':
      return `Session failed: ${e.message}`;
    case 'session.history':
      return `Loaded ${e.imported} earlier messages`;
    case 'turn.started':
      return 'Started thinking';
    case 'turn.ended':
      return e.outcome === 'success' ? 'Finished the turn' : e.outcome === 'interrupted' ? 'Was interrupted' : e.outcome === 'limit' ? 'Stopped at a limit' : `Stopped with an error: ${e.error ?? 'unknown'}`;
    case 'message.sent':
      return `${e.from.name}: ${e.text}`;
    case 'message.reply':
    case 'reasoning.summary':
      return inWords(e.text);
    case 'tool.started':
      return e.summary;
    case 'tool.ended':
      return e.ok ? `Finished ${e.name}` : `${e.name} failed`;
    case 'file.changed':
      return `${e.op === 'create' ? 'Created' : e.op === 'edit' ? 'Edited' : 'Deleted'} ${e.path}`;
    case 'plan.updated': {
      const done = e.steps.filter((s) => s.status === 'done').length;
      return `Plan: ${done} of ${e.steps.length} steps done`;
    }
    case 'approval.requested':
      return `Asks for approval: ${e.title}`;
    case 'approval.decided':
      return `${e.decision === 'approved' ? 'Approved' : e.decision === 'denied' ? 'Denied' : e.decision === 'answered' ? 'Answered' : 'Expired'}: ${e.title}`;
    case 'artifact.saved':
      return `${e.submitted ? 'Handed in' : 'Saved'} ${e.title}${e.version > 1 ? ` (version ${e.version})` : ''}`;
    case 'artifact.reviewed':
      return `${e.title}: ${e.status === 'approved' ? 'approved' : e.status === 'rejected' ? 'rejected' : 'changes requested'}`;
    case 'task.created':
      return `New task: ${e.title}`;
    case 'task.started':
      return `Started task: ${e.title}`;
    case 'task.finished':
      return `Task ${e.status === 'done' ? 'done' : e.status === 'review' ? 'ready for review' : e.status}: ${e.title}`;
    case 'blocker.reported':
      return `Blocked: ${e.reason}`;
    case 'handoff':
      return `Handed "${e.title}" to ${e.toName}`;
    case 'colleague.asked':
      return `Asked ${e.toName}: ${e.question}`;
    case 'artifact.shared':
      return `Shared ${e.title} with ${e.toName}`;
    case 'meeting.started':
      return `Meeting started: ${e.topic}`;
    case 'meeting.spoke':
      return inWords(e.text);
    case 'meeting.ended':
      return `Meeting ended: ${e.topic}`;
    case 'control':
      return {
        interrupt: 'Interrupted by you',
        pause: 'Pause requested',
        'pause.effective': 'Paused',
        resume: 'Resumed',
        stop: 'Session closed by you',
        model: `Model changed to ${e.detail ?? 'default'}`,
        effort: `Effort changed to ${effortLabel(e.detail ?? 'default').toLowerCase()}`,
        compact: 'The conversation was summed up to make room',
        autonomy: `Permissions changed: ${e.detail ?? ''}`,
      }[e.action];
    case 'employee.changed':
      return e.what;
    case 'notice':
      return e.text;
  }
}

/** What a turn cost: calls to the model, tokens and money. Null when no model was involved. */
export function describeUse(e: EventBody & { type: 'turn.ended' }): string | null {
  const read = e.usage.inputTokens + e.usage.cacheReadTokens + e.usage.cacheWriteTokens;
  if (!e.modelCalls || read + e.usage.outputTokens === 0) return null;
  return `${e.modelCalls} ${e.modelCalls === 1 ? 'call' : 'calls'} to ${e.model ?? 'the model'}: ${formatTokens(read)} tokens in, ${formatTokens(e.usage.outputTokens)} out${e.costUsd === null ? '' : `, about ${formatUsd(e.costUsd)}`}`;
}

const QUIET: ReadonlySet<EventType> = new Set(['turn.started', 'tool.ended', 'session.history', 'artifact.saved', 'employee.changed', 'approval.decided']);
/** Events worth a line in a feed. The rest only matter to other views. */
export const isStory = (e: AgentEvent): boolean => !e.past && !QUIET.has(e.type) && !(e.type === 'turn.ended' && e.outcome === 'success');
