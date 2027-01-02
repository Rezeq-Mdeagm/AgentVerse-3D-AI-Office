import { promises as fs } from 'node:fs';
import path from 'node:path';
import {
  DEFAULT_DESK_STYLE, ROOM_KINDS, STARTER_ROOMS, baseName, checkPlan, deskCapacity, deskSlots, hashString, isOpen, lobbyFor, looksOf, nameIn, randomAppearance, slugify, spotOnFloor, suggestName, suggestSpot, suggestTitle,
  type Appearance, type Department, type Employee, type EmployeeRole, type EmployeeStats, type Floor, type FormerEmployee, type Project, type Room, type RoomKind, type VoiceProfile,
} from '@agentverse/shared';
import type { z } from 'zod';
import type { departmentSchema, employeeCreateSchema, employeePatchSchema, planSchema, projectPatchSchema, projectSchema, roomCreateSchema, roomSchema } from '@agentverse/shared';
import type { Config } from '../config.ts';
import type { Store } from '../db/store.ts';
import type { Live } from '../events/live.ts';
import { KeyedLock } from '../lib/async.ts';
import { AppError, badRequest, conflict, errorMessage, notFound } from '../lib/errors.ts';
import { samePath } from '../lib/files.ts';
import type { ProviderRegistry } from '../providers/registry.ts';
import type { StoredSession } from '../providers/types.ts';
import type { SessionManager } from '../sessions/manager.ts';

const NEW_STATS: EmployeeStats = { tasksDone: 0, tasksFailed: 0, turns: 0, toolCalls: 0, filesChanged: 0, inputTokens: 0, outputTokens: 0, costUsd: 0, costIncomplete: false, busyMs: 0 };
/** Colours for the walls of rooms. White letters can be read on all of them. */
const ROOM_COLORS = ['#2f5fc4', '#2f7d5b', '#b9443f', '#a0690f', '#7a5bb0', '#237d8a', '#b34d74', '#80603f', '#5e7a2c', '#4b55b8'];
/** The same folder tends to get the same colour, but neighbours should not look alike. */
const pickColor = (s: string, used: string[] = []): string => {
  const n = ROOM_COLORS.length, count = (c: string) => used.filter((u) => u === c).length, least = Math.min(...ROOM_COLORS.map(count));
  for (let i = 0; ; i++) {
    const c = ROOM_COLORS[(hashString(s) + i) % n]!;
    if (count(c) === least) return c;
  }
};
/** The browser chooses the voice itself. Pitch and speed make sure that two people do not sound alike. */
function voiceOf(name: string): VoiceProfile {
  const looks = looksOf(name), [low, range] = looks === 'his' ? [0.82, 18] : looks === 'hers' ? [1, 22] : [0.85, 40];
  return { enabled: true, voice: '', pitch: low + (hashString(name) % range) / 100, rate: 0.95 + (hashString(`${name}r`) % 15) / 100, volume: 1 };
}

interface Want {
  role: EmployeeRole;
  roomId: string | null;
  desk: number | null;
  departmentId: string | null;
  projectId: string | null;
}
type NewEmployee = z.output<typeof employeeCreateSchema>;

/** How leads were called and dressed in earlier versions: name, head and colour. */
const FORMER_LEADS: Record<string, [name: string, head: string, color: string]> = {
  'claude-agent': ['Claude', 'screen', '#7a4fc0'],
  anthropic: ['Claude API', 'bulb', '#a3499c'],
  codex: ['Codex', 'book', '#2157a8'],
  openai: ['OpenAI', 'radio', '#1c82b8'],
  gemini: ['Gemini API', 'globe', '#1f7d58'],
  'gemini-cli': ['Gemini', 'lens', '#4f8a1f'],
  copilot: ['Copilot', 'visor', '#465466'],
  opencode: ['OpenCode', 'braces', '#c05f17'],
  acp: ['Visitor', 'plug', '#b53e62'],
  compatible: ['Guest', 'crate', '#8a6a4f'],
};

/** Employees, floors, rooms, departments and projects. */
export class People {
  /** Desks and names are given out one at a time, so two people never get the same one. */
  private readonly locks = new KeyedLock();
  private readonly store: Store;
  private readonly bus: Live;
  private readonly sessions: SessionManager;
  private readonly registry: ProviderRegistry;
  private readonly config: Config;
  constructor(store: Store, bus: Live, sessions: SessionManager, registry: ProviderRegistry, config: Config) {
    this.store = store;
    this.bus = bus;
    this.sessions = sessions;
    this.registry = registry;
    this.config = config;
  }

  async employee(id: string): Promise<Employee> {
    const [e] = await this.store.employees.where('WHERE id = $1 AND archived_at IS NULL', [id]);
    if (!e) throw notFound('That employee');
    return e;
  }
  employees(): Promise<Employee[]> {
    return this.store.employees.where('WHERE archived_at IS NULL ORDER BY created_at');
  }
  async byName(name: string): Promise<Employee | null> {
    const all = await this.employees();
    const n = name.trim().toLowerCase();
    return all.find((e) => e.name.toLowerCase() === n) ?? all.find((e) => e.name.toLowerCase().split(' ')[0] === n) ?? null;
  }

  /* ---------- desks ---------- */

  private async taken(roomId: string, except?: string): Promise<Set<number>> {
    const rows = await this.store.employees.where('WHERE room_id = $1 AND archived_at IS NULL AND desk IS NOT NULL', [roomId]);
    return new Set(rows.filter((e) => e.id !== except).map((e) => e.desk!));
  }

  /** Finds a desk, adding one to the room when there is space for it, or a whole room when there is not. */
  private async seat(want: Want, except?: string): Promise<{ roomId: string | null; desk: number | null }> {
    if (want.role === 'lead') return this.counter(except);
    const rooms = await this.store.rooms.where('ORDER BY created_at');
    let choices: Room[];
    if (want.roomId) {
      const r = rooms.find((x) => x.id === want.roomId);
      if (!r) throw notFound('That room');
      if (deskCapacity(r) === 0) throw badRequest(`${r.name} has no space for desks.`);
      choices = [r];
    } else {
      // Folder rooms are for the people of that folder. Everybody else sits in the rooms that belong to no folder.
      const score = (r: Room) => (want.projectId && r.projectId === want.projectId ? 0 : want.departmentId && r.departmentId === want.departmentId ? 1 : r.kind === 'private' ? 3 : 2);
      choices = rooms.filter((r) => deskCapacity(r) > 0 && (want.projectId ? r.projectId === want.projectId : r.projectId === null)).sort((a, b) => score(a) - score(b));
    }
    const spot = await this.deskIn(choices, want, except);
    if (spot) return spot;
    if (want.roomId) throw conflict('Every desk in that room is taken.', 'Make the room bigger, or choose another one.');
    const project = want.projectId ? await this.store.projects.get(want.projectId) : null;
    const room = await this.roomFor(project);
    return (await this.deskIn([room], { ...want, roomId: null, desk: null }, except)) ?? { roomId: null, desk: null };
  }

  private async deskIn(choices: Room[], want: Want, except?: string): Promise<{ roomId: string; desk: number } | null> {
    for (const pass of ['free', 'add'] as const) {
      for (const r of choices) {
        const used = await this.taken(r.id, except);
        if (want.desk !== null && want.roomId === r.id && pass === 'free') {
          if (used.has(want.desk)) throw conflict('Someone else sits at that desk.');
          if (want.desk < r.desks) return { roomId: r.id, desk: want.desk };
        }
        const free = Array.from({ length: r.desks }, (_, i) => i).find((i) => !used.has(i));
        if (free !== undefined) return { roomId: r.id, desk: free };
        if (pass === 'add' && r.desks < deskCapacity(r)) {
          const grown = await this.store.rooms.update(r.id, { desks: r.desks + 1 });
          this.bus.upsert('rooms', grown!);
          return { roomId: r.id, desk: r.desks };
        }
      }
    }
    return null;
  }

  /** Leads stand behind the counters of the lobby. Their desk number is the counter. */
  private async counter(except?: string): Promise<{ roomId: string | null; desk: number }> {
    const leads = await this.store.employees.where(`WHERE role = 'lead' AND archived_at IS NULL`);
    const used = new Set(leads.filter((l) => l.id !== except).map((l) => l.desk));
    let desk = 0;
    while (used.has(desk)) desk++;
    return { roomId: (await this.lobby()).id, desk };
  }

  /** A room for a folder, or for people without one. Large enough for a small team, and it can take more desks. */
  private async roomFor(project: Project | null): Promise<Room> {
    const kind: RoomKind = project ? 'project' : 'team';
    const base = project?.name ?? 'Studio';
    const names = new Set((await this.store.rooms.where('')).map((r) => r.name.toLowerCase()));
    let name = base;
    for (let i = 2; names.has(name.toLowerCase()); i++) name = `${base} ${i}`;
    return this.place({ name, kind, projectId: project?.id ?? null, color: project?.color ?? ROOM_KINDS[kind].color, desks: project ? 1 : 4 }, true);
  }

  /* ---------- employees ---------- */

  /** Names that are taken, or were by someone who may come back. */
  private async names(): Promise<string[]> {
    return (await this.store.db.query<{ name: string }>('SELECT name FROM employees')).map((r) => r.name);
  }

  /** Reads a name and a title out of a description. Rules only, so it is instant. */
  async suggest(description: string): Promise<{ name: string; title: string | null }> {
    const said = nameIn(description);
    return { name: said && !(await this.byName(said)) ? said : suggestName(await this.names(), hashString(description)), title: suggestTitle(description) };
  }

  hire(input: NewEmployee): Promise<Employee> {
    return this.locks.run('staff', async () => {
      const s = input.name && input.title ? null : await this.suggest(input.responsibilities || input.title);
      return this.addPerson({ ...input, name: input.name || s!.name, title: input.title || s!.title || 'Assistant', role: 'staff' });
    });
  }

  private async addPerson(input: Omit<NewEmployee, 'appearance'> & { role: EmployeeRole; appearance?: Appearance | undefined }, seed = input.name): Promise<Employee> {
    if (!this.registry.has(input.provider)) throw badRequest(`There is no provider called ${input.provider}.`);
    if (input.role !== 'lead' && (await this.byName(input.name))) throw conflict(`There is already someone called ${input.name}.`, 'Names have to be different, so you can call people by name.');
    const spot = await this.seat(input);
    const e = await this.store.employees.insert({
      ...input,
      ...spot,
      appearance: input.appearance ?? randomAppearance(seed, input.name),
      deskStyle: input.deskStyle ?? DEFAULT_DESK_STYLE,
      voice: input.voice ?? voiceOf(input.name),
      status: 'offline',
      statusDetail: input.role === 'session' ? '' : 'No session yet',
      stats: NEW_STATS,
    });
    if (input.role !== 'session') {
      this.bus.upsert('employees', e);
      void this.bus.record({ type: 'employee.changed', what: input.role === 'lead' ? `${e.name} stands at the front desk for ${this.registry.get(e.provider).label}` : `${e.name} joined as ${e.title}` }, { employeeId: e.id });
    }
    return e;
  }

  /** Whoever answers for a connected tool at the front desk. */
  addLead(provider: string): Promise<Employee | null> {
    return this.locks.run('staff', async () => {
      const [known] = await this.store.employees.where(`WHERE role = 'lead' AND provider = $1 AND archived_at IS NULL`, [provider]);
      if (known) return null;
      const p = this.registry.get(provider);
      // "Claude" and "Claude API" can stand side by side. Only the very same name is taken.
      const same = (await this.employees()).some((e) => e.name.toLowerCase() === p.lead.name.toLowerCase());
      const name = same ? `${p.lead.name} lead` : p.lead.name;
      const look = randomAppearance(p.id);
      return this.addPerson({
        role: 'lead', name, title: `${p.label} lead`, provider, departmentId: null, projectId: null, roomId: null, desk: null, personality: '', humor: 'cheerful', responsibilities: '', model: null, effort: null, autonomy: 'ask',
        appearance: { ...look, head: p.lead.head, outfit: 'suit', outfitColor: p.lead.color, accentColor: '#e9e6df', trousers: '#24324d', glasses: 'none', facialHair: 'none', headphones: false, hair: 'bald', height: 1, build: 1 },
      });
    });
  }

  /** Leads who still look the way the office once dressed them get the look that their tool has now. Whoever you changed yourself stays as they are. */
  freshenLeads(): Promise<void> {
    return this.locks.run('staff', async () => {
      for (const e of await this.store.employees.where(`WHERE role = 'lead' AND archived_at IS NULL`)) {
        const old = FORMER_LEADS[e.provider];
        if (!old || !this.registry.has(e.provider) || e.appearance.head !== old[1] || e.appearance.outfitColor !== old[2]) continue;
        const p = this.registry.get(e.provider), name = e.name === old[0] && !(await this.byName(p.lead.name)) ? p.lead.name : e.name;
        const after = await this.store.employees.update(e.id, { name, title: e.title.endsWith(' lead') ? `${p.label} lead` : e.title, appearance: { ...e.appearance, head: p.lead.head, outfitColor: p.lead.color } });
        if (after) this.bus.upsert('employees', after);
      }
    });
  }

  /** Someone who stands for a session. The same session always gets the same face, and the same name while that is free. */
  addSession(s: { provider: string; projectId: string; title: string; stored: StoredSession | null; cwd: string; model?: string | null; effort?: string | null; autonomy?: Employee['autonomy'] }): Promise<Employee> {
    return this.locks.run('staff', async () => {
      const seed = s.stored?.id ?? `${s.provider}${Date.now()}`;
      // They may have been here before, with tasks and history of their own.
      const [old] = s.stored ? await this.store.employees.where(`WHERE role = 'session' AND archived_at IS NOT NULL AND session_id IN (SELECT id FROM agent_sessions WHERE provider = $1 AND provider_session_id = $2) ORDER BY archived_at DESC LIMIT 1`, [s.provider, s.stored.id]) : [];
      if (old && !(await this.byName(old.name))) return this.unarchive(old, s.projectId);
      const e = await this.addPerson({
        role: 'session', name: suggestName(await this.names(), hashString(seed)), title: s.title, provider: s.provider, departmentId: null, projectId: s.projectId, roomId: null, desk: null,
        personality: '', humor: 'cheerful', responsibilities: '', model: s.model ?? null, effort: s.effort ?? null, autonomy: s.autonomy ?? 'ask',
      }, seed);
      if (!s.stored) {
        this.bus.upsert('employees', e);
        return e;
      }
      const record = await this.store.sessions.insert({
        employeeId: e.id, provider: s.provider, model: null, providerSessionId: s.stored.id, origin: 'attached', state: 'disconnected', cwd: s.cwd, title: s.title, gitBranch: s.stored.gitBranch,
        usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 }, createdAt: s.stored.lastModified, lastActiveAt: s.stored.lastModified,
      });
      const saved = (await this.store.employees.update(e.id, { sessionId: record.id, statusSince: s.stored.lastModified }))!;
      this.bus.upsert('sessions', record);
      this.bus.upsert('employees', saved);
      return saved;
    });
  }

  /** Someone who only stood for a session leaves without a trace, because the session itself stays where it is. */
  dropSession(id: string): Promise<void> {
    return this.locks.run('staff', async () => {
      const [e] = await this.store.employees.where(`WHERE id = $1 AND role = 'session'`, [id]);
      if (!e || this.sessions.isLive(id)) return;
      const used = await this.store.db.query(`SELECT 1 FROM usage_log WHERE employee_id = $1 UNION ALL SELECT 1 FROM tasks WHERE employee_id = $1 LIMIT 1`, [id]);
      if (used.length) await this.store.db.query('UPDATE employees SET archived_at = now(), desk = NULL WHERE id = $1', [id]);
      else {
        await this.store.db.query('DELETE FROM events WHERE employee_id = $1', [id]);
        await this.store.employees.remove(id);
      }
      this.bus.remove('employees', id);
      if (e.sessionId && !used.length) this.bus.remove('sessions', e.sessionId);
    });
  }

  edit(id: string, p: z.output<typeof employeePatchSchema>): Promise<Employee> {
    return this.locks.run('staff', () => this.changePerson(id, p));
  }
  private async changePerson(id: string, p: z.output<typeof employeePatchSchema>): Promise<Employee> {
    const before = await this.employee(id);
    const { confirmProviderChange, ...patch } = p;
    if (patch.name && patch.name !== before.name) {
      const other = await this.byName(patch.name);
      if (other && other.id !== id) throw conflict(`There is already someone called ${patch.name}.`);
    }
    const provider = patch.provider !== undefined && patch.provider !== before.provider ? patch.provider : null;
    if (provider) {
      if (before.role === 'lead') throw badRequest(`${before.name} stands for ${this.registry.get(before.provider).label}.`, 'Every connected AI has somebody of its own at the front desk.');
      if (before.role === 'session') throw badRequest(`${before.name} stands for a session of ${this.registry.get(before.provider).label}, which another AI cannot open.`, 'Use "Switch the AI" in the conversation. The other one then begins a session that knows what was said.');
      this.registry.get(provider);
      if (before.sessionId && !confirmProviderChange) throw new AppError(409, `Changing the provider disconnects ${before.name}'s current session.`, { code: 'confirm_provider_change', hint: 'The session itself is kept and can be connected again later.' });
      if (this.sessions.isLive(id)) await this.sessions.disconnect(id);
    }
    if (before.role === 'lead') {
      delete patch.roomId;
      delete patch.desk;
    }
    const seat = { role: before.role, departmentId: patch.departmentId !== undefined ? patch.departmentId : before.departmentId, projectId: patch.projectId !== undefined ? patch.projectId : before.projectId };
    const moves = (patch.roomId !== undefined && patch.roomId !== before.roomId) || (patch.desk !== undefined && patch.desk !== null && patch.desk !== before.desk);
    // Rooms belong to folders, so whoever changes the folder changes the room, unless you chose one yourself.
    const follows = !moves && before.role === 'staff' && seat.projectId !== before.projectId;
    const spot = moves ? await this.seat({ ...seat, roomId: patch.roomId === undefined ? before.roomId : patch.roomId, desk: patch.desk ?? null }, id) : follows ? await this.seat({ ...seat, roomId: null, desk: null }, id) : {};
    const after = await this.store.employees.update(id, { ...patch, ...spot, ...(provider ? { sessionId: null, model: patch.model ?? null, effort: patch.effort ?? null, statusDetail: 'No session yet', status: 'offline' as const } : {}) } as Partial<Employee>);
    if (!after) throw notFound('That employee');
    try {
      await this.sessions.profileChanged(after, before);
    } catch (e) {
      // The runtime refused, so the profile must not claim otherwise.
      const undone = await this.store.employees.update(id, { model: before.model, effort: before.effort, autonomy: before.autonomy });
      if (undone) this.bus.upsert('employees', undone);
      throw e;
    }
    const said: string[] = [];
    if (after.title !== before.title && after.role !== 'session') said.push(`is now ${after.title}`);
    if (after.roomId !== before.roomId) said.push(after.roomId ? `moved to ${(await this.store.rooms.get(after.roomId))?.name}` : 'gave up their desk');
    if (after.projectId !== before.projectId) said.push(after.projectId ? `now works on ${(await this.store.projects.get(after.projectId))?.name}` : 'left their project');
    if (provider) said.push(`now runs on ${this.registry.get(provider).label}`);
    if (said.length) void this.bus.record({ type: 'employee.changed', what: `${after.name} ${said.join(', ')}` }, { employeeId: id });
    return after;
  }

  /** Removes someone from the office. Their session and their files are left alone. */
  async letGo(id: string, stopWork: boolean): Promise<{ name: string; providerSessionId: string | null; provider: string; workspace: string | null }> {
    const e = await this.employee(id);
    if (e.role === 'lead' && this.registry.isReady(e.provider)) throw conflict(`${e.name} answers for ${this.registry.get(e.provider).label} while it is connected.`, 'Change how they look or work instead.');
    if (this.sessions.isBusy(id) && !this.sessions.isObserved(id) && !stopWork) throw new AppError(409, `${e.name} is working right now.`, { code: 'busy', hint: 'Stop the work first, or confirm that it may be interrupted.' });
    const s = e.sessionId ? await this.store.sessions.get(e.sessionId) : null;
    if (this.sessions.isLive(id)) await this.sessions.disconnect(id);
    await this.store.db.query('UPDATE employees SET archived_at = now(), desk = NULL WHERE id = $1', [id]);
    await this.store.db.query(`UPDATE tasks SET employee_id = NULL, status = 'backlog' WHERE employee_id = $1 AND status IN ('queued','blocked','running')`, [id]);
    this.bus.remove('employees', id);
    this.bus.upsert('tasks', ...(await this.store.tasks.where(`WHERE status = 'backlog'`)));
    void this.bus.record({ type: 'employee.changed', what: `${e.name} left the office. Their session and files were kept.` });
    return { name: e.name, provider: e.provider, providerSessionId: s?.providerSessionId ?? null, workspace: s?.cwd ?? null };
  }

  /** Whom you hired and let go. Those who stood for a session are found with the sessions. */
  async former(): Promise<FormerEmployee[]> {
    const rows = await this.store.db.query(`SELECT id, archived_at FROM employees WHERE archived_at IS NOT NULL AND role = 'staff' ORDER BY archived_at DESC LIMIT 200`);
    const people = new Map((await this.store.employees.where('WHERE id = ANY($1::uuid[])', [rows.map((r) => r.id)])).map((e) => [e.id, e]));
    return rows.map((r) => {
      const e = people.get(r.id as string)!;
      return { id: e.id, name: e.name, title: e.title, appearance: e.appearance, provider: e.provider, leftAt: r.archived_at as string, tasksDone: e.stats.tasksDone, hasSession: e.sessionId !== null };
    });
  }

  /** Gives someone who left a desk again. They still have their session, history and files. */
  bringBack(id: string): Promise<Employee> {
    return this.locks.run('staff', async () => {
      const [e] = await this.store.employees.where('WHERE id = $1 AND archived_at IS NOT NULL', [id]);
      if (!e) throw notFound('That former employee');
      if (await this.byName(e.name)) throw conflict(`Someone else is called ${e.name} now.`, 'Give them another name first. Names have to be different, so you can call people by name.');
      const back = await this.unarchive(e, e.projectId);
      void this.bus.record({ type: 'employee.changed', what: `${e.name} is back in the office` }, { employeeId: id });
      return back;
    });
  }
  private async unarchive(e: Employee, projectId: string | null): Promise<Employee> {
    const spot = await this.seat({ role: e.role, roomId: null, desk: null, departmentId: e.departmentId, projectId });
    await this.store.db.query('UPDATE employees SET archived_at = NULL WHERE id = $1', [e.id]);
    const back = (await this.store.employees.update(e.id, { ...spot, projectId, currentTaskId: null, currentTool: null, status: 'offline', statusDetail: e.role === 'session' ? '' : e.sessionId ? 'Back in the office, not connected yet' : 'No session yet', statusSince: new Date().toISOString() }))!;
    this.bus.upsert('employees', back);
    return back;
  }

  /* ---------- floors ---------- */

  private floors(): Promise<Floor[]> {
    return this.store.floors.where('ORDER BY level');
  }
  addFloor(name: string): Promise<Floor> {
    return this.locks.run('plan', () => this.newFloor(name));
  }
  private async newFloor(name: string): Promise<Floor> {
    const level = Math.max(-1, ...(await this.floors()).map((f) => f.level)) + 1;
    const f = await this.store.floors.insert({ name: name || (level === 0 ? 'Ground floor' : `Floor ${level}`), level });
    this.bus.upsert('floors', f);
    return f;
  }
  async editFloor(id: string, name: string): Promise<Floor> {
    if (!name) throw badRequest('Enter a name.');
    const f = await this.store.floors.update(id, { name });
    if (!f) throw notFound('That floor');
    this.bus.upsert('floors', f);
    return f;
  }
  /** The floors above move down by one. */
  removeFloor(id: string): Promise<void> {
    return this.locks.run('plan', async () => {
      const f = await this.store.floors.get(id);
      if (!f) throw notFound('That floor');
      if (f.level === 0) throw badRequest('The ground floor carries all the others.');
      if ((await this.store.rooms.where('WHERE floor_id = $1', [id])).length) throw conflict('There are still rooms on this floor.', 'Move them to another floor or remove them first.');
      await this.store.floors.remove(id);
      this.bus.remove('floors', id);
      for (const up of (await this.floors()).filter((x) => x.level > f.level)) this.bus.upsert('floors', (await this.store.floors.update(up.id, { level: up.level - 1, ...(up.name === `Floor ${up.level}` ? { name: `Floor ${up.level - 1}` } : {}) }))!);
    });
  }

  /** The lobby is always there. When somebody removed it, a new one is built. */
  lobby(): Promise<Room> {
    return this.locks.run('plan', async () => {
      const rooms = await this.store.rooms.where('ORDER BY created_at');
      const known = rooms.find(isOpen);
      if (known) return known;
      const ground = (await this.floors())[0] ?? (await this.newFloor(''));
      const here = rooms.filter((r) => r.floorId === ground.id);
      const saved = await this.store.rooms.insert({ ...(here.length ? lobbyFor(here) : STARTER_ROOMS[0]!), floorId: ground.id, departmentId: null, projectId: null });
      this.bus.upsert('rooms', saved);
      return saved;
    });
  }
  async starterRooms(): Promise<void> {
    const ground = (await this.floors())[0] ?? (await this.addFloor(''));
    for (const r of STARTER_ROOMS) this.bus.upsert('rooms', await this.store.rooms.insert({ ...r, floorId: ground.id, departmentId: null, projectId: null }));
  }

  /* ---------- rooms ---------- */

  async addRoom(input: z.output<typeof roomCreateSchema>): Promise<Room> {
    const { path: folder, ...rest } = input;
    if (rest.kind === 'lobby') throw badRequest('There is one front desk, and it is already there.');
    const project = folder ? await this.folderProject(await this.folder(folder, ''), false) : null;
    const room = await this.place({ ...rest, ...(project ? { projectId: project.id, color: rest.color ?? project.color } : {}) }, false);
    // Whoever works for this folder and has no desk yet moves in.
    await this.seatHomeless();
    return room;
  }

  /** Puts a room where there is space: on the wished floor, else on the first one with room for it, else on a new one. */
  private place(input: Omit<z.output<typeof roomCreateSchema>, 'path'>, auto: boolean): Promise<Room> {
    return this.locks.run('plan', async () => {
      const kind = ROOM_KINDS[input.kind as RoomKind];
      const rooms = await this.store.rooms.where('');
      const floors = await this.floors();
      const w = input.w ?? kind.w, d = input.d ?? kind.d;
      const on = (id: string) => rooms.filter((r) => r.floorId === id);
      let floorId = input.floorId, spot = input.x !== undefined && input.z !== undefined ? { x: input.x, z: input.z, doorSide: input.doorSide ?? ('s' as const) } : null;
      if (floorId) {
        if (!floors.some((f) => f.id === floorId)) throw notFound('That floor');
        spot ??= suggestSpot(on(floorId), w, d);
      } else {
        for (const f of floors) if (!spot && (spot = spotOnFloor(on(f.id), w, d))) floorId = f.id;
        floorId ??= (await this.newFloor('')).id;
        spot ??= { x: 0, z: 0, doorSide: 's' };
      }
      const draft = { id: 'new', name: input.name.slice(0, 60), kind: input.kind, floorId, departmentId: input.departmentId ?? null, projectId: input.projectId ?? null, ...spot, w, d, doorAt: input.doorAt ?? 0.5, color: input.color ?? kind.color, floor: input.floor ?? kind.floor, desks: 0 } as Room;
      draft.desks = Math.min(input.desks ?? kind.desks, deskCapacity(draft));
      this.refuseBroken([...on(floorId), draft], 'new');
      const { id: _id, ...values } = draft;
      const r = await this.store.rooms.insert({ ...values, auto });
      this.bus.upsert('rooms', r);
      return r;
    });
  }

  private refuseBroken(rooms: Room[], id?: string): void {
    const bad = checkPlan(rooms).find((p) => p.level === 'error' && (!id || p.roomId === id));
    if (bad) throw badRequest(bad.text);
  }

  async editRoom(id: string, p: Partial<z.output<typeof roomSchema>>): Promise<Room> {
    const rooms = await this.store.rooms.where('');
    const old = rooms.find((r) => r.id === id);
    if (!old) throw notFound('That room');
    if (p.kind && (p.kind === 'lobby') !== isOpen(old)) throw badRequest(isOpen(old) ? 'The front desk stays the front desk.' : 'There is one front desk, and it is already there.');
    const next = { ...old, ...p } as Room;
    if (p.floorId && p.floorId !== old.floorId) {
      if (isOpen(old)) throw badRequest('The front desk stays on the ground floor.');
      if (!(await this.store.floors.get(p.floorId))) throw notFound('That floor');
      if (p.x === undefined || p.z === undefined) Object.assign(next, suggestSpot(rooms.filter((r) => r.floorId === p.floorId), next.w, next.d));
    }
    if (p.desks === undefined) next.desks = Math.min(next.desks, deskCapacity(next));
    this.refuseBroken(rooms.filter((r) => r.floorId === next.floorId && r.id !== id).concat(next), id);
    const { id: _id, ...values } = next;
    const saved = (await this.store.rooms.update(id, { ...values, auto: false }))!;
    this.bus.upsert('rooms', saved);
    await this.reseat(saved);
    return saved;
  }

  /** Saves the plan of a floor at once, so rooms can swap places. */
  async savePlan(plan: z.output<typeof planSchema>): Promise<Room[]> {
    if (!(await this.store.floors.get(plan.floorId))) throw notFound('That floor');
    const all = await this.store.rooms.where(''), old = all.filter((r) => r.floorId === plan.floorId);
    const rooms = plan.rooms.map((r) => ({ ...r, floorId: plan.floorId })) as Room[];
    if (rooms.filter(isOpen).length !== old.filter(isOpen).length) throw badRequest('The front desk has to stay on the ground floor.');
    for (const r of rooms) r.desks = Math.min(r.desks, deskCapacity(r));
    this.refuseBroken(rooms);
    const known = new Set(old.map((r) => r.id)), keep = new Set(rooms.map((r) => r.id));
    const saved: Room[] = [];
    await this.store.db.tx(async (t) => {
      for (const r of rooms) {
        const { id, ...v } = r;
        saved.push(known.has(id) ? (await this.store.rooms.update(id, { ...v, auto: false }, t))! : await this.store.rooms.insert(v, t));
      }
      for (const r of old) if (!keep.has(r.id)) {
        await t.query('UPDATE employees SET room_id = NULL, desk = NULL WHERE room_id = $1', [r.id]);
        await this.store.rooms.remove(r.id, t);
      }
    });
    this.bus.remove('rooms', ...old.filter((r) => !keep.has(r.id)).map((r) => r.id));
    this.bus.upsert('rooms', ...saved);
    for (const r of saved) await this.reseat(r);
    await this.seatHomeless();
    return saved;
  }

  async removeRoom(id: string): Promise<void> {
    const r = await this.store.rooms.get(id);
    if (!r) throw notFound('That room');
    if (isOpen(r)) throw badRequest('The front desk stays, because your AIs stand there.');
    await this.store.db.query('UPDATE employees SET room_id = NULL, desk = NULL WHERE room_id = $1', [id]);
    await this.store.rooms.remove(id);
    this.bus.remove('rooms', id);
    await this.seatHomeless();
  }

  /** Takes away what the office made for folders that nobody works in any more. */
  tidy(): Promise<void> {
    return this.locks.run('staff', async () => {
      const { db } = this.store;
      const rooms = await db.query<{ id: string }>(`DELETE FROM rooms r WHERE auto AND NOT EXISTS (SELECT 1 FROM employees WHERE room_id = r.id AND archived_at IS NULL) RETURNING id`);
      this.bus.remove('rooms', ...rooms.map((r) => r.id));
      const projects = await db.query<{ id: string }>(`DELETE FROM projects p WHERE auto AND NOT EXISTS (SELECT 1 FROM employees WHERE project_id = p.id AND archived_at IS NULL) AND NOT EXISTS (SELECT 1 FROM tasks WHERE project_id = p.id) AND NOT EXISTS (SELECT 1 FROM rooms WHERE project_id = p.id) RETURNING id`);
      this.bus.remove('projects', ...projects.map((p) => p.id));
      // Empty floors at the top go too, unless you gave them a name.
      for (const f of (await this.floors()).reverse()) {
        if (f.level === 0 || f.name !== `Floor ${f.level}` || (await this.store.rooms.where('WHERE floor_id = $1 LIMIT 1', [f.id])).length) break;
        const [made] = await db.query<{ fresh: boolean }>(`SELECT created_at > now() - interval '1 day' AS fresh FROM floors WHERE id = $1`, [f.id]);
        if (made?.fresh) break;
        await this.store.floors.remove(f.id);
        this.bus.remove('floors', f.id);
      }
    });
  }

  /** People whose desk disappeared get another one. */
  private async reseat(r: Room): Promise<void> {
    if (isOpen(r)) return;
    const count = deskSlots(r).length;
    const lost = await this.store.employees.where('WHERE room_id = $1 AND archived_at IS NULL AND (desk IS NULL OR desk >= $2)', [r.id, count]);
    for (const e of lost) {
      await this.store.db.query('UPDATE employees SET room_id = NULL, desk = NULL WHERE id = $1', [e.id]);
    }
    if (lost.length) await this.seatHomeless();
  }
  private seatHomeless(): Promise<void> {
    return this.locks.run('staff', async () => {
      for (const e of await this.store.employees.where('WHERE room_id IS NULL AND archived_at IS NULL ORDER BY created_at')) {
        const spot = await this.seat({ role: e.role, roomId: null, desk: null, departmentId: e.departmentId, projectId: e.projectId });
        const saved = await this.store.employees.update(e.id, spot);
        if (saved) await this.sessions.profileChanged(saved, e);
      }
    });
  }

  /* ---------- departments and projects ---------- */

  async addDepartment(d: z.output<typeof departmentSchema>): Promise<Department> {
    const saved = await this.store.departments.insert(d);
    this.bus.upsert('departments', saved);
    return saved;
  }
  async editDepartment(id: string, d: Partial<z.output<typeof departmentSchema>>): Promise<Department> {
    const saved = await this.store.departments.update(id, d as Partial<Department>);
    if (!saved) throw notFound('That department');
    this.bus.upsert('departments', saved);
    return saved;
  }
  async removeDepartment(id: string): Promise<void> {
    const people = await this.store.employees.where('WHERE department_id = $1 AND archived_at IS NULL', [id]);
    const rooms = await this.store.rooms.where('WHERE department_id = $1', [id]);
    if (!(await this.store.departments.remove(id))) throw notFound('That department');
    this.bus.remove('departments', id);
    for (const e of people) await this.sessions.profileChanged({ ...e, departmentId: null }, e);
    this.bus.upsert('rooms', ...rooms.map((r) => ({ ...r, departmentId: null })));
  }

  async addProject(p: z.output<typeof projectSchema>): Promise<Project> {
    if ((await this.store.projects.where('WHERE lower(name) = lower($1)', [p.name])).length) throw conflict(`There is already a project called ${p.name}.`);
    const workspacePath = await this.folder(p.workspacePath, p.name);
    const saved = await this.store.projects.insert({ name: p.name, description: p.description, color: p.color ?? pickColor(p.name), status: 'active', workspacePath });
    this.bus.upsert('projects', saved);
    return saved;
  }

  /** The project of a folder. The first one that points there wins. */
  folderProject(dir: string, auto: boolean, called?: string): Promise<Project> {
    return this.locks.run('projects', async () => {
      const all = await this.store.projects.where('ORDER BY created_at');
      const known = all.find((p) => samePath(p.workspacePath, dir));
      if (known) return known;
      const names = new Set(all.map((p) => p.name.toLowerCase()));
      const own = (called ?? baseName(dir)).slice(0, 60) || dir.slice(0, 60);
      let name = own;
      if (names.has(name.toLowerCase())) name = `${baseName(path.dirname(dir))}/${own}`.slice(0, 60);
      for (let i = 2; names.has(name.toLowerCase()); i++) name = `${own.slice(0, 55)} ${i}`;
      const saved = await this.store.projects.insert({ name, description: '', color: pickColor(dir, all.map((p) => p.color)), status: 'active', workspacePath: dir, auto });
      this.bus.upsert('projects', saved);
      return saved;
    });
  }

  private async folder(wanted: string, name: string): Promise<string> {
    if (wanted) {
      if (!path.isAbsolute(wanted)) throw badRequest('Give the full path of the project folder.', process.platform === 'win32' ? 'For example C:\\Users\\you\\code\\my-app' : 'For example /home/you/code/my-app');
      const st = await fs.stat(wanted).catch(() => null);
      if (!st?.isDirectory()) throw badRequest(`There is no folder at ${wanted}.`);
      return path.resolve(wanted);
    }
    const root = path.join(this.config.dataDir, 'workspaces');
    let dir = path.join(root, slugify(name));
    for (let i = 2; await fs.stat(dir).catch(() => null); i++) dir = path.join(root, `${slugify(name)}-${i}`);
    await fs.mkdir(dir, { recursive: true }).catch((e) => {
      throw new AppError(500, `The project folder could not be created: ${errorMessage(e)}`);
    });
    return dir;
  }
  /** Checks a folder somebody typed in. */
  checkFolder(dir: string): Promise<string> {
    return this.folder(dir, '');
  }

  async editProject(id: string, p: z.output<typeof projectPatchSchema>): Promise<Project> {
    const { workspacePath, ...rest } = p;
    const saved = await this.store.projects.update(id, { ...rest, auto: false, ...(workspacePath ? { workspacePath: await this.folder(workspacePath, '') } : {}) } as Partial<Project>);
    if (!saved) throw notFound('That project');
    this.bus.upsert('projects', saved);
    return saved;
  }
  /** Removes the project from the office. Its folder is never deleted. */
  async removeProject(id: string): Promise<{ workspacePath: string }> {
    const p = await this.store.projects.get(id);
    if (!p) throw notFound('That project');
    const running = await this.store.tasks.where(`WHERE project_id = $1 AND status = 'running'`, [id]);
    if (running.length) throw conflict('Someone is working on this project right now.', 'Stop its running tasks first.');
    const people = await this.store.employees.where('WHERE project_id = $1 AND archived_at IS NULL', [id]);
    const rooms = await this.store.rooms.where('WHERE project_id = $1', [id]);
    const tasks = await this.store.tasks.where('WHERE project_id = $1', [id]);
    await this.store.projects.remove(id);
    this.bus.remove('projects', id);
    for (const e of people) await this.sessions.profileChanged({ ...e, projectId: null }, e);
    this.bus.upsert('rooms', ...rooms.map((r) => ({ ...r, projectId: null })));
    this.bus.upsert('tasks', ...tasks.map((t) => ({ ...t, projectId: null })));
    return { workspacePath: p.workspacePath };
  }
}
