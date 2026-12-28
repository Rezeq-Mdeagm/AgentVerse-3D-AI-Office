import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import type { ServerMessage, Snapshot } from '@agentverse/shared';
import { createApp, type App } from '../src/http/app.ts';
import { testOffice, type TestOffice } from './harness.ts';

let o: TestOffice, app: App, base: string;
const OWNER = { username: 'boss', password: 'correct horse battery', displayName: 'The Boss' };

beforeEach(async () => {
  o = await testOffice();
  app = await createApp(o);
  await app.http.listen({ host: '127.0.0.1', port: 0 });
  base = `http://127.0.0.1:${(app.http.server.address() as AddressInfo).port}`;
});
afterEach(async () => {
  await app.http.close();
  await o.close();
});

async function call(method: string, url: string, body?: unknown, cookie = '', headers: Record<string, string> = {}) {
  const r = await fetch(base + url, { method, headers: { ...(body !== undefined ? { 'content-type': 'application/json' } : {}), cookie, ...headers }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
  const text = await r.text();
  return { status: r.status, body: text && r.headers.get('content-type')?.includes('json') ? JSON.parse(text) : text, headers: r.headers, cookie: r.headers.get('set-cookie')?.split(';')[0] ?? '' };
}
const setup = async (withDemoTeam = false) => (await call('POST', '/api/setup', { ...OWNER, companyName: 'Acme', withDemoTeam })).cookie;

describe('accounts and access', () => {
  it('creates one owner, then only accepts the right password', async () => {
    expect((await call('GET', '/api/me')).body).toMatchObject({ user: null, needsSetup: true, needsSetupCode: false });
    expect((await call('GET', '/api/state')).status).toBe(401);
    const cookie = await setup();
    expect((await call('GET', '/api/me', undefined, cookie)).body.user).toMatchObject({ username: 'boss', role: 'owner' });
    expect((await call('POST', '/api/setup', { ...OWNER, username: 'other', companyName: 'X', withDemoTeam: false })).status).toBe(409);
    expect((await call('POST', '/api/login', { username: 'boss', password: 'wrong' })).status).toBe(401);
    expect((await call('POST', '/api/login', { username: 'nobody', password: 'wrong' })).body.error).toBe('The username or password is wrong.');
    const again = await call('POST', '/api/login', OWNER);
    expect(again.status).toBe(200);
    expect(again.headers.get('set-cookie')).toMatch(/HttpOnly/i);
    expect(again.headers.get('set-cookie')).toMatch(/SameSite=Strict/i);
    await call('POST', '/api/logout', {}, again.cookie);
    expect((await call('GET', '/api/state', undefined, again.cookie)).status).toBe(401);
  });

  it('slows down password guessing', async () => {
    await setup();
    const codes = [];
    for (let i = 0; i < 7; i++) codes.push((await call('POST', '/api/login', { username: 'boss', password: `guess ${i}` })).status);
    expect(codes.slice(0, 5)).toEqual([401, 401, 401, 401, 401]);
    expect(codes[6]).toBe(429);
  });

  it('lets a viewer look but not touch, and a manager not change keys', async () => {
    const owner = await setup();
    for (const role of ['viewer', 'manager']) await call('POST', '/api/users', { username: role, password: 'long enough pw', displayName: role, role }, owner);
    const as = async (u: string) => (await call('POST', '/api/login', { username: u, password: 'long enough pw' })).cookie;
    const [viewer, manager] = [await as('viewer'), await as('manager')];
    const person = { name: 'Alex', title: 'Developer', provider: 'demo' };
    expect((await call('GET', '/api/state', undefined, viewer)).status).toBe(200);
    expect((await call('POST', '/api/employees', person, viewer)).status).toBe(403);
    expect((await call('POST', '/api/employees', person, manager)).status).toBe(200);
    expect((await call('PUT', '/api/providers/openai', { apiKey: 'sk-12345678' }, manager)).status).toBe(403);
    expect((await call('GET', '/api/users', undefined, manager)).status).toBe(403);
  });

  it('refuses other sites and foreign host names', async () => {
    const cookie = await setup();
    expect((await call('POST', '/api/projects', { name: 'X' }, cookie, { origin: 'https://evil.example' })).status).toBe(403);
    expect((await call('POST', '/api/projects', { name: 'X' }, cookie, { origin: base })).status).toBe(200);
    const { request } = await import('node:http');
    const status = await new Promise((resolve) => {
      const r = request(`${base}/api/me`, { headers: { host: 'evil.example' } }, (res) => resolve(res.statusCode));
      r.end();
    });
    expect(status).toBe(403);
  });

  it('asks for the setup code when the server is open to the network', async () => {
    await app.http.close();
    o.config.host = '0.0.0.0';
    app = await createApp(o);
    await app.http.listen({ host: '127.0.0.1', port: 0 });
    base = `http://127.0.0.1:${(app.http.server.address() as AddressInfo).port}`;
    const body = { ...OWNER, companyName: 'Acme', withDemoTeam: false };
    expect((await call('GET', '/api/me')).body.needsSetupCode).toBe(true);
    expect((await call('POST', '/api/setup', body)).status).toBe(403);
    expect((await call('POST', '/api/setup', { ...body, setupCode: o.auth.setupCode })).status).toBe(200);
  });
});

describe('the API', () => {
  it('returns clear errors for bad input', async () => {
    const cookie = await setup();
    expect((await call('POST', '/api/employees', { name: '', title: 'x', provider: 'demo' }, cookie)).body.error).toContain('Enter a name');
    expect((await call('PATCH', '/api/tasks/not-an-id', {}, cookie)).status).toBe(400);
    expect((await call('POST', '/api/projects', { name: 'Mine', workspacePath: 'relative/path' }, cookie)).body.error).toContain('full path');
    expect((await call('GET', '/api/nothing', undefined, cookie)).status).toBe(404);
  });

  it('keeps settings that were not sent when something is edited', async () => {
    const cookie = await setup();
    const e = (await call('POST', '/api/employees', { name: 'Alex', title: 'Dev', provider: 'demo', personality: 'Calm', humor: 'grumpy', autonomy: 'full' }, cookie)).body;
    const edited = (await call('PATCH', `/api/employees/${e.id}`, { title: 'Lead' }, cookie)).body;
    expect(edited).toMatchObject({ title: 'Lead', personality: 'Calm', humor: 'grumpy', autonomy: 'full', roomId: e.roomId, desk: e.desk });
  });

  it('serves deliverables without letting them run as part of the site', async () => {
    const cookie = await setup();
    const e = (await call('POST', '/api/employees', { name: 'Sarah', title: 'Frontend Developer', provider: 'demo', autonomy: 'full' }, cookie)).body;
    await call('POST', '/api/tasks', { title: 'Page', employeeId: e.id }, cookie);
    const page = await o.until('page', async () => (await o.store.artifacts.where(`WHERE path = 'ui/index.html' AND submitted`))[0]);
    const raw = await call('GET', `/api/artifacts/${page.id}/content`, undefined, cookie);
    expect(raw.headers.get('content-type')).toContain('text/plain');
    expect(raw.headers.get('content-security-policy')).toContain('sandbox;');
    expect(raw.headers.get('x-content-type-options')).toBe('nosniff');
    expect((await call('GET', `/api/artifacts/${page.id}/content`)).status).toBe(401);
    const { url } = (await call('POST', `/api/artifacts/${page.id}/preview`, {}, cookie)).body;
    const shown = await call('GET', url);
    expect(shown.headers.get('content-type')).toContain('text/html');
    expect(shown.headers.get('content-security-policy')).toMatch(/^sandbox allow-scripts; default-src 'none'/);
    expect((await call('GET', url.replace('index.html', 'styles.css'))).body).toContain('--ink');
    expect((await call('GET', url.replace('index.html', '..%2F..%2Fsecret.key'))).status).toBe(404);
    expect((await call('GET', url.replace(/\/[^/]+\/index/, '/bad-signature/index'))).status).toBe(403);
  });

  it('says plainly when a control cannot work', async () => {
    const cookie = await setup();
    const e = (await call('POST', '/api/employees', { name: 'Alex', title: 'Dev', provider: 'demo' }, cookie)).body;
    const r = await call('POST', `/api/employees/${e.id}/interrupt`, {}, cookie);
    expect(r.status).toBe(409);
    expect(r.body).toMatchObject({ error: 'This employee has no connected session.' });
    expect((await call('POST', `/api/employees/${e.id}/session`, { mode: 'attach', providerSessionId: 'x' }, cookie)).body.error).toContain('no sessions that can be connected');
  });
});

describe('the live connection', () => {
  const join = async (cookie: string, origin = base) => {
    const got: ServerMessage[] = [];
    const ws = new WebSocket(`${base.replace('http', 'ws')}/ws`, { headers: { cookie, origin } });
    ws.on('message', (m) => got.push(JSON.parse(String(m))));
    await new Promise((resolve, reject) => {
      ws.on('open', resolve);
      ws.on('unexpected-response', (_r, res) => reject(new Error(String(res.statusCode))));
      ws.on('error', reject);
    });
    return { ws, got };
  };

  it('needs a signed-in user from this site', async () => {
    const cookie = await setup();
    await expect(join('')).rejects.toThrow('401');
    await expect(join(cookie, 'https://evil.example')).rejects.toThrow('403');
  });

  it('sends the whole office first and then every change, and text only for watched people', async () => {
    const cookie = await setup();
    const [a, b] = [await join(cookie), await join(cookie)];
    const snap = await o.until('snapshot', () => a.got.find((m) => m.t === 'snapshot'));
    const s = (snap as { snapshot: Snapshot }).snapshot;
    expect(s.rooms).toHaveLength(9);
    expect(s.providers.map((p) => p.id)).toEqual(['claude-agent', 'anthropic', 'openai', 'compatible', 'demo']);
    const e = (await call('POST', '/api/employees', { name: 'Alex', title: 'Dev', provider: 'demo', autonomy: 'full' }, cookie)).body;
    a.ws.send(JSON.stringify({ t: 'watch', employeeIds: [e.id] }));
    await call('POST', '/api/tasks', { title: 'Go', employeeId: e.id }, cookie);
    await o.until('finished', () => a.got.some((m) => m.t === 'events' && m.items.some((x) => x.type === 'task.finished')));
    expect(a.got.some((m) => m.t === 'upsert' && m.entity === 'employees')).toBe(true);
    expect(a.got.some((m) => m.t === 'delta')).toBe(true);
    expect(b.got.some((m) => m.t === 'delta')).toBe(false);
    const seqs = a.got.flatMap((m) => (m.t === 'events' ? m.items.map((x) => x.seq) : []));
    expect(seqs).toEqual([...seqs].sort((x, y) => x - y));
    a.ws.close();
    b.ws.close();
  });

  it('keeps agents working when every browser is gone, and shows the result on return', async () => {
    const cookie = await setup();
    const { ws } = await join(cookie);
    const e = (await call('POST', '/api/employees', { name: 'Alex', title: 'Dev', provider: 'demo', autonomy: 'full' }, cookie)).body;
    const t = (await call('POST', '/api/tasks', { title: 'Go', employeeId: e.id }, cookie)).body;
    ws.terminate();
    await o.until('done without a browser', async () => (await o.store.tasks.get(t.id))?.status === 'done');
    const back = await join(cookie);
    const snap = (await o.until('snapshot', () => back.got.find((m) => m.t === 'snapshot'))) as { snapshot: Snapshot };
    expect(snap.snapshot.tasks.find((x) => x.id === t.id)?.status).toBe('done');
    expect(snap.snapshot.events.some((x) => x.type === 'file.changed')).toBe(true);
    back.ws.close();
  });
});
