// Only for trials on Windows: what a person with an older office would do, before and after the update.
import { writeFileSync, existsSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { standIn } from './e2e/stand-in.ts';
import { cleanEnv, furnish } from './e2e/world.ts';

const base = 'http://localhost:4300', jar = 'cookie.txt';
let cookie = existsSync(jar) ? readFileSync(jar, 'utf8') : '';
const call = async (method: string, url: string, body?: unknown) => {
  const r = await fetch(base + url, { method, headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...(cookie ? { cookie } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
  const c = r.headers.getSetCookie().map((x) => x.split(';')[0]).join('; ');
  if (c) writeFileSync(jar, (cookie = c));
  return { status: r.status, body: (await r.json().catch(() => null)) as any };
};
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const until = async <T,>(what: string, f: () => Promise<T | undefined | null | false>, ms = 90_000): Promise<T> => {
  for (const end = Date.now() + ms; Date.now() < end; await wait(700)) {
    const v = await f();
    if (v) return v;
  }
  throw new Error(`Waited in vain for: ${what}`);
};
const show = (s: any) => {
  console.log('floors', s.floors?.map((f: any) => f.name));
  for (const e of s.employees) console.log(` ${e.role ?? '-'} | ${e.name} | ${e.title} | ${e.provider} | ${e.status} | ${s.rooms.find((r: any) => r.id === e.roomId)?.name}`);
  console.log('rooms', s.rooms.map((r: any) => `${r.name} (${r.kind})`).join(', '));
  console.log('providers', s.providers.map((p: any) => `${p.id}: ${p.state}`).join(', '));
};
const step = process.argv[2];
if (step === 'world') {
  const model = await standIn(0);
  await furnish(os.homedir(), cleanEnv(os.homedir(), { ANTHROPIC_BASE_URL: model.url, ANTHROPIC_API_KEY: 'test-key' }));
  writeFileSync('model.url', model.url);
  console.log('WORLD READY');
} else if (step === 'before') {
  console.log('setup', (await call('POST', '/api/setup', { username: 'ceo', password: 'correct horse battery', displayName: 'Robin', companyName: 'Northwind Labs', withDemoTeam: true })).status);
  const p = await call('POST', '/api/projects', { name: 'My shop', workspacePath: path.join(os.homedir(), 'code', 'shop') });
  console.log('project', p.status, p.body?.workspacePath);
  const m = await call('POST', '/api/employees', { name: 'Mona', title: 'Shop Developer', provider: 'claude-agent', projectId: p.body?.id, responsibilities: 'Looks after the shop' });
  console.log('Mona', m.status);
  await call('POST', `/api/employees/${m.body.id}/session`, { mode: 'launch' });
  console.log('said', (await call('POST', `/api/employees/${m.body.id}/messages`, { text: 'Hello Mona', mode: 'instruction' })).status);
  await until('an answer', async () => (await call('GET', `/api/events?employeeId=${m.body.id}&limit=50`)).body.find((e: any) => e.type === 'message.reply'));
  await wait(3000);
  show((await call('GET', '/api/state')).body);
} else {
  console.log('login', (await call('POST', '/api/login', { username: 'ceo', password: 'correct horse battery' })).status);
  await until('sessions at their desks', async () => (await call('GET', '/api/state')).body.employees.filter((e: any) => e.role === 'session').length >= 6);
  const s = (await call('GET', '/api/state')).body;
  show(s);
  const bad: string[] = [];
  if (s.employees.some((e: any) => e.provider === 'demo')) bad.push('demo people are still here');
  const mona = s.employees.find((e: any) => e.name === 'Mona');
  if (!mona || mona.role !== 'staff') bad.push('Mona is gone');
  if (!s.employees.some((e: any) => e.role === 'lead' && e.provider === 'claude-agent')) bad.push('no lead for Claude');
  const old = (await call('GET', `/api/events?employeeId=${mona?.id}&limit=50`)).body;
  if (!old.some((e: any) => e.type === 'message.reply')) bad.push('Mona forgot what was said');
  // A session from before goes on, writes a file and runs a command, with permission.
  const slow = s.employees.find((e: any) => /product page/.test(e.title));
  console.log('to', slow.name, (await call('POST', `/api/employees/${slow.id}/messages`, { text: 'Add a rate limiter to the shop and cover it with tests', mode: 'instruction' })).status);
  const events = async () => (await call('GET', `/api/events?employeeId=${slow.id}&limit=300`)).body as any[];
  await until('the end', async () => {
    const now = (await call('GET', '/api/state')).body;
    for (const a of now.approvals.filter((x: any) => x.status === 'pending')) {
      console.log('approve', a.title);
      await call('POST', `/api/approvals/${a.id}`, { decision: 'approve' });
    }
    return (await events()).some((e) => e.type === 'message.reply' && /rate limiter is ready/.test(e.text));
  }).catch((e) => bad.push(e.message));
  for (const e of await events()) if (e.type === 'tool.started') console.log('  did', e.summary);
  const tests = (await events()).filter((e) => e.type === 'tool.ended' && e.category === 'test').map((e) => e.ok);
  console.log('tests', tests);
  if (String([...tests].sort()) !== 'false,true') bad.push('the tests did not run as they should');
  const lib = (await call('GET', '/api/library')).body;
  console.log('library', lib.folders.map((f: any) => `${f.name}: ${f.sessions.length}, room ${!!f.roomId}`));
  console.log(bad.length ? `PROBLEMS\n${bad.join('\n')}` : 'ALL GOOD');
  process.exit(bad.length ? 1 : 0);
}
