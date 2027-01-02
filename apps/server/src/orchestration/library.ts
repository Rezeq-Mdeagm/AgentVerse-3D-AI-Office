import { promises as fs } from 'node:fs';
import os from 'node:os';
import type { z } from 'zod';
import { baseName, headline, type CompanySettings, type Employee, type FolderSessions, type FoundSession, type Library as LibraryView, type Sender, type SessionRecord, type sessionCreateSchema } from '@agentverse/shared';
import type { Store } from '../db/store.ts';
import type { Live } from '../events/live.ts';
import { KeyedLock } from '../lib/async.ts';
import { AppError, conflict, errorMessage, notFound } from '../lib/errors.ts';
import { isInside, pathKey } from '../lib/files.ts';
import type { Log } from '../lib/log.ts';
import type { ProviderRegistry } from '../providers/registry.ts';
import type { StoredSession } from '../providers/types.ts';
import type { SessionManager } from '../sessions/manager.ts';
import type { People } from './people.ts';

interface Found extends StoredSession {
  provider: string;
  open: 'busy' | 'idle' | null;
}
interface Folder {
  path: string | null;
  sessions: Found[];
}
interface Holder {
  employee: Pick<Employee, 'id' | 'name' | 'role'>;
  record: SessionRecord;
  /** Still works here, and this is the session they work in. */
  current: boolean;
}

const EVERY_MS = 5000;
/** How often a full look is taken. In between, only the latest sessions are looked at. */
const FULL_MS = 60_000;
const LATEST = 60;
const ALL = 3000;
/** Rooms for hundreds of sessions would help nobody. The rest is on the list, one click away from a desk. */
const MAX_PEOPLE = 60;
const MAX_WATCHED = 12;

const keyOf = (s: { provider: string; id: string }): string => `${s.provider}|${s.id}`;
/** Sessions in a worktree of Claude Code belong to the project the worktree was made from. */
export const folderOf = (cwd: string): string => cwd.replace(/[\\/]\.claude[\\/]worktrees[\\/].*$/, '');

/**
 * Looks at the sessions that Claude Code, Codex and others keep on this computer, and gives them a place in the
 * office: every folder is a room, and the latest sessions of a folder are the people in it. It never changes a session.
 */
export class Library {
  private readonly found = new Map<string, Found>();
  private readonly marks = new Map<string, 'seat' | 'away'>();
  private readonly hidden = new Set<string>();
  private readonly onDisk = new Map<string, { ok: boolean; at: number }>();
  /** When a tool that had nothing to say is asked again. */
  private readonly later = new Map<string, number>();
  private readonly locks = new KeyedLock();
  private scannedAt: string | null = null;
  private lastFull = 0;
  private timer: NodeJS.Timeout | null = null;
  private stopped = false;
  private readonly store: Store;
  private readonly bus: Live;
  private readonly people: People;
  private readonly sessions: SessionManager;
  private readonly registry: ProviderRegistry;
  private readonly settings: () => CompanySettings;
  private readonly dataDir: string;
  private readonly log: Log;
  /** Whether anyone looks at the office. Otherwise there is no hurry. */
  watched: () => boolean = () => false;
  /** False until the office has an owner. Nobody moves into a building that is not there yet. */
  open = true;

  constructor(d: { store: Store; bus: Live; people: People; sessions: SessionManager; registry: ProviderRegistry; settings: () => CompanySettings; dataDir: string; log: Log }) {
    this.store = d.store;
    this.bus = d.bus;
    this.people = d.people;
    this.sessions = d.sessions;
    this.registry = d.registry;
    this.settings = d.settings;
    this.dataDir = d.dataDir;
    this.log = d.log;
  }

  async start(): Promise<void> {
    for (const m of await this.store.db.query<{ provider: string; session_id: string; mark: 'seat' | 'away' }>('SELECT provider, session_id, mark FROM library_marks')) this.marks.set(`${m.provider}|${m.session_id}`, m.mark);
    for (const h of await this.store.db.query<{ path: string }>('SELECT path FROM hidden_folders')) this.hidden.add(h.path);
    const next = async (): Promise<void> => {
      if (this.stopped) return;
      if (this.watched() || Date.now() - this.lastFull >= FULL_MS) await this.scan().catch((e) => this.stopped || this.log.warn({ err: errorMessage(e) }, 'could not look at the stored sessions'));
      if (!this.stopped) this.timer = setTimeout(() => void next(), EVERY_MS);
    };
    void next();
  }
  async stop(): Promise<void> {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    await this.locks.run('scan', async () => undefined);
  }

  /* ---------- looking ---------- */

  /** Looks at the stored sessions and brings the office up to date. */
  scan(full = Date.now() - this.lastFull >= FULL_MS): Promise<void> {
    return this.locks.run('scan', async () => {
      if (this.stopped) return;
      if (full) this.lastFull = Date.now();
      await Promise.all(this.registry.all().map((p) => this.look(p.id, full)));
      this.scannedAt = new Date().toISOString();
      if (this.open && !this.stopped) await this.arrange();
    });
  }

  private async look(id: string, full: boolean): Promise<void> {
    const p = this.registry.get(id);
    if (!p.existingSessions || (!full && Date.now() < (this.later.get(id) ?? 0))) return;
    try {
      const [list, open] = await Promise.all([p.existingSessions(full ? ALL : LATEST), p.openElsewhere?.() ?? new Map<string, 'busy' | 'idle'>()]);
      if (full) for (const [k, s] of this.found) if (s.provider === id) this.found.delete(k);
      for (const s of list) this.found.set(`${id}|${s.id}`, { ...s, provider: id, open: null });
      for (const s of this.found.values()) if (s.provider === id) s.open = this.sessions.holds(id, s.id) ? null : (open.get(s.id) ?? null);
      this.later.delete(id);
    } catch (e) {
      this.log.debug({ provider: id, err: errorMessage(e) }, 'no stored sessions');
      this.later.set(id, Date.now() + FULL_MS);
    }
  }

  private async exists(dir: string): Promise<boolean> {
    const known = this.onDisk.get(dir);
    if (known && Date.now() - known.at < FULL_MS) return known.ok;
    const ok = (await fs.stat(dir).catch(() => null))?.isDirectory() ?? false;
    this.onDisk.set(dir, { ok, at: Date.now() });
    return ok;
  }

  private folders(): Map<string, Folder> {
    const out = new Map<string, Folder>();
    for (const s of [...this.found.values()].sort((a, b) => b.lastModified.localeCompare(a.lastModified))) {
      const dir = s.cwd ? folderOf(s.cwd) : null, key = dir ? pathKey(dir) : '';
      const f = out.get(key);
      if (f) f.sessions.push(s);
      else out.set(key, { path: dir, sessions: [s] });
    }
    return out;
  }

  /** Who works or worked in which session. */
  private async holders(): Promise<Map<string, Holder>> {
    const rows = await this.store.db.query(`SELECT s.*, e.name AS holder_name, e.role AS holder_role, (e.archived_at IS NULL AND e.session_id = s.id) AS holder_current FROM agent_sessions s JOIN employees e ON e.id = s.employee_id WHERE s.provider_session_id IS NOT NULL ORDER BY s.last_active_at`);
    const out = new Map<string, Holder>();
    for (const { holder_name, holder_role, holder_current, ...r } of rows) {
      const record = this.store.sessions.toEntity(r), k = `${record.provider}|${record.providerSessionId}`;
      if (!holder_current && out.get(k)?.current) continue;
      out.set(k, { employee: { id: record.employeeId, name: holder_name as string, role: holder_role as Employee['role'] }, record, current: holder_current as boolean });
    }
    return out;
  }

  /* ---------- arranging ---------- */

  /** Sessions that get a desk: those you chose, and the latest of every folder. */
  private async chosen(folders: Map<string, Folder>, holders: Map<string, Holder>): Promise<Map<string, { s: Found; dir: string }>> {
    const { showSessions, sessionDays, sessionsPerRoom } = this.settings();
    const since = new Date(Date.now() - sessionDays * 86_400_000).toISOString();
    const out = new Map<string, { s: Found; dir: string }>(), more: { s: Found; dir: string }[] = [];
    for (const [key, f] of folders) {
      if (!f.path || this.hidden.has(key)) continue;
      const own = isInside(this.dataDir, f.path);
      let seats = 0;
      for (const s of f.sessions) {
        const k = keyOf(s), mark = this.marks.get(k), h = holders.get(k);
        // Someone you hired works in it, so it already has a face.
        if (h?.current && h.employee.role !== 'session') continue;
        if (mark === 'away') continue;
        if (mark === 'seat') {
          out.set(k, { s, dir: f.path });
          seats++;
        } else if (showSessions && !own && !s.archived && !s.byProgram && seats < sessionsPerRoom && (s.open || s.lastModified >= since)) {
          more.push({ s, dir: f.path });
          seats++;
        }
      }
    }
    more.sort((a, b) => Number(!!b.s.open) - Number(!!a.s.open) || b.s.lastModified.localeCompare(a.s.lastModified));
    for (const m of more) if (out.size < MAX_PEOPLE) out.set(keyOf(m.s), m);
    for (const [k, m] of out) if (!(await this.exists(m.dir))) out.delete(k);
    return out;
  }

  private async arrange(): Promise<void> {
    const holders = await this.holders(), chosen = await this.chosen(this.folders(), holders);
    const seated = [...holders.values()].filter((h) => h.current && h.employee.role === 'session');
    let left = false;
    for (const h of seated) {
      const k = `${h.record.provider}|${h.record.providerSessionId}`;
      // A tool that could not be asked says nothing about its sessions.
      if (chosen.has(k) || this.sessions.isLive(h.employee.id) || this.later.has(h.record.provider) || ![...this.found.values()].some((s) => s.provider === h.record.provider)) continue;
      await this.people.dropSession(h.employee.id);
      holders.delete(k);
      left = true;
    }
    for (const [k, { s, dir }] of chosen) if (!holders.get(k)?.current && !this.stopped) {
      await this.seat(s, dir).catch((e) => this.log.warn({ err: errorMessage(e), session: s.id }, 'could not give a session a desk'));
    }
    if (left) await this.people.tidy();
    await this.refresh(await this.holders());
  }

  private async seat(s: Found, dir: string): Promise<Employee> {
    const project = await this.people.folderProject(dir, true, pathKey(dir) === pathKey(os.homedir()) ? 'Home folder' : undefined);
    return this.people.addSession({ provider: s.provider, projectId: project.id, title: s.title, stored: s, cwd: s.cwd! });
  }

  /** Titles, branches, and who works somewhere else right now. */
  private async refresh(holders: Map<string, Holder>): Promise<void> {
    let watching = [...holders.values()].filter((h) => this.sessions.isObserved(h.employee.id)).length;
    for (const [k, h] of holders) {
      const s = this.found.get(k);
      if (!s || !h.current) continue;
      const { id, role } = h.employee, r = h.record;
      const p: Parameters<SessionManager['known']>[1] = {};
      // Only sessions that stand for themselves follow the tool's own title.
      if (role === 'session' && s.title !== r.title) p.title = s.title;
      if (s.gitBranch !== r.gitBranch) p.gitBranch = s.gitBranch;
      if (s.open !== r.elsewhere) p.elsewhere = s.open;
      if (role === 'session' && !this.sessions.isLive(id) && Date.parse(s.lastModified) > Date.parse(r.lastActiveAt)) p.lastActiveAt = s.lastModified;
      if (Object.keys(p).length) await this.sessions.known(r, p);
      if (p.title !== undefined) await this.people.edit(id, { title: p.title.slice(0, 120) } as never).catch(() => undefined);
      if (role !== 'session' || !this.registry.get(s.provider).observe) continue;
      const observed = this.sessions.isObserved(id);
      if (observed && !s.open) {
        await this.sessions.unwatch(id);
        watching--;
      } else if (observed) this.sessions.owner(id, s.open);
      else if (s.open && !this.sessions.isLive(id) && watching < MAX_WATCHED) {
        await this.sessions.watch(id).then(() => (watching++, this.sessions.owner(id, s.open)), (e) => this.log.warn({ err: errorMessage(e), session: s.id }, 'could not watch a session'));
      }
    }
  }

  /* ---------- what you decide ---------- */

  private async mark(provider: string, id: string, mark: 'seat' | 'away' | null): Promise<void> {
    if (mark === null) {
      this.marks.delete(`${provider}|${id}`);
      await this.store.db.query('DELETE FROM library_marks WHERE provider = $1 AND session_id = $2', [provider, id]);
    } else {
      this.marks.set(`${provider}|${id}`, mark);
      await this.store.db.query('INSERT INTO library_marks (provider, session_id, mark) VALUES ($1,$2,$3) ON CONFLICT (provider, session_id) DO UPDATE SET mark = excluded.mark', [provider, id, mark]);
    }
  }
  /** You worked with this session here, so it stays even when newer ones come. */
  keep(r: SessionRecord): void {
    if (r.providerSessionId && this.marks.get(`${r.provider}|${r.providerSessionId}`) !== 'seat') void this.mark(r.provider, r.providerSessionId, 'seat').catch((e) => this.log.warn({ err: errorMessage(e) }, 'could not keep a session'));
  }

  find(provider: string, id: string): Found {
    const s = this.found.get(`${provider}|${id}`);
    if (!s) throw new AppError(404, 'That session was not found on this computer.', { hint: 'It may have been deleted in the meantime.' });
    return s;
  }

  /** Gives a session a desk in the room of its folder. */
  giveDesk(provider: string, id: string): Promise<Employee> {
    return this.locks.run('scan', async () => {
      const s = this.find(provider, id), k = keyOf(s), holder = (await this.holders()).get(k);
      if (holder?.current) return this.people.employee(holder.employee.id);
      if (!s.cwd || !(await this.exists(folderOf(s.cwd)))) throw conflict(s.cwd ? `The folder ${s.cwd} no longer exists, so the session cannot go on there.` : 'It is not known in which folder this session worked.');
      await this.show(folderOf(s.cwd), true);
      await this.mark(provider, id, 'seat');
      return this.seat(s, folderOf(s.cwd));
    });
  }

  /** Begins a new session in a folder. Someone new stands for it. It can go on from the conversation another tool had. */
  async begin(b: z.output<typeof sessionCreateSchema>, from: Sender, continues: SessionRecord | null = null): Promise<Employee> {
    const project = b.projectId ? await this.store.projects.get(b.projectId) : await this.people.folderProject(await this.people.checkFolder(b.path), true);
    if (!project) throw notFound('That project');
    if (!(await this.exists(project.workspacePath))) throw conflict(`The folder ${project.workspacePath} no longer exists.`);
    await this.show(project.workspacePath, true);
    const e = await this.people.addSession({ provider: b.provider, projectId: project.id, title: headline(b.text, 90) || continues?.title || 'New session', stored: null, cwd: project.workspacePath, model: b.model, effort: b.effort, autonomy: b.autonomy });
    try {
      if (b.text || b.attachments.length) await this.sessions.deliver(e.id, { text: b.text, mode: 'instruction', from, attachments: b.attachments });
      else await this.sessions.launch(e.id, project.workspacePath, continues);
    } catch (err) {
      // Nobody should sit there for a session that never began.
      await this.people.dropSession(e.id);
      await this.people.tidy();
      throw err;
    }
    return this.people.employee(e.id);
  }

  /** Someone who stands for a session leaves the office. The session stays where it is, and on the list. */
  putAway(employeeId: string, stopWork: boolean): Promise<void> {
    return this.locks.run('scan', () => this.sendHome(employeeId, stopWork));
  }
  private async sendHome(employeeId: string, stopWork: boolean): Promise<void> {
    const e = await this.people.employee(employeeId), r = e.sessionId ? await this.store.sessions.get(e.sessionId) : null;
    if (e.role !== 'session') throw conflict(`${e.name} is not here for a session.`);
    if (this.sessions.isBusy(employeeId) && !this.sessions.isObserved(employeeId) && !stopWork) throw new AppError(409, `${e.name} is working right now.`, { code: 'busy', hint: 'Stop the work first, or confirm that it may be interrupted.' });
    if (this.sessions.isLive(employeeId)) await this.sessions.disconnect(employeeId);
    if (r?.providerSessionId) await this.mark(r.provider, r.providerSessionId, 'away');
    await this.people.dropSession(employeeId);
    await this.people.tidy();
  }

  private async show(dir: string, visible: boolean): Promise<void> {
    const key = pathKey(dir);
    if (visible === !this.hidden.has(key)) return;
    if (visible) this.hidden.delete(key);
    else this.hidden.add(key);
    await this.store.db.query(visible ? 'DELETE FROM hidden_folders WHERE path = $1' : 'INSERT INTO hidden_folders (path) VALUES ($1) ON CONFLICT DO NOTHING', [key]);
  }
  /** Brings the room of a folder back, or takes it away together with the sessions in it. */
  async showFolder(dir: string, visible: boolean): Promise<void> {
    await this.show(dir, visible);
    await this.scan(false);
  }

  /** Removing the room of a folder also sends its sessions home. Otherwise the room would come right back. */
  removeRoom(id: string): Promise<void> {
    return this.locks.run('scan', () => this.clearRoom(id));
  }
  private async clearRoom(id: string): Promise<void> {
    const room = await this.store.rooms.get(id);
    if (!room) throw notFound('That room');
    const project = room.projectId ? await this.store.projects.get(room.projectId) : null;
    const sitting = project ? await this.store.employees.where(`WHERE project_id = $1 AND role = 'session' AND archived_at IS NULL`, [project.id]) : [];
    const busy = sitting.find((e) => this.sessions.isBusy(e.id) && !this.sessions.isObserved(e.id));
    if (busy) throw new AppError(409, `${busy.name} is working in this room right now.`, { code: 'busy', hint: 'Stop the work first.' });
    if (project && sitting.length) {
      await this.show(project.workspacePath, false);
      for (const e of sitting) {
        if (this.sessions.isLive(e.id)) await this.sessions.disconnect(e.id);
        await this.people.dropSession(e.id);
      }
    }
    await this.people.removeRoom(id);
  }

  /* ---------- the list ---------- */

  /** The list for people who may only look: what sits in the office, and nothing about the rest. */
  async inside(): Promise<LibraryView> {
    const v = await this.view();
    return { ...v, folders: v.folders.filter((f) => !f.hidden).map((f) => ({ ...f, sessions: f.sessions.filter((s) => s.employeeId) })).filter((f) => f.sessions.length || f.roomId) };
  }
  async view(): Promise<LibraryView> {
    const [holders, projects, rooms] = await Promise.all([this.holders(), this.store.projects.where('ORDER BY created_at'), this.store.rooms.where('ORDER BY created_at')]);
    const byFolder = new Map(projects.map((p) => [pathKey(p.workspacePath), p]));
    const folders: FolderSessions[] = [];
    for (const [key, f] of this.folders()) {
      const project = byFolder.get(key);
      folders.push({
        path: f.path, name: project?.name ?? (f.path ? (key === pathKey(os.homedir()) ? 'Home folder' : baseName(f.path) || f.path) : 'Unknown folder'), exists: f.path ? await this.exists(f.path) : false, hidden: this.hidden.has(key),
        projectId: project?.id ?? null, roomId: project ? (rooms.find((r) => r.projectId === project.id)?.id ?? null) : null,
        sessions: f.sessions.map((s): FoundSession => {
          const h = holders.get(keyOf(s));
          return { provider: s.provider, id: s.id, title: s.title, cwd: s.cwd, gitBranch: s.gitBranch, lastModified: s.lastModified, sizeBytes: s.sizeBytes, archived: s.archived, open: s.open, employeeId: h?.current ? h.employee.id : null, formerly: h && !h.current && h.employee.role !== 'session' ? h.employee.name : null };
        }),
      });
    }
    return { folders, scannedAt: this.scannedAt };
  }
  /** Sessions of one tool, for connecting one to somebody. */
  async of(provider: string): Promise<FoundSession[]> {
    return (await this.view()).folders.flatMap((f) => f.sessions).filter((s) => s.provider === provider).sort((a, b) => b.lastModified.localeCompare(a.lastModified));
  }
}
