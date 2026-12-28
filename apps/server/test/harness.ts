import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AgentEvent, Employee, EmployeeCreate, EventType, ServerMessage } from '@agentverse/shared';
import type { Config } from '../src/config.ts';
import { openDb } from '../src/db/db.ts';
import { createLog } from '../src/lib/log.ts';
import { createOffice, type Office } from '../src/office.ts';

/** Nothing from the machine that runs the tests may leak in, above all no real credentials. */
export function cleanEnv(home: string, extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  const keep = ['PATH', 'Path', 'SystemRoot', 'SYSTEMROOT', 'ComSpec', 'TEMP', 'TMP', 'TMPDIR', 'LANG', 'windir', 'PATHEXT'];
  return { ...Object.fromEntries(keep.flatMap((k) => (process.env[k] ? [[k, process.env[k]]] : []))), HOME: home, USERPROFILE: home, CLAUDE_CONFIG_DIR: path.join(home, '.claude'), ...extra };
}

export interface TestOffice extends Office {
  dir: string;
  events: AgentEvent[];
  messages: ServerMessage[];
  hire(o: Partial<EmployeeCreate> & { name: string }): Promise<Employee>;
  until<T>(what: string, fn: () => T | Promise<T>, ms?: number): Promise<NonNullable<T>>;
  of(type: EventType, employeeId?: string): AgentEvent[];
  now(id: string): Promise<Employee>;
  close(): Promise<void>;
}

export async function testOffice(opts: { env?: Record<string, string>; demoSpeed?: number; config?: Partial<Config> } = {}): Promise<TestOffice> {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'agentverse-'));
  const env = cleanEnv(dir, opts.env);
  const config: Config = { host: '127.0.0.1', port: 0, dataDir: dir, databaseUrl: process.env.TEST_DATABASE_URL ?? null, redisUrl: null, origins: [], secret: Buffer.alloc(48, 7), secureCookies: false, logLevel: 'silent', claudePath: null, webDir: null, demoSpeed: opts.demoSpeed ?? 40, env, shellEnv: env, ...opts.config };
  const log = createLog(process.env.TEST_LOG ?? 'silent');
  const db = await openDb(config, log, { memory: !config.databaseUrl });
  const office = await createOffice(config, db, log);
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
      if (v) return v as NonNullable<typeof v>;
      if (Date.now() > end) throw new Error(`Timed out waiting for: ${what}\nLast events:\n${events.slice(-12).map((e) => JSON.stringify(e).slice(0, 300)).join('\n')}`);
      await new Promise((r) => setTimeout(r, 15));
    }
  };
  return Object.assign(office, {
    dir, events, messages, until,
    hire: (o: Partial<EmployeeCreate> & { name: string }) => office.people.hire({ title: 'Backend Developer', departmentId: null, projectId: null, roomId: null, desk: null, personality: '', humor: 'dry', responsibilities: '', provider: 'demo', model: null, autonomy: 'full', ...o } as never),
    of: (type: EventType, id?: string) => events.filter((e) => e.type === type && (!id || e.employeeId === id)),
    now: async (id: string) => office.sessions.liveEmployees().find((e) => e.id === id) ?? (await office.people.employee(id)),
    close: async () => {
      await office.stop();
      rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
    },
  });
}
