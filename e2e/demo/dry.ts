/* The story without a browser: every step through the server, to see that it happens as written. */
import type { AgentEvent, Snapshot } from '@agentverse/shared';
import { PROMPT } from './models.ts';
import { demoWorld } from './world.ts';

const world = await demoWorld(4394);
let cookie = '';
async function call<T = unknown>(method: string, path: string, body?: unknown): Promise<T> {
  const r = await fetch(world.url + path, { method, headers: { ...(body ? { 'content-type': 'application/json' } : {}), cookie }, ...(body ? { body: JSON.stringify(body) } : {}) });
  const set = r.headers.get('set-cookie');
  if (set) cookie = set.split(';')[0]!;
  const text = await r.text();
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${text}`);
  return (text ? JSON.parse(text) : null) as T;
}
const state = () => call<Snapshot>('GET', '/api/state');
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until<T>(what: string, get: () => Promise<T | undefined | false>, ms = 60_000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = await get();
    if (v) return v;
    if (Date.now() > end) throw new Error(`Timed out: ${what}`);
    await sleep(300);
  }
}
const t0 = Date.now();
const log = (s: string) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1)}s] ${s}`);
let failed = false;
try {
  await call('POST', '/api/setup', { username: 'boss', password: 'correct horse battery', displayName: 'Boss', companyName: 'AgentVerse Studio' });
  await call('PATCH', '/api/settings', { handoffPolicy: 'auto' });
  const first = await until('sessions at desks', async () => {
    const s = await state();
    return s.employees.filter((e) => e.role === 'session').length >= 6 && s;
  });
  log(`people: ${first.employees.map((e) => `${e.name}(${e.role},${e.provider})`).join(' ')}`);
  const claude = first.employees.find((e) => e.role === 'lead' && e.provider === 'claude-agent')!;
  await call('POST', `/api/employees/${claude.id}/messages`, { text: PROMPT });
  world.models.release('team');
  world.models.release('words');
  world.models.release('write');
  const approval = await until('the write request', async () => (await state()).approvals.find((a) => a.status === 'pending'), 90_000);
  const s = await state();
  const by = s.employees.find((e) => e.id === approval.employeeId)!;
  log(`approval from ${by.name}: ${approval.title} (${approval.kind})`);
  log(`room of builder: ${s.rooms.find((r) => r.id === by.roomId)?.name}`);
  await call('POST', `/api/approvals/${approval.id}`, { decision: 'approve' });
  await until('the deliverable', async () => (await state()).artifacts.find((a) => a.title === 'Harbor Beans launch page'), 60_000);
  await sleep(2500);
  const end = await state();
  for (const e of end.employees.filter((x) => ['Maya', 'Leo'].includes(x.name) || x.id === by.id || x.id === claude.id)) {
    const events = await call<AgentEvent[]>('GET', `/api/events?employeeId=${e.id}&limit=200`);
    log(`--- ${e.name} (${e.status})`);
    for (const x of events) {
      const v = x as unknown as Record<string, unknown>;
      if (['message.sent', 'message.reply', 'colleague.asked', 'tool.ended', 'handoff', 'notice', 'task.steps', 'plan', 'plan.updated'].includes(x.type)) log(`  ${x.type} ${JSON.stringify({ text: v.text, question: v.question, answer: v.answer, name: v.name, ok: v.ok, output: typeof v.output === 'string' ? v.output.slice(0, 200) : undefined, to: v.toName, steps: v.steps })}`);
      else if (x.type.startsWith('tool') || x.type.startsWith('plan')) log(`  ${x.type} ${String(v.name ?? v.text ?? '')}`);
    }
  }
  log(`tools offered: ${[...world.models.offered].join(' ')}`);
} catch (e) {
  failed = true;
  console.error(e);
  const s = await state();
  for (const who of s.employees.filter((x) => !['idle'].includes(x.status))) {
    const events = await call<AgentEvent[]>('GET', `/api/events?employeeId=${who.id}&limit=60`);
    log(`--- ${who.name} (${who.status}) ${events.map((x) => `${x.type}:${JSON.stringify(x).slice(0, 260)}`).join('\n  ')}`);
  }
} finally {
  await world.stop();
}
process.exit(failed ? 1 : 0);
