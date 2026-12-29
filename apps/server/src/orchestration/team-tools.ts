import { z } from 'zod';
import { STATUS_LABEL, baseName, headline, oneLine, type CompanySettings, type Employee, type Project, type Task } from '@agentverse/shared';
import type { Store } from '../db/store.ts';
import type { Live } from '../events/live.ts';
import { errorMessage } from '../lib/errors.ts';
import { samePath } from '../lib/files.ts';
import type { ProviderRegistry } from '../providers/registry.ts';
import type { OfficeTool } from '../providers/types.ts';
import type { SessionManager } from '../sessions/manager.ts';
import type { Artifacts } from './artifacts.ts';
import type { Library } from './library.ts';
import type { Meetings } from './meetings.ts';
import type { People } from './people.ts';
import type { TaskBoard } from './tasks.ts';

export interface TeamDeps {
  store: Store;
  bus: Live;
  sessions: SessionManager;
  people: People;
  tasks: TaskBoard;
  artifacts: Artifacts;
  library: Library;
  registry: ProviderRegistry;
  meetings: () => Meetings;
  settings: () => CompanySettings;
}

function define<S extends z.ZodObject>(name: string, description: string, schema: S, run: (a: z.output<S>, signal?: AbortSignal) => Promise<string | { ok: false; text: string }>): OfficeTool {
  return {
    name,
    description,
    schema,
    run: async (args, signal) => {
      try {
        const r = await run(schema.parse(args), signal);
        return typeof r === 'string' ? { ok: true, text: r } : r;
      } catch (e) {
        return { ok: false, text: errorMessage(e) };
      }
    },
  };
}

/** Who is waiting for whom, so two agents never wait for each other. */
const waitsFor = new Map<string, string>();
function wouldLoop(from: string, to: string): boolean {
  for (let at: string | undefined = to, i = 0; at && i < 100; at = waitsFor.get(at), i++) if (at === from) return true;
  return false;
}

const ago = (iso: string): string => {
  const min = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60_000));
  return min < 60 ? `${min} minutes ago` : min < 2880 ? `${Math.round(min / 60)} hours ago` : `${Math.round(min / 1440)} days ago`;
};

/**
 * The tools that let agents work with each other. Every one of them goes through
 * the orchestrator, so the office only ever shows collaboration that took place.
 */
export function teamTools({ id: employeeId, role }: Pick<Employee, 'id' | 'role'>, d: TeamDeps): OfficeTool[] {
  const me = () => d.people.employee(employeeId);
  /** Leads talk with the CEO all the time, who says whom to call. Everybody else asks first, if you want that. */
  const mayHandOver = async (title: string, reason: string, signal: AbortSignal | undefined, toEmployeeId?: string, always = false): Promise<string | null> => {
    if (d.settings().handoffPolicy === 'auto' || (role === 'lead' && !always)) return null;
    const r = await d.sessions.approveFor(employeeId, { kind: 'handoff', toolName: 'delegate_task', title, detail: { reason, ...(toEmployeeId ? { toEmployeeId } : {}) }, canAlwaysAllow: false }, signal);
    return r.decision === 'approved' ? null : `The CEO did not allow this.${r.note ? ` They said: ${r.note}` : ''}`;
  };
  const colleague = async (name: string): Promise<Employee> => {
    const c = await d.people.byName(name);
    if (!c) throw new Error(`Nobody here is called ${name}. Use list_colleagues to see who is.`);
    if (c.id === employeeId) throw new Error('That is you.');
    return c;
  };
  const cwd = async () => {
    const e = await me();
    const s = e.sessionId ? await d.store.sessions.get(e.sessionId) : null;
    return s?.cwd ?? d.sessions.workspaceFor(e);
  };

  const tools = [
    define('list_colleagues', 'See who works here, what they do and whether they are busy. Some stand for a session of the CEO in one of their folders.', z.object({}), async () => {
      const [all, departments, projects] = await Promise.all([d.people.employees(), d.store.departments.where(''), d.store.projects.where('')]);
      const others = all.filter((e) => e.id !== employeeId);
      if (!others.length) return 'You are the only one here.';
      const place = (e: Employee) => {
        const p = projects.find((x) => x.id === e.projectId);
        return p ? ` in ${p.name} (${p.workspacePath})` : '';
      };
      return others.map((e) =>
        e.role === 'session' ? `${e.name}: stands for the session "${e.title}"${place(e)}. ${e.status === 'offline' ? 'Resting, and can go on at any time' : STATUS_LABEL[e.status]}.`
        : e.role === 'lead' ? `${e.name}: lead for ${d.registry.get(e.provider).label}, at the front desk. ${STATUS_LABEL[e.status]}.`
        : `${e.name}: ${e.title}${e.departmentId ? `, ${departments.find((x) => x.id === e.departmentId)?.name}` : ''}${place(e)}. ${STATUS_LABEL[e.status]}.${e.responsibilities ? ` ${oneLine(e.responsibilities, 200)}` : ''}`,
      ).join('\n');
    }),

    define('ask_colleague', 'Ask a colleague a question. They answer from their own work and context, without stopping what they do.', z.object({ colleague: z.string(), question: z.string().min(1) }), async (a, signal) => {
      const [from, to] = [await me(), await colleague(a.colleague)];
      if (!d.sessions.isBusy(to.id) && wouldLoop(from.id, to.id)) return { ok: false, text: `${to.name} is waiting for you right now.` };
      const ctx = { employeeId: from.id, sessionId: from.sessionId, taskId: d.sessions.currentTask(from.id) };
      const answer = await d.sessions.ask(to.id, `${from.name} (${from.title}) asks you: ${a.question}`, { kind: 'employee', id: from.id, name: from.name }, signal ? { signal } : {});
      await d.bus.record({ type: 'colleague.asked', toEmployeeId: to.id, toName: to.name, question: a.question, answer }, ctx);
      return `${to.name} answers:\n${answer}`;
    }),

    define(
      'delegate_task',
      'Hand a piece of work to a colleague whose job it is. With wait set to true you get their result back before you continue.',
      z.object({ colleague: z.string(), title: z.string().min(1).max(200), instructions: z.string().default(''), wait: z.boolean().default(false) }),
      async (a, signal) => {
        const [from, to] = [await me(), await colleague(a.colleague)];
        if (a.wait && wouldLoop(from.id, to.id)) return { ok: false, text: `${to.name} is already waiting for you, so you cannot wait for them. Delegate without waiting instead.` };
        const no = await mayHandOver(`Hand "${a.title}" to ${to.name}`, a.instructions, signal, to.id);
        if (no) return { ok: false, text: no };
        const mine = d.sessions.currentTask(from.id);
        const parent = mine ? await d.store.tasks.get(mine) : null;
        const t = await d.tasks.create({ title: a.title, details: a.instructions, employeeId: to.id, projectId: parent?.projectId ?? from.projectId ?? null, priority: parent?.priority ?? 1 }, from);
        await d.bus.record({ type: 'handoff', toEmployeeId: to.id, toName: to.name, title: a.title }, { employeeId: from.id, sessionId: from.sessionId, taskId: mine });
        if (d.sessions.isObserved(to.id)) return `${to.name} has the task, but their session is open in another program right now. They start when it is closed there.`;
        if (!a.wait) return `${to.name} has the task and will do it when they are free.`;
        waitsFor.set(from.id, to.id);
        try {
          const done = await d.tasks.waitFor(t.id, signal);
          return done.status === 'done' ? `${to.name} finished "${done.title}":\n${done.result ?? 'No summary was given.'}` : { ok: false, text: `"${done.title}" was not finished (${done.status}). ${done.error ?? done.blocker ?? ''}` };
        } finally {
          waitsFor.delete(from.id);
        }
      },
    ),

    define('submit_deliverable', 'Hand in a finished file so the CEO can review it. Use it for results, not for every file you touch.', z.object({ path: z.string(), title: z.string().min(1).max(120), summary: z.string().max(600).default('') }), async (a) => {
      const e = await me();
      const art = await d.artifacts.capture({ employeeId, sessionId: e.sessionId, taskId: d.sessions.currentTask(employeeId), root: await cwd(), path: a.path, title: a.title, summary: a.summary, submitted: true });
      return `"${art!.title}" is handed in as version ${art!.version}.`;
    }),

    define('share_deliverable', 'Give a colleague access to a file you handed in.', z.object({ path: z.string().describe('Path or title of the deliverable'), colleague: z.string(), note: z.string().max(600).default('') }), async (a) => {
      const [from, to] = [await me(), await colleague(a.colleague)];
      const art = await d.artifacts.find(from.id, a.path);
      if (!art) return { ok: false, text: 'You have not handed in a file with that path or title. Use submit_deliverable first.' };
      if (d.settings().shareOnlyApproved && art.reviewStatus !== 'approved') return { ok: false, text: `The CEO has not approved "${art.title}" yet. Only approved deliverables may be shared.` };
      const s = to.sessionId ? await d.store.sessions.get(to.sessionId) : null;
      const where = await d.artifacts.share(art, { id: to.id, name: to.name, cwd: s?.cwd ?? (await d.sessions.workspaceFor(to)) });
      d.sessions.note(to.id, `[Office note: ${from.name} shared "${art.title}" with you. It is at ${where}.${a.note ? ` ${a.note}` : ''}]`);
      return `${to.name} can now use it at ${where}.`;
    }),

    define('report_blocker', 'Say that you cannot continue and what you need. The CEO is told at once. End your turn afterwards.', z.object({ reason: z.string().min(1).max(600), needs: z.string().max(600).default('') }), async (a) => {
      d.sessions.setBlocked(employeeId, a.reason);
      await d.tasks.blocker(employeeId, a.reason, a.needs);
      return 'The CEO knows. Stop here and wait for an answer.';
    }),

    define('ask_ceo', 'Ask the CEO a question and wait for the answer. Only for decisions you cannot make yourself.', z.object({ question: z.string().min(1).max(1000), options: z.array(z.string().max(200)).max(6).default([]) }), async (a, signal) => {
      const r = await d.sessions.approveFor(employeeId, { kind: 'question', toolName: 'ask_ceo', title: a.question, detail: { questions: [{ question: a.question, options: a.options.map((label) => ({ label })) }] }, canAlwaysAllow: false }, signal);
      if (r.decision !== 'answered') return { ok: false, text: r.note ? `The CEO did not answer the question. They said: ${r.note}` : 'The CEO did not answer.' };
      return `The CEO answers: ${Object.values(r.answers ?? {}).join('; ')}`;
    }),

    define('request_meeting', 'Call a meeting with colleagues when a decision needs several people. It starts once everyone is free.', z.object({ colleagues: z.array(z.string()).min(1).max(6), topic: z.string().min(1).max(500) }), async (a) => {
      const from = await me();
      const others = await Promise.all(a.colleagues.map(colleague));
      const no = await mayHandOver(`Hold a meeting with ${others.map((o) => o.name).join(', ')}`, a.topic, undefined);
      if (no) return { ok: false, text: no };
      await d.meetings().start({ topic: a.topic, participantIds: [from.id, ...others.map((o) => o.id)], projectId: from.projectId, rounds: 1 });
      return 'The meeting is set. It starts when everyone, including you, has finished their current turn.';
    }),
  ];
  return role === 'lead' ? [...tools, ...leadTools(employeeId, d, mayHandOver)] : tools;
}

/** What only the leads at the front desk can do: look through every folder, begin sessions and hire. */
function leadTools(employeeId: string, d: TeamDeps, mayHandOver: (title: string, reason: string, signal: AbortSignal | undefined, to?: string, always?: boolean) => Promise<string | null>): OfficeTool[] {
  const tool = z.string().default('').describe('Which connected tool runs it. Leave empty for your own.');
  const providerOf = async (name: string): Promise<string> => {
    const own = (await d.people.employee(employeeId)).provider;
    if (!name.trim()) return own;
    const p = d.registry.all().find((x) => [x.id, x.label, x.lead.name].some((n) => n.toLowerCase() === name.trim().toLowerCase()));
    if (!p) throw new Error(`There is no tool called ${name}. There are: ${d.registry.all().map((x) => x.label).join(', ')}.`);
    if (!d.registry.isReady(p.id)) throw new Error(`${p.label} is not connected.`);
    return p.id;
  };
  const folder = async (name: string): Promise<{ projectId: string | null; path: string; label: string }> => {
    const [projects, { folders }] = await Promise.all([d.store.projects.where(''), d.library.view()]);
    const n = name.trim(), low = n.toLowerCase();
    const p: Project | undefined = projects.find((x) => x.name.toLowerCase() === low || samePath(x.workspacePath, n));
    if (p) return { projectId: p.id, path: '', label: p.name };
    const f = folders.find((x) => x.path && (x.name.toLowerCase() === low || samePath(x.path, n)));
    return { projectId: null, path: f?.path ?? n, label: f?.name ?? (baseName(n) || n) };
  };

  return [
    define('list_sessions', 'See the folders on this computer that have sessions, with the latest sessions in each and who stands for them.', z.object({ folder: z.string().default('').describe('Only this folder, by name or path. Leave empty for all.') }), async (a) => {
      const { folders } = await d.library.view(), people = new Map((await d.people.employees()).map((e) => [e.id, e.name]));
      const low = a.folder.trim().toLowerCase();
      const some = folders.filter((f) => !low || f.name.toLowerCase() === low || (f.path && samePath(f.path, a.folder)));
      if (!some.length) return low ? `There are no sessions in ${a.folder}.` : 'There are no sessions on this computer yet.';
      return some.slice(0, 40).map((f) => `${f.name}${f.path ? ` (${f.path})` : ''}, ${f.sessions.length} ${f.sessions.length === 1 ? 'session' : 'sessions'}\n${f.sessions.slice(0, low ? 40 : 6).map((s) => `- "${oneLine(s.title, 100)}", ${ago(s.lastModified)}${s.open ? ', open in another program' : ''}${s.employeeId ? `, ${people.get(s.employeeId)}` : ''}`).join('\n')}`).join('\n\n');
    }),

    define('check_task', 'See how a task is going, or what came out of it.', z.object({ task: z.string().min(1).describe('Its title, or a part of it'), wait: z.boolean().default(false).describe('Wait until it is finished') }), async (a, signal) => {
      const low = a.task.trim().toLowerCase();
      const all = await d.store.tasks.where('ORDER BY created_at DESC LIMIT 400');
      const score = (t: Task) => (t.title.toLowerCase() === low ? 2 : t.title.toLowerCase().includes(low) ? 1 : 0) + (t.createdByEmployeeId === employeeId ? 0.5 : 0);
      let t = all.filter((x) => score(x) >= 1).sort((x, y) => score(y) - score(x))[0];
      if (!t) return { ok: false, text: `There is no task like "${a.task}".` };
      if (a.wait && ['backlog', 'queued', 'running'].includes(t.status)) t = await d.tasks.waitFor(t.id, signal);
      const who = t.employeeId ? (await d.store.employees.get(t.employeeId))?.name : null;
      const now = { backlog: 'has nobody yet', queued: 'waits for its turn', running: 'is being worked on', review: 'is finished and waits for the CEO to review it', blocked: 'is blocked', done: 'is done', failed: 'failed', cancelled: 'was cancelled' }[t.status];
      const steps = t.status === 'running' && t.steps.length ? `\nPlan: ${t.steps.map((s) => `${s.status === 'done' ? '[x]' : s.status === 'active' ? '[now]' : '[ ]'} ${s.title}`).join('; ')}` : '';
      return `"${t.title}"${who ? ` (${who})` : ''} ${now}.${steps}${t.blocker ? `\n${t.blocker}` : ''}${t.error ? `\n${t.error}` : ''}${t.result ? `\nResult:\n${t.result}` : ''}`;
    }),

    define(
      'start_session',
      'Begin a new session in one of the folders of the CEO. Someone new gets a desk in the room of that folder and starts with your instructions.',
      z.object({ folder: z.string().min(1).describe('Name or full path of the folder'), instructions: z.string().min(1).max(20_000), tool }),
      async (a, signal) => {
        const from = await d.people.employee(employeeId), [provider, where] = [await providerOf(a.tool), await folder(a.folder)];
        const no = await mayHandOver(`Start a session in ${where.label}`, a.instructions, signal, undefined, true);
        if (no) return { ok: false, text: no };
        const e = await d.library.begin({ provider, projectId: where.projectId, path: where.path, model: null, effort: null, autonomy: 'ask', text: a.instructions, attachments: [] }, { kind: 'employee', id: from.id, name: from.name });
        await d.bus.record({ type: 'handoff', toEmployeeId: e.id, toName: e.name, title: headline(a.instructions) }, { employeeId: from.id, sessionId: from.sessionId });
        return `${e.name} sits in ${where.label} now and has started. Ask them with ask_colleague how it goes.`;
      },
    ),

    define(
      'hire_employee',
      'Hire an agent with standing instructions, for work that comes up again and again. Name and title may be left empty.',
      z.object({ instructions: z.string().min(1).max(4000).describe('What they are responsible for and how they should work'), name: z.string().max(60).default(''), title: z.string().max(80).default(''), folder: z.string().default('').describe('Where they work, by name or path. Leave empty for a folder of their own.'), tool }),
      async (a, signal) => {
        const from = await d.people.employee(employeeId), provider = await providerOf(a.tool), where = a.folder.trim() ? await folder(a.folder) : null;
        const no = await mayHandOver(`Hire ${a.title || 'someone'}${a.name ? ` called ${a.name}` : ''}${where ? ` for ${where.label}` : ''}`, a.instructions, signal, undefined, true);
        if (no) return { ok: false, text: no };
        const projectId = where ? (where.projectId ?? (await d.people.folderProject(await d.people.checkFolder(where.path), false)).id) : null;
        const e = await d.people.hire({ name: a.name, title: a.title, responsibilities: a.instructions, provider, projectId, departmentId: null, roomId: null, desk: null, personality: '', humor: 'cheerful', model: null, effort: null, autonomy: 'ask' });
        void d.bus.record({ type: 'notice', level: 'info', text: `Hired ${e.name}, ${e.title}` }, { employeeId: from.id, sessionId: from.sessionId });
        return `${e.name} is hired as ${e.title}. Give them work with delegate_task.`;
      },
    ),
  ];
}
