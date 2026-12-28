import { z } from 'zod';
import { STATUS_LABEL, type CompanySettings, type Employee } from '@agentverse/shared';
import type { Store } from '../db/store.ts';
import type { Live } from '../events/live.ts';
import { errorMessage } from '../lib/errors.ts';
import type { OfficeTool } from '../providers/types.ts';
import type { SessionManager } from '../sessions/manager.ts';
import type { Artifacts } from './artifacts.ts';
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
  meetings: () => Meetings;
  settings: () => CompanySettings;
  isDemo: (employeeId: string | null) => boolean;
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

/**
 * The tools that let agents work with each other. Every one of them goes through
 * the orchestrator, so the office only ever shows collaboration that took place.
 */
export function teamTools(employeeId: string, d: TeamDeps): OfficeTool[] {
  const me = () => d.people.employee(employeeId);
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

  return [
    define('list_colleagues', 'See who works here, what they do and whether they are busy.', z.object({}), async () => {
      const [all, departments] = await Promise.all([d.people.employees(), d.store.departments.where('')]);
      const others = all.filter((e) => e.id !== employeeId);
      if (!others.length) return 'You are the only employee.';
      return others.map((e) => `${e.name}: ${e.title}${e.departmentId ? `, ${departments.find((x) => x.id === e.departmentId)?.name}` : ''}. ${STATUS_LABEL[e.status]}.${e.responsibilities ? ` ${e.responsibilities.slice(0, 200)}` : ''}`).join('\n');
    }),

    define('ask_colleague', 'Ask a colleague a question. They answer from their own work and context, without stopping what they do.', z.object({ colleague: z.string(), question: z.string().min(1) }), async (a, signal) => {
      const [from, to] = [await me(), await colleague(a.colleague)];
      if (!d.sessions.isBusy(to.id) && wouldLoop(from.id, to.id)) return { ok: false, text: `${to.name} is waiting for you right now.` };
      const ctx = { employeeId: from.id, sessionId: from.sessionId, taskId: d.sessions.currentTask(from.id), demo: d.isDemo(from.id) };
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
        if (d.settings().handoffPolicy === 'ask') {
          const r = await d.sessions.approveFor(from.id, { kind: 'handoff', toolName: 'delegate_task', title: `Hand "${a.title}" to ${to.name}`, detail: { reason: a.instructions, toEmployeeId: to.id }, canAlwaysAllow: false }, signal);
          if (r.decision !== 'approved') return { ok: false, text: `The CEO did not allow this handoff.${r.note ? ` They said: ${r.note}` : ''}` };
        }
        const mine = d.sessions.currentTask(from.id);
        const parent = mine ? await d.store.tasks.get(mine) : null;
        const t = await d.tasks.create({ title: a.title, details: a.instructions, employeeId: to.id, projectId: parent?.projectId ?? from.projectId ?? null, priority: parent?.priority ?? 1 }, from);
        await d.bus.record({ type: 'handoff', toEmployeeId: to.id, toName: to.name, title: a.title }, { employeeId: from.id, sessionId: from.sessionId, taskId: mine, demo: d.isDemo(from.id) });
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
      if (d.settings().handoffPolicy === 'ask') {
        const r = await d.sessions.approveFor(employeeId, { kind: 'handoff', toolName: 'request_meeting', title: `Hold a meeting with ${others.map((o) => o.name).join(', ')}`, detail: { reason: a.topic }, canAlwaysAllow: false });
        if (r.decision !== 'approved') return { ok: false, text: 'The CEO did not allow the meeting.' };
      }
      await d.meetings().start({ topic: a.topic, participantIds: [from.id, ...others.map((o) => o.id)], projectId: from.projectId, rounds: 1 });
      return 'The meeting is set. It starts when everyone, including you, has finished their current turn.';
    }),
  ];
}
