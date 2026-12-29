import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { openDb } from '../src/db/db.ts';
import { createLog } from '../src/lib/log.ts';
import { claimDatabase, claimFolder, portFree, type Claim } from '../src/lib/claim.ts';
import { fakeAnthropic, type Fake } from './fakes.ts';
import { restart, testOffice, type TestOffice } from './harness.ts';

let o: TestOffice | null = null;
let fake: Fake | null = null;
afterEach(async () => {
  await o?.close();
  await fake?.close();
  o = fake = null;
});

describe('after a restart of the server', () => {
  it('opens the sessions that were open, and only those', async () => {
    fake = await fakeAnthropic(() => ({ text: 'Hello.' }));
    o = await testOffice({ onDisk: true, env: { ANTHROPIC_API_KEY: 'test-key', ANTHROPIC_API_BASE_URL: fake.url } });
    const hire = (name: string) => o!.hire({ name, provider: 'anthropic', model: 'claude-sonnet-5-6' });
    const [alex, sarah, dan] = [await hire('Alex'), await hire('Sarah'), await hire('Daniel')];
    for (const e of [alex, sarah]) await o.sessions.launch(e.id);
    await o.sessions.disconnect(sarah.id);
    const before = (await o.now(alex.id)).sessionId;
    o = await restart(o);
    expect((await o.now(alex.id)).status).toBe('offline');
    await o.start();
    await o.until('Alex is back', async () => (await o!.now(alex.id)).status === 'idle');
    expect((await o.now(alex.id)).sessionId).toBe(before);
    expect((await o.now(sarah.id)).status).toBe('offline');
    expect((await o.now(dan.id)).sessionId).toBeNull();
    // Opening a session sends nothing to the model.
    expect(fake.calls.filter((c) => c.body)).toHaveLength(0);
  });

  it('says which work was cut off, and continues it when asked to', async () => {
    o = await testOffice({ onDisk: true, demoSpeed: 1 });
    const alex = await o.hire({ name: 'Alex' });
    const t = await o.tasks.create({ title: 'Build a rate limiter', employeeId: alex.id });
    await o.until('work has begun', () => o!.of('tool.started', alex.id).length > 0);
    o = await restart(o);
    await o.start();
    const cut = await o.store.tasks.get(t.id);
    expect(cut).toMatchObject({ status: 'blocked' });
    expect(cut!.blocker).toContain('restarted');
    await o.until('Alex is back', async () => (await o!.now(alex.id)).status !== 'offline');
    await o.tasks.retry(t.id);
    await o.until('finished', async () => (await o!.store.tasks.get(t.id))?.status === 'done');
  });

  it('continues cut off work by itself when the CEO turned that on', async () => {
    o = await testOffice({ onDisk: true, demoSpeed: 1 });
    await o.saveSettings({ resumeAfterRestart: true });
    const alex = await o.hire({ name: 'Alex' });
    const t = await o.tasks.create({ title: 'Build a rate limiter', employeeId: alex.id });
    await o.until('work has begun', () => o!.of('tool.started', alex.id).length > 0);
    o = await restart(o, { demoSpeed: 40 });
    await o.start();
    await o.until('finished', async () => (await o!.store.tasks.get(t.id))?.status === 'done');
  });

  it('leaves everyone away when the CEO wants that', async () => {
    o = await testOffice({ onDisk: true });
    await o.saveSettings({ reconnectOnStart: false });
    const alex = await o.hire({ name: 'Alex' });
    await o.sessions.launch(alex.id);
    o = await restart(o);
    await o.start();
    await new Promise((r) => setTimeout(r, 400));
    expect((await o.now(alex.id)).status).toBe('offline');
  });
});

describe('two servers for one office', () => {
  it('never open the same data folder, and nothing stays locked after a crash', async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'agentverse-claim-'));
    const mine = (await claimFolder(dir, 'http://localhost:1')) as Claim;
    expect(await claimFolder(dir, 'http://localhost:2')).toEqual({ by: 'http://localhost:1' });
    await mine.release();

    // A process that takes the folder and is then killed, without a chance to clean up.
    const module = pathToFileURL(path.resolve(import.meta.dirname, '../src/lib/claim.ts')).href;
    const child = spawn(process.execPath, ['--import', 'tsx', '-e', `import(${JSON.stringify(module)}).then(async (m) => { await m.claimFolder(${JSON.stringify(dir)}, 'child'); console.log('held'); setInterval(() => {}, 1000); })`], { cwd: path.resolve(import.meta.dirname, '../../..'), stdio: ['ignore', 'pipe', 'inherit'] });
    await new Promise<void>((resolve) => child.stdout.on('data', (d) => String(d).includes('held') && resolve()));
    expect(await claimFolder(dir, 'me')).toEqual({ by: 'child' });
    const gone = new Promise((r) => child.once('exit', r));
    child.kill('SIGKILL');
    await gone;
    const again = await claimFolder(dir, 'me');
    expect(again).toHaveProperty('release');
    await (again as Claim).release();
    rmSync(dir, { recursive: true, force: true });
  });

  it('share a database only one after the other', async () => {
    const db = await openDb({ databaseUrl: null, dataDir: '' }, createLog('silent'), { memory: true });
    let lost = 0;
    const first = (await claimDatabase(db, 'first', () => lost++, { leaseMs: 600 })) as Claim;
    expect(await claimDatabase(db, 'second', () => undefined, { leaseMs: 600 })).toEqual({ by: 'first' });
    await first.release();
    const second = (await claimDatabase(db, 'second', () => lost++, { leaseMs: 600 })) as Claim;
    expect(second).toHaveProperty('release');
    // The second one hangs for a while, so a third takes over. The second has to notice.
    await db.query(`UPDATE settings SET value = value || '{"id":"third","until":"2999-01-01T00:00:00Z"}' WHERE key = 'server'`);
    await new Promise((r) => setTimeout(r, 500));
    expect(lost).toBe(1);
    await db.close();
  });

  it('notice a port that is taken', async () => {
    const net = await import('node:net');
    const s = net.createServer();
    await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
    const { port } = s.address() as import('node:net').AddressInfo;
    expect(await portFree('127.0.0.1', port)).toBe(false);
    await new Promise((r) => s.close(r));
    expect(await portFree('127.0.0.1', port)).toBe(true);
  });
});
