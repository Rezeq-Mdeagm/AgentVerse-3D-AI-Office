import path from 'node:path';
import pg from 'pg';
import { PGlite } from '@electric-sql/pglite';
import type { Config } from '../config.ts';
import type { Log } from '../lib/log.ts';
import { MIGRATIONS } from './migrations.ts';

export type Row = Record<string, unknown>;

export interface Db {
  readonly kind: 'postgres' | 'embedded';
  query<T extends Row = Row>(sql: string, params?: unknown[]): Promise<T[]>;
  tx<T>(fn: (db: Db) => Promise<T>): Promise<T>;
  /** Resolves when nothing has used the database for a moment. Lets work that is just ending save itself. */
  settle(): Promise<void>;
  close(): Promise<void>;
}

const QUIET_MS = 80, PATIENCE_MS = 4000;

/** Counts what is running, so closing never cuts something off. */
function watched(db: Omit<Db, 'settle'>): Db {
  let running = 0, last = 0;
  const track = <T>(p: Promise<T>): Promise<T> => {
    running++;
    return p.finally(() => {
      running--;
      last = Date.now();
    });
  };
  const settle = async (): Promise<void> => {
    for (const end = Date.now() + PATIENCE_MS; Date.now() < end && (running > 0 || Date.now() - last < QUIET_MS); ) await new Promise((r) => setTimeout(r, 15));
  };
  return { kind: db.kind, query: (sql, params) => track(db.query(sql, params)), tx: (fn) => track(db.tx(fn)), settle, close: () => settle().then(() => db.close()) };
}

// Timestamps travel as ISO strings, 64-bit integers as numbers.
pg.types.setTypeParser(pg.types.builtins.TIMESTAMPTZ, (v) => new Date(v).toISOString());
pg.types.setTypeParser(pg.types.builtins.INT8, (v) => Number(v));

const nothing = async (): Promise<void> => undefined;

function overPool(pool: pg.Pool): Db {
  const wrap = (c: pg.Pool | pg.PoolClient): Pick<Db, 'kind' | 'query'> => ({
    kind: 'postgres',
    query: async <T extends Row>(sql: string, params: unknown[] = []) => (await c.query(sql, params)).rows as T[],
  });
  return watched({
    ...wrap(pool),
    async tx(fn) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const inner: Db = { ...wrap(client), tx: (f) => f(inner), settle: nothing, close: nothing };
        const out = await fn(inner);
        await client.query('COMMIT');
        return out;
      } catch (e) {
        await client.query('ROLLBACK').catch(() => undefined);
        throw e;
      } finally {
        client.release();
      }
    },
    close: () => pool.end(),
  });
}

function overPglite(lite: PGlite): Db {
  const parsers = { [pg.types.builtins.TIMESTAMPTZ]: (v: string) => new Date(v).toISOString(), [pg.types.builtins.INT8]: (v: string) => Number(v) };
  type Runner = Pick<PGlite, 'query'>;
  const wrap = (c: Runner): Pick<Db, 'kind' | 'query'> => ({
    kind: 'embedded',
    query: async <T extends Row>(sql: string, params: unknown[] = []) => (await c.query<T>(sql, params, { parsers })).rows,
  });
  return watched({
    ...wrap(lite),
    tx: (fn) =>
      lite.transaction(async (t) => {
        const inner: Db = { ...wrap(t as unknown as Runner), tx: (f) => f(inner), settle: nothing, close: nothing };
        return fn(inner);
      }) as never,
    close: () => lite.close(),
  });
}

/** Uses DATABASE_URL when set, otherwise an embedded Postgres stored in the data folder. */
export async function openDb(config: Pick<Config, 'databaseUrl' | 'dataDir'>, log: Log, opts: { memory?: boolean; upTo?: number } = {}): Promise<Db> {
  let db: Db;
  if (config.databaseUrl) {
    const pool = new pg.Pool({ connectionString: config.databaseUrl, max: 10 });
    pool.on('error', (err) => log.error({ err }, 'postgres connection error'));
    db = overPool(pool);
  } else {
    const lite = opts.memory ? new PGlite() : new PGlite(path.join(config.dataDir, 'db'));
    await lite.waitReady;
    db = overPglite(lite);
  }
  await migrate(db, log, opts.upTo);
  return db;
}

export async function migrate(db: Db, log: Log, upTo = MIGRATIONS.length): Promise<void> {
  await db.query('CREATE TABLE IF NOT EXISTS schema_migrations (id int PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())');
  const done = new Set((await db.query<{ id: number }>('SELECT id FROM schema_migrations')).map((r) => r.id));
  for (const [i, statements] of MIGRATIONS.entries()) {
    const id = i + 1;
    if (done.has(id) || id > upTo) continue;
    await db.tx(async (t) => {
      for (const s of statements) await t.query(s);
      await t.query('INSERT INTO schema_migrations (id) VALUES ($1)', [id]);
    });
    log.info({ migration: id }, 'database migrated');
  }
}
