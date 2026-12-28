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
  close(): Promise<void>;
}

// Timestamps travel as ISO strings, 64-bit integers as numbers.
pg.types.setTypeParser(pg.types.builtins.TIMESTAMPTZ, (v) => new Date(v).toISOString());
pg.types.setTypeParser(pg.types.builtins.INT8, (v) => Number(v));

function overPool(pool: pg.Pool): Db {
  const wrap = (c: pg.Pool | pg.PoolClient): Omit<Db, 'tx' | 'close'> => ({
    kind: 'postgres',
    query: async <T extends Row>(sql: string, params: unknown[] = []) => (await c.query(sql, params)).rows as T[],
  });
  return {
    ...wrap(pool),
    async tx(fn) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const inner: Db = { ...wrap(client), tx: (f) => f(inner), close: async () => undefined };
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
  };
}

function overPglite(lite: PGlite): Db {
  const parsers = { [pg.types.builtins.TIMESTAMPTZ]: (v: string) => new Date(v).toISOString(), [pg.types.builtins.INT8]: (v: string) => Number(v) };
  type Runner = Pick<PGlite, 'query'>;
  const wrap = (c: Runner): Omit<Db, 'tx' | 'close'> => ({
    kind: 'embedded',
    query: async <T extends Row>(sql: string, params: unknown[] = []) => (await c.query<T>(sql, params, { parsers })).rows,
  });
  return {
    ...wrap(lite),
    tx: (fn) =>
      lite.transaction(async (t) => {
        const inner: Db = { ...wrap(t as unknown as Runner), tx: (f) => f(inner), close: async () => undefined };
        return fn(inner);
      }) as never,
    close: () => lite.close(),
  };
}

/** Uses DATABASE_URL when set, otherwise an embedded Postgres stored in the data folder. */
export async function openDb(config: Pick<Config, 'databaseUrl' | 'dataDir'>, log: Log, opts: { memory?: boolean } = {}): Promise<Db> {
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
  await migrate(db, log);
  return db;
}

async function migrate(db: Db, log: Log): Promise<void> {
  await db.query('CREATE TABLE IF NOT EXISTS schema_migrations (id int PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())');
  const done = new Set((await db.query<{ id: number }>('SELECT id FROM schema_migrations')).map((r) => r.id));
  for (const [i, statements] of MIGRATIONS.entries()) {
    const id = i + 1;
    if (done.has(id)) continue;
    await db.tx(async (t) => {
      for (const s of statements) await t.query(s);
      await t.query('INSERT INTO schema_migrations (id) VALUES ($1)', [id]);
    });
    log.info({ migration: id }, 'database migrated');
  }
}
