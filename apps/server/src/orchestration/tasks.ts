import { EMPTY_USAGE, type Artifact, type CompanySettings, type Employee, type PlanStep, type Project, type Task, type TaskCreate, type TaskPatch } from '@agentverse/shared';
import type { Store } from '../db/store.ts';
import type { Live } from '../events/live.ts';
import type { Log } from '../lib/log.ts';
import { KeyedLock } from '../lib/async.ts';
import { AppError, badRequest, conflict, errorMessage, notFound } from '../lib/errors.ts';
import { addUsage } from '../providers/loop/session.ts';
import type { SessionManager, TurnEnd } from '../sessions/manager.ts';
import type { Attachments } from './attachments.ts';
import type { Notifications } from './notifications.ts';

const OPEN: ReadonlySet<Task['status']> = new Set(['backlog', 'queued', 'running', 'review', 'blocked']);
export const INTERRUPTED = 'You interrupted this task.';

/**
 * The task board. Work waits here until its employee is free and everything it
 * depends on is done; then it is sent to the employee's real session.
 */
export class TaskBoard {
  private readonly locks = new KeyedLock();
  private readonly watchers = new Map<string, ((t: Task) => void)[]>();
  /** Tasks whose outcome was decided while their turn was still running. */
  private readonly reported = new Set<string>();
  private readonly store: Store;
  private readonly bus: Live;
  private readonly sessions: SessionManager;
  private readonly notify: Notifications;
  private readonly settings: () => CompanySettings;
  private readonly attachments: Attachments;
  private readonly log: Log;
  private overBudget = false;
  constructor(deps: { store: Store; bus: Live; sessions: SessionManager; notify: Notifications; settings: () => CompanySettings; attachments: Attachments; log: Log }) {
    this.store = deps.store;
    this.bus = deps.bus;
    this.sessions = deps.sessions;
    this.notify = deps.notify;
    this.settings = deps.settings;
    this.attachments = deps.attachments;
    this.log = deps.log;
  }

  private ctx(t: Task) {
    return { employeeId: t.employeeId, sessionId: t.sessionId, taskId: t.id };
  }
  private async save(id: string, patch: Partial<Task>): Promise<Task> {
    const t = await this.store.tasks.update(id, patch);
    if (!t) throw notFound('That task');
    this.bus.upsert('tasks', t);
    return t;
  }

  async create(input: TaskCreate, by: Employee | null = null): Promise<Task> {
    const employeeId = input.employeeId ?? null;
    if (employeeId) await this.person(employeeId);
    const dependsOn = input.dependsOn ?? [];
    for (const d of dependsOn) if (!(await this.store.tasks.get(d))) throw badRequest('A task this one waits for no longer exists.');
    const t = await this.store.tasks.insert({
      title: input.title, details: input.details ?? '', projectId: input.projectId ?? null, employeeId, priority: input.priority ?? 1, dependsOn,
      requiresReview: input.requiresReview ?? false, effort: input.effort ?? null, attachments: await this.attachments.find(input.attachments ?? []), status: employeeId ? 'queued' : 'backlog', createdByEmployeeId: by?.id ?? null, usage: EMPTY_USAGE, costUsd: 0,
    });
    this.bus.upsert('tasks', t);
    void this.bus.record({ type: 'task.created', title: t.title, toEmployeeId: employeeId, byEmployeeId: by?.id ?? null }, this.ctx(t));
    if (employeeId) {
      if (input.interrupt) await this.prioritise(t.id);
      else this.pump(employeeId);
    }
    return t;
  }

  private async person(id: string): Promise<Employee> {
    const [e] = await this.store.employees.where('WHERE id = $1 AND archived_at IS NULL', [id]);
    if (!e) throw notFound('That employee');
    return e;
  }

  async edit(id: string, p: TaskPatch): Promise<Task> {
    const t = await this.store.tasks.get(id);
    if (!t) throw notFound('That task');
    if (p.employeeId !== undefined && p.employeeId !== t.employeeId && t.status === 'running') throw conflict('This task is being worked on.', 'Stop it first, then give it to someone else.');
    if (p.dependsOn && (p.dependsOn.includes(id) || (await this.reaches(p.dependsOn, id)))) throw badRequest('These tasks would wait for each other forever.');
    const assigned = p.employeeId !== undefined ? p.employeeId : t.employeeId;
    if (p.employeeId) await this.person(p.employeeId);
    const status = t.status === 'backlog' && assigned ? 'queued' : t.status === 'queued' && !assigned ? 'backlog' : t.status;
    const { attachments, ...rest } = p;
    const saved = await this.save(id, { ...rest, ...(attachments ? { attachments: await this.attachments.find(attachments) } : {}), status } as Partial<Task>);
    if (saved.employeeId) this.pump(saved.employeeId);
    return saved;
  }

  private async reaches(from: string[], target: string): Promise<boolean> {
    const seen = new Set<string>();
    const stack = [...from];
    while (stack.length) {
      const id = stack.pop()!;
      if (id === target) return true;
      if (seen.has(id)) continue;
      seen.add(id);
      stack.push(...((await this.store.tasks.get(id))?.dependsOn ?? []));
    }
    return false;
  }

  /* ---------- starting work ---------- */

  /** Gives the employee their next task if they are free. Safe to call at any time. */
  pump(employeeId: string): void {
    void this.locks.run(employeeId, () => this.next(employeeId)).catch((e) => this.log.error({ err: errorMessage(e), employeeId }, 'dispatch failed'));
  }

  private free(id: string): boolean {
    return !this.sessions.isBusy(id) && !this.sessions.isPaused(id) && !this.sessions.meetingOf(id) && !this.sessions.isObserved(id);
  }

  private async next(employeeId: string): Promise<void> {
    if (!this.free(employeeId)) return;
    const queue = await this.store.tasks.where(`WHERE employee_id = $1 AND status = 'queued' ORDER BY priority DESC, created_at`, [employeeId]);
    for (const t of queue) {
      const deps = await Promise.all(t.dependsOn.map((d) => this.store.tasks.get(d)));
      const dead = deps.find((d) => !d || d.status === 'failed' || d.status === 'cancelled');
      if (dead !== undefined) {
        const why = dead ? `"${dead.title}" ${dead.status === 'failed' ? 'failed' : 'was cancelled'}, and this task waits for it.` : 'A task this one waits for was removed.';
        await this.block(t, why);
        continue;
      }
      if (deps.some((d) => d!.status !== 'done')) continue;
      if (this.overBudget) return;
      await this.begin(t, deps as Task[]);
      return;
    }
  }

  setOverBudget(over: boolean): void {
    this.overBudget = over;
  }

  private async begin(t: Task, deps: Task[]): Promise<void> {
    const e = await this.person(t.employeeId!);
    const project = t.projectId ? await this.store.projects.get(t.projectId) : null;
    const text = await this.brief(t, project, deps);
    const from = t.createdByEmployeeId ? await this.store.employees.get(t.createdByEmployeeId) : null;
    await this.save(t.id, { status: 'running', startedAt: t.startedAt ?? new Date().toISOString(), finishedAt: null, error: null, blocker: null });
    await this.sessions.setCurrentTask(e.id, t.id);
    try {
      // Whoever stands for a session stays in it. Everybody else has a session per project folder.
      const cwd = project && e.role === 'staff' ? await this.sessions.workspaceFor(e, project.id) : undefined;
      await this.sessions.deliver(e.id, { text, mode: from ? 'handoff' : 'task', from: from ? { kind: 'employee', id: from.id, name: from.name } : { kind: 'ceo', name: 'You' }, taskId: t.id, effort: t.effort, attachments: t.attachments.map((a) => a.id) }, cwd);
      void this.bus.record({ type: 'task.started', title: t.title }, this.ctx(t));
    } catch (err) {
      await this.finish(t.id, 'failed', { error: errorMessage(err) });
    }
  }

  private async brief(t: Task, project: Project | null, deps: Task[]): Promise<string> {
    const parts = [`New task: ${t.title}`];
    if (t.details) parts.push(t.details);
    if (project) parts.push(`Project: ${project.name}${project.description ? `. ${project.description}` : ''}`);
    if (t.steps.length) parts.push(`You worked on this before. Your plan then:\n${t.steps.map((s) => `- [${s.status === 'done' ? 'x' : ' '}] ${s.title}`).join('\n')}`);
    for (const d of deps) {
      const who = d.employeeId ? (await this.store.employees.get(d.employeeId))?.name : null;
      const files = await this.store.artifacts.where('WHERE task_id = $1 AND submitted ORDER BY updated_at DESC LIMIT 10', [d.id]);
      const shared = await this.shareInto(t, files);
      parts.push(`Finished before this${who ? ` by ${who}` : ''}: "${d.title}"\n${d.result ?? 'No summary was given.'}${shared.length ? `\nFiles: ${shared.join(', ')}` : ''}`);
    }
    parts.push(t.requiresReview ? 'The CEO will review the result before it counts as done.' : 'When you are finished, reply with a short summary of the result.');
    return parts.join('\n\n');
  }

  /** Lets the next person in line use what the previous one handed in. */
  shareInto: (t: Task, files: Artifact[]) => Promise<string[]> = async () => [];

  private async block(t: Task, blocker: string): Promise<void> {
    const saved = await this.save(t.id, { status: 'blocked', blocker });
    void this.bus.record({ type: 'task.finished', title: t.title, status: 'blocked', note: blocker, durationMs: null }, this.ctx(saved));
    await this.notify.add('blocked', `"${t.title}" is blocked`, blocker, { employeeId: t.employeeId, taskId: t.id });
    this.wake(saved);
  }

  /* ---------- while and after work ---------- */

  async plan(taskId: string, steps: PlanStep[]): Promise<void> {
    await this.save(taskId, { steps }).catch(() => undefined);
  }

  /** The agent says it cannot continue. Its turn will end soon after. */
  async blocker(employeeId: string, reason: string, needs: string): Promise<void> {
    const taskId = this.sessions.currentTask(employeeId);
    const text = needs ? `${reason} Needs: ${needs}` : reason;
    const t = taskId ? await this.store.tasks.get(taskId) : null;
    await this.bus.record({ type: 'blocker.reported', reason, needs }, { employeeId, taskId });
    if (t) {
      this.reported.add(t.id);
      await this.block(t, text);
    } else {
      const e = await this.store.employees.get(employeeId);
      await this.notify.add('blocked', `${e?.name ?? 'An employee'} is blocked`, text, { employeeId });
    }
  }

  async turnEnded(e: TurnEnd): Promise<void> {
    if (!e.taskId) {
      if (e.outcome === 'error') await this.notify.add('error', `${(await this.store.employees.get(e.employeeId))?.name ?? 'An employee'} ran into an error`, e.error ?? '', { employeeId: e.employeeId });
      this.pump(e.employeeId);
      return;
    }
    const t = await this.store.tasks.get(e.taskId);
    if (t) {
      await this.save(t.id, { usage: addUsage(t.usage, e.usage), costUsd: t.costUsd + e.costUsd });
      if (this.reported.delete(t.id)) {
        if (e.text) await this.save(t.id, { result: e.text });
      } else if (t.status === 'cancelled') {
        /* its end was already decided */
      } else if (e.outcome === 'success') await this.finish(t.id, t.requiresReview ? 'review' : 'done', { result: e.text });
      else if (e.outcome === 'interrupted') {
        if (t.status === 'running') {
          const saved = await this.save(t.id, { status: 'blocked', blocker: INTERRUPTED });
          void this.bus.record({ type: 'task.finished', title: t.title, status: 'blocked', note: INTERRUPTED, durationMs: null }, this.ctx(saved));
          this.wake(saved);
        }
      } else if (e.outcome === 'limit') await this.block(t, e.error ?? 'Stopped at a limit.');
      else await this.finish(t.id, 'failed', { error: e.error ?? 'Unknown error' });
    }
    this.pump(e.employeeId);
  }

  private async finish(id: string, status: 'done' | 'review' | 'failed' | 'cancelled', extra: { result?: string; error?: string }): Promise<Task> {
    const now = new Date().toISOString();
    const before = await this.store.tasks.get(id);
    if (!before) throw notFound('That task');
    const steps = status === 'done' || status === 'review' ? before.steps : before.steps.map((s) => (s.status === 'active' ? { ...s, status: 'pending' as const } : s));
    // Counted first: whoever sees the finished task also sees the right number.
    if (before.employeeId && (status === 'done' || status === 'failed')) await this.sessions.countTask(before.employeeId, status === 'done');
    const t = await this.save(id, { status, steps, finishedAt: status === 'review' ? null : now, blocker: null, ...extra });
    const durationMs = t.startedAt ? Date.parse(now) - Date.parse(t.startedAt) : null;
    void this.bus.record({ type: 'task.finished', title: t.title, status, ...(extra.error ? { note: extra.error } : {}), durationMs }, this.ctx(t));
    const name = t.employeeId ? ((await this.store.employees.get(t.employeeId))?.name ?? 'An employee') : 'An employee';
    const ref = { employeeId: t.employeeId, taskId: t.id };
    if (status === 'done') await this.notify.add('task_done', `${name} finished "${t.title}"`, t.result ?? '', ref);
    else if (status === 'review') await this.notify.add('review', `"${t.title}" is ready for your review`, t.result ?? '', ref);
    else if (status === 'failed') await this.notify.add('error', `${name} could not finish "${t.title}"`, t.error ?? '', ref);
    if (status !== 'review') {
      await this.release(t);
      if (status === 'done') await this.milestones(t, name);
    }
    this.wake(t);
    return t;
  }

  /** Starts or blocks everything that was waiting for this task. */
  private async release(t: Task): Promise<void> {
    const waiting = await this.store.tasks.where(`WHERE status = 'queued' AND depends_on @> $1::jsonb`, [JSON.stringify([t.id])]);
    for (const id of new Set(waiting.map((w) => w.employeeId).filter((x): x is string => !!x))) this.pump(id);
  }

  private async milestones(t: Task, name: string): Promise<void> {
    if (t.projectId) {
      const [c] = await this.store.db.query<{ open: number; done: number }>(`SELECT count(*) FILTER (WHERE status NOT IN ('done','cancelled'))::int AS open, count(*) FILTER (WHERE status = 'done')::int AS done FROM tasks WHERE project_id = $1`, [t.projectId]);
      if (c && c.open === 0 && c.done > 1) {
        const p = await this.store.projects.get(t.projectId);
        await this.notify.add('milestone', `Every task in "${p?.name ?? 'the project'}" is done`, `${c.done} tasks finished.`, { taskId: t.id });
      }
    }
    if (t.employeeId) {
      const [c] = await this.store.db.query<{ n: number }>(`SELECT count(*)::int AS n FROM tasks WHERE employee_id = $1 AND status = 'done'`, [t.employeeId]);
      if (c && [10, 50, 100, 250, 500].includes(c.n)) await this.notify.add('milestone', `${name} finished task number ${c.n}`, '', { employeeId: t.employeeId });
    }
  }

  /* ---------- decisions by the CEO ---------- */

  /** The task a follow-up message to this employee belongs to, if any. */
  async openTaskOf(employeeId: string): Promise<Task | null> {
    if (this.sessions.isBusy(employeeId)) return null;
    const e = await this.store.employees.get(employeeId);
    const t = e?.currentTaskId ? await this.store.tasks.get(e.currentTaskId) : null;
    return t && t.employeeId === employeeId && (t.status === 'blocked' || t.status === 'review') ? t : null;
  }
  async reopen(t: Task): Promise<void> {
    const saved = await this.save(t.id, { status: 'running', blocker: null, error: null, finishedAt: null });
    void this.bus.record({ type: 'task.started', title: t.title }, this.ctx(saved));
  }

  async cancel(id: string): Promise<Task> {
    const t = await this.store.tasks.get(id);
    if (!t) throw notFound('That task');
    if (!OPEN.has(t.status)) throw conflict('This task is already closed.');
    const running = t.status === 'running' && t.employeeId && this.sessions.currentTask(t.employeeId) === id;
    if (running) {
      // Marked first, so the end of the turn is not mistaken for a result.
      await this.save(id, { status: 'cancelled' });
      try {
        await this.sessions.interrupt(t.employeeId!);
      } catch (e) {
        await this.save(id, { status: 'running' });
        throw e;
      }
    }
    return this.finish(id, 'cancelled', {});
  }

  /** Runs a blocked, failed, cancelled or finished task again. */
  async retry(id: string): Promise<Task> {
    const t = await this.store.tasks.get(id);
    if (!t) throw notFound('That task');
    if (t.status === 'running') throw conflict('This task is already running.');
    if (!t.employeeId) throw badRequest('Give the task to someone first.');
    const saved = await this.save(id, { status: 'queued', error: null, blocker: null, finishedAt: null });
    this.pump(t.employeeId);
    return saved;
  }

  /** Puts a task first and interrupts whatever its employee is doing for it. */
  async prioritise(id: string): Promise<Task> {
    const t = await this.store.tasks.get(id);
    if (!t) throw notFound('That task');
    if (!t.employeeId) throw badRequest('Give the task to someone first.');
    if (t.status === 'running') throw conflict('This task is already running.');
    const saved = await this.save(id, { priority: 3, status: 'queued', blocker: null, error: null });
    const current = this.sessions.currentTask(t.employeeId);
    if (this.sessions.isBusy(t.employeeId)) {
      await this.locks.run(t.employeeId, async () => {
        // The interrupted task goes back in the queue, so its turn's end must not decide anything.
        if (current) this.reported.add(current);
        try {
          await this.sessions.interrupt(t.employeeId!);
        } catch (e) {
          if (current) this.reported.delete(current);
          throw e;
        }
        if (current) await this.save(current, { status: 'queued', blocker: null });
      });
    }
    this.pump(t.employeeId);
    return saved;
  }

  async approve(id: string): Promise<Task> {
    const t = await this.store.tasks.get(id);
    if (!t) throw notFound('That task');
    if (t.status !== 'review') throw conflict('This task is not waiting for a review.');
    return this.finish(id, 'done', {});
  }

  async requestChanges(id: string, note: string): Promise<Task> {
    const t = await this.store.tasks.get(id);
    if (!t) throw notFound('That task');
    if (!note.trim()) throw badRequest('Say what should change.');
    if (!t.employeeId) throw badRequest('Give the task to someone first.');
    if (!['review', 'done', 'blocked'].includes(t.status)) throw conflict('Only finished work can be sent back.');
    if (this.sessions.isBusy(t.employeeId)) throw conflict('They are working on something else right now.', 'Wait until they are free, or interrupt them first.');
    await this.reopen(t);
    await this.sessions.setCurrentTask(t.employeeId, t.id);
    try {
      await this.sessions.deliver(t.employeeId, { text: `The CEO reviewed "${t.title}" and asks for changes:\n${note}`, mode: 'feedback', from: { kind: 'ceo', name: 'You' }, taskId: t.id });
    } catch (e) {
      await this.save(t.id, { status: t.status, blocker: t.blocker });
      throw e;
    }
    return (await this.store.tasks.get(id))!;
  }

  async remove(id: string): Promise<void> {
    const t = await this.store.tasks.get(id);
    if (!t) return;
    if (t.status === 'running') throw conflict('This task is being worked on.', 'Cancel it first.');
    await this.store.tasks.remove(id);
    this.bus.remove('tasks', id);
    // Whatever waited for it would otherwise wait forever.
    await this.release(t);
  }

  /* ---------- waiting for a task, used by handoffs ---------- */

  private wake(t: Task): void {
    if (OPEN.has(t.status) && t.status !== 'blocked') return;
    for (const w of this.watchers.get(t.id) ?? []) w(t);
    this.watchers.delete(t.id);
  }
  waitFor(id: string, signal?: AbortSignal): Promise<Task> {
    return new Promise((resolve, reject) => {
      const stop = () => {
        const left = (this.watchers.get(id) ?? []).filter((w) => w !== done);
        if (left.length) this.watchers.set(id, left);
        else this.watchers.delete(id);
        reject(new AppError(499, 'Stopped waiting.'));
      };
      const done = (t: Task) => {
        signal?.removeEventListener('abort', stop);
        resolve(t);
      };
      if (signal?.aborted) return stop();
      this.watchers.set(id, [...(this.watchers.get(id) ?? []), done]);
      signal?.addEventListener('abort', stop, { once: true });
      // It may have ended before anybody waited, for example when the message could not be delivered.
      void this.store.tasks.get(id).then((t) => t && this.wake(t), reject);
    });
  }

  /** After a restart: tasks that were running when the server went away. */
  async recover(ids: string[]): Promise<void> {
    for (const id of ids) {
      const t = await this.store.tasks.get(id);
      if (!t) continue;
      if (this.settings().resumeAfterRestart && t.employeeId) {
        await this.save(id, { status: 'queued' });
        continue;
      }
      await this.block(t, 'The server restarted while this was running. Continue it when you are ready.');
    }
    const waiting = await this.store.db.query<{ employee_id: string }>(`SELECT DISTINCT employee_id FROM tasks WHERE status = 'queued' AND employee_id IS NOT NULL`);
    if (this.settings().resumeAfterRestart) for (const w of waiting) this.pump(w.employee_id);
  }
}
