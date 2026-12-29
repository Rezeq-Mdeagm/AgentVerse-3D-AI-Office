import { estimateCost, oneLine, type Autonomy, type Usage } from '@agentverse/shared';
import { AppError, errorMessage } from '../../lib/errors.ts';
import { relativeTo } from '../../lib/files.ts';
import { jsonSchema } from '../loop/tools.ts';
import { noUsage } from '../loop/session.ts';
import { isPicture } from '../pictures.ts';
import { refusal, type AgentInput, type AgentSession, type ApprovalAnswer, type ApprovalRequest, type AsideResult, type SessionContext } from '../types.ts';
import { CodexTranslator, changeToDiff, helperName, planOf, plainCommand } from './translate.ts';
import type { CodexServer, Params, ThreadHandler } from './rpc.ts';

/**
 * Codex asks before everything that is not plainly harmless ("untrusted"). For "edits" the office answers
 * its questions about files itself, so commands are still yours to decide.
 */
const POLICY: Record<Autonomy, { approvalPolicy: string; sandbox: string }> = {
  plan: { approvalPolicy: 'never', sandbox: 'read-only' },
  ask: { approvalPolicy: 'untrusted', sandbox: 'workspace-write' },
  edits: { approvalPolicy: 'untrusted', sandbox: 'workspace-write' },
  full: { approvalPolicy: 'never', sandbox: 'danger-full-access' },
};
const SANDBOX: Record<string, Params> = {
  'read-only': { type: 'readOnly', networkAccess: false },
  'workspace-write': { type: 'workspaceWrite', writableRoots: [], networkAccess: false, excludeTmpdirEnvVar: false, excludeSlashTmp: false },
  'danger-full-access': { type: 'dangerFullAccess' },
};

export interface CodexDefaults {
  model: string | null;
  effortOf(model: string | null): string | null;
}

const toUsage = (t: Params, before: Params | null): Usage => {
  const d = (k: string) => Math.max(0, Number(t[k] ?? 0) - Number(before?.[k] ?? 0));
  const read = d('cachedInputTokens'), write = d('cacheWriteInputTokens');
  return { inputTokens: Math.max(0, d('inputTokens') - read - write), outputTokens: d('outputTokens'), cacheReadTokens: read, cacheWriteTokens: write };
};

/** What went wrong, and what you can do about it. */
export function explainCodex(e: { message?: string; codexErrorInfo?: unknown } | null | undefined): string {
  const text = e?.message ?? 'Codex stopped with an error.', kind = typeof e?.codexErrorInfo === 'string' ? e.codexErrorInfo : '';
  if (kind === 'unauthorized' || /401|not logged in|login/i.test(text)) return `${text} Sign in to Codex again, in the settings under Tools and keys.`;
  if (kind === 'contextWindowExceeded') return `${text} Make room with "Sum up", or start a new session.`;
  return text;
}
const LIMITS = new Set(['usageLimitExceeded', 'rateLimitExceeded', 'sessionBudgetExceeded', 'apiKeySpendLimitExceeded', 'projectSpendLimitExceeded', 'organizationSpendLimitExceeded', 'gatewaySpendLimitExceeded']);

/** Somebody whom Codex called for a part of the work. */
interface Helping {
  name: string;
  totals: Params | null;
  /** What they work on right now. */
  turnId: string | null;
}

/** One Codex thread that runs under AgentVerse. */
export class CodexSession implements AgentSession, ThreadHandler {
  private readonly server: CodexServer;
  private readonly ctx: SessionContext;
  private readonly defaults: CodexDefaults;
  private readonly t: CodexTranslator;
  private threadId = '';
  private turnId: string | null = null;
  private active = false;
  private known: boolean;
  private closing = false;
  private autonomy: Autonomy;
  private model: string | null;
  private effort: string | null;
  /** Settings that the next turn has to change in the thread. */
  private changed = { policy: false, model: false, effort: false };
  private totals: Params | null = null;
  /** Helpers that Codex started, by thread, with the name they are shown under. */
  private readonly helpers = new Map<string, Helping>();
  /** Files that a waiting question is about. */
  private readonly changes = new Map<string, { path: string; kind: { type: string }; diff: string }[]>();
  private readonly asking = new Set<AbortController>();
  private settle: (() => void)[] = [];
  private starting: Promise<unknown> = Promise.resolve();

  private constructor(server: CodexServer, ctx: SessionContext, defaults: CodexDefaults) {
    this.server = server;
    this.ctx = ctx;
    this.defaults = defaults;
    this.autonomy = ctx.autonomy;
    this.model = ctx.model;
    this.effort = ctx.effort;
    this.known = ctx.resumeId !== null;
    this.changed.effort = ctx.effort !== null;
    this.t = new CodexTranslator(ctx.cwd, (e) => ctx.emit(e));
  }

  static async open(server: CodexServer, ctx: SessionContext, defaults: CodexDefaults): Promise<CodexSession> {
    const s = new CodexSession(server, ctx, defaults);
    const common = { cwd: ctx.cwd, ...(ctx.model ? { model: ctx.model } : {}), ...POLICY[ctx.autonomy], ...(ctx.systemPrompt ? { developerInstructions: ctx.systemPrompt } : {}) };
    // Codex remembers the office tools of a thread, so they are only given once.
    const tools = ctx.tools.filter((t) => t.name !== 'update_plan').map((t) => ({ type: 'function', name: t.name, description: t.description, inputSchema: jsonSchema(t.schema) }));
    const r = ctx.resumeId
      ? await server.call('thread/resume', { ...common, threadId: ctx.resumeId, excludeTurns: true }, 90_000)
      : await server.call('thread/start', { ...common, dynamicTools: tools, serviceName: 'agentverse' }, 90_000);
    s.threadId = r.thread.id;
    s.model ??= r.model ?? null;
    server.attach(s.threadId, s);
    // Codex writes a thread to the disk with its first message. Before that there is nothing to come back to.
    if (s.known) ctx.emit({ type: 'ready', providerSessionId: s.threadId, ...(r.model ? { model: r.model } : {}) });
    return s;
  }

  /* ---------- what Codex reports ---------- */

  notify(method: string, p: Params): void {
    const helper = this.helperOf(p);
    switch (method) {
      case 'thread/started':
        if (p.thread.id !== this.threadId) this.meet(p.thread.id, p.thread.agentNickname || oneLine(p.thread.preview || 'Helper', 60));
        return;
      case 'turn/started':
        if (helper) {
          helper.turnId = p.turn.id;
          this.ctx.emit({ type: 'helper', id: p.threadId, name: helper.name, running: true });
          return;
        }
        this.turnId = p.turn.id;
        this.begin();
        return;
      case 'item/started':
        if (p.item.type === 'subAgentActivity') this.meet(p.item.agentThreadId, helperName(p.item));
        if (p.item.type === 'fileChange') this.changes.set(p.item.id, p.item.changes);
        if (p.item.type !== 'userMessage') this.t.started(p.item, helper?.name);
        return;
      case 'item/fileChange/patchUpdated':
        this.changes.set(p.itemId, p.changes);
        return;
      case 'item/completed':
        this.changes.delete(p.item.id);
        if (p.item.type !== 'userMessage') this.t.completed(p.item, helper?.name);
        return;
      case 'item/agentMessage/delta':
        if (!helper) this.ctx.emit({ type: 'text-delta', id: p.itemId, text: p.delta });
        return;
      case 'item/reasoning/summaryTextDelta':
        if (!helper) this.ctx.emit({ type: 'reasoning-delta', id: p.itemId, text: p.delta });
        return;
      case 'item/commandExecution/outputDelta':
        this.ctx.emit({ type: 'tool-output-delta', callId: p.itemId, text: p.delta });
        return;
      case 'turn/plan/updated':
        if (!helper) this.ctx.emit({ type: 'plan', steps: planOf(p.plan) });
        return;
      case 'thread/tokenUsage/updated':
        this.count(p, helper);
        return;
      case 'error':
        if (p.willRetry) this.ctx.emit({ type: 'notice', level: 'warning', text: `The model did not answer: ${p.error?.message ?? 'unknown error'}. Codex tries again.` });
        return;
      case 'turn/completed':
        if (helper) {
          helper.turnId = null;
          this.ctx.emit({ type: 'helper', id: p.threadId, name: helper.name, running: false });
        } else this.finish(p.turn);
        return;
    }
  }

  /** Somebody new works for this session. Their own thread tells when they begin and when they are done. */
  private meet(id: string, name: string): void {
    const known = this.helpers.get(id);
    if (known) known.name = name;
    else this.helpers.set(id, { name, totals: null, turnId: null });
  }
  private helperOf(p: Params): Helping | undefined {
    const id = p.threadId as string | undefined;
    if (!id || id === this.threadId) return undefined;
    if (!this.helpers.has(id)) this.meet(id, 'Helper');
    return this.helpers.get(id);
  }

  private count(p: Params, helper: Helping | undefined): void {
    const { total, last, modelContextWindow } = p.tokenUsage as Params;
    // Opening a stored thread reports what it used before. That is not new use.
    if (this.active) {
      const before = helper ? helper.totals : this.totals;
      const usage = before || (helper ?? !this.ctx.resumeId) ? toUsage(total, before) : toUsage(last, null);
      if (usage.inputTokens + usage.outputTokens + usage.cacheReadTokens + usage.cacheWriteTokens > 0) this.ctx.emit({ type: 'usage', usage, model: this.model, costUsd: this.model ? estimateCost(this.model, usage) : null });
    }
    if (helper) helper.totals = total;
    else {
      this.totals = total;
      if (modelContextWindow && last?.totalTokens) this.ctx.emit({ type: 'context', used: last.totalTokens, max: modelContextWindow });
    }
  }

  private begin(): void {
    if (this.active) return;
    this.active = true;
    if (!this.known) {
      this.known = true;
      this.ctx.emit({ type: 'ready', providerSessionId: this.threadId, ...(this.model ? { model: this.model } : {}) });
    }
    this.ctx.emit({ type: 'turn-start' });
  }

  private finish(turn: Params): void {
    if (!this.active || (this.turnId && turn.id !== this.turnId)) return;
    const kind = turn.error?.codexErrorInfo;
    if (turn.status === 'completed') this.end('success');
    else if (turn.status === 'interrupted') this.end('interrupted');
    else this.end(typeof kind === 'string' && LIMITS.has(kind) ? 'limit' : 'error', explainCodex(turn.error));
  }

  private end(outcome: 'success' | 'interrupted' | 'error' | 'limit', error?: string): void {
    if (!this.active) return;
    this.active = false;
    this.turnId = null;
    for (const a of this.asking) a.abort();
    this.changes.clear();
    this.t.abandonCalls();
    this.ctx.emit({ type: 'turn-end', outcome, text: this.t.lastText, ...(error ? { error } : {}) });
    for (const s of this.settle.splice(0)) s();
  }

  lost(why: string): void {
    this.end('error', why);
    this.ctx.emit({ type: 'closed', error: why });
  }

  /* ---------- what Codex asks ---------- */

  private async approve(req: ApprovalRequest): Promise<ApprovalAnswer> {
    const abort = new AbortController();
    this.asking.add(abort);
    try {
      return await this.ctx.approve(req, abort.signal);
    } finally {
      this.asking.delete(abort);
    }
  }

  /** Codex takes a yes or a no. What you said along with a no is told to the agent as a message. */
  private verdict(a: ApprovalAnswer): string {
    if (a.decision === 'approved') return a.always ? 'acceptForSession' : 'accept';
    // The new message was handed in already, so the turn goes on with it.
    if (a.instead) return 'decline';
    if (a.decision === 'expired') return 'cancel';
    if (a.note && this.turnId) void this.server.call('turn/steer', { threadId: this.threadId, expectedTurnId: this.turnId, input: [textPart(`The CEO did not allow this. They said: ${a.note}`)] }).catch(() => undefined);
    return 'decline';
  }

  async ask(method: string, p: Params): Promise<unknown> {
    const { cwd } = this.ctx;
    switch (method) {
      case 'item/commandExecution/requestApproval': {
        if (this.autonomy === 'full') return { decision: 'accept' };
        const command = plainCommand(p), host = p.networkApprovalContext?.host as string | undefined;
        return { decision: this.verdict(await this.approve({ kind: 'tool', toolName: 'run_command', title: host ? `Reach ${host}` : `Run ${oneLine(command, 80)}`, detail: { command, ...(p.reason ? { reason: p.reason } : {}) }, canAlwaysAllow: true })) };
      }
      case 'item/fileChange/requestApproval': {
        const all = this.changes.get(p.itemId) ?? [];
        // Changes outside the project folder are always asked about.
        if (this.autonomy === 'full' || (this.autonomy === 'edits' && !p.grantRoot && all.length > 0 && all.every((c) => relativeTo(cwd, c.path) !== c.path.replaceAll('\\', '/')))) return { decision: 'accept' };
        const names = all.map((c) => relativeTo(cwd, c.path)), diffs = all.map((c) => changeToDiff(c).diff);
        const title = all.length === 1 ? `${all[0]!.kind.type === 'add' ? 'Create' : all[0]!.kind.type === 'delete' ? 'Delete' : 'Change'} ${names[0]}` : `Change ${all.length || 'some'} files`;
        const diff = (all.length === 1 ? diffs[0]! : diffs.map((d, i) => `${names[i]}\n${d}`).join('\n\n')).slice(0, 60_000);
        return { decision: this.verdict(await this.approve({ kind: 'tool', toolName: 'apply_patch', title, detail: { path: names.join(', '), diff, ...(p.reason ? { reason: p.reason } : {}) }, canAlwaysAllow: true })) };
      }
      case 'item/permissions/requestApproval': {
        const a = await this.approve({ kind: 'tool', toolName: 'request_permissions', title: 'Give more access', detail: { input: p.permissions, ...(p.reason ? { reason: p.reason } : {}) }, canAlwaysAllow: true });
        const { network, fileSystem } = (a.decision === 'approved' ? p.permissions : {}) as Params;
        return { permissions: { ...(network ? { network } : {}), ...(fileSystem ? { fileSystem } : {}) }, scope: a.always ? 'session' : 'turn' };
      }
      case 'item/tool/requestUserInput': {
        const questions = p.questions as { id: string; header: string; question: string; options: { label: string; description: string }[] | null }[];
        const a = await this.approve({ kind: 'question', toolName: 'request_user_input', title: questions[0]?.question ?? 'Has a question', detail: { questions: questions.map((q) => ({ question: q.question, header: q.header, options: q.options ?? [] })) }, canAlwaysAllow: false });
        return { answers: Object.fromEntries(questions.map((q) => [q.id, { answers: a.decision === 'answered' ? [a.answers?.[q.question] ?? ''] : [a.instead ? refusal(a) : (a.note ?? 'The CEO did not answer.')] }])) };
      }
      case 'item/tool/call': {
        const tool = this.ctx.tools.find((t) => t.name === p.tool);
        const parsed = tool?.schema.safeParse(p.arguments ?? {});
        const abort = new AbortController();
        this.asking.add(abort);
        try {
          const r = !tool ? { ok: false, text: `There is no office tool called ${p.tool}.` } : !parsed!.success ? { ok: false, text: parsed!.error.message } : await tool.run(parsed!.data, abort.signal);
          return { contentItems: [{ type: 'inputText', text: r.text }], success: r.ok };
        } finally {
          this.asking.delete(abort);
        }
      }
      case 'mcpServer/elicitation/request': {
        const needs = (p.requestedSchema?.required as string[] | undefined)?.length ?? 0;
        if (needs || p.mode === 'url') {
          this.ctx.emit({ type: 'notice', level: 'warning', text: `${p.serverName} asked for something that can only be answered in Codex itself: ${p.message}` });
          return { action: 'decline', content: null, _meta: null };
        }
        const a = await this.approve({ kind: 'tool', toolName: p.serverName, title: oneLine(p.message, 120), detail: { reason: p.message }, canAlwaysAllow: false });
        return { action: a.decision === 'approved' ? 'accept' : 'decline', content: a.decision === 'approved' ? {} : null, _meta: null };
      }
      default:
        throw new Error(`The office does not handle ${method}.`);
    }
  }

  /* ---------- what you tell Codex ---------- */

  private overrides(): Params {
    const c = this.changed, o: Params = {};
    const model = this.model ?? this.defaults.model;
    if (c.model && model) o.model = model;
    if (c.effort || c.model) {
      const effort = this.effort ?? this.defaults.effortOf(model);
      if (effort) o.effort = effort;
    }
    if (c.policy) Object.assign(o, { approvalPolicy: POLICY[this.autonomy].approvalPolicy, sandboxPolicy: SANDBOX[POLICY[this.autonomy].sandbox] });
    return o;
  }

  async send(input: AgentInput): Promise<void> {
    if (this.server.dead) throw new AppError(409, this.server.dead, { hint: 'Reconnect the session and try again.' });
    const items = [textPart(input.text), ...input.files.filter(isPicture).map((f) => ({ type: 'localImage', path: f.path }))];
    await this.starting;
    if (this.turnId) {
      const expectedTurnId = this.turnId;
      try {
        await this.server.call('turn/steer', { threadId: this.threadId, input: items, expectedTurnId });
        return;
      } catch (e) {
        // It may have finished in this very moment. Then the message opens the next turn.
        if (this.turnId === expectedTurnId) throw new AppError(502, `Codex did not take the message: ${errorMessage(e)}`);
      }
    }
    const start = this.server.call('turn/start', { threadId: this.threadId, input: items, ...this.overrides() });
    this.starting = start.catch(() => undefined);
    const r = await start.catch((e: unknown) => {
      throw new AppError(502, explainCodex({ message: errorMessage(e) }));
    });
    this.changed = { policy: false, model: false, effort: false };
    if (!this.active) {
      this.turnId = r.turn.id;
      this.begin();
    }
  }

  async interrupt(): Promise<void> {
    await this.starting;
    if (!this.active || !this.turnId) return;
    const ended = new Promise<'ended'>((r) => this.settle.push(() => r('ended')));
    await this.server.call('turn/interrupt', { threadId: this.threadId, turnId: this.turnId });
    // Whoever was called for this work stops as well.
    for (const [threadId, { turnId }] of this.helpers) if (turnId) void this.server.call('turn/interrupt', { threadId, turnId }).catch(() => undefined);
    const late = new Promise<'late'>((r) => setTimeout(() => r('late'), 15_000).unref());
    if ((await Promise.race([ended, late])) === 'late') throw new AppError(504, 'Codex did not confirm the interruption within 15 seconds.', { hint: 'Try again, or close the session.' });
  }

  async setModel(model: string | null): Promise<void> {
    this.model = model ?? this.defaults.model;
    this.changed.model = true;
  }
  async setEffort(effort: string | null): Promise<void> {
    this.effort = effort;
    this.changed.effort = true;
  }
  async setAutonomy(a: Autonomy): Promise<void> {
    this.autonomy = a;
    this.changed.policy = true;
  }
  async compact(): Promise<void> {
    if (this.active) throw new AppError(409, 'Codex can only do this between two turns.', { hint: 'Wait until it is done, or interrupt it.' });
    await this.server.call('thread/compact/start', { threadId: this.threadId });
  }

  /** Asks a copy of the thread that is thrown away afterwards. */
  async aside(question: string, onText: (t: string) => void, signal: AbortSignal): Promise<AsideResult> {
    const fork = await this.server.call('thread/fork', { threadId: this.threadId, ephemeral: true, excludeTurns: true, approvalPolicy: 'never', sandbox: 'read-only' });
    const usage = { now: noUsage() };
    const text = await askOnce(this.server, fork.thread.id, question, { onText, signal, onUsage: (t) => (usage.now = toUsage(t.last, null)) });
    return { text, usage: usage.now, model: this.model, costUsd: this.model ? estimateCost(this.model, usage.now) : null };
  }

  async close(): Promise<void> {
    if (this.closing) return;
    this.closing = true;
    if (this.active) await this.interrupt().catch(() => undefined);
    this.end('interrupted');
    this.server.detach(this);
    if (!this.server.dead) await this.server.call('thread/unsubscribe', { threadId: this.threadId }, 5000).catch(() => undefined);
  }
}

const textPart = (text: string): Params => ({ type: 'text', text, text_elements: [] });

/** One question and one answer in a thread nobody else uses. */
export async function askOnce(server: CodexServer, threadId: string, question: string, o: { onText?: (t: string) => void; onUsage?: (t: Params) => void; signal: AbortSignal; more?: Params }): Promise<string> {
  let text = '', turnId = '';
  let handler: ThreadHandler | null = null;
  try {
    return await new Promise<string>((resolve, reject) => {
      handler = {
        notify: (method, p) => {
          if (method === 'item/agentMessage/delta') o.onText?.(p.delta);
          else if (method === 'item/completed' && p.item.type === 'agentMessage') text = p.item.text;
          else if (method === 'thread/tokenUsage/updated') o.onUsage?.(p.tokenUsage);
          else if (method === 'turn/completed') p.turn.status === 'completed' ? resolve(text) : reject(new Error(explainCodex(p.turn.error)));
        },
        ask: () => Promise.reject(new Error('Not now.')),
        lost: (why) => reject(new Error(why)),
      };
      server.attach(threadId, handler);
      o.signal.addEventListener('abort', () => {
        if (turnId) void server.call('turn/interrupt', { threadId, turnId }).catch(() => undefined);
        reject(o.signal.reason instanceof Error ? o.signal.reason : new Error('Stopped.'));
      }, { once: true });
      server.call('turn/start', { threadId, input: [textPart(question)], ...o.more }).then((r) => (turnId = r.turn.id), reject);
    });
  } finally {
    if (handler) server.detach(handler);
    void server.call('thread/unsubscribe', { threadId }, 5000).catch(() => undefined);
  }
}
