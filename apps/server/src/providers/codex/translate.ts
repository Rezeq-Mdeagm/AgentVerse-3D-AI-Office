import { oneLine, type PlanStep } from '@agentverse/shared';
import { diffText, relativeTo } from '../../lib/files.ts';
import type { ProviderEvent } from '../types.ts';
import type { Params } from './rpc.ts';

const object = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const str = (v: unknown): string => (typeof v === 'string' ? v : '');

/** The command as the agent wrote it, without the shell that Codex wraps around it. */
export function plainCommand(p: { command?: string | null; commandActions?: { command?: string }[] | null }): string {
  const whole = p.command ?? '';
  const inner = /^\S*(?:ba|z|da)?sh\s+-l?c\s+'([\s\S]*)'$/.exec(whole)?.[1]?.replaceAll(`'\\''`, `'`) ?? /^\S*(?:ba|z|da)?sh\s+-l?c\s+"([\s\S]*)"$/.exec(whole)?.[1];
  if (inner) return inner;
  return p.commandActions?.length === 1 && p.commandActions[0]!.command ? p.commandActions[0]!.command : whole;
}

/** Codex gives the whole text of new and deleted files, and a diff for changed ones. */
export function changeToDiff(c: { kind: { type: string }; diff: string }): { op: 'create' | 'edit' | 'delete'; diff: string; added: number; removed: number } {
  if (c.kind.type === 'add') return { op: 'create', ...diffText('', c.diff) };
  if (c.kind.type === 'delete') return { op: 'delete', ...diffText(c.diff, '') };
  const lines = c.diff.replace(/^--- .*\n\+\+\+ .*\n/, '').trimEnd().split('\n');
  return { op: 'edit', diff: lines.join('\n'), added: lines.filter((l) => l.startsWith('+')).length, removed: lines.filter((l) => l.startsWith('-')).length };
}

/** Codex names its helpers like files, for example /root/find_tests. */
export function helperName(i: Params): string {
  const last = str(i.agentPath).split('/').filter(Boolean).at(-1)?.replace(/_+/g, ' ').trim();
  return last ? oneLine(last.charAt(0).toUpperCase() + last.slice(1), 60) : 'Helper';
}

function toolOf(i: Params): { name: string; input: Record<string, unknown> } | null {
  switch (i.type) {
    case 'commandExecution':
      return { name: 'run_command', input: { command: plainCommand(i) } };
    case 'fileChange':
      return { name: 'apply_patch', input: { path: (i.changes as { path: string }[]).map((c) => c.path).join(', ') } };
    case 'mcpToolCall':
      return { name: `mcp__${i.server}__${i.tool}`, input: object(i.arguments) };
    case 'dynamicToolCall':
      return { name: str(i.tool), input: object(i.arguments) };
    case 'webSearch':
      return { name: 'web_search', input: { query: str(i.query) || str(i.action?.query) || str(i.action?.url) } };
    case 'subAgentActivity':
      return i.kind === 'started' ? { name: 'Agent', input: { description: helperName(i) } } : null;
    case 'collabAgentToolCall':
      return i.tool === 'spawnAgent' ? { name: 'Agent', input: { description: oneLine(str(i.prompt), 80) } } : { name: `subagent_${str(i.tool)}`, input: {} };
    case 'imageView':
      return { name: 'view_image', input: { path: str(i.path) } };
    case 'imageGeneration':
      return { name: 'generate_image', input: {} };
    default:
      return null;
  }
}

function outputOf(i: Params): string {
  if (i.type === 'commandExecution') return str(i.aggregatedOutput) || (i.status === 'declined' ? 'This was not allowed.' : '');
  if (i.type === 'fileChange') return i.status === 'completed' ? 'Applied.' : i.status === 'declined' ? 'This was not allowed.' : 'The change could not be applied.';
  if (i.type === 'mcpToolCall') return str(i.error?.message) || ((i.result?.content ?? []) as Params[]).map((c) => str(c.text) || `[${c.type}]`).join('\n');
  if (i.type === 'dynamicToolCall') return ((i.contentItems ?? []) as Params[]).map((c) => str(c.text) || `[${c.type}]`).join('\n');
  return '';
}

/** Turns what happens in a Codex thread into office events. Used for live and for stored threads. */
export class CodexTranslator {
  private readonly open = new Set<string>();
  private readonly cwd: string;
  private readonly emit: (e: ProviderEvent) => void;
  lastText = '';
  constructor(cwd: string, emit: (e: ProviderEvent) => void) {
    this.cwd = cwd;
    this.emit = emit;
  }

  started(i: Params, subagent?: string): void {
    const t = toolOf(i);
    if (!t || this.open.has(i.id)) return;
    this.open.add(i.id);
    this.emit({ type: 'tool-start', callId: i.id, ...t, ...(subagent ? { subagent } : {}) });
  }

  completed(i: Params, subagent?: string): void {
    if (i.type === 'agentMessage' || i.type === 'plan') {
      // It may put questions along with a message and go on working. You answer with an ordinary message.
      const asked = ((i.questions ?? []) as { title: string; options: string[] | null }[]).map((q) => `${q.title}${q.options?.length ? ` (${q.options.join(' / ')})` : ''}`);
      const text = [str(i.text), ...asked].filter((t) => t.trim()).join('\n\n');
      if (!text) return;
      if (!subagent) this.lastText = text;
      this.emit({ type: 'text', id: i.id, text, ...(subagent ? { subagent } : {}) });
    } else if (i.type === 'reasoning') {
      const text = ((i.summary ?? []) as string[]).join('\n\n');
      if (text.trim()) this.emit({ type: 'reasoning', id: i.id, text });
    } else if (i.type === 'contextCompaction') this.emit({ type: 'notice', level: 'info', text: 'The conversation was summarised to make room.' });
    else if (toolOf(i)) {
      this.started(i, subagent);
      this.open.delete(i.id);
      const ok = i.type === 'commandExecution' ? i.status === 'completed' && (i.exitCode ?? 0) === 0 : i.type === 'dynamicToolCall' ? i.success !== false && i.status !== 'failed' : !['failed', 'declined', 'interrupted'].includes(i.status);
      if (i.type === 'fileChange' && ok) for (const c of i.changes as { path: string; kind: { type: string }; diff: string }[]) this.emit({ type: 'file', path: relativeTo(this.cwd, c.path), ...changeToDiff(c) });
      this.emit({ type: 'tool-end', callId: i.id, ok, output: outputOf(i), ...(i.type === 'commandExecution' ? { exitCode: (i.exitCode as number | null) ?? null } : {}) });
    }
  }

  /** One finished item of a stored thread. */
  stored(i: Params): void {
    if (i.type === 'userMessage') {
      const text = ((i.content ?? []) as Params[]).map((c) => (c.type === 'text' ? str(c.text) : c.type === 'localImage' || c.type === 'image' ? '[picture]' : '')).filter(Boolean).join('\n').trim();
      if (text) this.emit({ type: 'prompt', text });
    } else this.completed(i);
  }

  abandonCalls(): void {
    for (const callId of this.open) this.emit({ type: 'tool-end', callId, ok: false, output: 'Stopped before it finished.' });
    this.open.clear();
  }
}

export const planOf = (plan: { step: string; status: string }[]): PlanStep[] => plan.map((p, i) => ({ id: String(i), title: p.step, status: p.status === 'completed' ? 'done' : p.status === 'inProgress' ? 'active' : 'pending' }));
