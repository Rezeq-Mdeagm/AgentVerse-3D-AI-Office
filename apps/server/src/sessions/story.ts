import { clip, toolCategory, type EventBody, type ToolCategory } from '@agentverse/shared';
import type { ProviderEvent } from '../providers/types.ts';
import { summarizeTool, trimInput, trimOutput } from './describe.ts';

/** What is written to the activity log, made from what an adapter reports. Live and stored sessions share it. */
export class Story {
  readonly open = new Map<string, { name: string; category: ToolCategory; startedAt: number; subagent: boolean }>();
  private readonly cwd: string;
  /** Longest tool output and diff that is kept. */
  private readonly max: number;
  constructor(cwd: string, max = 24_000) {
    this.cwd = cwd;
    this.max = max;
  }

  tell(e: ProviderEvent, now = Date.now()): EventBody | null {
    switch (e.type) {
      case 'prompt':
        return { type: 'message.sent', text: clip(e.text, 20_000), from: { kind: 'ceo', name: 'You' }, mode: 'instruction', delivery: 'now' };
      case 'text':
        return { type: 'message.reply', messageId: e.id, text: trimOutput(e.text, 60_000), ...(e.subagent ? { subagent: e.subagent } : {}) };
      case 'reasoning':
        return { type: 'reasoning.summary', text: trimOutput(e.text, 12_000) };
      case 'tool-start': {
        const category = toolCategory(e.name, e.input);
        this.open.set(e.callId, { name: e.name, category, startedAt: now, subagent: !!e.subagent });
        return { type: 'tool.started', callId: e.callId, name: e.name, category, summary: summarizeTool(e.name, e.input, this.cwd), input: trimInput(e.input), ...(e.subagent ? { subagent: e.subagent } : {}) };
      }
      case 'tool-end': {
        const t = this.open.get(e.callId);
        this.open.delete(e.callId);
        return { type: 'tool.ended', callId: e.callId, name: t?.name ?? 'tool', category: t?.category ?? 'other', ok: e.ok, output: trimOutput(e.output, this.max), ...(e.exitCode !== undefined ? { exitCode: e.exitCode } : {}), durationMs: t ? Math.max(0, now - t.startedAt) : 0 };
      }
      case 'file':
        return { type: 'file.changed', path: e.path, op: e.op, diff: trimOutput(e.diff, this.max * 3), added: e.added, removed: e.removed };
      case 'plan':
        return { type: 'plan.updated', steps: e.steps };
      case 'notice':
        return { type: 'notice', level: e.level, text: e.text };
      default:
        return null;
    }
  }
}
