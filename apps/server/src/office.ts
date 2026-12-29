import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import { DEFAULT_SETTINGS, STARTER_DEPARTMENTS, STARTER_ROOMS, type CompanySettings, type Snapshot, type UsageBucket, type UsageReport } from '@agentverse/shared';
import { Auth } from './auth/auth.ts';
import { SecretBox } from './auth/secrets.ts';
import type { Config } from './config.ts';
import type { Db, Row } from './db/db.ts';
import { createStore, type Store } from './db/store.ts';
import { Live, eventFromRow } from './events/live.ts';
import { redisBus, type Relay } from './events/redis.ts';
import { Jobs } from './jobs/jobs.ts';
import type { Claim } from './lib/claim.ts';
import type { Log } from './lib/log.ts';
import { errorMessage } from './lib/errors.ts';
import { Artifacts } from './orchestration/artifacts.ts';
import { Meetings } from './orchestration/meetings.ts';
import { Notifications } from './orchestration/notifications.ts';
import { People } from './orchestration/people.ts';
import { Planner } from './orchestration/planner.ts';
import { TaskBoard } from './orchestration/tasks.ts';
import { teamTools } from './orchestration/team-tools.ts';
import { ProviderRegistry } from './providers/registry.ts';
import { SessionManager } from './sessions/manager.ts';

export interface Office {
  config: Config;
  db: Db;
  log: Log;
  store: Store;
  live: Live;
  auth: Auth;
  secrets: SecretBox;
  registry: ProviderRegistry;
  sessions: SessionManager;
  people: People;
  tasks: TaskBoard;
  artifacts: Artifacts;
  meetings: Meetings;
  notifications: Notifications;
  planner: Planner;
  jobs: Jobs;
  /** Present when several servers share this office. */
  relay: Relay | null;
  /** Whether this is the server that runs the agents. True after start(). */
  leads(): boolean;
  settings(): CompanySettings;
  saveSettings(p: Partial<CompanySettings>): Promise<CompanySettings>;
  snapshot(): Promise<Snapshot>;
  usage(days: number): Promise<UsageReport>;
  seed(o: { companyName: string; withDemoTeam: boolean }): Promise<void>;
  start(): Promise<void>;
  /** Closes everything. The claim is given back last, right before the database closes. */
  stop(claim?: Claim | null): Promise<void>;
}

const EVENT_RETENTION_DAYS = 90;

/** Wires the independent parts together. This is the only file that knows all of them. */
export async function createOffice(config: Config, db: Db, log: Log): Promise<Office> {
  const store = createStore(db);
  await db.query(`INSERT INTO settings (key, value) VALUES ('office-id', to_jsonb($1::text)) ON CONFLICT (key) DO NOTHING`, [randomUUID()]);
  const officeId = (await db.query<{ value: string }>(`SELECT value FROM settings WHERE key = 'office-id'`))[0]!.value;
  const bus = config.redisUrl ? redisBus(config.redisUrl, officeId, log) : null;
  const live = new Live(db, log, bus);
  const auth = new Auth(db);
  const secrets = new SecretBox(config.secret, db);
  const registry = new ProviderRegistry(config, db, secrets, live, log);
  const sessions = new SessionManager(store, live, registry, config, log);
  const people = new People(store, live, sessions, registry, config);
  const notifications = new Notifications(store, live);
  const jobs = new Jobs(db, log);

  let company: CompanySettings = { ...DEFAULT_SETTINGS, ...((await db.query<{ value: Partial<CompanySettings> }>(`SELECT value FROM settings WHERE key = 'company'`))[0]?.value ?? {}) };
  const settings = () => company;

  // Which employees are scripted. Kept in memory, because every event asks.
  const demoIds = new Set((await store.employees.where(`WHERE provider = 'demo'`)).map((e) => e.id));
  live.subscribe((m) => {
    // Changes made through another server of this office.
    if (m.t === 'settings') company = m.settings;
    if (m.t !== 'upsert' || m.entity !== 'employees') return;
    for (const e of m.items as { id: string; provider: string }[]) {
      if (registry.has(e.provider) && registry.get(e.provider).demo) demoIds.add(e.id);
      else demoIds.delete(e.id);
    }
  });
  const isDemo = (id: string | null): boolean => id !== null && demoIds.has(id);

  const artifacts = new Artifacts(store, live, config.dataDir, log, isDemo);
  const tasks = new TaskBoard({ store, bus: live, sessions, notify: notifications, settings, isDemo, log });
  const meetings = new Meetings(store, live, sessions, people, (id) => tasks.pump(id), isDemo, log);
  const view = async () => {
    const [employees, projects, departments, rooms] = await Promise.all([people.employees(), store.projects.where(''), store.departments.where(''), store.rooms.where('')]);
    return { employees, projects, departments, rooms };
  };
  const planner = new Planner({ registry, people, tasks, sessions, meetings, view, log });

  const team = { store, bus: live, sessions, people, tasks, artifacts, meetings: () => meetings, settings, isDemo };
  tasks.shareInto = async (t, files) => {
    if (!t.employeeId) return [];
    const e = await people.employee(t.employeeId);
    const cwd = await sessions.workspaceFor(e, t.projectId ?? e.projectId);
    const usable = company.shareOnlyApproved ? files.filter((f) => f.reviewStatus !== 'rejected') : files;
    return Promise.all(usable.map(async (f) => (f.employeeId === e.id ? f.path : artifacts.share(f, { id: e.id, name: e.name, cwd }).catch(() => f.path))));
  };
  sessions.hooks = {
    settings,
    tools: (id) => teamTools(id, team),
    onTurnStart: () => undefined,
    onPlan: (taskId, steps) => void tasks.plan(taskId, steps),
    onFile: (f) => {
      if (f.op !== 'delete') void artifacts.capture(f).catch((e) => log.warn({ err: errorMessage(e), path: f.path }, 'could not keep a file'));
    },
    onApproval: (a, e) => void notifications.add(a.kind === 'question' ? 'input_needed' : 'approval', a.kind === 'question' ? `${e.name} has a question` : `${e.name} needs your approval`, a.title, { employeeId: e.id, taskId: a.taskId }),
    onTurnEnd: (t) => {
      void (async () => {
        const s = sessions.liveEmployees().find((e) => e.id === t.employeeId)?.sessionId ?? null;
        const record = s ? await store.sessions.get(s) : null;
        if (record && record.origin !== 'observed') await artifacts.scan({ employeeId: t.employeeId, sessionId: s, taskId: t.taskId, root: record.cwd }, t.startedAt);
        await tasks.turnEnded(t);
      })().catch((e) => log.error({ err: errorMessage(e) }, 'could not finish a turn'));
    },
  };

  const monthCost = async (): Promise<number> => (await db.query<{ c: number }>(`SELECT coalesce(sum(cost_usd), 0)::float8 AS c FROM usage_log WHERE at >= date_trunc('month', now())`))[0]?.c ?? 0;
  const checkBudget = async (): Promise<void> => {
    const limit = company.monthlyBudgetUsd;
    const spent = limit === null ? 0 : await monthCost();
    tasks.setOverBudget(limit !== null && spent >= limit);
    if (limit === null || limit === 0) return;
    const level = spent >= limit ? 100 : spent >= limit * 0.8 ? 80 : 0;
    const key = `budget-alert-${new Date().toISOString().slice(0, 7)}-${level}-${limit}`;
    if (level && (await db.query(`INSERT INTO settings (key, value) VALUES ($1, 'true') ON CONFLICT DO NOTHING RETURNING key`, [key])).length) {
      await notifications.add('system', level === 100 ? 'The monthly budget is used up' : '80% of the monthly budget is used', level === 100 ? 'Queued tasks wait until you raise the budget. Work that is running goes on.' : `About $${spent.toFixed(2)} of $${limit.toFixed(2)}.`);
    }
  };

  const checkIdle = async (): Promise<void> => {
    await sessions.tick();
    const limit = company.idleAlertMinutes * 60_000;
    for (const e of sessions.liveEmployees()) {
      if (!['idle', 'completed'].includes(e.status) || sessions.isObserved(e.id) || isDemo(e.id)) continue;
      const [last] = await db.query<{ at: string }>(`SELECT at FROM events WHERE employee_id = $1 AND type IN ('turn.ended','session.started') ORDER BY seq DESC LIMIT 1`, [e.id]);
      if (!last || Date.now() - Date.parse(last.at) < limit) continue;
      const key = `idle-alert-${e.id}`;
      const seen = (await db.query<{ value: string }>('SELECT value FROM settings WHERE key = $1', [key]))[0]?.value;
      if (seen === last.at) continue;
      await db.query('INSERT INTO settings (key, value) VALUES ($1, $2::jsonb) ON CONFLICT (key) DO UPDATE SET value = excluded.value', [key, JSON.stringify(last.at)]);
      await notifications.add('idle', `${e.name} has had nothing to do for ${company.idleAlertMinutes} minutes`, 'Give them a task, or close the session.', { employeeId: e.id });
    }
  };

  let leading = false, stopped = false;
  const office: Office = {
    relay: bus, leads: () => leading, config, db, log, store, live, auth, secrets, registry, sessions, people, tasks, artifacts, meetings, notifications, planner, jobs, settings,

    async saveSettings(p) {
      company = { ...company, ...p };
      await db.query(`INSERT INTO settings (key, value) VALUES ('company', $1::jsonb) ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = now()`, [JSON.stringify(company)]);
      live.send({ t: 'settings', settings: company });
      await checkBudget();
      return company;
    },

    async snapshot() {
      const recent = (n: number, order = 'created_at') => `ORDER BY ${order} DESC LIMIT ${n}`;
      const [departments, rooms, projects, employees, agentSessions, taskRows, approvals, arts, notes, meets, providers, events] = await Promise.all([
        store.departments.where('ORDER BY name'),
        store.rooms.where('ORDER BY created_at'),
        store.projects.where('ORDER BY created_at'),
        people.employees(),
        store.sessions.where(`WHERE id IN (SELECT session_id FROM employees WHERE archived_at IS NULL) OR created_at > now() - interval '30 days' ${recent(300)}`),
        store.tasks.where(`WHERE status NOT IN ('done','failed','cancelled') OR id IN (SELECT id FROM tasks ${recent(400)}) ORDER BY created_at DESC`),
        store.approvals.where(`WHERE status = 'pending' OR id IN (SELECT id FROM approvals ${recent(60)}) ORDER BY created_at DESC`),
        store.artifacts.where(recent(400, 'updated_at')),
        store.notifications.where(recent(150)),
        store.meetings.where(recent(30)),
        registry.all(),
        db.query(
          `SELECT * FROM (SELECT e.*, row_number() OVER (PARTITION BY employee_id ORDER BY seq DESC) AS rn FROM events e WHERE seq > (SELECT coalesce(max(seq), 0) FROM events) - 20000) x WHERE rn <= 60 ORDER BY seq`,
        ),
      ]);
      // Live state is newer than the database, so it wins.
      const now = new Map(sessions.liveEmployees().map((e) => [e.id, e]));
      const nowSessions = new Map(sessions.liveSessions().map((s) => [s.id, s]));
      return {
        departments, rooms, projects, employees: employees.map((e) => now.get(e.id) ?? e), sessions: agentSessions.map((s) => nowSessions.get(s.id) ?? s), tasks: taskRows,
        approvals, artifacts: arts, notifications: notes, meetings: meets, providers, settings: company,
        events: events.map(eventFromRow), seq: events.length ? Number(events.at(-1)!.seq) : 0,
      };
    },

    async usage(days) {
      const since = `at > now() - ${Math.trunc(days)} * interval '1 day'`;
      const sums = `coalesce(sum(input_tokens),0)::float8 AS i, coalesce(sum(output_tokens),0)::float8 AS o, coalesce(sum(cache_read_tokens),0)::float8 AS r, coalesce(sum(cache_write_tokens),0)::float8 AS w, coalesce(sum(cost_usd),0)::float8 AS c, coalesce(bool_or(cost_usd IS NULL), false) AS unknown, count(*)::int AS n`;
      const bucket = (row: Row, key: string, label: string): UsageBucket => ({ key, label, usage: { inputTokens: Number(row.i), outputTokens: Number(row.o), cacheReadTokens: Number(row.r), cacheWriteTokens: Number(row.w) }, costUsd: Number(row.c), costIncomplete: !!row.unknown, turns: Number(row.n) });
      const [total, prov, emp, day, t, longest] = await Promise.all([
        db.query(`SELECT ${sums} FROM usage_log WHERE ${since}`),
        db.query(`SELECT provider AS k, ${sums} FROM usage_log WHERE ${since} GROUP BY provider ORDER BY c DESC, i DESC`),
        db.query(`SELECT u.employee_id AS k, e.name AS label, ${sums} FROM usage_log u JOIN employees e ON e.id = u.employee_id WHERE ${since} GROUP BY u.employee_id, e.name ORDER BY c DESC, i DESC`),
        db.query(`SELECT to_char(at, 'YYYY-MM-DD') AS k, ${sums} FROM usage_log WHERE ${since} GROUP BY 1 ORDER BY 1`),
        db.query(`SELECT count(*) FILTER (WHERE status = 'done')::int AS done, count(*) FILTER (WHERE status = 'failed')::int AS failed, count(*) FILTER (WHERE status = 'cancelled')::int AS cancelled, (avg(extract(epoch FROM finished_at - started_at)) FILTER (WHERE status = 'done') * 1000)::float8 AS avg FROM tasks WHERE finished_at > now() - ${Math.trunc(days)} * interval '1 day'`),
        db.query(`SELECT id, title, (extract(epoch FROM finished_at - started_at) * 1000)::float8 AS ms FROM tasks WHERE status = 'done' AND started_at IS NOT NULL AND finished_at > now() - ${Math.trunc(days)} * interval '1 day' ORDER BY 3 DESC LIMIT 5`),
      ]);
      return {
        sinceDays: days,
        total: bucket(total[0]!, 'total', 'Total'),
        byProvider: prov.map((r) => bucket(r, String(r.k), registry.has(String(r.k)) ? registry.get(String(r.k)).label : String(r.k))),
        byEmployee: emp.map((r) => bucket(r, String(r.k), String(r.label))),
        byDay: day.map((r) => bucket(r, String(r.k), String(r.k))),
        tasks: { done: Number(t[0]!.done), failed: Number(t[0]!.failed), cancelled: Number(t[0]!.cancelled), averageMs: t[0]!.avg === null ? null : Number(t[0]!.avg), longest: longest.map((r) => ({ taskId: String(r.id), title: String(r.title), ms: Number(r.ms) })) },
      };
    },

    async seed({ companyName, withDemoTeam }) {
      await office.saveSettings({ companyName });
      if ((await store.rooms.where('LIMIT 1')).length) return;
      const depts = new Map<string, string>();
      for (const d of STARTER_DEPARTMENTS) depts.set(d.name, (await people.addDepartment({ ...d })).id);
      for (const { department, ...r } of STARTER_ROOMS) {
        const saved = await store.rooms.insert({ ...r, departmentId: department ? (depts.get(department) ?? null) : null, projectId: null });
        live.upsert('rooms', saved);
      }
      if (!withDemoTeam) return;
      const project = await people.addProject({ name: 'Sample project', description: 'A folder the demo team works in.', workspacePath: '' });
      const look = (skin: string, hair: string, hairColor: string, outfit: string, outfitColor: string, accentColor: string, trousers: string, more: object = {}) => ({ skin, hair, hairColor, outfit, outfitColor, accentColor, trousers, glasses: 'none', facialHair: 'none', headphones: false, height: 1, build: 1, ...more }) as never;
      const team = [
        ['Alex', 'Backend Developer', 'Game Development', 'dry', 'ask', 'Prefers short sentences and passing tests.', look('#d9a077', 'side-part', '#3b2417', 'hoodie', '#24324d', '#e2a33b', '#4a4f58', { facialHair: 'stubble', headphones: true })],
        ['Sarah', 'Frontend Developer', 'Game Development', 'cheerful', 'full', 'Cares about spacing more than most people care about anything.', look('#f0c9b1', 'bob', '#b5482a', 'sweater', '#3f8f6b', '#e9e6df', '#24324d')],
        ['Daniel', 'QA Engineer', 'Game Development', 'grumpy', 'full', 'Trusts nothing that has not been run twice.', look('#8a5636', 'buzz', '#17130f', 'shirt', '#e9e6df', '#c94f4a', '#1e2026', { glasses: 'square', facialHair: 'beard', build: 1.08 })],
        ['Michael', 'Research Analyst', 'Research', 'shy', 'full', 'Counts first, talks later.', look('#e6b393', 'curly', '#6b4226', 'blazer', '#8a6a4f', '#e9e6df', '#33507a', { glasses: 'round' })],
        ['Emma', 'Automation Engineer', 'Personal Projects', 'dramatic', 'full', 'Believes every task done twice should have been a script.', look('#b97a50', 'ponytail', '#17130f', 'tee', '#d77fa1', '#24324d', '#24324d')],
      ] as const;
      const ids: Record<string, string> = {};
      for (const [name, title, dept, humor, autonomy, personality, appearance] of team) {
        const e = await people.hire({ name, title, humor, autonomy, personality, appearance, provider: 'demo', model: null, departmentId: depts.get(dept) ?? null, projectId: project.id, roomId: null, desk: null, responsibilities: '' });
        ids[name] = e.id;
      }
      const alex = await tasks.create({ title: 'Build a rate limiter', details: 'Sample task. The demo employees run a fixed script.', employeeId: ids.Alex!, projectId: project.id, priority: 2, requiresReview: true });
      await tasks.create({ title: 'Build a status page', details: 'Sample task.', employeeId: ids.Sarah!, projectId: project.id });
      await tasks.create({ title: 'Test the rate limiter', details: 'Sample task. It starts by itself once the rate limiter is approved.', employeeId: ids.Daniel!, projectId: project.id, dependsOn: [alex.id] });
      await tasks.create({ title: 'Count what is in the project', details: 'Sample task.', employeeId: ids.Michael!, projectId: project.id });
    },

    async start() {
      leading = true;
      await fs.mkdir(config.dataDir, { recursive: true });
      const cut = await sessions.recover();
      await meetings.recover();
      await tasks.recover(cut.tasks);
      await jobs.repeat('idle-check', 60_000, checkIdle);
      await jobs.repeat('budget-check', 60_000, checkBudget);
      await jobs.repeat('provider-check', 15 * 60_000, () => registry.checkAll());
      await jobs.repeat('cleanup', 6 * 3_600_000, async () => {
        await db.query(`DELETE FROM events WHERE at < now() - $1 * interval '1 day'`, [EVENT_RETENTION_DAYS]);
        await db.query('DELETE FROM auth_sessions WHERE expires_at < now()');
        await db.query(`DELETE FROM notifications WHERE created_at < now() - $1 * interval '1 day'`, [EVENT_RETENTION_DAYS]);
      });
      jobs.start();
      void registry.checkAll().catch((e) => stopped || log.warn({ err: errorMessage(e) }, 'could not check the providers'));
      if (company.reconnectOnStart) void sessions.reopen(cut.employees);
    },

    async stop(claim = null) {
      stopped = true;
      meetings.shutdown();
      await jobs.stop();
      await sessions.shutdown();
      await live.settled();
      await db.settle();
      await bus?.close();
      await claim?.release();
      await db.close();
    },
  };
  return office;
}
