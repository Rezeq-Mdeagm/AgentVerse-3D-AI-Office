import { randomUUID } from 'node:crypto';
import type { Approval, Artifact, Attachment, Department, Employee, Floor, Meeting, Notification, Project, Room, SessionRecord, Task } from '@agentverse/shared';
import { KeyedLock } from '../lib/async.ts';
import type { Db, Row } from './db.ts';

const snake = (s: string): string => s.replace(/[A-Z]/g, (c) => '_' + c.toLowerCase());
const camel = (s: string): string => s.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());

/** Columns stored as jsonb; everything else is passed through as is. */
const JSON_COLS = new Set(['appearance', 'deskStyle', 'voice', 'stats', 'usage', 'dependsOn', 'steps', 'detail', 'participantIds', 'turns', 'payload', 'value', 'prefs', 'item', 'context', 'attachments', 'best']);
const encode = (key: string, v: unknown): unknown => (v !== null && v !== undefined && JSON_COLS.has(key) ? JSON.stringify(v) : v);

/** A small typed table. Column names only ever come from code, never from a request. */
export class Table<T extends { id: string }> {
  private readonly db: Db;
  readonly name: string;
  private readonly hidden: ReadonlySet<string>;
  /** A pool runs queries side by side. Writes to one row have to land in the order in which they were made. */
  private readonly order = new KeyedLock();
  constructor(db: Db, name: string, hidden: string[] = []) {
    this.db = db;
    this.name = name;
    this.hidden = new Set(hidden);
  }

  toEntity(row: Row): T {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(row)) if (!this.hidden.has(k)) out[camel(k)] = v;
    return out as T;
  }

  async insert(values: Partial<T> & Record<string, unknown>, db: Db = this.db): Promise<T> {
    const v: Record<string, unknown> = { id: randomUUID(), ...values };
    const keys = Object.keys(v).filter((k) => v[k] !== undefined);
    const rows = await db.query(
      `INSERT INTO ${this.name} (${keys.map(snake).join(', ')}) VALUES (${keys.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING *`,
      keys.map((k) => encode(k, v[k])),
    );
    return this.toEntity(rows[0]!);
  }

  async update(id: string, patch: Partial<T> & Record<string, unknown>, db: Db = this.db): Promise<T | null> {
    const keys = Object.keys(patch).filter((k) => patch[k] !== undefined && k !== 'id');
    if (!keys.length) return this.get(id, db);
    // Turned into values now, because the caller may go on changing the object.
    const values = [id, ...keys.map((k) => encode(k, patch[k]))];
    const rows = await this.inOrder(id, db, () => db.query(`UPDATE ${this.name} SET ${keys.map((k, i) => `${snake(k)} = $${i + 2}`).join(', ')} WHERE id = $1 RETURNING *`, values));
    return rows[0] ? this.toEntity(rows[0]) : null;
  }
  /** Inside a transaction the database keeps the order itself. */
  private inOrder<R>(id: string, db: Db, job: () => Promise<R>): Promise<R> {
    return db === this.db ? this.order.run(id, job) : job();
  }

  async get(id: string, db: Db = this.db): Promise<T | null> {
    const rows = await this.inOrder(id, db, () => db.query(`SELECT * FROM ${this.name} WHERE id = $1`, [id]));
    return rows[0] ? this.toEntity(rows[0]) : null;
  }

  async where(clause: string, params: unknown[] = [], db: Db = this.db): Promise<T[]> {
    return (await db.query(`SELECT * FROM ${this.name} ${clause}`, params)).map((r) => this.toEntity(r));
  }

  async remove(id: string, db: Db = this.db): Promise<boolean> {
    return (await this.inOrder(id, db, () => db.query(`DELETE FROM ${this.name} WHERE id = $1 RETURNING id`, [id]))).length > 0;
  }
}

export interface Store {
  db: Db;
  departments: Table<Department>;
  projects: Table<Project>;
  floors: Table<Floor>;
  rooms: Table<Room>;
  employees: Table<Employee>;
  sessions: Table<SessionRecord>;
  tasks: Table<Task>;
  approvals: Table<Approval>;
  artifacts: Table<Artifact>;
  notifications: Table<Notification>;
  meetings: Table<Meeting>;
  attachments: Table<Attachment>;
}

export function createStore(db: Db): Store {
  return {
    db,
    departments: new Table<Department>(db, 'departments', ['created_at']),
    projects: new Table<Project>(db, 'projects', ['auto']),
    floors: new Table<Floor>(db, 'floors', ['created_at']),
    rooms: new Table<Room>(db, 'rooms', ['created_at', 'auto']),
    employees: new Table<Employee>(db, 'employees', ['archived_at']),
    sessions: new Table<SessionRecord>(db, 'agent_sessions'),
    tasks: new Table<Task>(db, 'tasks'),
    approvals: new Table<Approval>(db, 'approvals'),
    artifacts: new Table<Artifact>(db, 'artifacts', ['root']),
    notifications: new Table<Notification>(db, 'notifications'),
    meetings: new Table<Meeting>(db, 'meetings'),
    attachments: new Table<Attachment>(db, 'attachments', ['created_at']),
  };
}
