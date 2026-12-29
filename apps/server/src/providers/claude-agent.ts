import { randomUUID, type UUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import {
  createSdkMcpServer,
  getSessionInfo,
  getSessionMessages,
  listSessions,
  query,
  tool,
  type CanUseTool,
  type ModelUsage,
  type Options,
  type PermissionMode,
  type PermissionResult,
  type Query,
  type SDKMessage,
  type SDKResultMessage,
  type SDKUserMessage,
} from '@anthropic-ai/claude-agent-sdk';
import { estimateCost, oneLine, type ApprovalQuestion, type Autonomy, type ExternalSession, type ModelOption, type PlanStep, type ProviderCapabilities, type Usage } from '@agentverse/shared';
import type { Config } from '../config.ts';
import type { Log } from '../lib/log.ts';
import { AsyncQueue, Gate } from '../lib/async.ts';
import { AppError, errorMessage } from '../lib/errors.ts';
import { diffText, patchToDiff, relativeTo } from '../lib/files.ts';
import type { AgentInput, AgentProvider, AgentSession, AsideResult, HistoryMessage, ProviderEvent, ProviderSettings, SessionContext } from './types.ts';
import { noUsage } from './loop/session.ts';

/** Marks of a surrounding Claude Code session. A child process must not inherit them. */
const PARENT_MARKS = ['CLAUDECODE', 'CLAUDE_CODE_ENTRYPOINT', 'CLAUDE_CODE_SESSION_ID', 'CLAUDE_CODE_CHILD_SESSION', 'CLAUDE_CODE_SSE_PORT', 'CLAUDE_CODE_EXECPATH', 'CLAUDE_PID'];

/**
 * "Full" stays on acceptEdits and is answered by our own permission callback, so
 * questions to the CEO still arrive and no dangerous command-line flag is needed.
 */
const MODE: Record<Autonomy, PermissionMode> = { plan: 'plan', ask: 'default', edits: 'acceptEdits', full: 'acceptEdits' };

const OFFICE = 'office';
/** Claude Code has its own tool for asking the user, which is better than ours. */
const REPLACED_TOOLS = new Set(['ask_ceo', 'update_plan']);
const DAY_MS = 86_400_000;

type Block = { type: string; [k: string]: unknown };
type Patch = Parameters<typeof patchToDiff>[0];

function resultText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return content === undefined ? '' : JSON.stringify(content);
  return (content as Block[]).map((b) => (b.type === 'text' ? String(b.text) : b.type === 'image' ? '[image]' : b.type === 'tool_reference' ? '' : `[${b.type}]`)).filter(Boolean).join('\n');
}

/** Turns Claude Code's message stream into office events. Used for live, observed and stored sessions. */
export class ClaudeTranslator {
  private open = new Map<string, { name: string; input: Record<string, unknown> }>();
  private blockCount = new Map<string, number>();
  private plan = new Map<string, PlanStep>();
  private agents = new Map<string, string>();
  lastText = '';
  private readonly cwd: string;
  private readonly emit: (e: ProviderEvent) => void;
  constructor(cwd: string, emit: (e: ProviderEvent) => void) {
    this.cwd = cwd;
    this.emit = emit;
  }

  assistant(message: { id?: string; content?: unknown }, parent: string | null): void {
    const id = message.id ?? randomUUID();
    const subagent = parent ? (this.agents.get(parent) ?? 'Helper') : undefined;
    for (const b of (Array.isArray(message.content) ? message.content : []) as Block[]) {
      const index = this.blockCount.get(id) ?? 0;
      this.blockCount.set(id, index + 1);
      if (b.type === 'text' && String(b.text).trim()) {
        if (!subagent) this.lastText = String(b.text);
        this.emit({ type: 'text', id: `${id}:${index}`, text: String(b.text), ...(subagent ? { subagent } : {}) });
      } else if (b.type === 'thinking' && String(b.thinking ?? '').trim()) this.emit({ type: 'reasoning', id: `${id}:${index}`, text: String(b.thinking) });
      else if (b.type === 'tool_use') this.toolStart(String(b.id), String(b.name), (b.input ?? {}) as Record<string, unknown>, subagent);
    }
    if (this.blockCount.size > 200) this.blockCount.delete(this.blockCount.keys().next().value as string);
  }

  private toolStart(callId: string, name: string, input: Record<string, unknown>, subagent?: string): void {
    this.open.set(callId, { name, input });
    if (name === 'Agent' || name === 'Task') this.agents.set(callId, oneLine(String(input.description ?? input.subagent_type ?? 'Helper'), 60));
    this.emit({ type: 'tool-start', callId, name, input, ...(subagent ? { subagent } : {}) });
    if (name === 'TodoWrite' && Array.isArray(input.todos)) {
      this.plan = new Map((input.todos as { content: string; status: string }[]).map((t, i) => [String(i), { id: String(i), title: t.content, status: planStatus(t.status) }]));
      this.emitPlan();
    }
  }

  user(message: { content?: unknown }, structured: unknown): void {
    if (!Array.isArray(message.content)) return;
    for (const b of message.content as Block[]) {
      if (b.type !== 'tool_result') continue;
      const callId = String(b.tool_use_id);
      const call = this.open.get(callId);
      this.open.delete(callId);
      const output = resultText(b.content);
      const ok = b.is_error !== true;
      const s = (structured && typeof structured === 'object' ? structured : {}) as Record<string, unknown>;
      if (call && ok) this.sideEffects(call, s);
      const isShell = call?.name === 'Bash' || call?.name === 'PowerShell';
      const code = isShell ? (ok ? 0 : Number(/exit code (\d+)/i.exec(output)?.[1] ?? NaN)) : undefined;
      this.emit({ type: 'tool-end', callId, ok, output, ...(code !== undefined ? { exitCode: Number.isNaN(code) ? null : code } : {}) });
    }
  }

  private sideEffects(call: { name: string; input: Record<string, unknown> }, s: Record<string, unknown>): void {
    const file = String(call.input.file_path ?? call.input.notebook_path ?? '');
    if ((call.name === 'Write' || call.name === 'Edit' || call.name === 'NotebookEdit') && file) {
      const patch = s.structuredPatch as Patch | undefined;
      const created = call.name === 'Write' && (s.type === 'create' || s.originalFile === null);
      const d = created ? diffText('', String(call.input.content ?? '')) : patch?.length ? patchToDiff(patch) : diffText(String(call.input.old_string ?? ''), String(call.input.new_string ?? call.input.content ?? ''));
      this.emit({ type: 'file', path: relativeTo(this.cwd, file), op: created ? 'create' : 'edit', ...d });
    } else if (call.name === 'TaskCreate') {
      const id = String((s.task as { id?: string } | undefined)?.id ?? this.plan.size + 1);
      this.plan.set(id, { id, title: String(call.input.subject ?? ''), status: 'pending' });
      this.emitPlan();
    } else if (call.name === 'TaskUpdate') {
      const id = String(call.input.taskId ?? '');
      const step = this.plan.get(id);
      if (!step) return;
      if (call.input.status === 'deleted') this.plan.delete(id);
      else this.plan.set(id, { id, title: String(call.input.subject ?? step.title), status: call.input.status ? planStatus(String(call.input.status)) : step.status });
      this.emitPlan();
    }
  }

  private emitPlan(): void {
    this.emit({ type: 'plan', steps: [...this.plan.values()] });
  }

  get hasOpenCalls(): boolean {
    return this.open.size > 0;
  }
  abandonCalls(): void {
    for (const callId of this.open.keys()) this.emit({ type: 'tool-end', callId, ok: false, output: 'Stopped before it finished.' });
    this.open.clear();
  }
}

const planStatus = (s: string): PlanStep['status'] => (s === 'completed' ? 'done' : s === 'in_progress' ? 'active' : 'pending');

function sumUsage(m: Record<string, ModelUsage>): Usage {
  const u = noUsage();
  for (const x of Object.values(m)) {
    u.inputTokens += x.inputTokens;
    u.outputTokens += x.outputTokens;
    u.cacheReadTokens += x.cacheReadInputTokens;
    u.cacheWriteTokens += x.cacheCreationInputTokens;
  }
  return u;
}

/** A Claude Code session that runs under AgentVerse, driven through the Agent SDK. */
class ClaudeSession implements AgentSession {
  private readonly input = new AsyncQueue<SDKUserMessage>();
  private readonly gate = new Gate();
  private readonly q: Query;
  private readonly t: ClaudeTranslator;
  private readonly ctx: SessionContext;
  private readonly base: () => Options;
  private autonomy: Autonomy;
  private sessionUuid: string | null;
  private model: string | null;
  private active = false;
  private interrupting = false;
  private closing = false;
  private dead: string | null = null;
  private held: AgentInput[] = [];
  private stream = { id: '', blocks: new Map<number, { type: string; id: string; name: string }>() };
  private totals: { usage: Usage; cost: number } | null;
  private stderrTail = '';
  private settle: (() => void) | null = null;

  constructor(ctx: SessionContext, base: () => Options) {
    this.ctx = ctx;
    this.base = base;
    this.autonomy = ctx.autonomy;
    this.sessionUuid = ctx.resumeId;
    this.model = ctx.model;
    // A resumed session's first total also counts what it used before, so it cannot be used as is.
    this.totals = ctx.resumeId ? null : { usage: noUsage(), cost: 0 };
    this.t = new ClaudeTranslator(ctx.cwd, (e) => ctx.emit(e));
    this.q = query({ prompt: this.input, options: this.options() });
    void this.pump();
  }

  private options(): Options {
    const { ctx } = this;
    const office = ctx.tools.filter((t) => !REPLACED_TOOLS.has(t.name));
    return {
      ...this.base(),
      cwd: ctx.cwd,
      ...(ctx.model ? { model: ctx.model } : {}),
      ...(ctx.resumeId ? { resume: ctx.resumeId } : {}),
      permissionMode: MODE[ctx.autonomy],
      canUseTool: this.canUseTool,
      includePartialMessages: true,
      systemPrompt: { type: 'preset', preset: 'claude_code', append: ctx.systemPrompt, snapshot: true },
      thinking: { type: 'adaptive', display: 'summarized' },
      mcpServers: {
        [OFFICE]: createSdkMcpServer({
          name: OFFICE,
          version: '1.0.0',
          alwaysLoad: true,
          // Tools such as ask_colleague wait for another agent, or for the CEO.
          timeout: DAY_MS,
          tools: office.map((t) =>
            tool(t.name, t.description, t.schema.shape, async (args) => {
              const r = await t.run(args as Record<string, unknown>);
              return { content: [{ type: 'text', text: r.text }], isError: !r.ok };
            }),
          ),
        }),
      },
      // Named, so it is easy to find with "claude --resume" and no title has to be generated.
      ...(ctx.resumeId ? {} : { title: `AgentVerse: ${ctx.employeeName}, ${ctx.title}` }),
      hooks: {
        // Pausing: the next tool call waits here until the CEO resumes.
        PreToolUse: [
          {
            timeout: DAY_MS / 1000,
            hooks: [
              async (_i, _id, { signal }) => {
                if (this.gate.isClosed) this.ctx.emit({ type: 'pause-effective' });
                await this.gate.wait(signal);
                return {};
              },
            ],
          },
        ],
      },
      stderr: (d) => {
        this.stderrTail = (this.stderrTail + d).slice(-4000);
      },
    };
  }

  private readonly canUseTool: CanUseTool = async (name, input, o): Promise<PermissionResult> => {
    const { ctx } = this;
    // The office tools ask the CEO themselves where that is needed. Only our own in-process server counts.
    if (o.mcpServer?.source === 'sdk' && o.mcpServer.name === OFFICE) return { behavior: 'allow', updatedInput: input };
    if (name === 'AskUserQuestion') {
      const questions = (Array.isArray(input.questions) ? input.questions : []) as ApprovalQuestion[];
      const a = await ctx.approve({ kind: 'question', toolName: name, title: questions[0]?.question ?? 'Has a question', detail: { questions }, canAlwaysAllow: false }, o.signal);
      return a.decision === 'answered' ? { behavior: 'allow', updatedInput: { ...input, answers: a.answers ?? {} } } : { behavior: 'deny', message: a.note ?? 'The CEO did not answer.' };
    }
    if (name === 'ExitPlanMode') {
      const a = await ctx.approve({ kind: 'plan', toolName: name, title: 'Approve the plan', detail: { plan: String(input.plan ?? this.t.lastText) }, canAlwaysAllow: false }, o.signal);
      if (a.decision !== 'approved') return { behavior: 'deny', message: a.note ? `The CEO wants changes to the plan: ${a.note}` : 'The CEO did not approve the plan.' };
      if (this.autonomy === 'plan') {
        this.autonomy = 'ask';
        ctx.emit({ type: 'autonomy', autonomy: 'ask' });
      }
      return { behavior: 'allow', updatedInput: input, updatedPermissions: [{ type: 'setMode', mode: MODE[this.autonomy], destination: 'session' }] };
    }
    if (this.autonomy === 'full') return { behavior: 'allow', updatedInput: input };
    const a = await ctx.approve({ kind: 'tool', toolName: name, ...(await this.explainCall(name, input, o)), canAlwaysAllow: !o.suppressAlwaysAllowRule && !!o.suggestions?.length }, o.signal);
    if (a.decision === 'approved') {
      return { behavior: 'allow', updatedInput: input, ...(a.always && o.suggestions ? { updatedPermissions: o.suggestions.map((s) => ({ ...s, destination: 'session' as const })) } : {}) };
    }
    return { behavior: 'deny', message: a.decision === 'expired' ? 'Nobody answered the approval request.' : `The CEO did not allow this.${a.note ? ` They said: ${a.note}` : ''}` };
  };

  private async explainCall(name: string, input: Record<string, unknown>, o: Parameters<CanUseTool>[2]) {
    const { cwd } = this.ctx;
    const reason = o.decisionReason ?? (typeof input.description === 'string' ? input.description : undefined);
    const file = String(input.file_path ?? input.notebook_path ?? '');
    if (typeof input.command === 'string') return { title: `Run ${oneLine(input.command, 80)}`, detail: { command: input.command, reason } };
    if (file && (name === 'Write' || name === 'Edit')) {
      const before = name === 'Write' ? await fs.readFile(path.resolve(cwd, file), 'utf8').catch(() => '') : String(input.old_string ?? '');
      const d = diffText(before, String(name === 'Write' ? (input.content ?? '') : (input.new_string ?? '')));
      return { title: `${name === 'Write' && !before ? 'Create' : 'Change'} ${relativeTo(cwd, file)}`, detail: { path: relativeTo(cwd, file), diff: d.diff.slice(0, 60_000), reason } };
    }
    return { title: o.title ?? `Use ${o.displayName ?? name.replace(/^mcp__/, '').replaceAll('__', ', ')}`, detail: { input, reason: o.description ?? reason, ...(file ? { path: relativeTo(cwd, file) } : {}) } };
  }

  private begin(): void {
    if (this.active) return;
    this.active = true;
    this.ctx.emit({ type: 'turn-start' });
  }

  private async pump(): Promise<void> {
    try {
      for await (const m of this.q) this.handle(m);
      if (!this.closing) this.die('Claude Code stopped.');
    } catch (e) {
      if (!this.closing) this.die(errorMessage(e));
    }
  }

  private die(message: string): void {
    this.dead = message;
    this.t.abandonCalls();
    if (this.active) {
      this.active = false;
      this.ctx.emit({ type: 'turn-end', outcome: 'error', text: this.t.lastText, error: message });
    }
    this.settle?.();
    this.ctx.log.warn({ message, stderr: this.stderrTail.slice(-800) }, 'claude code process ended');
    this.ctx.emit({ type: 'closed', error: message, hint: hintFor(`${message} ${this.stderrTail}`) });
  }

  private handle(m: SDKMessage): void {
    const { ctx } = this;
    switch (m.type) {
      case 'system':
        if (m.subtype === 'init') {
          this.sessionUuid = m.session_id;
          this.model = m.model;
          ctx.emit({ type: 'ready', providerSessionId: m.session_id, model: m.model });
        } else if (m.subtype === 'compact_boundary') ctx.emit({ type: 'notice', level: 'info', text: 'The conversation was summarised to make room.' });
        else if (m.subtype === 'api_retry') ctx.emit({ type: 'notice', level: 'warning', text: `The model did not answer (${m.error_status ?? m.error}). Trying again, attempt ${m.attempt} of ${m.max_retries}.` });
        else if (m.subtype === 'permission_denied') ctx.emit({ type: 'notice', level: 'warning', text: `${m.tool_name} was refused: ${m.decision_reason ?? m.message}` });
        return;
      case 'stream_event':
        if (m.parent_tool_use_id === null) {
          this.begin();
          this.partial(m.event as never);
        }
        return;
      case 'assistant':
        this.begin();
        this.t.assistant(m.message as never, m.parent_tool_use_id);
        return;
      case 'user':
        this.t.user(m.message as never, m.tool_use_result);
        return;
      case 'rate_limit_event': {
        const r = m.rate_limit_info;
        if (r.status !== 'allowed') {
          const when = r.resetsAt ? ` It resets at ${new Date(r.resetsAt * 1000).toISOString()}.` : '';
          ctx.emit({ type: 'notice', level: r.status === 'rejected' ? 'error' : 'warning', text: r.status === 'rejected' ? `The Claude usage limit is reached.${when}` : `Close to the Claude usage limit.${when}` });
        }
        return;
      }
      case 'result':
        this.finish(m);
        return;
      default:
        return;
    }
  }

  private partial(ev: { type: string; [k: string]: unknown }): void {
    const { ctx } = this;
    if (ev.type === 'message_start') this.stream = { id: String((ev.message as { id: string }).id), blocks: new Map() };
    else if (ev.type === 'content_block_start') {
      const b = ev.content_block as Block;
      this.stream.blocks.set(Number(ev.index), { type: b.type, id: String(b.id ?? ''), name: String(b.name ?? '') });
      if (b.type === 'tool_use') ctx.emit({ type: 'tool-input-delta', callId: String(b.id), name: String(b.name), json: '' });
    } else if (ev.type === 'content_block_delta') {
      const d = ev.delta as Block;
      const id = `${this.stream.id}:${ev.index}`;
      if (d.type === 'text_delta') ctx.emit({ type: 'text-delta', id, text: String(d.text) });
      else if (d.type === 'thinking_delta') ctx.emit({ type: 'reasoning-delta', id, text: String(d.thinking) });
      else if (d.type === 'input_json_delta') {
        const b = this.stream.blocks.get(Number(ev.index));
        if (b?.type === 'tool_use') ctx.emit({ type: 'tool-input-delta', callId: b.id, name: b.name, json: String(d.partial_json) });
      }
    }
  }

  private finish(m: SDKResultMessage): void {
    const { ctx } = this;
    this.sessionUuid = m.session_id;
    const now = { usage: sumUsage(m.modelUsage), cost: m.total_cost_usd };
    let usage: Usage, costUsd: number | null;
    if (this.totals) {
      const was = this.totals;
      usage = {
        inputTokens: Math.max(0, now.usage.inputTokens - was.usage.inputTokens),
        outputTokens: Math.max(0, now.usage.outputTokens - was.usage.outputTokens),
        cacheReadTokens: Math.max(0, now.usage.cacheReadTokens - was.usage.cacheReadTokens),
        cacheWriteTokens: Math.max(0, now.usage.cacheWriteTokens - was.usage.cacheWriteTokens),
      };
      costUsd = Math.max(0, now.cost - was.cost);
    } else {
      usage = {
        inputTokens: m.usage.input_tokens ?? 0,
        outputTokens: m.usage.output_tokens ?? 0,
        cacheReadTokens: m.usage.cache_read_input_tokens ?? 0,
        cacheWriteTokens: m.usage.cache_creation_input_tokens ?? 0,
      };
      costUsd = this.model ? estimateCost(this.model, usage) : null;
    }
    this.totals = now;
    if (usage.inputTokens + usage.outputTokens + usage.cacheReadTokens + usage.cacheWriteTokens > 0) ctx.emit({ type: 'usage', usage, model: this.model, costUsd, calls: Math.max(1, m.num_turns) });

    this.begin();
    this.active = false;
    this.t.abandonCalls();
    const text = m.subtype === 'success' ? m.result || this.t.lastText : this.t.lastText;
    if (this.interrupting) ctx.emit({ type: 'turn-end', outcome: 'interrupted', text });
    else if (m.subtype === 'success' && !m.is_error) ctx.emit({ type: 'turn-end', outcome: 'success', text });
    else if (m.subtype === 'error_max_turns' || m.subtype === 'error_max_budget_usd') ctx.emit({ type: 'turn-end', outcome: 'limit', text, error: m.subtype === 'error_max_turns' ? 'Reached the maximum number of steps.' : 'Reached the budget for this session.' });
    else {
      const raw = m.subtype === 'success' ? m.result : ((m as { errors?: string[] }).errors ?? []).join(' ') || 'Claude Code stopped with an error.';
      const hint = hintFor(raw);
      ctx.emit({ type: 'turn-end', outcome: 'error', text, error: hint ? `${raw} ${hint}` : raw });
    }
    this.interrupting = false;
    this.settle?.();
  }

  async send(input: AgentInput): Promise<void> {
    if (this.dead) throw new AppError(409, `Claude Code is not running: ${this.dead}`, { hint: 'Reconnect the session and try again.' });
    if (this.gate.isClosed) {
      this.held.push(input);
      return;
    }
    const running = this.active;
    this.begin();
    this.input.push({
      type: 'user',
      message: { role: 'user', content: input.text },
      parent_tool_use_id: null,
      uuid: (/^[0-9a-f-]{36}$/.test(input.id) ? input.id : randomUUID()) as UUID,
      // A message during a turn is read at the next step instead of after the whole turn.
      ...(running ? { priority: 'next' as const } : {}),
    });
  }

  async interrupt(): Promise<void> {
    this.held = [];
    this.gate.open();
    if (!this.active || this.dead) return;
    this.interrupting = true;
    const ended = new Promise<void>((resolve) => (this.settle = resolve));
    await this.q.interrupt();
    // Claude Code confirms by finishing the turn. Do not claim success before that.
    const timer = new Promise<'late'>((resolve) => setTimeout(() => resolve('late'), 15_000).unref());
    if ((await Promise.race([ended, timer])) === 'late') {
      this.interrupting = false;
      throw new AppError(504, 'Claude Code did not confirm the interruption within 15 seconds.', { hint: 'Try again, or close the session.' });
    }
  }

  async pause(): Promise<void> {
    this.gate.close();
    if (!this.active) this.ctx.emit({ type: 'pause-effective' });
  }
  async resume(): Promise<void> {
    this.gate.open();
    for (const i of this.held.splice(0)) await this.send(i);
  }
  async setModel(model: string | null): Promise<void> {
    await this.q.setModel(model ?? undefined);
    this.model = model;
  }
  async setAutonomy(a: Autonomy): Promise<void> {
    await this.q.setPermissionMode(MODE[a]);
    this.autonomy = a;
  }

  async aside(question: string, onText: (t: string) => void, signal: AbortSignal): Promise<AsideResult> {
    if (!this.sessionUuid) throw new AppError(409, 'The session has not started yet.', { hint: 'Send a first instruction, then ask again.' });
    return askFork(this.base(), this.ctx, this.sessionUuid, this.model, question, onText, signal);
  }

  async close(): Promise<void> {
    this.closing = true;
    this.gate.open();
    this.input.end();
    this.q.close();
    if (this.active) {
      this.active = false;
      this.t.abandonCalls();
      this.ctx.emit({ type: 'turn-end', outcome: 'interrupted', text: this.t.lastText });
    }
  }
}

/** Asks a copy of the session, so the original neither stops nor remembers the question. */
async function askFork(base: Options, ctx: Pick<SessionContext, 'cwd' | 'systemPrompt'>, sessionId: string, model: string | null, question: string, onText: (t: string) => void, signal: AbortSignal): Promise<AsideResult> {
  const abort = new AbortController();
  signal.addEventListener('abort', () => abort.abort(), { once: true });
  const q = query({
    prompt: question,
    options: {
      ...base,
      cwd: ctx.cwd,
      ...(model ? { model } : {}),
      resume: sessionId,
      forkSession: true,
      persistSession: false,
      tools: [],
      permissionMode: 'dontAsk',
      maxTurns: 1,
      includePartialMessages: true,
      systemPrompt: { type: 'preset', preset: 'claude_code', append: ctx.systemPrompt, snapshot: true },
      abortController: abort,
    },
  });
  let text = '';
  try {
    for await (const m of q) {
      if (m.type === 'stream_event') {
        const ev = m.event as { type: string; delta?: { type: string; text?: string } };
        if (ev.type === 'content_block_delta' && ev.delta?.type === 'text_delta') onText(ev.delta.text ?? '');
      } else if (m.type === 'assistant') {
        text += resultText((m.message as { content: unknown[] }).content.filter((b) => (b as Block).type === 'text'));
      } else if (m.type === 'result') {
        if (m.is_error) throw new Error(m.subtype === 'success' ? m.result : ((m as { errors?: string[] }).errors ?? []).join(' ') || 'The question could not be answered.');
        const usage: Usage = { inputTokens: m.usage.input_tokens ?? 0, outputTokens: m.usage.output_tokens ?? 0, cacheReadTokens: m.usage.cache_read_input_tokens ?? 0, cacheWriteTokens: m.usage.cache_creation_input_tokens ?? 0 };
        return { text: text.trim() || (m.subtype === 'success' ? m.result : ''), usage, model, costUsd: model ? estimateCost(model, usage) : null };
      }
    }
    throw new Error('Claude Code ended without an answer.');
  } finally {
    q.close();
  }
}

/** Follows a session that runs in somebody's terminal. It can be watched, not controlled. */
class ObservedSession implements AgentSession {
  private timer: NodeJS.Timeout | null = null;
  private seen = 0;
  private lastModified = 0;
  private active = false;
  private busy = false;
  private readonly t: ClaudeTranslator;
  private readonly ctx: SessionContext & { resumeId: string };
  private readonly base: () => Options;
  constructor(ctx: SessionContext & { resumeId: string }, base: () => Options) {
    this.ctx = ctx;
    this.base = base;
    this.t = new ClaudeTranslator(ctx.cwd, (e) => ctx.emit(e));
  }

  async start(): Promise<void> {
    const info = await getSessionInfo(this.ctx.resumeId);
    if (!info) throw new AppError(404, 'That Claude Code session was not found on this computer.');
    this.seen = (await getSessionMessages(this.ctx.resumeId)).length;
    this.lastModified = info.lastModified;
    this.ctx.emit({ type: 'ready', providerSessionId: this.ctx.resumeId });
    this.timer = setInterval(() => void this.poll(), 1500);
  }

  private async poll(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      const info = await getSessionInfo(this.ctx.resumeId);
      if (!info) {
        this.stop();
        this.ctx.emit({ type: 'closed', error: 'The session file is gone.' });
        return;
      }
      if (info.lastModified === this.lastModified) return;
      this.lastModified = info.lastModified;
      const fresh = await getSessionMessages(this.ctx.resumeId, { offset: this.seen });
      this.seen += fresh.length;
      for (const m of fresh) {
        const msg = m.message as { content?: unknown; stop_reason?: string | null };
        if (m.type === 'user') {
          const isPrompt = typeof msg.content === 'string' || (Array.isArray(msg.content) && (msg.content as Block[]).some((b) => b.type === 'text'));
          if (isPrompt && !m.parent_tool_use_id) this.begin();
          this.t.user(msg, (m as { tool_use_result?: unknown }).tool_use_result);
        } else if (m.type === 'assistant') {
          this.begin();
          this.t.assistant(msg as never, m.parent_tool_use_id);
          if (!m.parent_tool_use_id && msg.stop_reason && msg.stop_reason !== 'tool_use' && msg.stop_reason !== 'pause_turn') {
            this.active = false;
            this.ctx.emit({ type: 'turn-end', outcome: 'success', text: this.t.lastText });
          }
        }
      }
    } catch (e) {
      this.ctx.log.warn({ err: errorMessage(e) }, 'could not read observed session');
    } finally {
      this.busy = false;
    }
  }

  private begin(): void {
    if (this.active) return;
    this.active = true;
    this.ctx.emit({ type: 'turn-start' });
  }
  private stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
  private refuse(): never {
    throw new AppError(409, 'AgentVerse is only watching this session, because it runs in another program.', { hint: 'Close it there, then choose Take over to control it from here.', code: 'observing' });
  }
  async send(): Promise<void> {
    this.refuse();
  }
  async interrupt(): Promise<void> {
    this.refuse();
  }
  /** Reads a copy of the conversation, so the program that owns it is not disturbed. */
  aside(question: string, onText: (t: string) => void, signal: AbortSignal): Promise<AsideResult> {
    return askFork(this.base(), this.ctx, this.ctx.resumeId, this.ctx.model, question, onText, signal);
  }
  async close(): Promise<void> {
    this.stop();
  }
}

function hintFor(text: string): string | undefined {
  if (/not logged in|please run \/login|invalid api key|authentication|oauth|401/i.test(text)) return 'Sign in by running "npm run claude" in the AgentVerse folder, or add an API key in the settings, under Agents and keys.';
  if (/ENOENT|not found|native binary/i.test(text)) return 'Claude Code could not be started. Run "npm install" again, or set CLAUDE_CODE_PATH.';
  if (/no conversation found/i.test(text)) return 'The stored conversation is gone. Start a new session.';
  return undefined;
}

export class ClaudeAgentProvider implements AgentProvider {
  readonly id = 'claude-agent';
  readonly label = 'Claude Agent';
  readonly description = 'Runs real Claude Code sessions on this computer through Anthropic’s Agent SDK, with your own settings, CLAUDE.md files and permissions.';
  readonly docsUrl = 'https://code.claude.com/docs/en/agent-sdk/overview';
  readonly demo = false;
  readonly fields: AgentProvider['fields'] = ['apiKey', 'defaultModel'];
  readonly capabilities: ProviderCapabilities = { tools: true, interrupt: true, pause: 'between-steps', resumeSessions: true, attachExisting: true, observe: true, switchModel: true, approvals: true, asides: true, webSearch: true };
  private readonly config: Config;
  private readonly settings: ProviderSettings;
  private readonly log: Log;
  private known: ModelOption[] | null = null;

  constructor(config: Config, settings: ProviderSettings, log: Log) {
    this.config = config;
    this.settings = settings;
    this.log = log;
  }

  private async base(): Promise<() => Options> {
    const env: NodeJS.ProcessEnv = { ...this.config.shellEnv, CLAUDE_AGENT_SDK_CLIENT_APP: 'agentverse/0.1.0' };
    for (const k of PARENT_MARKS) delete env[k];
    // Sessions are listed by this process and written by the child, so both must look in the same folder.
    if (this.config.env.CLAUDE_CONFIG_DIR) env.CLAUDE_CONFIG_DIR = this.config.env.CLAUDE_CONFIG_DIR;
    const key = await this.settings.get('apiKey');
    if (key) env.ANTHROPIC_API_KEY = key;
    return () => ({ env, settingSources: ['user', 'project', 'local'], ...(this.config.claudePath ? { pathToClaudeCodeExecutable: this.config.claudePath } : {}) });
  }

  async check(): ReturnType<AgentProvider['check']> {
    const idle = new AsyncQueue<SDKUserMessage>();
    const q = query({ prompt: idle, options: { ...(await this.base())(), cwd: this.config.dataDir, tools: [], persistSession: false } });
    // The stream has to be read for control requests to be answered.
    void (async () => {
      for await (const _ of q);
    })().catch(() => undefined);
    let timer: NodeJS.Timeout | undefined;
    try {
      const limit = new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error('Claude Code did not answer within 30 seconds.')), 30_000)));
      const [account, models] = await Promise.race([Promise.all([q.accountInfo(), q.supportedModels()]), limit]);
      this.known = models.map((m) => ({ id: m.value, label: m.displayName, note: m.description }));
      const viaKey = account.apiKeySource && account.apiKeySource !== 'none';
      const viaCloud = account.apiProvider && account.apiProvider !== 'firstParty';
      const viaToken = account.tokenSource && account.tokenSource !== 'none';
      if (!viaKey && !viaCloud && !viaToken && !account.email) {
        return { state: 'needs_setup', detail: 'Claude Code is installed, but nobody is signed in.', setup: ['Open a terminal in the AgentVerse folder and run: npm run claude', 'Sign in there with /login. That is meant for your own use. If other people use this office too, enter an Anthropic API key in the settings under Agents and keys instead.', 'Test the connection again.'] };
      }
      const who = viaKey ? 'with an API key' : viaCloud ? `through ${account.apiProvider}` : `as ${account.email ?? 'your Claude account'}${account.subscriptionType ? ` (${account.subscriptionType})` : ''}`;
      return { state: 'ready', detail: `Claude Code is ready, signed in ${who}.`, setup: [] };
    } catch (e) {
      const text = errorMessage(e);
      this.log.warn({ err: text }, 'claude code check failed');
      return { state: 'unavailable', detail: text, setup: [hintFor(text) ?? 'Check that Claude Code runs in a terminal on this computer.'] };
    } finally {
      clearTimeout(timer);
      idle.end();
      q.close();
    }
  }

  async models(): Promise<ModelOption[]> {
    if (!this.known) await this.check();
    return this.known ?? [];
  }

  async open(ctx: SessionContext): Promise<AgentSession> {
    return new ClaudeSession({ ...ctx, model: ctx.model ?? (await this.settings.get('defaultModel')) }, await this.base());
  }

  async observe(ctx: SessionContext & { resumeId: string }): Promise<AgentSession> {
    const s = new ObservedSession(ctx, await this.base());
    await s.start();
    return s;
  }

  async existingSessions(limit: number): Promise<Omit<ExternalSession, 'employeeId'>[]> {
    const all = await listSessions({ limit, includeProgrammatic: true });
    return all.map((s) => ({ id: s.sessionId, title: oneLine(s.customTitle ?? s.summary ?? s.firstPrompt ?? 'Untitled session', 120), cwd: s.cwd ?? null, gitBranch: s.gitBranch ?? null, lastModified: new Date(s.lastModified).toISOString(), sizeBytes: s.fileSize ?? null }));
  }

  async readHistory(id: string, limit: number): Promise<HistoryMessage[]> {
    const all = await getSessionMessages(id);
    const out: HistoryMessage[] = [];
    for (const m of all) {
      if (m.parent_tool_use_id || m.type === 'system') continue;
      const c = (m.message as { content?: unknown }).content;
      const text = typeof c === 'string' ? c : Array.isArray(c) ? (c as Block[]).filter((b) => b.type === 'text').map((b) => String(b.text)).join('\n') : '';
      if (text.trim()) out.push({ role: m.type, text, at: (m as { timestamp?: string }).timestamp ?? null });
    }
    return out.slice(-limit);
  }

  async completeJson(prompt: string, schema: Record<string, unknown>, signal: AbortSignal): Promise<unknown> {
    const abort = new AbortController();
    signal.addEventListener('abort', () => abort.abort(), { once: true });
    const model = await this.settings.get('defaultModel');
    const q = query({ prompt, options: { ...(await this.base())(), cwd: this.config.dataDir, settingSources: [], tools: [], persistSession: false, permissionMode: 'dontAsk', outputFormat: { type: 'json_schema', schema }, abortController: abort, ...(model ? { model } : {}) } });
    try {
      for await (const m of q) if (m.type === 'result') {
        if (m.subtype === 'success' && m.structured_output !== undefined) return m.structured_output;
        throw new Error(m.subtype === 'success' ? m.result : 'No structured answer.');
      }
      throw new Error('Claude Code ended without an answer.');
    } finally {
      q.close();
    }
  }
}
