import { promises as fs } from 'node:fs';
import path from 'node:path';
import { oneLine, type Autonomy, type PlanStep, type Usage } from '@agentverse/shared';
import { AppError, errorMessage } from '../../lib/errors.ts';
import { diffText, isInside, relativeTo, resolveInside } from '../../lib/files.ts';
import { noUsage } from '../loop/session.ts';
import { pictures } from '../pictures.ts';
import type { AgentInput, AgentSession, SessionContext } from '../types.ts';
import { AcpConnection, AcpError, enter, greet, notSignedIn, type Launch, type Params } from './rpc.ts';
import { Options } from './options.ts';
import type { Lent } from './office-tools.ts';

/* One conversation with an agent that speaks the Agent Client Protocol, such as Gemini CLI.
 * The agent thinks and runs its own tools. The office shows what it does, reads and writes files
 * for it when it asks, and puts its questions to the CEO. */

export interface AcpAgent {
  name: string;
  /** What to do when the program says that nobody is signed in. */
  signIn: string;
  /** A key for it is at hand. */
  hasKey: boolean;
}

interface Call {
  name: string;
  input: Record<string, unknown>;
  kind: string;
  done: boolean;
  /** Changes it announced. They count once the call has succeeded. */
  diffs: Params[];
}

const TOOL_NAMES: Record<string, string> = { read: 'read_file', edit: 'edit_file', delete: 'delete_file', move: 'move_file', search: 'search_files', execute: 'run_command', fetch: 'web_fetch' };
const EDITS = new Set(['edit', 'delete', 'move']);
const HARMLESS = new Set(['read', 'search', 'think', 'fetch']);

const textOf = (c: Params | undefined): string => (c?.type === 'text' ? String(c.text ?? '') : c?.type === 'resource_link' ? String(c.uri ?? '') : '');

export class AcpSession implements AgentSession {
  private conn!: AcpConnection;
  private readonly ctx: SessionContext;
  private readonly agent: AcpAgent;
  private sessionId = '';
  private autonomy: Autonomy;
  /** What the program lets us choose, and what it is set to now. */
  private options = new Options(null);
  /** The model and the effort it started with. Going back to the default means these. */
  private usual: { model: string | null; effort: string | null } = { model: null, effort: null };
  private image = false;
  /** Sent along with the first message of a new conversation, because the protocol has no place for instructions. */
  private preface: string | null = null;
  private queue: AgentInput[] = [];
  private running = false;
  private done: Promise<void> = Promise.resolve();
  private cancelled = false;
  /** While an old conversation is loaded, the agent repeats it. That is not news. */
  private loading = false;
  private closed = false;
  /** Why the program ended, when it did so by itself. */
  private gone: string | null = null;
  private segment: { kind: 'text' | 'reasoning'; id: string; text: string } | null = null;
  private segments = 0;
  private lastText = '';
  private readonly calls = new Map<string, Call>();
  private readonly asking = new Set<AbortController>();
  /** Files whose change the CEO, or the rules, already allowed in this turn. */
  private readonly allowed = new Set<string>();
  /** Changes that were already shown, so one change is not shown twice. */
  private readonly shown = new Set<string>();
  private spent = 0;
  /** What single requests to the model used, for programs that do not add it up themselves. */
  private metered: Params[] = [];
  /** The office tools this session may use, until it is closed. */
  private readonly lent: Lent | null;

  private constructor(ctx: SessionContext, agent: AcpAgent, lent: Lent | null) {
    this.ctx = ctx;
    this.agent = agent;
    this.lent = lent;
    this.autonomy = ctx.autonomy;
  }

  private get model(): string | null {
    return this.options.get('model') ?? this.ctx.model;
  }

  static async open(agent: AcpAgent, launch: Launch, env: NodeJS.ProcessEnv, ctx: SessionContext, lent: Lent | null = null): Promise<AcpSession> {
    const s = new AcpSession(ctx, agent, lent);
    s.conn = new AcpConnection(agent.name, launch, env, ctx.cwd, { request: (m, p) => s.asked(m, p), notify: (m, p) => s.told(m, p), lost: (why) => s.lost(why) }, ctx.log);
    try {
      await s.start();
    } catch (e) {
      lent?.takeBack();
      await s.conn.close();
      throw e;
    }
    return s;
  }

  private async start(): Promise<void> {
    const { ctx, conn } = this;
    const hello = await greet(conn, true);
    const caps = (hello.agentCapabilities ?? {}) as Params;
    this.image = !!caps.promptCapabilities?.image;
    // Office tools are offered only to an agent that can reach them this way.
    const at = { cwd: ctx.cwd, mcpServers: this.lent && caps.mcpCapabilities?.http ? [this.lent.server] : [] };
    const open = (method: string, params: Params): Promise<Params | null> =>
      enter(conn, hello, this.agent.hasKey, () => conn.call<Params | null>(method, { ...params, ...at }, 90_000)).catch((e: unknown) => {
        throw notSignedIn(e) ? new AppError(409, `${this.agent.name} is not signed in. ${errorMessage(e)}`, { hint: this.agent.signIn }) : e;
      });

    // Where a program can go on without repeating the conversation, that is quicker.
    const again = ctx.resumeId ? (caps.sessionCapabilities?.resume ? 'session/resume' : caps.loadSession ? 'session/load' : null) : null;
    if (again) {
      this.loading = true;
      this.options = new Options(await open(again, { sessionId: ctx.resumeId }));
      this.loading = false;
      this.sessionId = ctx.resumeId!;
    } else {
      const r = await open('session/new', {});
      this.options = new Options(r);
      this.sessionId = String(r?.sessionId);
      this.preface = ctx.systemPrompt || null;
      if (ctx.resumeId) ctx.emit({ type: 'notice', level: 'warning', text: `${this.agent.name} cannot reopen old conversations, so this one is new.` });
    }
    this.usual = { model: this.options.get('model'), effort: this.options.get('effort') };
    await this.adjust('mode', this.options.modeFor(this.autonomy));
    await this.adjust('model', ctx.model);
    await this.adjust('effort', ctx.effort);
    ctx.emit({ type: 'ready', providerSessionId: this.sessionId, ...(this.model ? { model: this.model } : {}) });
  }

  /** At the start, a wish that cannot be met is worth a word, but no reason to stay away. */
  private async adjust(kind: 'model' | 'effort' | 'mode', value: string | null): Promise<void> {
    if (kind === 'model' && value && this.options.offers(kind) && !this.options.has(kind, value)) return this.ctx.emit({ type: 'notice', level: 'warning', text: `${this.agent.name} does not offer the model ${value} here, so it uses ${this.model}.` });
    try {
      await this.change(kind, value);
    } catch (e) {
      this.ctx.emit({ type: 'notice', level: 'warning', text: `${this.agent.name} did not accept ${kind === 'mode' ? 'how it should ask for permission' : `the ${kind} ${value}`}: ${errorMessage(e)}` });
    }
  }
  private async change(kind: 'model' | 'effort' | 'mode', value: string | null): Promise<void> {
    const c = this.options.change(kind, value);
    if (!c) return;
    const r = await this.conn.call<Params | null>(c[0], { sessionId: this.sessionId, ...c[1] });
    this.options.set(kind, value!);
    this.options.read(r?.configOptions);
  }

  async send(input: AgentInput): Promise<void> {
    if (this.closed) throw new AppError(409, 'This session is closed.');
    if (this.conn.dead) throw new AppError(409, this.conn.dead, { hint: 'Reconnect the session and try again.' });
    this.queue.push(input);
    if (!this.running) this.done = this.drain();
  }

  private async blocks(input: AgentInput): Promise<Params[]> {
    const out: Params[] = [];
    if (this.preface) out.push({ type: 'text', text: `[Office note: how you work here]\n${this.preface}` });
    this.preface = null;
    out.push({ type: 'text', text: input.text });
    if (this.image) for (const p of await pictures(input.files)) out.push({ type: 'image', mimeType: p.mime, data: p.data });
    return out;
  }

  private async drain(): Promise<void> {
    this.running = true;
    this.cancelled = false;
    this.lastText = '';
    this.ctx.emit({ type: 'turn-start' });
    let outcome: 'success' | 'interrupted' | 'error' | 'limit' = 'success';
    let error: string | undefined;
    try {
      while (this.queue.length && !this.closed) {
        const prompt = await this.blocks(this.queue.shift()!);
        const r = await this.conn.call('session/prompt', { sessionId: this.sessionId, prompt }, null);
        this.flush();
        this.count(r);
        if (r.stopReason === 'cancelled' || this.cancelled) {
          outcome = 'interrupted';
          break;
        }
        if (r.stopReason === 'refusal') {
          outcome = 'error';
          error = 'The model declined to continue with this request.';
          break;
        }
        if (r.stopReason === 'max_tokens' || r.stopReason === 'max_turn_requests') {
          outcome = 'limit';
          error = 'The agent hit a limit. Send "continue" to let it go on.';
          break;
        }
      }
    } catch (e) {
      outcome = this.cancelled ? 'interrupted' : 'error';
      if (!this.cancelled) error = errorMessage(e);
    } finally {
      this.flush();
      this.abandon();
      this.running = false;
      this.allowed.clear();
      this.ctx.emit({ type: 'turn-end', outcome, text: this.lastText, ...(error ? { error } : {}) });
      if (this.gone) this.ctx.emit({ type: 'closed', error: this.gone });
      // A message that arrived while the turn ended gets a turn of its own.
      if (this.queue.length && !this.closed && !this.conn.dead && !this.cancelled) this.done = this.drain();
    }
  }

  private count(r: Params): void {
    const whole = (r.usage ?? r._meta?.quota?.token_count) as Params | undefined;
    const parts = whole ? [whole] : this.metered;
    this.metered = [];
    const sum = (...names: string[]) => parts.reduce((n, u) => n + Number(names.map((k) => u[k]).find((v) => v !== undefined) ?? 0), 0);
    const usage: Usage = { inputTokens: sum('inputTokens', 'input_tokens'), outputTokens: sum('outputTokens', 'output_tokens'), cacheReadTokens: sum('cachedReadTokens'), cacheWriteTokens: sum('cachedWriteTokens') };
    if (usage.inputTokens + usage.outputTokens > 0) this.ctx.emit({ type: 'usage', usage, model: this.model, costUsd: null });
  }

  /* ---------- what the agent reports ---------- */

  private told(method: string, params: Params): void {
    if (method !== 'session/update' || this.loading || (params.sessionId && this.sessionId && params.sessionId !== this.sessionId)) return;
    const u = params.update as Params | undefined;
    if (!u) return;
    switch (u.sessionUpdate) {
      case 'agent_message_chunk':
        if (u._meta?.usage) this.metered.push(u._meta.usage as Params);
        return this.say('text', textOf(u.content));
      case 'agent_thought_chunk':
        return this.say('reasoning', textOf(u.content));
      case 'tool_call':
      case 'tool_call_update':
        this.flush();
        return this.tool(u);
      case 'plan': {
        const state: Record<string, PlanStep['status']> = { completed: 'done', in_progress: 'active' };
        const steps = ((u.entries ?? []) as Params[]).slice(0, 40).map((e, i) => ({ id: String(i + 1), title: String(e.content ?? ''), status: state[String(e.status)] ?? ('pending' as const) }));
        this.ctx.emit({ type: 'plan', steps });
        return;
      }
      case 'config_option_update':
        return this.options.read(u.configOptions);
      case 'current_mode_update':
        return this.options.set('mode', String(u.currentModeId));
      case 'usage_update': {
        if (u.used && u.size) this.ctx.emit({ type: 'context', used: Number(u.used), max: Number(u.size) });
        const total = u.cost?.currency === 'USD' ? Number(u.cost.amount) : 0;
        if (total > this.spent) {
          this.ctx.emit({ type: 'usage', usage: noUsage(), model: this.model, costUsd: total - this.spent, calls: 0 });
          this.spent = total;
        }
        return;
      }
    }
  }

  private say(kind: 'text' | 'reasoning', text: string): void {
    if (!text) return;
    if (this.segment && this.segment.kind !== kind) this.flush();
    this.segment ??= { kind, id: `acp_${this.sessionId.slice(0, 8)}_${Date.now().toString(36)}_${++this.segments}`, text: '' };
    this.segment.text += text;
    this.ctx.emit({ type: kind === 'text' ? 'text-delta' : 'reasoning-delta', id: this.segment.id, text });
  }

  private flush(): void {
    const s = this.segment;
    this.segment = null;
    if (!s?.text.trim()) return;
    this.ctx.emit({ type: s.kind, id: s.id, text: s.text });
    if (s.kind === 'text') this.lastText = s.text;
  }

  private describe(u: Params): { name: string; input: Record<string, unknown>; kind: string } {
    const kind = String(u.kind ?? 'other'), title = oneLine(String(u.title ?? ''), 200);
    const raw = u.rawInput && typeof u.rawInput === 'object' && !Array.isArray(u.rawInput) ? (u.rawInput as Record<string, unknown>) : {};
    const at = (u.locations as Params[] | undefined)?.[0]?.path ?? (u.content as Params[] | undefined)?.find((c) => c.type === 'diff')?.path;
    const input: Record<string, unknown> = { ...raw, ...(at && !raw.path && !raw.file_path ? { path: String(at) } : {}) };
    if (kind === 'execute' && typeof input.command !== 'string') input.command = title;
    if (kind === 'search' && typeof input.pattern !== 'string') input.pattern = String(input.query ?? title);
    return { name: TOOL_NAMES[kind] ?? (title || 'tool'), input, kind };
  }

  private tool(u: Params): void {
    const id = String(u.toolCallId ?? '');
    if (!id) return;
    let call = this.calls.get(id);
    if (!call) {
      call = { ...this.describe(u), done: false, diffs: [] };
      this.calls.set(id, call);
      this.ctx.emit({ type: 'tool-start', callId: id, name: call.name, input: call.input });
    }
    const diffs = ((u.content ?? []) as Params[]).filter((c) => c.type === 'diff');
    if (diffs.length) call.diffs = diffs;
    if (call.done || (u.status !== 'completed' && u.status !== 'failed')) return;
    call.done = true;
    // Most programs give a new file an empty text as what was there before.
    if (u.status === 'completed') for (const c of call.diffs) this.changed(relativeTo(this.ctx.cwd, path.resolve(this.ctx.cwd, String(c.path))), c.oldText || null, String(c.newText ?? ''));
    const parts = ((u.content ?? []) as Params[]).map((c) => (c.type === 'content' ? textOf(c.content) : c.type === 'diff' ? `Changed ${relativeTo(this.ctx.cwd, String(c.path))}` : '')).filter(Boolean);
    const raw = typeof u.rawOutput === 'string' ? u.rawOutput : u.rawOutput ? JSON.stringify(u.rawOutput) : '';
    this.ctx.emit({ type: 'tool-end', callId: id, ok: u.status === 'completed', output: parts.join('\n') || raw || (u.status === 'completed' ? 'Done.' : 'It did not succeed.') });
  }

  /** Shows a change to a file once, however it was reported. `file` is relative to the project. */
  private changed(file: string, before: string | null, after: string): void {
    const key = `${file}\0${after}`;
    if (this.shown.has(key)) return;
    this.shown.add(key);
    if (this.shown.size > 200) this.shown.delete(this.shown.values().next().value!);
    this.ctx.emit({ type: 'file', path: file, op: before === null ? 'create' : 'edit', ...diffText(before ?? '', after) });
  }

  /** Calls that never finished are closed, so nothing looks busy for ever. */
  private abandon(): void {
    for (const [id, c] of this.calls) if (!c.done) this.ctx.emit({ type: 'tool-end', callId: id, ok: false, output: 'This did not finish.' });
    this.calls.clear();
    for (const a of this.asking) a.abort();
    this.asking.clear();
  }

  private lost(why: string): void {
    this.closed = true;
    this.queue = [];
    this.gone = why;
    // A turn that is running ends first, and says so then.
    if (!this.running) this.ctx.emit({ type: 'closed', error: why });
  }

  /* ---------- what the agent asks ---------- */

  private async asked(method: string, p: Params): Promise<unknown> {
    switch (method) {
      case 'session/request_permission':
        return this.permission(p);
      case 'fs/read_text_file':
        return this.read(p);
      case 'fs/write_text_file':
        return this.write(p);
      default:
        throw new AcpError(`The office does not handle ${method}.`, -32601);
    }
  }

  private async permission(p: Params): Promise<unknown> {
    const u = (p.toolCall ?? {}) as Params;
    const known = this.calls.get(String(u.toolCallId ?? ''));
    const d = this.describe(u);
    const kind = u.kind ? d.kind : (known?.kind ?? d.kind);
    const name = u.kind ? d.name : (known?.name ?? d.name);
    const input = { ...known?.input, ...d.input };
    const options = (p.options ?? []) as { optionId: string; kind: string }[];
    const pick = (...kinds: string[]) => kinds.map((k) => options.find((o) => o.kind === k)).find(Boolean);
    const answer = (o: { optionId: string } | undefined) => ({ outcome: o ? { outcome: 'selected', optionId: o.optionId } : { outcome: 'cancelled' } });
    const paths = [...((u.locations ?? []) as Params[]).map((l) => String(l.path)), ...((u.content ?? []) as Params[]).filter((c) => c.type === 'diff').map((c) => String(c.path)), ...(typeof input.path === 'string' ? [input.path] : [])];
    const root = path.resolve(this.ctx.cwd);
    const inside = paths.every((f) => isInside(root, path.resolve(root, f)));
    const yes = () => {
      for (const f of paths) this.allowed.add(path.resolve(root, f));
      return answer(pick('allow_once', 'allow_always'));
    };
    if (this.autonomy === 'full' || HARMLESS.has(kind)) return yes();
    if (this.autonomy === 'plan') return answer(pick('reject_once', 'reject_always'));
    if (this.autonomy === 'edits' && EDITS.has(kind) && inside && paths.length) return yes();

    const own = ((u.content ?? []) as Params[]).filter((c) => c.type === 'diff'), raw = (u.rawInput as Params | undefined)?.diff;
    const shown = (own.length ? own : (known?.diffs ?? [])).map((c) => diffText(String(c.oldText ?? ''), String(c.newText ?? '')).diff);
    const diffs = shown.length || typeof raw !== 'string' ? shown : [raw];
    const command = typeof input.command === 'string' ? input.command : undefined;
    // A command comes with the folder it runs in, which is the project nearly always.
    const at = paths.find((f) => path.resolve(root, f) !== root);
    const title = String(u.title ?? known?.input.command ?? name);
    const always = pick('allow_always');
    const abort = new AbortController();
    this.asking.add(abort);
    try {
      const a = await this.ctx.approve(
        { kind: 'tool', toolName: name, title: oneLine(title, 120), detail: { ...(command ? { command } : {}), ...(at ? { path: relativeTo(root, path.resolve(root, at)) } : {}), ...(diffs.length ? { diff: diffs.join('\n').slice(0, 60_000) } : {}), ...(!command && !diffs.length ? { input } : {}) }, canAlwaysAllow: !!always },
        abort.signal,
      );
      if (a.decision === 'approved') {
        for (const f of paths) this.allowed.add(path.resolve(root, f));
        return answer((a.always ? always : undefined) ?? pick('allow_once', 'allow_always'));
      }
      if (a.decision === 'expired') return answer(undefined);
      // The protocol takes a yes or a no. What was said with a no follows as a message.
      if (a.note && !a.instead) this.queue.push({ id: `note_${Date.now()}`, text: `The CEO did not allow this. They said: ${a.note}`, mode: 'instruction', files: [] });
      return answer(pick('reject_once', 'reject_always'));
    } finally {
      this.asking.delete(abort);
    }
  }

  private async within(file: string): Promise<string> {
    try {
      return await resolveInside(this.ctx.cwd, file);
    } catch (e) {
      // Files the CEO attached are kept outside the project, and may be read.
      if (isInside(path.resolve(this.ctx.filesDir), path.resolve(file))) return path.resolve(file);
      throw e;
    }
  }

  private async read(p: Params): Promise<unknown> {
    const file = await this.within(String(p.path));
    const all = await fs.readFile(file, 'utf8').catch((e: NodeJS.ErrnoException) => {
      // Programs look here before they make a new file. This number is how the protocol says that there is none yet.
      throw e.code === 'ENOENT' ? new AcpError(`Resource not found: ${String(p.path)}`, -32002) : e;
    });
    if (!p.line && !p.limit) return { content: all };
    const from = Math.max(0, Number(p.line ?? 1) - 1);
    return { content: all.split('\n').slice(from, p.limit ? from + Number(p.limit) : undefined).join('\n') };
  }

  private async write(p: Params): Promise<unknown> {
    const file = await resolveInside(this.ctx.cwd, String(p.path));
    const root = await fs.realpath(this.ctx.cwd);
    const shown = relativeTo(root, file);
    if (shown.split('/').includes('.git')) throw new AcpError('Files inside .git cannot be edited directly.', -32602);
    if (this.autonomy === 'plan') throw new AcpError('Only reading and planning is allowed right now.', -32602);
    const before = await fs.readFile(file, 'utf8').catch(() => null);
    const content = String(p.content ?? '');
    const asked = this.allowed.has(file) || this.allowed.has(path.resolve(this.ctx.cwd, String(p.path)));
    if (this.autonomy === 'ask' && !asked) {
      const abort = new AbortController();
      this.asking.add(abort);
      try {
        const a = await this.ctx.approve({ kind: 'tool', toolName: 'write_file', title: `${before === null ? 'Create' : 'Change'} ${shown}`, detail: { path: shown, diff: diffText(before ?? '', content).diff.slice(0, 60_000) }, canAlwaysAllow: false }, abort.signal);
        if (a.decision !== 'approved') throw new AcpError('The CEO did not allow this change.', -32602);
      } finally {
        this.asking.delete(abort);
      }
    }
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, content, 'utf8');
    this.changed(shown, before, content);
    return null;
  }

  /* ---------- what you tell the agent ---------- */

  async interrupt(): Promise<void> {
    this.queue = [];
    if (!this.running) return;
    this.cancelled = true;
    this.conn.notify('session/cancel', { sessionId: this.sessionId });
    for (const a of this.asking) a.abort();
    const late = new Promise<'late'>((r) => setTimeout(() => r('late'), 15_000).unref());
    if ((await Promise.race([this.done, late])) === 'late') {
      await this.conn.close();
      throw new AppError(504, `${this.agent.name} did not stop in time, so it was closed.`, { hint: 'Send a message to start it again.' });
    }
  }

  async setAutonomy(a: Autonomy): Promise<void> {
    await this.change('mode', this.options.modeFor(a));
    this.autonomy = a;
  }

  async setModel(model: string | null): Promise<void> {
    if (model && !this.options.has('model', model)) throw new AppError(400, `${this.agent.name} does not offer the model ${model}.`);
    await this.change('model', model ?? this.usual.model);
  }
  async setEffort(effort: string | null): Promise<void> {
    if (effort && !this.options.has('effort', effort)) throw new AppError(400, `${this.agent.name} does not offer this effort for the model it uses.`);
    await this.change('effort', effort ?? this.usual.effort);
  }

  async close(): Promise<void> {
    if (this.closed) return;
    await this.interrupt().catch(() => undefined);
    this.closed = true;
    this.lent?.takeBack();
    await this.conn.close();
  }
}
