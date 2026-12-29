import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import net, { type AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import type { Artifact, Employee, ServerMessage, Snapshot, Task } from '@agentverse/shared';
import { fakeOpenAi } from './fakes.ts';
import { cleanEnv, dropDatabase, newDatabase } from './harness.ts';

/* Real processes, like in production. */

const root = path.resolve(import.meta.dirname, '../../..');
const REDIS = process.env.TEST_REDIS_URL;
const running: Server[] = [];
const folders: string[] = [];

class Server {
  log = '';
  readonly url: string;
  readonly child: ChildProcess;
  readonly gone: Promise<number | null>;
  constructor(port: number, env: Record<string, string>) {
    const dir = env.DATA_DIR ?? mkdtempSync(path.join(os.tmpdir(), 'agentverse-server-'));
    folders.push(dir);
    this.url = `http://127.0.0.1:${port}`;
    this.child = spawn(process.execPath, ['--import', 'tsx', 'apps/server/src/index.ts'], { cwd: root, env: { ...cleanEnv(dir), HOST: '127.0.0.1', PORT: String(port), DATA_DIR: dir, LOG_FORMAT: 'text', AGENTVERSE_SECRET: 'only for tests, 32 characters or more', ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
    this.child.stdout!.on('data', (d) => (this.log += String(d)));
    this.child.stderr!.on('data', (d) => (this.log += String(d)));
    this.gone = new Promise((r) => this.child.once('exit', r));
    running.push(this);
  }
  async call<T = any>(method: string, url: string, body?: unknown, cookie = ''): Promise<{ status: number; body: T; cookie: string }> {
    const r = await fetch(this.url + url, { method, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), cookie }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    const text = await r.text();
    return { status: r.status, body: (r.headers.get('content-type')?.includes('json') ? JSON.parse(text) : text) as T, cookie: r.headers.get('set-cookie')?.split(';')[0] ?? cookie };
  }
}
const until = async <T>(what: string, fn: () => T | Promise<T>, ms = 40_000): Promise<NonNullable<T>> => {
  for (const end = Date.now() + ms; ; ) {
    const v = await Promise.resolve(fn()).catch(() => null);
    if (v) return v as NonNullable<T>;
    if (Date.now() > end) throw new Error(`Timed out waiting for: ${what}\n${running.map((s) => `--- ${s.url}\n${s.log.slice(-1500)}`).join('\n')}`);
    await new Promise((r) => setTimeout(r, 100));
  }
};
const freePort = () => new Promise<number>((resolve) => {
  const s = net.createServer().listen(0, '127.0.0.1', () => {
    const { port } = s.address() as AddressInfo;
    s.close(() => resolve(port));
  });
});

afterEach(async () => {
  for (const s of running.splice(0)) {
    s.child.kill('SIGKILL');
    await s.gone;
  }
  for (const d of folders.splice(0)) rmSync(d, { recursive: true, force: true, maxRetries: 5 });
});

describe('starting a second server by accident', () => {
  it('stops with a clear message and leaves the first one alone', async () => {
    const a = new Server(await freePort(), {});
    await until('the first server', () => a.log.includes('is running at'));
    const b = new Server(await freePort(), { DATA_DIR: folders[0]! });
    expect(await b.gone).toBe(1);
    expect(b.log).toMatch(/already running at http:\/\/localhost:\d+ with this data folder/);
    expect((await a.call('GET', '/api/health')).body).toEqual({ ok: true });

    const c = new Server(Number(new URL(a.url).port), {});
    expect(await c.gone).toBe(1);
    expect(c.log).toContain('Another program already uses port');
  });
});

describe.skipIf(!process.env.TEST_DATABASE_URL || !REDIS)('several servers with Postgres and Redis', () => {
  it('show the same office, pass work on, and one takes over when the other dies', async () => {
    const DATABASE_URL = await newDatabase();
    const fake = await fakeOpenAi((b) => (JSON.stringify(b.input.at(-1)).includes('New task') ? { text: 'I write it.', tools: [{ name: 'write_file', input: { path: 'src/limiter.mjs', content: 'export class RateLimiter {}\n' } }] } : { text: 'Done.' }));
    const env = { DATABASE_URL, REDIS_URL: REDIS!, OPENAI_API_KEY: 'test-key', OPENAI_BASE_URL: `${fake.url}/v1` };
    try {
      const a = new Server(await freePort(), env);
      await until('the first server', () => a.log.includes('is running at'));
      const b = new Server(await freePort(), env);
      await until('the second server', () => b.log.includes('another server runs the agents'));

      // Everything below goes through the second server, which runs no agents itself.
      const { cookie } = await b.call('POST', '/api/setup', { username: 'boss', password: 'correct horse battery', displayName: 'Boss', companyName: 'Two' });
      expect((await b.call('GET', '/api/me', undefined, cookie)).body.user.username).toBe('boss');
      const messages: ServerMessage[] = [];
      const ws = new WebSocket(`${b.url.replace('http', 'ws')}/ws`, { headers: { cookie, origin: b.url } });
      ws.on('message', (m) => messages.push(JSON.parse(String(m)) as ServerMessage));
      await until('the office arrives', () => messages.some((m) => m.t === 'snapshot'));

      const alex = (await b.call<Employee>('POST', '/api/employees', { name: 'Alex', title: 'Backend Developer', departmentId: null, projectId: null, roomId: null, desk: null, personality: '', humor: 'dry', responsibilities: '', provider: 'openai', model: null, autonomy: 'full' }, cookie)).body;
      ws.send(JSON.stringify({ t: 'watch', employeeIds: [alex.id] }));
      const task = (await b.call<Task>('POST', '/api/tasks', { title: 'Build a rate limiter', employeeId: alex.id }, cookie)).body;
      await until('the task is done', () => messages.some((m) => m.t === 'upsert' && m.entity === 'tasks' && (m.items as Task[]).some((t) => t.id === task.id && t.status === 'done')));
      expect(messages.some((m) => m.t === 'delta')).toBe(true);
      const state = async (s: Server) => (await s.call<Snapshot>('GET', '/api/state', undefined, cookie)).body;
      const file = (await state(b)).artifacts.find((f: Artifact) => f.path.endsWith('.mjs'))!;
      const content = await b.call('GET', `/api/artifacts/${file.id}/content`, undefined, cookie);
      expect(content).toMatchObject({ status: 200, body: expect.stringContaining('RateLimiter') });
      expect((await b.call('POST', '/api/employees', { name: 'X' }, cookie)).status).toBe(400);
      // Files travel through the second server unchanged.
      const bytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 255, 10, 13]);
      const sent = await fetch(`${b.url}/api/attachments?name=a.png`, { method: 'POST', headers: { cookie, 'content-type': 'application/octet-stream' }, body: bytes });
      const { id } = (await sent.json()) as { id: string };
      expect(Buffer.from(await (await fetch(`${b.url}/api/attachments/${id}`, { headers: { cookie } })).arrayBuffer()).equals(bytes)).toBe(true);
      expect((await b.call('GET', '/api/state')).status).toBe(401);

      // The server with the agents dies without warning.
      a.child.kill('SIGKILL');
      await a.gone;
      await until('the takeover', () => b.log.includes('runs the agents now'));
      await until('Alex is connected again', async () => (await state(b)).employees.find((e) => e.id === alex.id)?.status === 'idle');
      await until('open browsers get the new state', () => messages.filter((m) => m.t === 'snapshot').length > 1);
      const next = (await b.call<Task>('POST', '/api/tasks', { title: 'Build a rate limiter', employeeId: alex.id }, cookie)).body;
      await until('work goes on', async () => (await state(b)).tasks.find((t) => t.id === next.id)?.status === 'done');
      ws.close();
    } finally {
      for (const s of running) s.child.kill('SIGKILL');
      await Promise.all(running.map((s) => s.gone));
      await dropDatabase(DATABASE_URL);
      await fake.close();
    }
  }, 120_000);
});
