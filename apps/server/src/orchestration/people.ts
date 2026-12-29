import { promises as fs } from 'node:fs';
import path from 'node:path';
import {
  CLOTH_COLORS, DEFAULT_DESK_STYLE, ROOM_KINDS, checkPlan, deskCapacity, deskSlots, hashString, randomAppearance, slugify, suggestSpot,
  type Department, type Employee, type EmployeeStats, type FormerEmployee, type Project, type Room, type RoomKind,
} from '@agentverse/shared';
import type { z } from 'zod';
import type { departmentSchema, employeeCreateSchema, employeePatchSchema, planSchema, projectPatchSchema, projectSchema, roomCreateSchema, roomSchema } from '@agentverse/shared';
import type { Config } from '../config.ts';
import type { Store } from '../db/store.ts';
import type { Live } from '../events/live.ts';
import { KeyedLock } from '../lib/async.ts';
import { AppError, badRequest, conflict, errorMessage, notFound } from '../lib/errors.ts';
import type { ProviderRegistry } from '../providers/registry.ts';
import type { SessionManager } from '../sessions/manager.ts';

const NEW_STATS: EmployeeStats = { tasksDone: 0, tasksFailed: 0, turns: 0, toolCalls: 0, filesChanged: 0, inputTokens: 0, outputTokens: 0, costUsd: 0, costIncomplete: false, busyMs: 0 };
const pickColor = (s: string): string => CLOTH_COLORS[hashString(s) % CLOTH_COLORS.length] as string;

/** Employees, rooms, departments and projects. */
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

  /** Finds a desk, adding one to the room when there is space for it. */
  private async seat(want: { roomId: string | null; desk: number | null; departmentId: string | null; projectId: string | null }, except?: string): Promise<{ roomId: string | null; desk: number | null }> {
    const rooms = await this.store.rooms.where('ORDER BY created_at');
    const fits = (r: Room) => deskCapacity(r) > 0;
    let choices: Room[];
    if (want.roomId) {
      const r = rooms.find((x) => x.id === want.roomId);
      if (!r) throw notFound('That room');
      if (!fits(r)) throw badRequest(`${r.name} has no space for desks.`);
      choices = [r];
    } else {
      const score = (r: Room) => (want.projectId && r.projectId === want.projectId ? 0 : want.departmentId && r.departmentId === want.departmentId ? 1 : r.kind === 'private' ? 3 : 2);
      choices = rooms.filter(fits).sort((a, b) => score(a) - score(b));
    }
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
    if (want.roomId) throw conflict('Every desk in that room is taken.', 'Make the room bigger, or choose another one.');
    return { roomId: null, desk: null };
  }

  /* ---------- employees ---------- */

  hire(input: z.output<typeof employeeCreateSchema>): Promise<Employee> {
    return this.locks.run('staff', () => this.addPerson(input));
  }
  private async addPerson(input: z.output<typeof employeeCreateSchema>): Promise<Employee> {
    if (!this.registry.has(input.provider)) throw badRequest(`There is no provider called ${input.provider}.`);
    if (await this.byName(input.name)) throw conflict(`There is already someone called ${input.name}.`, 'Names have to be different, so you can call people by name.');
    const spot = await this.seat(input);
    const e = await this.store.employees.insert({
      ...input,
      ...spot,
      appearance: input.appearance ?? randomAppearance(input.name),
      deskStyle: input.deskStyle ?? DEFAULT_DESK_STYLE,
      voice: input.voice ?? { enabled: true, voice: '', pitch: 0.85 + (hashString(input.name) % 40) / 100, rate: 0.95 + (hashString(input.name + 'r') % 15) / 100, volume: 1 },
      status: 'offline',
      statusDetail: 'No session yet',
      stats: NEW_STATS,
    });
    this.bus.upsert('employees', e);
    void this.bus.record({ type: 'employee.changed', what: `${e.name} joined as ${e.title}` }, { employeeId: e.id, demo: this.registry.get(e.provider).demo });
    return e;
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
      this.registry.get(provider);
      if (before.sessionId && !confirmProviderChange) throw new AppError(409, `Changing the provider disconnects ${before.name}'s current session.`, { code: 'confirm_provider_change', hint: 'The session itself is kept and can be connected again later.' });
      if (this.sessions.isLive(id)) await this.sessions.disconnect(id);
    }
    const moves = (patch.roomId !== undefined && patch.roomId !== before.roomId) || (patch.desk !== undefined && patch.desk !== null && patch.desk !== before.desk);
    const spot = moves ? (patch.roomId === null ? { roomId: null, desk: null } : await this.seat({ roomId: patch.roomId ?? before.roomId, desk: patch.desk ?? null, departmentId: null, projectId: null }, id)) : {};
    const after = await this.store.employees.update(id, { ...patch, ...spot, ...(provider ? { sessionId: null, model: patch.model ?? null, statusDetail: 'No session yet', status: 'offline' as const } : {}) } as Partial<Employee>);
    if (!after) throw notFound('That employee');
    try {
      await this.sessions.profileChanged(after, before);
    } catch (e) {
      // The runtime refused, so the profile must not claim otherwise.
      const undone = await this.store.employees.update(id, { model: before.model, autonomy: before.autonomy });
      if (undone) this.bus.upsert('employees', undone);
      throw e;
    }
    const said: string[] = [];
    if (after.title !== before.title) said.push(`is now ${after.title}`);
    if (after.roomId !== before.roomId) said.push(after.roomId ? `moved to ${(await this.store.rooms.get(after.roomId))?.name}` : 'gave up their desk');
    if (after.projectId !== before.projectId) said.push(after.projectId ? `now works on ${(await this.store.projects.get(after.projectId))?.name}` : 'left their project');
    if (provider) said.push(`now runs on ${this.registry.get(provider).label}`);
    if (said.length) void this.bus.record({ type: 'employee.changed', what: `${after.name} ${said.join(', ')}` }, { employeeId: id });
    return after;
  }

  /** Removes someone from the office. Their session and their files are left alone. */
  async letGo(id: string, stopWork: boolean): Promise<{ name: string; providerSessionId: string | null; provider: string; workspace: string | null }> {
    const e = await this.employee(id);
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

  async former(): Promise<FormerEmployee[]> {
    const rows = await this.store.db.query('SELECT id, archived_at FROM employees WHERE archived_at IS NOT NULL ORDER BY archived_at DESC LIMIT 200');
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
      const spot = await this.seat({ roomId: null, desk: null, departmentId: e.departmentId, projectId: e.projectId });
      await this.store.db.query('UPDATE employees SET archived_at = NULL WHERE id = $1', [id]);
      const back = (await this.store.employees.update(id, { ...spot, currentTaskId: null, currentTool: null, status: 'offline', statusDetail: e.sessionId ? 'Back in the office, not connected yet' : 'No session yet', statusSince: new Date().toISOString() }))!;
      this.bus.upsert('employees', back);
      void this.bus.record({ type: 'employee.changed', what: `${e.name} is back in the office` }, { employeeId: id, demo: this.registry.has(e.provider) && this.registry.get(e.provider).demo });
      return back;
    });
  }

  /* ---------- rooms ---------- */

  async addRoom(input: z.output<typeof roomCreateSchema>): Promise<Room> {
    const kind = ROOM_KINDS[input.kind as RoomKind];
    const rooms = await this.store.rooms.where('');
    const w = input.w ?? kind.w, d = input.d ?? kind.d;
    const spot = input.x !== undefined && input.z !== undefined ? { x: input.x, z: input.z, doorSide: input.doorSide ?? ('s' as const) } : suggestSpot(rooms, w, d);
    const base = { name: input.name, kind: input.kind, departmentId: input.departmentId ?? null, projectId: input.projectId ?? null, ...spot, w, d, doorAt: input.doorAt ?? 0.5, color: input.color ?? kind.color, floor: input.floor ?? kind.floor };
    const draft = { ...base, id: 'new', desks: 0 } as Room;
    draft.desks = Math.min(input.desks ?? kind.desks, deskCapacity(draft));
    this.refuseBroken([...rooms, draft], 'new');
    const { id: _id, ...values } = draft;
    const r = await this.store.rooms.insert(values);
    this.bus.upsert('rooms', r);
    return r;
  }

  private refuseBroken(rooms: Room[], id?: string): void {
    const bad = checkPlan(rooms).find((p) => p.level === 'error' && (!id || p.roomId === id));
    if (bad) throw badRequest(bad.text);
  }

  async editRoom(id: string, p: Partial<z.output<typeof roomSchema>>): Promise<Room> {
    const rooms = await this.store.rooms.where('');
    const old = rooms.find((r) => r.id === id);
    if (!old) throw notFound('That room');
    const next = { ...old, ...p } as Room;
    if (p.desks === undefined) next.desks = Math.min(next.desks, deskCapacity(next));
    this.refuseBroken(rooms.map((r) => (r.id === id ? next : r)), id);
    const saved = (await this.store.rooms.update(id, { ...p, desks: next.desks } as Partial<Room>))!;
    this.bus.upsert('rooms', saved);
    await this.reseat(saved);
    return saved;
  }

  /** Saves a whole floor plan at once, so rooms can swap places. */
  async savePlan(plan: z.output<typeof planSchema>): Promise<Room[]> {
    const old = await this.store.rooms.where('');
    const rooms = plan.rooms.map((r) => ({ ...r })) as Room[];
    for (const r of rooms) r.desks = Math.min(r.desks, deskCapacity(r));
    this.refuseBroken(rooms);
    const known = new Set(old.map((r) => r.id));
    const saved: Room[] = [];
    await this.store.db.tx(async (t) => {
      for (const r of rooms) {
        const { id, ...v } = r;
        saved.push(known.has(id) ? (await this.store.rooms.update(id, v, t))! : await this.store.rooms.insert(v, t));
      }
      const keep = new Set(rooms.map((r) => r.id));
      for (const r of old) if (!keep.has(r.id)) {
        await t.query('UPDATE employees SET room_id = NULL, desk = NULL WHERE room_id = $1', [r.id]);
        await this.store.rooms.remove(r.id, t);
      }
    });
    const keep = new Set(rooms.map((r) => r.id));
    this.bus.remove('rooms', ...old.filter((r) => !keep.has(r.id)).map((r) => r.id));
    this.bus.upsert('rooms', ...saved);
    for (const r of saved) await this.reseat(r);
    await this.seatHomeless();
    return saved;
  }

  async removeRoom(id: string): Promise<void> {
    if (!(await this.store.rooms.get(id))) throw notFound('That room');
    await this.store.db.query('UPDATE employees SET room_id = NULL, desk = NULL WHERE room_id = $1', [id]);
    await this.store.rooms.remove(id);
    this.bus.remove('rooms', id);
    await this.seatHomeless();
  }

  /** People whose desk disappeared get another one. */
  private async reseat(r: Room): Promise<void> {
    const count = deskSlots(r).length;
    const lost = await this.store.employees.where('WHERE room_id = $1 AND archived_at IS NULL AND (desk IS NULL OR desk >= $2)', [r.id, count]);
    for (const e of lost) {
      await this.store.db.query('UPDATE employees SET room_id = NULL, desk = NULL WHERE id = $1', [e.id]);
    }
    if (lost.length) await this.seatHomeless();
  }
  private seatHomeless(): Promise<void> {
    return this.locks.run('staff', () => this.findDesks());
  }
  private async findDesks(): Promise<void> {
    for (const e of await this.store.employees.where('WHERE room_id IS NULL AND archived_at IS NULL ORDER BY created_at')) {
      const spot = await this.seat({ roomId: null, desk: null, departmentId: e.departmentId, projectId: e.projectId });
      const saved = await this.store.employees.update(e.id, spot);
      if (saved) await this.sessions.profileChanged(saved, e);
    }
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

  async editProject(id: string, p: z.output<typeof projectPatchSchema>): Promise<Project> {
    const { workspacePath, ...rest } = p;
    const saved = await this.store.projects.update(id, { ...rest, ...(workspacePath ? { workspacePath: await this.folder(workspacePath, '') } : {}) } as Partial<Project>);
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
