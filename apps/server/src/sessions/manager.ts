import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import {
  EMPTY_USAGE, clip, deriveStatus, headline, oneLine, slugify,
  type Approval, type ApprovalDecision, type CompanySettings, type Employee, type EmployeeStatus, type EventBody, type Helper, type MessageInput, type MessageMode,
  type Sender, type SessionRecord, type Usage,
} from '@agentverse/shared';
import type { Config } from '../config.ts';
import type { Store } from '../db/store.ts';
import type { Live } from '../events/live.ts';
import type { Log } from '../lib/log.ts';
import { KeyedLock } from '../lib/async.ts';
import { AppError, badRequest, conflict, errorMessage, isAbort, notFound } from '../lib/errors.ts';
import { JsonFieldStream } from '../lib/json-stream.ts';
import type { ProviderRegistry } from '../providers/registry.ts';
import type { AgentInput, AgentProvider, AgentSession, ApprovalAnswer, ApprovalRequest, GivenFile, HistoryStore, OfficeTool, ProviderEvent, SessionContext } from '../providers/types.ts';
import { addUsage, noUsage } from '../providers/loop/session.ts';
import { filesNote } from '../providers/pictures.ts';
import { ASIDE_NOTE, REPORT_NOTE, SPOKEN_NOTE, roleUpdate, systemPrompt } from './persona.ts';
import { summarizeTool } from './describe.ts';
import { Story } from './story.ts';
import { eventsIn, handoverNote } from './transcript.ts';

export interface TurnResult {
  outcome: 'success' | 'interrupted' | 'error' | 'limit';
  text: string;
  error: string | null;
  usage: Usage;
  costUsd: number;
  durationMs: number;
}

/** What the rest of the office needs to know about a finished turn. */
export interface TurnEnd extends TurnResult {
  employeeId: string;
  taskId: string | null;
  mode: MessageMode;
  startedAt: number;
}

interface Deliver {
  text: string;
  mode: MessageMode;
  from: Sender;
  voice?: boolean;
  taskId?: string | null;
  interrupt?: boolean;
  /** Ids of files that go along with the text. */
  attachments?: string[];
  /** Only for this turn. Afterwards the agent thinks as hard as usual again. */
  effort?: string | null;
  /** Go on here although another program has the session open. */
  takeOver?: boolean;
  /** Written instead of an answer, so what the agent asked for is dropped. */
  instead?: boolean;
}

interface Runtime {
  employee: Employee;
  provider: AgentProvider;
  record: SessionRecord;
  session: AgentSession;
  turn: { startedAt: number; mode: MessageMode; taskId: string | null; usage: Usage; cost: number; costKnown: boolean; calls: number; model: string | null; waiters: ((r: TurnResult) => void)[] } | null;
  /** Accepted by the runtime, but its turn has not begun yet. */
  next: { mode: MessageMode; taskId: string | null; waiters: ((r: TurnResult) => void)[] } | null;
  streaming: boolean;
  story: Story;
  writing: Map<string, { json: JsonFieldStream; path: string | null; shown: boolean }>;
  approvals: Map<string, { kind: Approval['kind']; title: string; settle: (a: ApprovalAnswer) => void }>;
  helpers: Map<string, Helper>;
  /** How many subagents there were so far. */
  called: number;
  paused: boolean;
  meetingId: string | null;
  blocked: string | null;
  lastOutcome: TurnResult['outcome'] | null;
  lastTurnAt: number | null;
  detail: string;
  notes: string[];
  closing: boolean;
  /** Set while a task runs with an effort of its own. */
  borrowedEffort: boolean;
}

const ELSEWHERE = { code: 'elsewhere', hint: 'Close it there first. Or continue here anyway, but then both programs write to the same session.' };
/** Tool output of old sessions is kept shorter, because there is a lot of it. */
const PAST_OUTPUT = 4000;

export interface ManagerHooks {
  tools(e: Employee): OfficeTool[];
  onTurnStart(e: { employeeId: string; taskId: string | null }): void;
  onTurnEnd(e: TurnEnd): void;
  onFile(e: { employeeId: string; sessionId: string; taskId: string | null; root: string; path: string; op: 'create' | 'edit' | 'delete' }): void;
  onPlan(taskId: string, steps: Extract<ProviderEvent, { type: 'plan' }>['steps']): void;
  onApproval(a: Approval, employee: Employee): void;
  onSettled(a: Approval): void;
  /** You worked with someone who stands for a session, so they keep their desk. */
  onTouched(record: SessionRecord): void;
  files(ids: string[]): Promise<GivenFile[]>;
  settings(): CompanySettings;
}

/**
 * Owns every live agent session. It is the only place that talks to adapters:
 * it turns their events into stored history, employee status and live screens,
 * and it carries the CEO's controls to the runtime.
 */
export class SessionManager {
  private readonly live = new Map<string, Runtime>();
  private closed = false;
  private reopening: Promise<void> = Promise.resolve();
  private readonly locks = new KeyedLock();
  private readonly pendingNotes = new Map<string, string[]>();
  hooks!: ManagerHooks;
  private readonly store: Store;
  private readonly bus: Live;
  private readonly registry: ProviderRegistry;
  private readonly config: Config;
  private readonly log: Log;
  constructor(store: Store, bus: Live, registry: ProviderRegistry, config: Config, log: Log) {
    this.store = store;
    this.bus = bus;
    this.registry = registry;
    this.config = config;
    this.log = log;
  }

  /* ---------- questions other parts of the office ask ---------- */

  isLive(id: string): boolean {
    return this.live.has(id);
  }
  isBusy(id: string): boolean {
    const rt = this.live.get(id);
    return !!rt && (!!rt.turn || !!rt.next);
  }
  isPaused(id: string): boolean {
    return !!this.live.get(id)?.paused;
  }
  meetingOf(id: string): string | null {
    return this.live.get(id)?.meetingId ?? null;
  }
  currentTask(id: string): string | null {
    const rt = this.live.get(id);
    return rt?.turn?.taskId ?? rt?.next?.taskId ?? null;
  }
  /** Live employees as they are now, which can be newer than the database. */
  liveEmployees(): Employee[] {
    return [...this.live.values()].map((r) => r.employee);
  }
  liveSessions(): SessionRecord[] {
    return [...this.live.values()].map((r) => r.record);
  }
  isObserved(id: string): boolean {
    return this.live.get(id)?.record.origin === 'observed';
  }
  /** Whether a session runs under this office right now. */
  holds(provider: string, providerSessionId: string): boolean {
    return [...this.live.values()].some((r) => r.record.provider === provider && r.record.providerSessionId === providerSessionId && r.record.origin !== 'observed');
  }
  /** Whether another program has the session open at this moment. */
  private async elsewhere(record: SessionRecord): Promise<'busy' | 'idle' | null> {
    if (!record.providerSessionId || this.holds(record.provider, record.providerSessionId)) return null;
    return (await this.registry.get(record.provider).openElsewhere?.().catch(() => null))?.get(record.providerSessionId) ?? null;
  }

  /* ---------- opening and closing sessions ---------- */

  async workspaceFor(e: Employee, projectId: string | null = e.projectId): Promise<string> {
    const project = projectId ? await this.store.projects.get(projectId) : null;
    const dir = project?.workspacePath || path.join(this.config.dataDir, 'workspaces', `${slugify(e.name)}-${e.id.slice(0, 4)}`);
    await fs.mkdir(dir, { recursive: true }).catch((err) => {
      throw new AppError(409, `The folder ${dir} cannot be used: ${errorMessage(err)}`);
    });
    return dir;
  }

  private async employee(id: string): Promise<Employee> {
    const [e] = await this.store.employees.where('WHERE id = $1 AND archived_at IS NULL', [id]);
    if (!e) throw notFound('That employee');
    return e;
  }

  private history(sessionId: string): HistoryStore {
    const { db } = this.store;
    const insert = (items: unknown[], from: number) =>
      db.query(
        `INSERT INTO session_items (session_id, idx, item) SELECT $1::uuid, $2::int + ord - 1, item FROM jsonb_array_elements($3::jsonb) WITH ORDINALITY AS t(item, ord)`,
        [sessionId, from, JSON.stringify(items)],
      );
    let next = 0;
    return {
      load: async () => {
        const rows = await db.query<{ item: unknown }>('SELECT item FROM session_items WHERE session_id = $1 ORDER BY idx', [sessionId]);
        next = rows.length;
        return rows.map((r) => r.item);
      },
      append: async (items) => {
        const from = next;
        next += items.length;
        await insert(items, from);
      },
      replace: async (items) => {
        await db.tx(async (t) => {
          await t.query('DELETE FROM session_items WHERE session_id = $1', [sessionId]);
          await t.query(`INSERT INTO session_items (session_id, idx, item) SELECT $1::uuid, ord - 1, item FROM jsonb_array_elements($2::jsonb) WITH ORDINALITY AS t(item, ord)`, [sessionId, JSON.stringify(items)]);
        });
        next = items.length;
      },
    };
  }

  private get filesDir(): string {
    return path.join(this.config.dataDir, 'attachments');
  }

  private async context(e: Employee, record: SessionRecord, about: string): Promise<{ ctx: SessionContext; bind: (rt: Runtime) => void }> {
    const [dept, project] = await Promise.all([e.departmentId ? this.store.departments.get(e.departmentId) : null, e.projectId ? this.store.projects.get(e.projectId) : null]);
    await fs.mkdir(this.filesDir, { recursive: true });
    let rt: Runtime | null = null;
    const early: ProviderEvent[] = [];
    const ctx: SessionContext = {
      sessionId: record.id,
      employeeName: e.name,
      title: e.title,
      cwd: record.cwd,
      filesDir: this.filesDir,
      model: record.model,
      effort: e.effort,
      autonomy: e.autonomy,
      // A session that stands for itself is named by the tool, as it always is.
      sessionTitle: e.role === 'session' ? null : about ? `${e.name}: ${headline(about)}` : `AgentVerse: ${e.name}, ${e.title}`,
      systemPrompt: systemPrompt(e, this.hooks.settings(), dept, project, this.registry.get(e.provider).label),
      tools: this.hooks.tools(e),
      resumeId: record.providerSessionId,
      history: this.history(record.id),
      // An adapter may report things while it is still opening.
      emit: (ev) => (rt ? this.onEvent(rt, ev) : void early.push(ev)),
      approve: (req, signal) => (rt ? this.requestApproval(rt, req, signal) : Promise.resolve({ decision: 'denied', note: 'The session is not ready.' })),
      log: this.log.child({ employee: e.name, session: record.id.slice(0, 8) }),
    };
    return {
      ctx,
      bind: (r) => {
        rt = r;
        for (const ev of early.splice(0)) this.onEvent(r, ev);
      },
    };
  }

  private async start(e: Employee, record: SessionRecord, o: { about?: string; quiet?: boolean; become?: Partial<Employee> } = {}): Promise<Runtime> {
    if (this.closed) throw conflict('The server is stopping.');
    const holder = record.providerSessionId && record.origin !== 'observed' ? [...this.live.values()].find((r) => r.record.providerSessionId === record.providerSessionId && r.employee.id !== e.id && r.record.origin !== 'observed') : undefined;
    if (holder) throw conflict(`${holder.employee.name} holds this session now.`, `Disconnect it from ${holder.employee.name} first, or start a new session.`);
    const provider = this.registry.get(record.provider);
    // What happened before comes first, so the history stays in order.
    if (record.providerSessionId) await this.importPast(e, record).catch((err) => this.log.warn({ err: errorMessage(err) }, 'could not read the history of a session'));
    const story = record.continues ? await this.storyBefore(record) : null;
    const { ctx, bind } = await this.context(e, record, o.about ?? '');
    let session: AgentSession;
    try {
      if (record.origin === 'observed') {
        if (!provider.observe || !record.providerSessionId) throw badRequest(`${provider.label} cannot watch sessions.`);
        session = await provider.observe({ ...ctx, resumeId: record.providerSessionId });
      } else session = await provider.open(ctx);
      if (this.closed) {
        await session.close();
        throw conflict('The server is stopping.');
      }
    } catch (err) {
      const message = errorMessage(err);
      const failed = await this.store.sessions.update(record.id, { state: 'failed', error: message });
      if (failed) this.bus.upsert('sessions', failed);
      const hint = err instanceof AppError ? err.hint : undefined;
      void this.bus.record({ type: 'session.failed', message, ...(hint ? { hint } : {}) }, this.ctxOf(e, record, null));
      await this.saveStatus(e, 'error', message, null, null);
      throw err;
    }
    const rt: Runtime = {
      employee: e, provider, record, session, turn: null, next: null, streaming: false, story: new Story(record.cwd), writing: new Map(), approvals: new Map(), helpers: new Map(), called: 0,
      paused: false, meetingId: null, blocked: null, lastOutcome: null, lastTurnAt: null, detail: '', notes: [...(story ? [story] : []), ...(this.pendingNotes.get(e.id) ?? [])], closing: false, borrowedEffort: false,
    };
    this.pendingNotes.delete(e.id);
    this.live.set(e.id, rt);
    const saved = await this.store.sessions.update(record.id, { state: 'ready', origin: record.origin, error: null, endedAt: null, ...(record.origin === 'observed' ? {} : { elsewhere: null }) });
    if (saved) rt.record = saved;
    this.bus.upsert('sessions', rt.record);
    const emp = await this.store.employees.update(e.id, { sessionId: record.id, ...o.become });
    if (emp) rt.employee = emp;
    if (!o.quiet) void this.bus.record({ type: 'session.started', provider: provider.id, model: record.model, providerSessionId: record.providerSessionId, origin: record.origin, cwd: record.cwd }, this.ctxOf(e, record, null));
    rt.detail = record.origin === 'observed' ? 'Watching for activity' : 'Ready for work';
    bind(rt);
    await this.refresh(rt);
    return rt;
  }

  private newRecord(e: Employee, over: Partial<SessionRecord> & { cwd: string }): Promise<SessionRecord> {
    return this.store.sessions.insert({ employeeId: e.id, provider: e.provider, model: e.model, providerSessionId: null, origin: 'launched', state: 'starting', title: '', usage: EMPTY_USAGE, costUsd: 0, ...over });
  }

  /** What was said before this session took over. Null once it has been told, which is with its first message. */
  private async storyBefore(record: SessionRecord): Promise<string | null> {
    const { db, sessions } = this.store;
    if ((await db.query(`SELECT 1 FROM events WHERE session_id = $1 AND type = 'message.sent' LIMIT 1`, [record.id])).length) return null;
    const from = await sessions.get(record.continues!);
    if (!from) return null;
    // That one may have gone on from another one in turn.
    const chain = [from.id];
    for (let s: SessionRecord | null = from; s?.continues && chain.length < 12 && !chain.includes(s.continues); s = await sessions.get(s.continues)) chain.push(s.continues);
    const events = await eventsIn(db, chain);
    if (!events.some((e) => e.type === 'message.sent' || e.type === 'message.reply')) return null;
    const who = await this.store.employees.get(from.employeeId);
    // A small model on your own computer cannot remember a long story.
    return handoverNote(events, { title: from.title || 'Conversation', name: who?.name ?? 'a colleague', tool: this.registry.has(from.provider) ? this.registry.get(from.provider).label : from.provider, model: from.model }, record.provider === 'ollama' || record.provider === 'compatible' ? 12_000 : 40_000);
  }

  /** Another tool answers for this person from now on, in the same folder. When it cannot start, they stay as they were. */
  goOnWith(employeeId: string, become: Pick<Employee, 'provider' | 'model' | 'effort'>, continues: string | null): Promise<SessionRecord> {
    return this.locks.run(employeeId, async () => {
      const before = await this.employee(employeeId), e = { ...before, ...become };
      const old = before.sessionId ? await this.store.sessions.get(before.sessionId) : null;
      await this.stop(employeeId, 'disconnected', `Goes on with ${this.registry.get(become.provider).label}`, true);
      return (await this.start(e, await this.newRecord(e, { cwd: old?.cwd ?? (await this.workspaceFor(e)), title: continues ? (old?.title ?? '') : '', continues }), { become, quiet: true })).record;
    });
  }

  /** Starts a fresh session. The old one stays stored and can be connected again. */
  launch(employeeId: string, cwd?: string, continues: SessionRecord | null = null): Promise<SessionRecord> {
    return this.locks.run(employeeId, async () => {
      const e = await this.employee(employeeId);
      if (e.role === 'session' && e.sessionId) throw conflict(`${e.name} stands for one session.`, 'Start a new session in this folder instead. It gets someone of its own.');
      await this.stop(employeeId, 'disconnected', 'A new session was started');
      const dir = cwd ?? (await this.workspaceFor(e));
      return (await this.start(e, await this.newRecord(e, { cwd: dir, ...(continues ? { continues: continues.id, title: continues.title } : {}) }), { quiet: !!continues })).record;
    });
  }

  /** Connects a session that already exists in the runtime, to control it or only to watch it. */
  attach(employeeId: string, found: { id: string; title: string; cwd: string | null; gitBranch: string | null }, mode: 'attach' | 'observe'): Promise<SessionRecord> {
    return this.locks.run(employeeId, async () => {
      const e = await this.employee(employeeId);
      if (e.role !== 'staff') throw badRequest(`${e.name} already stands for something else.`, 'Hire someone for this session, or give it a desk of its own.');
      const provider = this.registry.get(e.provider);
      if (!provider.capabilities.attachExisting) throw badRequest(`${provider.label} has no sessions that can be connected.`, 'Only tools that keep their own sessions, such as Claude Code and Codex, can do this.');
      const taken = [...this.live.values()].find((r) => r.record.providerSessionId === found.id && r.employee.id !== employeeId);
      if (taken) throw conflict(`${taken.employee.name} already holds this session.`, `Disconnect it from ${taken.employee.name} first.`);
      const cwd = found.cwd ?? (await this.workspaceFor(e));
      if (!(await fs.stat(cwd).catch(() => null))) throw conflict(`The session worked in ${cwd}, but that folder no longer exists.`);
      await this.stop(employeeId, 'disconnected', 'Another session was connected');
      const [known] = await this.store.sessions.where('WHERE employee_id = $1 AND provider_session_id = $2 ORDER BY created_at DESC LIMIT 1', [employeeId, found.id]);
      const origin = mode === 'observe' ? 'observed' : 'attached';
      const record = known ? (await this.store.sessions.update(known.id, { origin, state: 'starting', endedAt: null }))! : await this.newRecord(e, { cwd, providerSessionId: found.id, origin, title: found.title, gitBranch: found.gitBranch });
      return (await this.start(e, record)).record;
    });
  }

  /** Every session an employee has had, the latest first. */
  async sessionsOf(employeeId: string): Promise<SessionRecord[]> {
    const now = this.live.get(employeeId)?.record;
    return (await this.store.sessions.where('WHERE employee_id = $1 ORDER BY last_active_at DESC LIMIT 60', [employeeId])).map((s) => (s.id === now?.id ? now : s));
  }
  /** Goes back to an earlier session of the same employee. The tool it belongs to comes back with it. */
  switchTo(employeeId: string, sessionId: string): Promise<SessionRecord> {
    return this.locks.run(employeeId, async () => {
      const e = await this.employee(employeeId), s = await this.store.sessions.get(sessionId);
      if (!s || s.employeeId !== employeeId) throw notFound('That session');
      if (this.live.get(employeeId)?.record.id === sessionId) return this.live.get(employeeId)!.record;
      const become = s.provider === e.provider ? null : { provider: s.provider, model: s.model, effort: null };
      if (become && e.role !== 'staff') throw conflict(`That session belongs to ${this.registry.get(s.provider).label}, which ${e.name} does not stand for.`);
      if (become) this.registry.get(s.provider);
      await this.stop(employeeId, 'disconnected', 'Went back to an earlier session');
      return (await this.start({ ...e, ...become }, { ...s, model: become ? s.model : e.model, origin: s.origin === 'observed' ? 'attached' : s.origin }, become ? { become } : {})).record;
    });
  }

  /* ---------- sessions that another program runs ---------- */

  /** Watches a session that is open somewhere else, so its work shows up in the office as it happens. */
  watch(employeeId: string): Promise<void> {
    return this.locks.run(employeeId, async () => {
      if (this.live.has(employeeId)) return;
      const e = await this.employee(employeeId), s = e.sessionId ? await this.store.sessions.get(e.sessionId) : null;
      if (s?.providerSessionId) await this.start(e, { ...s, origin: 'observed' }, { quiet: true });
    });
  }
  /** The other program closed it. */
  unwatch(employeeId: string): Promise<void> {
    return this.locks.run(employeeId, async () => {
      const rt = this.live.get(employeeId);
      if (rt?.record.origin !== 'observed') return;
      await this.stop(employeeId, 'disconnected', '', true);
      const s = await this.store.sessions.update(rt.record.id, { origin: 'attached', elsewhere: null });
      if (s) this.bus.upsert('sessions', s);
    });
  }
  /** What the other program says about itself. */
  owner(employeeId: string, state: 'busy' | 'idle' | null): void {
    const rt = this.live.get(employeeId);
    if (rt?.record.origin === 'observed') rt.session.owner?.(state);
  }

  /** Keeps what the tool itself knows about a session: its title, its branch, and whether it is open elsewhere. */
  async known(record: SessionRecord, p: Partial<Pick<SessionRecord, 'title' | 'gitBranch' | 'elsewhere' | 'lastActiveAt' | 'context'>>): Promise<void> {
    const rt = this.live.get(record.employeeId);
    if (rt?.record.id === record.id) rt.record = { ...rt.record, ...p };
    const s = await this.store.sessions.update(record.id, p);
    if (s) this.bus.upsert('sessions', rt?.record.id === record.id ? rt.record : s);
  }

  /** Reads what a stored session says about the time it was not here. Returns how much was new. */
  async loadPast(employeeId: string): Promise<number> {
    const e = await this.employee(employeeId), s = e.sessionId ? await this.store.sessions.get(e.sessionId) : null;
    // While it is open here, everything is written down as it happens.
    return s?.providerSessionId && !this.live.has(employeeId) ? this.importPast(e, s) : 0;
  }
  private importPast(e: Employee, record: SessionRecord): Promise<number> {
    return this.locks.run(`past|${record.id}`, async () => {
      const provider = this.registry.get(record.provider);
      if (!provider.readPast) return 0;
      const [last] = await this.store.db.query<{ at: string | null }>(`SELECT max(at) AS at FROM events WHERE session_id = $1 AND type IN ('message.sent','message.reply','tool.started','tool.ended','reasoning.summary','file.changed','turn.ended')`, [record.id]);
      const story = new Story(record.cwd, PAST_OUTPUT), written: Promise<unknown>[] = [];
      await provider.readPast(record.providerSessionId!, record.cwd, last?.at ? Date.parse(last.at) : null, (ev, at) => {
        const body = ev.type === 'notice' ? null : story.tell(ev, Date.parse(at));
        if (body) written.push(this.bus.record(body, { employeeId: e.id, sessionId: record.id, past: true, at }));
      });
      await Promise.all(written);
      return written.length;
    });
  }

  /** Opens the employee's stored session again, or a new one when there is none. */
  reconnect(employeeId: string): Promise<SessionRecord> {
    return this.locks.run(employeeId, async () => (await this.ensure(employeeId)).record);
  }

  private async ensure(employeeId: string, cwd?: string, o: { about?: string; takeOver?: boolean } = {}): Promise<Runtime> {
    const now = this.live.get(employeeId);
    const watched = now?.record.origin === 'observed';
    if (now && !(watched && o.takeOver) && (!cwd || now.record.cwd === cwd)) return now;
    const e = await this.employee(employeeId);
    if (now) await this.stop(employeeId, 'disconnected', watched ? 'Goes on in the office' : 'Switched to another project folder');
    const canResume = this.registry.get(e.provider).capabilities.resumeSessions;
    const [last] = await this.store.sessions.where(
      `WHERE employee_id = $1 AND provider = $2 AND state <> 'ended' AND ($3::text IS NULL OR cwd = $3) ORDER BY id = $4 DESC, last_active_at DESC LIMIT 1`,
      [employeeId, e.provider, cwd ?? null, e.sessionId],
    );
    if (last && canResume && (last.providerSessionId || last.id === e.sessionId)) {
      if (!o.takeOver && (await this.elsewhere(last))) throw new AppError(409, `${e.name}'s session is open in another program right now, for example in a terminal.`, ELSEWHERE);
      return this.start(e, { ...last, model: e.model, origin: last.origin === 'observed' ? 'attached' : last.origin }, o);
    }
    return this.start(e, await this.newRecord(e, { cwd: cwd ?? (await this.workspaceFor(e)) }), o);
  }

  private async stop(employeeId: string, state: 'disconnected' | 'ended', reason: string, quiet = false): Promise<void> {
    const rt = this.live.get(employeeId);
    if (!rt) return;
    rt.closing = true;
    for (const a of [...rt.approvals.values()]) a.settle({ decision: 'expired' });
    await rt.session.close().catch((err) => this.log.warn({ err: errorMessage(err) }, 'closing a session failed'));
    if (rt.turn) this.endTurn(rt, { outcome: 'interrupted', text: '', error: null });
    this.dropNext(rt, reason);
    this.dismissHelpers(rt);
    this.live.delete(employeeId);
    const saved = await this.store.sessions.update(rt.record.id, { state, ...(state === 'ended' ? { endedAt: new Date().toISOString() } : {}) });
    if (saved) this.bus.upsert('sessions', saved);
    if (!quiet) void this.bus.record({ type: state === 'ended' ? 'session.ended' : 'session.disconnected', reason }, this.ctxOf(rt.employee, rt.record, null));
    if (state === 'ended') await this.store.employees.update(employeeId, { sessionId: null });
    await this.saveStatus(rt.employee, 'offline', quiet || rt.employee.role === 'session' ? '' : reason, null, null);
  }

  /** Closes sessions that have been quiet for a while. The next message opens them again where they were. */
  async rest(afterMs: number): Promise<void> {
    for (const rt of [...this.live.values()]) {
      if (rt.employee.role === 'staff' || rt.record.origin === 'observed' || rt.turn || rt.next || rt.paused || rt.meetingId || rt.approvals.size || rt.helpers.size) continue;
      if (Date.now() - (rt.lastTurnAt ?? Date.parse(rt.record.lastActiveAt)) < afterMs) continue;
      await this.locks.run(rt.employee.id, () => (rt.turn || rt.next ? Promise.resolve() : this.stop(rt.employee.id, 'disconnected', '', true)));
    }
  }

  /** Closes the connection. The session itself stays and can be reconnected. */
  disconnect(employeeId: string): Promise<void> {
    return this.locks.run(employeeId, async () => {
      if (!this.live.has(employeeId)) throw conflict('There is no connected session.');
      await this.stop(employeeId, 'disconnected', 'Disconnected by you');
    });
  }
  /** Ends the session for good, as far as this employee is concerned. */
  terminate(employeeId: string): Promise<void> {
    return this.locks.run(employeeId, async () => {
      const e = await this.employee(employeeId);
      if (this.live.has(employeeId)) await this.stop(employeeId, 'ended', 'Ended by you');
      else if (e.sessionId) {
        const s = await this.store.sessions.update(e.sessionId, { state: 'ended', endedAt: new Date().toISOString() });
        if (s) this.bus.upsert('sessions', s);
        const saved = await this.store.employees.update(employeeId, { sessionId: null });
        if (saved) this.bus.upsert('employees', saved);
      } else throw conflict('There is no session to end.');
    });
  }

  async shutdown(): Promise<void> {
    this.closed = true;
    await this.reopening;
    const open = this.liveSessions().map((s) => s.id);
    await Promise.all([...this.live.keys()].map((id) => this.stop(id, 'disconnected', 'The server was stopped')));
    // Left marked as open, as after a crash, so the next start knows whom to connect again.
    if (open.length) await this.store.db.query(`UPDATE agent_sessions SET state = 'ready' WHERE id = ANY($1::uuid[])`, [open]);
  }

  /** After a crash or restart nothing is live, whatever the database says. Returns the work and the people that were cut off. */
  async recover(): Promise<{ tasks: string[]; employees: string[] }> {
    const { db } = this.store;
    // Watching starts again by itself, when the other program is still there.
    await db.query(`UPDATE agent_sessions SET state = 'disconnected', origin = 'attached', elsewhere = NULL WHERE origin = 'observed'`);
    const cut = await db.query<{ id: string }>(`UPDATE agent_sessions SET state = 'disconnected' WHERE state IN ('starting','ready','running','paused') RETURNING id`);
    const people = cut.length ? await db.query<{ id: string }>(`SELECT id FROM employees WHERE archived_at IS NULL AND session_id = ANY($1::uuid[])`, [cut.map((c) => c.id)]) : [];
    await db.query(`UPDATE approvals SET status = 'expired', decided_at = now() WHERE status = 'pending'`);
    await db.query(`UPDATE employees SET status = 'offline', status_detail = CASE WHEN role = 'session' THEN '' WHEN session_id IS NULL THEN 'No session yet' ELSE 'Disconnected when the server restarted' END, status_since = now(), current_tool = NULL WHERE archived_at IS NULL AND status <> 'offline'`);
    return { tasks: (await db.query<{ id: string }>(`SELECT id FROM tasks WHERE status = 'running'`)).map((r) => r.id), employees: people.map((r) => r.id) };
  }

  /** Opens the sessions that were open before a restart, two at a time. Nothing is sent to the agents. */
  reopen(employeeIds: string[]): Promise<void> {
    return (this.reopening = this.reopenAll([...employeeIds]));
  }
  private async reopenAll(left: string[]): Promise<void> {
    const work = async () => {
      for (let id = left.shift(); id && !this.closed; id = left.shift()) await this.reconnect(id).catch((err) => this.log.warn({ err: errorMessage(err), employee: id }, 'could not reconnect a session'));
    };
    await Promise.all([work(), work()]);
  }

  /* ---------- talking to agents ---------- */

  /** Sends text to an agent. Resolves as soon as the runtime accepted it. */
  deliver(employeeId: string, d: Deliver, cwd?: string): Promise<{ delivery: 'now' | 'queued'; result: Promise<TurnResult> }> {
    return this.locks.run(employeeId, async () => {
      const files = d.attachments?.length ? await this.hooks.files(d.attachments) : [];
      const rt = await this.ensure(employeeId, cwd, { about: d.text, ...(d.takeOver ? { takeOver: true } : {}) });
      if (rt.record.origin === 'observed') throw new AppError(409, `${rt.employee.name}'s session is open in another program right now, for example in a terminal.`, ELSEWHERE);
      if (d.interrupt && rt.turn) await this.interruptNow(rt);
      if (d.effort && !rt.turn && rt.session.setEffort && d.effort !== rt.employee.effort) {
        await rt.session.setEffort(d.effort);
        rt.borrowedEffort = true;
      }
      const joins = !!rt.turn || !!rt.next;
      const dropped = d.instead ? [...rt.approvals.values()] : [];
      const extra = rt.notes.splice(0);
      const text = [...extra, d.voice ? SPOKEN_NOTE : '', d.text, filesNote(files)].filter(Boolean).join('\n\n');
      const input: AgentInput = { id: randomUUID(), text, mode: d.mode, files };
      rt.blocked = null;
      let settle!: (r: TurnResult) => void;
      const result = new Promise<TurnResult>((resolve) => (settle = resolve));
      const taskId = joins ? (rt.turn ?? rt.next)!.taskId : (d.taskId ?? null);
      // The turn may start during send() or later, for example after a pause. Either way it picks this up.
      if (joins) (rt.turn ?? rt.next)!.waiters.push(settle);
      else rt.next = { mode: d.mode, taskId, waiters: [settle] };
      // Written before sending, so the instruction always precedes what it causes.
      void this.bus.record({ type: 'message.sent', text: d.text, from: d.from, mode: d.mode, ...(d.voice ? { voice: true } : {}), ...(files.length ? { attachments: files.map(({ path: _path, ...f }) => f) } : {}), delivery: joins && !dropped.length ? 'queued' : 'now' }, this.ctxOf(rt.employee, rt.record, taskId));
      if (rt.employee.role === 'session') this.hooks.onTouched(rt.record);
      if (!rt.record.title && d.from.kind === 'ceo' && d.text) await this.known(rt.record, { title: headline(d.text, 90) });
      try {
        await rt.session.send(input);
      } catch (err) {
        if (!joins) rt.next = null;
        rt.notes.unshift(...extra);
        void this.bus.record({ type: 'notice', level: 'error', text: `The message was not delivered: ${errorMessage(err)}` }, this.ctxOf(rt.employee, rt.record, taskId));
        throw err;
      }
      // After the message was handed in, so it is there when the agent goes on.
      for (const a of dropped) a.settle({ decision: 'expired', instead: true });
      return { delivery: joins && !dropped.length ? 'queued' : 'now', result };
    });
  }

  /** What the CEO types or says to one employee. */
  async message(employeeId: string, m: Pick<MessageInput, 'text' | 'attachments' | 'takeOver'> & { mode: 'instruction' | 'question' | 'feedback' | 'report'; interrupt: boolean; voice: boolean }, from: Sender, taskId: string | null): Promise<{ delivery: 'now' | 'queued' | 'aside'; reply?: string }> {
    const rt = this.live.get(employeeId);
    // As in Claude Code: whoever writes something else has decided against what was asked.
    const instead = m.mode !== 'report' && !!rt?.approvals.size;
    const passing = !instead && (m.mode === 'question' || m.mode === 'report') && !!rt && (!!rt.turn || rt.record.origin === 'observed') && !m.interrupt && !m.takeOver && !m.attachments?.length && !!rt.session.aside;
    if (passing) return { delivery: 'aside', reply: await this.ask(employeeId, m.mode === 'report' ? REPORT_NOTE : m.text, from, { voice: m.voice, mode: m.mode }) };
    const text = m.mode === 'report' ? `${REPORT_NOTE}${m.text && m.text !== REPORT_NOTE ? `\n${m.text}` : ''}` : m.text;
    const { delivery } = await this.deliver(employeeId, { text, mode: m.mode, from, voice: m.voice, interrupt: m.interrupt, instead, taskId, ...(m.attachments ? { attachments: m.attachments } : {}), ...(m.takeOver ? { takeOver: true } : {}) });
    return { delivery };
  }

  /** Asks a question that is answered from the session's context, while its work goes on. */
  async ask(employeeId: string, question: string, from: Sender, opts: { voice?: boolean; mode?: MessageMode; signal?: AbortSignal } = {}): Promise<string> {
    const rt = this.live.get(employeeId) ?? (await this.locks.run(employeeId, () => this.ensure(employeeId)));
    // A session that has never had a turn has no context to answer from, so it gets a normal message.
    const usable = !!rt.session.aside && (rt.record.origin === 'observed' || rt.lastOutcome !== null || !!rt.turn || rt.record.usage.outputTokens > 0 || rt.record.origin === 'attached');
    if (!usable) {
      const { result } = await this.deliver(employeeId, { text: question, mode: opts.mode ?? 'question', from, ...(opts.voice ? { voice: true } : {}) });
      const r = await result;
      if (r.outcome !== 'success') throw new AppError(502, `${rt.employee.name} could not answer: ${r.error ?? r.outcome}`);
      return r.text;
    }
    const ctx = this.ctxOf(rt.employee, rt.record, rt.turn?.taskId ?? null);
    const id = `aside-${randomUUID()}`;
    void this.bus.record({ type: 'message.sent', text: question, from, mode: opts.mode ?? 'question', ...(opts.voice ? { voice: true } : {}), delivery: 'aside' }, ctx);
    const signal = opts.signal ?? AbortSignal.timeout(180_000);
    try {
      const r = await rt.session.aside!(`${ASIDE_NOTE}\n${opts.voice ? `${SPOKEN_NOTE}\n` : ''}\n${question}`, (text) => this.bus.delta({ kind: 'text', employeeId, id, text }), signal);
      await this.addUsage(rt, r.usage, r.model, r.costUsd, ctx.taskId ?? null);
      await this.bus.record({ type: 'message.reply', messageId: id, text: r.text, aside: true }, ctx);
      return r.text;
    } catch (err) {
      const text = isAbort(err) || signal.aborted ? 'The question was not answered in time.' : errorMessage(err);
      void this.bus.record({ type: 'notice', level: 'error', text: `The question was not answered: ${text}` }, ctx);
      throw new AppError(502, `${rt.employee.name} could not answer: ${text}`);
    } finally {
      this.bus.delta({ kind: 'end', employeeId, id });
    }
  }

  /** Something the agent should know, added to the next message it gets. */
  note(employeeId: string, text: string): void {
    const rt = this.live.get(employeeId);
    if (rt) rt.notes.push(text);
    else this.pendingNotes.set(employeeId, [...(this.pendingNotes.get(employeeId) ?? []), text]);
  }

  /* ---------- controls ---------- */

  private must(employeeId: string): Runtime {
    const rt = this.live.get(employeeId);
    if (!rt) throw conflict('This employee has no connected session.', 'Connect or start a session first.');
    return rt;
  }

  /** Tells anyone waiting for a turn that it will not happen. */
  private dropNext(rt: Runtime, why: string): void {
    const waiters = rt.next?.waiters ?? [];
    rt.next = null;
    for (const w of waiters) w({ outcome: 'interrupted', text: '', error: why, usage: noUsage(), costUsd: 0, durationMs: 0 });
  }

  private async interruptNow(rt: Runtime): Promise<void> {
    const taskId = rt.turn?.taskId ?? null;
    for (const a of [...rt.approvals.values()]) a.settle({ decision: 'expired', note: 'Interrupted' });
    await rt.session.interrupt();
    rt.paused = false;
    void this.bus.record({ type: 'control', action: 'interrupt' }, this.ctxOf(rt.employee, rt.record, taskId));
    if (rt.turn) this.endTurn(rt, { outcome: 'interrupted', text: '', error: null });
    this.dropNext(rt, 'Interrupted');
  }

  async interrupt(employeeId: string): Promise<void> {
    const rt = this.must(employeeId);
    if (!rt.turn) throw conflict(`${rt.employee.name} is not doing anything right now.`);
    await this.interruptNow(rt);
    await this.refresh(rt);
  }

  async pause(employeeId: string): Promise<{ effective: boolean }> {
    const rt = this.must(employeeId);
    if (!rt.session.pause || !rt.provider.capabilities.pause) throw badRequest(`${rt.provider.label} cannot be paused.`, 'Interrupt it instead.');
    if (rt.record.origin === 'observed') throw conflict('This session is only being watched.', 'Take it over to control it.');
    if (rt.paused) throw conflict(`${rt.employee.name} is already paused.`);
    rt.paused = true;
    rt.detail = rt.turn ? 'Pausing after the current step' : 'Paused';
    void this.bus.record({ type: 'control', action: 'pause' }, this.ctxOf(rt.employee, rt.record, rt.turn?.taskId ?? null));
    await rt.session.pause();
    await this.refresh(rt);
    return { effective: !rt.turn };
  }

  async resume(employeeId: string): Promise<void> {
    const rt = this.must(employeeId);
    if (!rt.paused) throw conflict(`${rt.employee.name} is not paused.`);
    rt.paused = false;
    rt.detail = rt.turn ? 'Continuing' : 'Ready for work';
    await rt.session.resume?.();
    void this.bus.record({ type: 'control', action: 'resume' }, this.ctxOf(rt.employee, rt.record, rt.turn?.taskId ?? null));
    await this.refresh(rt);
  }

  /** Sums up a long conversation, so there is room again. */
  async compact(employeeId: string): Promise<void> {
    const rt = await this.locks.run(employeeId, () => this.ensure(employeeId));
    if (!rt.session.compact || rt.record.origin === 'observed') throw badRequest(`${rt.provider.label} cannot sum up this conversation from here.`);
    if (rt.turn) throw conflict(`${rt.employee.name} is working right now.`, 'Wait until this turn is done.');
    rt.next ??= { mode: 'instruction', taskId: null, waiters: [] };
    await rt.session.compact();
    void this.bus.record({ type: 'control', action: 'compact' }, this.ctxOf(rt.employee, rt.record, null));
  }

  /** Gives the current session another title, in the tool that keeps it as well. */
  async rename(employeeId: string, title: string): Promise<SessionRecord> {
    const e = await this.employee(employeeId);
    const s = this.live.get(employeeId)?.record ?? (e.sessionId ? await this.store.sessions.get(e.sessionId) : null);
    if (!s) throw conflict(`${e.name} has no session yet.`);
    const provider = this.registry.get(s.provider);
    if (s.providerSessionId && provider.rename) await provider.rename(s.providerSessionId, title);
    await this.known(s, { title });
    if (e.role === 'session') {
      this.hooks.onTouched(s);
      const saved = await this.store.employees.update(employeeId, { title });
      if (saved) await this.profileChanged(saved, saved);
    }
    return { ...s, title };
  }

  setMeeting(employeeId: string, meetingId: string | null): void {
    const rt = this.live.get(employeeId);
    if (!rt) return;
    rt.meetingId = meetingId;
    if (!rt.turn) rt.detail = meetingId ? 'In a meeting' : 'Ready for work';
    void this.refresh(rt);
  }

  /** The agent says it cannot go on. Shown until it gets a new message. */
  setBlocked(employeeId: string, reason: string): void {
    const rt = this.live.get(employeeId);
    if (!rt) return;
    rt.blocked = reason;
    void this.refresh(rt);
  }

  /** Applies a changed profile to a running session. */
  async profileChanged(e: Employee, before: Employee): Promise<void> {
    const rt = this.live.get(e.id);
    if (!rt) {
      this.bus.upsert('employees', e);
      return;
    }
    const ctx = this.ctxOf(e, rt.record, rt.turn?.taskId ?? null);
    if (e.model !== before.model) {
      if (!rt.session.setModel) throw badRequest(`${rt.provider.label} cannot change the model of a running session.`);
      await rt.session.setModel(e.model);
      const s = await this.store.sessions.update(rt.record.id, { model: e.model });
      if (s) {
        rt.record = s;
        this.bus.upsert('sessions', s);
      }
      void this.bus.record({ type: 'control', action: 'model', detail: e.model ?? 'default' }, ctx);
    }
    if (e.effort !== before.effort) {
      if (!rt.session.setEffort && e.effort) throw badRequest(`${rt.provider.label} has no effort setting.`);
      await rt.session.setEffort?.(e.effort);
      rt.borrowedEffort = false;
      void this.bus.record({ type: 'control', action: 'effort', detail: e.effort ?? 'default' }, ctx);
    }
    if (e.autonomy !== before.autonomy) {
      await rt.session.setAutonomy?.(e.autonomy);
      void this.bus.record({ type: 'control', action: 'autonomy', detail: e.autonomy, autonomy: e.autonomy }, ctx);
    }
    const changed = (['name', 'title', 'personality', 'responsibilities'] as const).filter((k) => e[k] !== before[k]);
    if (changed.length && e.role !== 'session') rt.notes.push(roleUpdate(e, changed));
    rt.employee = { ...e, status: rt.employee.status, statusDetail: rt.employee.statusDetail, statusSince: rt.employee.statusSince, stats: rt.employee.stats, currentTool: rt.employee.currentTool, currentTaskId: rt.employee.currentTaskId, sessionId: rt.employee.sessionId, helpers: rt.employee.helpers ?? [] };
    this.bus.upsert('employees', rt.employee);
  }

  /* ---------- approvals ---------- */

  private async requestApproval(rt: Runtime, req: ApprovalRequest, signal?: AbortSignal): Promise<ApprovalAnswer> {
    if (signal?.aborted) return { decision: 'expired' };
    const taskId = rt.turn?.taskId ?? null;
    const a = await this.store.approvals.insert({ employeeId: rt.employee.id, sessionId: rt.record.id, taskId, kind: req.kind, toolName: req.toolName, title: clip(req.title, 300), detail: req.detail, canAlwaysAllow: req.canAlwaysAllow, status: 'pending' });
    const answer = await new Promise<ApprovalAnswer>((resolve) => {
      const settle = (x: ApprovalAnswer) => {
        if (!rt.approvals.delete(a.id)) return;
        resolve(x);
      };
      rt.approvals.set(a.id, { kind: req.kind, title: a.title, settle });
      signal?.addEventListener('abort', () => settle({ decision: 'expired' }), { once: true });
      this.bus.upsert('approvals', a);
      void this.bus.record({ type: 'approval.requested', approvalId: a.id, title: a.title }, this.ctxOf(rt.employee, rt.record, taskId));
      this.hooks.onApproval(a, rt.employee);
      void this.refresh(rt);
    });
    const saved = await this.store.approvals.update(a.id, { status: answer.decision, note: answer.note ?? (answer.answers ? Object.values(answer.answers).join('; ') : null), decidedAt: new Date().toISOString() });
    if (saved) this.bus.upsert('approvals', saved);
    this.hooks.onSettled(a);
    void this.bus.record({ type: 'approval.decided', approvalId: a.id, title: a.title, decision: answer.decision, ...(saved?.note ? { note: saved.note } : {}) }, this.ctxOf(rt.employee, rt.record, taskId));
    void this.refresh(rt);
    return answer;
  }

  /** For office tools that need the CEO, such as a handoff. */
  approveFor(employeeId: string, req: ApprovalRequest, signal?: AbortSignal): Promise<ApprovalAnswer> {
    return this.requestApproval(this.must(employeeId), req, signal);
  }

  async decide(approvalId: string, d: ApprovalDecision): Promise<Approval> {
    const a = await this.store.approvals.get(approvalId);
    if (!a) throw notFound('That request');
    const open = this.live.get(a.employeeId)?.approvals.get(approvalId);
    if (!open || a.status !== 'pending') throw conflict('This request is already closed.', 'The agent was answered, interrupted or disconnected in the meantime.');
    if (a.kind === 'question') {
      if (d.decision === 'approve') throw badRequest('This is a question. Send an answer.');
      const answers = d.answers ?? (d.note ? Object.fromEntries((a.detail.questions ?? [{ question: a.title }]).map((q) => [q.question, d.note!])) : undefined);
      if (d.decision === 'answer' && !answers) throw badRequest('Write an answer first.');
      open.settle(d.decision === 'answer' ? { decision: 'answered', ...(answers ? { answers } : {}) } : { decision: 'denied', ...(d.note ? { note: d.note } : {}) });
    } else {
      if (d.decision === 'answer') throw badRequest('Approve or deny this request.');
      if (d.always && !a.canAlwaysAllow) throw badRequest('This kind of request has to be approved each time.');
      open.settle({ decision: d.decision === 'approve' ? 'approved' : 'denied', ...(d.note ? { note: d.note } : {}), ...(d.always ? { always: true } : {}) });
    }
    return { ...a, status: d.decision === 'approve' ? 'approved' : d.decision === 'deny' ? 'denied' : 'answered', note: d.note ?? null };
  }

  /* ---------- what adapters report ---------- */

  private ctxOf(e: Employee, record: SessionRecord, taskId: string | null) {
    return { employeeId: e.id, sessionId: record.id, taskId };
  }

  private onEvent(rt: Runtime, e: ProviderEvent): void {
    const id = rt.employee.id;
    const ctx = this.ctxOf(rt.employee, rt.record, rt.turn?.taskId ?? null);
    const record = (b: EventBody | null) => {
      if (b) void this.bus.record(b, ctx).catch(() => undefined);
    };
    switch (e.type) {
      case 'ready':
        if (rt.record.providerSessionId !== e.providerSessionId) {
          rt.record = { ...rt.record, providerSessionId: e.providerSessionId };
          if (rt.employee.role === 'session') this.hooks.onTouched(rt.record);
          void this.store.sessions.update(rt.record.id, { providerSessionId: e.providerSessionId }).then((s) => s && this.bus.upsert('sessions', { ...s, state: rt.record.state }));
        }
        return;
      case 'turn-start':
        if (rt.turn) return;
        rt.turn = { startedAt: Date.now(), mode: rt.next?.mode ?? 'instruction', taskId: rt.next?.taskId ?? null, usage: noUsage(), cost: 0, costKnown: true, calls: 0, model: null, waiters: rt.next?.waiters ?? [] };
        rt.next = null;
        rt.detail = 'Thinking';
        void this.bus.record({ type: 'turn.started', mode: rt.turn.mode }, { ...ctx, taskId: rt.turn.taskId });
        this.hooks.onTurnStart({ employeeId: id, taskId: rt.turn.taskId });
        break;
      case 'prompt':
        record(rt.story.tell(e));
        return;
      case 'text-delta':
        rt.streaming = true;
        this.bus.delta({ kind: 'text', employeeId: id, id: e.id, text: e.text });
        if (rt.employee.status === 'generating') return;
        rt.detail = 'Writing a reply';
        break;
      case 'text':
        if (!e.subagent) {
          rt.streaming = false;
          this.bus.delta({ kind: 'end', employeeId: id, id: e.id });
        }
        record(rt.story.tell(e));
        rt.detail = oneLine(e.subagent ? `${e.subagent}: ${e.text}` : e.text, 200);
        break;
      case 'reasoning-delta':
        rt.streaming = false;
        this.bus.delta({ kind: 'reasoning', employeeId: id, id: e.id, text: e.text });
        if (rt.employee.status === 'thinking') return;
        break;
      case 'reasoning':
        this.bus.delta({ kind: 'end', employeeId: id, id: e.id });
        record(rt.story.tell(e));
        return;
      case 'tool-input-delta':
        this.writing(rt, e.callId, e.name, e.json);
        return;
      case 'tool-start': {
        rt.streaming = false;
        if (rt.writing.delete(e.callId)) this.bus.delta({ kind: 'end', employeeId: id, id: e.callId });
        const body = rt.story.tell(e) as Extract<EventBody, { type: 'tool.started' }>;
        rt.detail = body.summary;
        rt.employee.stats.toolCalls++;
        record(body);
        const helper = e.subagent && [...rt.helpers.values()].find((h) => h.name === e.subagent);
        if (helper) {
          helper.doing = body.summary;
          this.showHelpers(rt);
        }
        break;
      }
      case 'helper':
        if (e.running ? rt.helpers.has(e.id) : !rt.helpers.delete(e.id)) return;
        if (e.running) rt.helpers.set(e.id, { id: e.id, n: rt.called++, name: e.name, doing: '' });
        this.showHelpers(rt);
        return;
      case 'tool-output-delta':
        this.bus.delta({ kind: 'output', employeeId: id, id: e.callId, text: e.text });
        return;
      case 'tool-end': {
        const t = rt.story.open.get(e.callId);
        this.bus.delta({ kind: 'end', employeeId: id, id: e.callId });
        record(rt.story.tell(e));
        if (!e.ok && t && !t.subagent) rt.detail = `${t.name.replace(/^mcp__office__/, '')} did not succeed`;
        break;
      }
      case 'file':
        rt.employee.stats.filesChanged++;
        record(rt.story.tell(e));
        this.hooks.onFile({ employeeId: id, sessionId: rt.record.id, taskId: ctx.taskId, root: rt.record.cwd, path: e.path, op: e.op });
        return;
      case 'plan':
        record(rt.story.tell(e));
        if (rt.turn?.taskId) this.hooks.onPlan(rt.turn.taskId, e.steps);
        return;
      case 'usage':
        if (rt.turn) {
          rt.turn.usage = addUsage(rt.turn.usage, e.usage);
          rt.turn.cost += e.costUsd ?? 0;
          rt.turn.calls += e.calls ?? 1;
          rt.turn.model = e.model ?? rt.turn.model;
          if (e.costUsd === null) rt.turn.costKnown = false;
        }
        void this.addUsage(rt, e.usage, e.model, e.costUsd, ctx.taskId);
        return;
      case 'pause-effective':
        if (!rt.paused) return;
        rt.detail = 'Paused';
        record({ type: 'control', action: 'pause.effective' });
        break;
      case 'autonomy':
        void this.store.employees.update(id, { autonomy: e.autonomy });
        rt.employee = { ...rt.employee, autonomy: e.autonomy };
        record({ type: 'control', action: 'autonomy', detail: e.autonomy, autonomy: e.autonomy });
        this.bus.upsert('employees', rt.employee);
        return;
      case 'notice':
        record(rt.story.tell(e));
        return;
      case 'context':
        void this.known(rt.record, { context: { used: e.used, max: e.max } });
        return;
      case 'turn-end':
        this.endTurn(rt, { outcome: e.outcome, text: e.text, error: e.error ?? null });
        return;
      case 'closed':
        void this.lost(rt, e.error ?? 'The agent runtime stopped.', e.hint);
        return;
    }
    void this.refresh(rt);
  }

  private showHelpers(rt: Runtime): void {
    rt.employee = { ...rt.employee, helpers: [...rt.helpers.values()].map((h) => ({ ...h })) };
    this.bus.upsert('employees', rt.employee);
  }
  /** Subagents live in the program that started them. When it ends, they are gone too. */
  private dismissHelpers(rt: Runtime): void {
    rt.helpers.clear();
    rt.employee = { ...rt.employee, helpers: [] };
  }

  /** Shows code and commands while the model is still typing them. */
  private writing(rt: Runtime, callId: string, name: string, json: string): void {
    const employeeId = rt.employee.id;
    let w = rt.writing.get(callId);
    if (!w) {
      const state = { path: null as string | null, shown: false } as { json: JsonFieldStream; path: string | null; shown: boolean };
      state.json = new JsonFieldStream((field, text) => {
        if (field === 'file_path' || field === 'path' || field === 'notebook_path') state.path = (state.path ?? '') + text;
        else if (['content', 'new_string', 'new_text', 'new_source'].includes(field)) {
          this.bus.delta({ kind: 'code', employeeId, id: callId, path: state.path, text });
          if (!state.shown) {
            state.shown = true;
            rt.detail = summarizeTool(name, { file_path: state.path ?? '' }, rt.record.cwd);
            void this.refresh(rt);
          }
        } else if (field === 'command') this.bus.delta({ kind: 'command', employeeId, id: callId, text });
      });
      w = state;
      rt.writing.set(callId, w);
    }
    if (json) w.json.push(json);
  }

  private endTurn(rt: Runtime, r: { outcome: TurnResult['outcome']; text: string; error: string | null }): void {
    const t = rt.turn;
    if (!t) return;
    rt.turn = null;
    rt.streaming = false;
    rt.story.open.clear();
    rt.writing.clear();
    if (rt.borrowedEffort) {
      rt.borrowedEffort = false;
      void rt.session.setEffort?.(rt.employee.effort).catch((err) => this.log.warn({ err: errorMessage(err) }, 'could not set the effort back'));
    }
    rt.lastOutcome = r.outcome;
    rt.lastTurnAt = Date.now();
    const durationMs = Date.now() - t.startedAt;
    rt.detail = r.outcome === 'success' ? oneLine(r.text, 200) || 'Done' : r.outcome === 'interrupted' ? 'Interrupted, waiting for you' : (r.error ?? 'Stopped');
    const s = rt.employee.stats;
    s.turns++;
    s.busyMs += durationMs;
    void this.bus.record({ type: 'turn.ended', outcome: r.outcome, ...(r.error ? { error: r.error } : {}), usage: t.usage, costUsd: t.costKnown ? t.cost : null, durationMs, ...(t.calls ? { model: t.model, modelCalls: t.calls } : {}) }, this.ctxOf(rt.employee, rt.record, t.taskId));
    void this.store.sessions.update(rt.record.id, { lastActiveAt: new Date().toISOString() });
    const result: TurnResult = { ...r, usage: t.usage, costUsd: t.cost, durationMs };
    for (const w of t.waiters) w(result);
    // When the server stops, the task stays marked as running, so the next start knows it was cut off.
    if (!this.closed || r.outcome === 'success') this.hooks.onTurnEnd({ ...result, employeeId: rt.employee.id, taskId: t.taskId, mode: t.mode, startedAt: t.startedAt });
    void this.refresh(rt);
  }

  private async lost(rt: Runtime, message: string, hint?: string): Promise<void> {
    if (rt.closing || this.live.get(rt.employee.id) !== rt) return;
    this.dismissHelpers(rt);
    this.live.delete(rt.employee.id);
    for (const a of [...rt.approvals.values()]) a.settle({ decision: 'expired' });
    if (rt.turn) this.endTurn(rt, { outcome: 'error', text: '', error: message });
    this.dropNext(rt, message);
    const saved = await this.store.sessions.update(rt.record.id, { state: 'disconnected', error: message });
    if (saved) this.bus.upsert('sessions', saved);
    void this.bus.record({ type: 'session.failed', message, ...(hint ? { hint } : {}) }, this.ctxOf(rt.employee, rt.record, null));
    await this.saveStatus(rt.employee, 'error', hint ? `${message} ${hint}` : message, null, null);
  }

  private async addUsage(rt: Runtime, u: Usage, model: string | null, costUsd: number | null, taskId: string | null): Promise<void> {
    const s = rt.employee.stats;
    s.inputTokens += u.inputTokens + u.cacheReadTokens + u.cacheWriteTokens;
    s.outputTokens += u.outputTokens;
    s.costUsd += costUsd ?? 0;
    if (costUsd === null) s.costIncomplete = true;
    rt.record = { ...rt.record, usage: addUsage(rt.record.usage, u), costUsd: rt.record.costUsd + (costUsd ?? 0) };
    await Promise.all([
      this.store.db.query(
        `INSERT INTO usage_log (employee_id, session_id, task_id, provider, model, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, cost_usd) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
        [rt.employee.id, rt.record.id, taskId, rt.record.provider, model, u.inputTokens, u.outputTokens, u.cacheReadTokens, u.cacheWriteTokens, costUsd],
      ),
      this.store.sessions.update(rt.record.id, { usage: rt.record.usage, costUsd: rt.record.costUsd }).then((r) => r && this.bus.upsert('sessions', { ...r, state: rt.record.state })),
    ]).catch((err) => this.log.error({ err: errorMessage(err) }, 'could not store usage'));
  }

  /* ---------- status ---------- */

  private async refresh(rt: Runtime): Promise<void> {
    if (this.live.get(rt.employee.id) !== rt) return;
    const kinds = [...rt.approvals.values()].map((a) => a.kind);
    const status = deriveStatus({
      hasSession: true,
      turnActive: !!rt.turn,
      streamingText: rt.streaming,
      openTools: [...rt.story.open.values()].map((o) => o.category),
      pendingApproval: kinds.some((k) => k !== 'question'),
      pendingQuestion: kinds.includes('question'),
      paused: rt.paused,
      inMeeting: rt.meetingId !== null,
      blocked: rt.blocked !== null,
      lastOutcome: rt.lastOutcome,
      sinceLastTurn: rt.lastTurnAt === null ? null : Date.now() - rt.lastTurnAt,
    });
    const tool = [...rt.story.open.values()].at(-1)?.name.replace(/^mcp__office__/, '') ?? null;
    // While something waits for you, that is what counts, whatever subagents do in the meantime.
    const asks = status === 'waiting_approval' || status === 'waiting_input' ? [...rt.approvals.values()][0]?.title : undefined;
    const detail = clip(status === 'blocked' ? (rt.blocked ?? '') : (asks ?? rt.detail), 400);
    const state: SessionRecord['state'] = rt.paused ? 'paused' : rt.turn ? 'running' : 'ready';
    if (rt.record.state !== state) {
      rt.record = { ...rt.record, state };
      this.bus.upsert('sessions', rt.record);
      void this.store.sessions.update(rt.record.id, { state });
    }
    await this.saveStatus(rt.employee, status, detail, tool, rt.turn ? rt.turn.taskId : rt.employee.currentTaskId, (e) => (rt.employee = e));
  }

  private async saveStatus(e: Employee, status: EmployeeStatus, detail: string, tool: string | null, taskId: string | null, keep?: (e: Employee) => void): Promise<void> {
    if (e.status === status && e.statusDetail === detail && e.currentTool === tool && e.currentTaskId === taskId) return;
    const statusSince = e.status === status ? e.statusSince : new Date().toISOString();
    const next: Employee = { ...e, status, statusDetail: detail, statusSince, currentTool: tool, currentTaskId: taskId };
    keep?.(next);
    // Sent at once, the database follows. The table keeps writes to one row in order.
    this.bus.upsert('employees', next);
    // A changed detail line alone is not worth a write. Snapshots read live employees from memory.
    if (keep && e.status === status && e.currentTaskId === taskId) return;
    await this.store.employees.update(e.id, { status, statusDetail: detail, statusSince, currentTool: tool, currentTaskId: taskId, stats: next.stats }).catch((err) => this.log.error({ err: errorMessage(err) }, 'could not store status'));
  }

  /** Keeps the finished task on the employee until the next one starts. */
  async setCurrentTask(employeeId: string, taskId: string | null): Promise<void> {
    const rt = this.live.get(employeeId);
    if (rt) {
      rt.employee = { ...rt.employee, currentTaskId: taskId };
      this.bus.upsert('employees', rt.employee);
    }
    const saved = await this.store.employees.update(employeeId, { currentTaskId: taskId });
    if (!rt && saved) await this.showIfHere(saved);
  }
  /** Someone without an open session may have left a moment ago. Then they must not appear again. */
  private async showIfHere(e: Employee): Promise<void> {
    if ((await this.store.db.query('SELECT 1 FROM employees WHERE id = $1 AND archived_at IS NULL', [e.id])).length) this.bus.upsert('employees', e);
  }

  async countTask(employeeId: string, ok: boolean): Promise<void> {
    const rt = this.live.get(employeeId);
    const e = rt?.employee ?? (await this.store.employees.get(employeeId));
    if (!e) return;
    if (ok) e.stats.tasksDone++;
    else e.stats.tasksFailed++;
    await this.store.employees.update(employeeId, { stats: e.stats });
    if (rt) this.bus.upsert('employees', { ...rt.employee });
    else await this.showIfHere(e);
  }

  /** "Completed" turns into "Idle" after a while. Called by the scheduler. */
  async tick(): Promise<void> {
    await Promise.all([...this.live.values()].filter((r) => !r.turn).map((r) => this.refresh(r)));
  }
}
