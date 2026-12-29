import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import pg from 'pg';
import type { AgentEvent, Employee, EmployeeCreate, EventType, ServerMessage } from '@agentverse/shared';
import type { Config } from '../src/config.ts';
import { openDb, type Db } from '../src/db/db.ts';
import { createLog } from '../src/lib/log.ts';
import { createOffice, type Office } from '../src/office.ts';
import { ScriptedProvider } from './scripted.ts';

/** Nothing from the machine that runs the tests may leak in, above all no real credentials. */
export function cleanEnv(home: string, extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  const keep = ['PATH', 'Path', 'SystemRoot', 'SYSTEMROOT', 'ComSpec', 'TEMP', 'TMP', 'TMPDIR', 'LANG', 'windir', 'PATHEXT'];
  return { ...Object.fromEntries(keep.flatMap((k) => (process.env[k] ? [[k, process.env[k]]] : []))), HOME: home, USERPROFILE: home, CLAUDE_CONFIG_DIR: path.join(home, '.claude'), ...extra };
}

/** Takes a folder of a test away. Agent programs may still write their last file while they end, and Windows keeps folders busy for a while. */
export function sweep(dir: string): void {
  try {
    rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
  } catch {
    /* It lies in a temporary place anyway. */
  }
}

export interface TestOffice extends Office {
  dir: string;
  script: ScriptedProvider;
  events: AgentEvent[];
  messages: ServerMessage[];
  hire(o: Partial<EmployeeCreate> & { name: string }): Promise<Employee>;
  until<T>(what: string, fn: () => T | Promise<T>, ms?: number): Promise<NonNullable<T>>;
  of(type: EventType, employeeId?: string): AgentEvent[];
  now(id: string): Promise<Employee>;
  /** With `keep` the data stays, so another office can be opened on it: a restart. */
  close(o?: { keep?: boolean }): Promise<void>;
}

/** With TEST_SLOW_DB every query takes a random moment longer. That brings mistakes in the order of things to light. */
function slow(db: Db): Db {
  if (!process.env.TEST_SLOW_DB) return db;
  const wait = () => new Promise((r) => setTimeout(r, Math.random() * Number(process.env.TEST_SLOW_DB)));
  return { ...db, query: (q, p) => wait().then(() => db.query(q, p)) as never };
}

/** Set TEST_DATABASE_URL to run the tests on a real Postgres server. Every office gets a database of its own. */
const SERVER = process.env.TEST_DATABASE_URL ?? null;
export async function sql(text: string): Promise<void> {
  const c = new pg.Client({ connectionString: SERVER! });
  await c.connect();
  await c.query(text).finally(() => c.end());
}
export async function newDatabase(): Promise<string> {
  const name = `agentverse_test_${randomBytes(6).toString('hex')}`;
  await sql(`CREATE DATABASE ${name}`);
  const url = new URL(SERVER!);
  url.pathname = `/${name}`;
  return url.href;
}
export const dropDatabase = (url: string): Promise<void> => sql(`DROP DATABASE IF EXISTS ${new URL(url).pathname.slice(1)} WITH (FORCE)`);

export async function testOffice(opts: { env?: Record<string, string>; speed?: number; config?: Partial<Config>; restartOf?: TestOffice; onDisk?: boolean } = {}): Promise<TestOffice> {
  const dir = opts.restartOf?.dir ?? mkdtempSync(path.join(os.tmpdir(), 'agentverse-'));
  const env = opts.restartOf?.config.env ?? cleanEnv(dir, opts.env);
  const databaseUrl = opts.config?.databaseUrl ?? opts.restartOf?.config.databaseUrl ?? (SERVER ? await newDatabase() : null);
  const config: Config = { host: '127.0.0.1', port: 0, dataDir: dir, databaseUrl, redisUrl: null, origins: [], secret: Buffer.alloc(48, 7), secureCookies: false, trustProxy: false, logLevel: 'silent', claudePath: null, codexPath: opts.restartOf?.config.codexPath ?? null, webDir: null, env, shellEnv: env, ...opts.config, ...(databaseUrl ? { databaseUrl } : {}) };
  const log = createLog(process.env.TEST_LOG ?? 'silent');
  const db = slow(await openDb(config, log, { memory: !config.databaseUrl && !opts.onDisk && !opts.restartOf }));
  const office = await createOffice(config, db, log);
  const script = new ScriptedProvider(env, opts.speed ?? 40);
  office.registry.register(script);
  const events: AgentEvent[] = [];
  const messages: ServerMessage[] = [];
  office.live.subscribe((m) => {
    messages.push(m);
    if (m.t === 'events') events.push(...m.items);
  });
  const until: TestOffice['until'] = async (what, fn, ms = 20_000) => {
    const end = Date.now() + ms;
    for (;;) {
      const v = await fn();
      if (v) {
        // Whatever happened before this moment can be read from now on.
        await office.live.settled();
        return v as NonNullable<typeof v>;
      }
      if (Date.now() > end) throw new Error(`Timed out waiting for: ${what}\nLast events:\n${events.slice(-12).map((e) => JSON.stringify(e).slice(0, 300)).join('\n')}`);
      await new Promise((r) => setTimeout(r, 15));
    }
  };
  return Object.assign(office, {
    dir, script, events, messages, until,
    hire: (o: Partial<EmployeeCreate> & { name: string }) => office.people.hire({ title: 'Backend Developer', departmentId: null, projectId: null, roomId: null, desk: null, personality: '', humor: 'dry', responsibilities: '', provider: 'scripted', model: null, effort: null, autonomy: 'full', ...o } as never),
    of: (type: EventType, id?: string) => events.filter((e) => e.type === type && (!id || e.employeeId === id)),
    now: async (id: string) => office.sessions.liveEmployees().find((e) => e.id === id) ?? (await office.people.employee(id)),
    close: async (c: { keep?: boolean } = {}) => {
      await office.stop();
      if (c.keep) return;
      if (databaseUrl && SERVER) await dropDatabase(databaseUrl);
      sweep(dir);
    },
  });
}

/** Stops the server and starts it again on the same data. The office must have been opened with `onDisk`. */
export async function restart(o: TestOffice, opts: { speed?: number } = {}): Promise<TestOffice> {
  await o.close({ keep: true });
  return testOffice({ restartOf: o, ...opts });
}
