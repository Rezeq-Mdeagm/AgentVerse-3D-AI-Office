/* Only the short walk at the end of the video, on any machine. The office is drawn one frame at a time, on
 * request, so it comes out smooth however slowly the machine draws. */
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import { chromium } from '@playwright/test';
import type { Snapshot } from '@agentverse/shared';
import { PROMPT } from './models.ts';
import { overlay } from './overlay.ts';
import { demoWorld } from './world.ts';

const OUT = 'walk-output-fast', FRAMES = 'walk-frames-fast';
mkdirSync(OUT, { recursive: true });
rmSync(FRAMES, { recursive: true, force: true });
mkdirSync(FRAMES, { recursive: true });

const world = await demoWorld(4398);
const browser = await chromium.launch({
  channel: 'chromium',
  args: [`--use-angle=${process.env.ANGLE ?? (process.platform === 'darwin' ? 'metal' : 'swiftshader')}`, '--enable-gpu', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader', '--hide-scrollbars'],
});
const context = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1.5 });
const t0 = Date.now();
const log = (s: string): void => console.log(`[${((Date.now() - t0) / 1000).toFixed(1)}s] ${s}`);
const trouble: string[] = [];
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const state = async (): Promise<Snapshot> => (await context.request.get(`${world.url}/api/state`)).json();
async function post(url: string, data: unknown, method: 'post' | 'patch' = 'post'): Promise<void> {
  const r = await context.request[method](`${world.url}${url}`, { data });
  if (!r.ok()) throw new Error(`${url}: ${r.status()} ${await r.text()}`);
}
async function until<T>(what: string, get: () => Promise<T | undefined | false | null>, ms = 120_000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = await get();
    if (v) return v;
    if (Date.now() > end) throw new Error(`Timed out: ${what}`);
    await sleep(300);
  }
}

let failed = false;
let frames = 0;
try {
  // The same story as the main take, told to the server directly, so the office looks as it did at its end.
  await post('/api/setup', { username: 'boss', password: 'correct horse battery', displayName: 'Boss', companyName: 'AgentVerse Studio' });
  await post('/api/settings', { handoffPolicy: 'auto' }, 'patch');
  const first = await until('the sessions at their desks', async () => {
    const s = await state();
    return s.employees.filter((e) => e.role === 'session').length >= 6 && s;
  });
  const spare = ['Iris', 'Otis', 'Tilda', 'Sven', 'Juna', 'Remy'];
  for (const e of first.employees.filter((x) => ['maya', 'leo', 'sam'].includes(x.name.toLowerCase()))) {
    const taken = new Set((await state()).employees.map((x) => x.name));
    await post(`/api/employees/${e.id}`, { name: spare.find((n) => !taken.has(n))! }, 'patch');
  }
  const apiOne = first.employees.find((e) => e.role === 'session' && first.rooms.find((r) => r.id === e.roomId)?.name === 'api');
  if (apiOne && !(await state()).employees.some((x) => x.name === 'Marta')) await post(`/api/employees/${apiOne.id}`, { name: 'Marta' }, 'patch');
  const claude = first.employees.find((e) => e.role === 'lead' && e.provider === 'claude-agent')!;
  await post(`/api/employees/${claude.id}/messages`, { text: PROMPT });
  const builder = await until('the builder', async () => (await state()).employees.find((e) => e.role === 'session' && /Harbor Beans/.test(e.title)));
  await post(`/api/employees/${builder.id}`, { name: 'Sam' }, 'patch');
  world.models.release('team');
  world.models.release('words');
  world.models.release('write');
  const approval = await until('the write request', async () => (await state()).approvals.find((a) => a.status === 'pending'));
  await post(`/api/approvals/${approval.id}`, { decision: 'approve' });
  const made = await until('the deliverable', async () => (await state()).artifacts.find((a) => a.title === 'Harbor Beans launch page'));
  await sleep(3000);
  await post(`/api/artifacts/${made.id}/review`, { status: 'approved' });
  const maya = (await state()).employees.find((e) => e.name === 'Maya')!;
  await post(`/api/employees/${maya.id}/messages`, { text: 'Love the colours, Maya!' });
  await sleep(8000);
  log('the story is done');

  await context.addInitScript('globalThis.__name = (f) => f;');
  await context.addInitScript('globalThis.avFast = true;');
  await context.addInitScript(() => {
    if (window.top === window) localStorage.setItem('agentverse.prefs', JSON.stringify({ quality: 'high', adaptive: false, introSeen: 99, speak: false }));
  });
  await context.addInitScript(overlay);
  const page = await context.newPage();
  page.setDefaultTimeout(240_000);
  page.on('pageerror', (e) => trouble.push(e.message));
  page.on('console', (m) => m.type() === 'error' && trouble.push(m.text()));
  await page.goto(world.url);
  await page.waitForFunction(() => document.documentElement.dataset.scene === 'ready', null, { timeout: 240_000, polling: 500 });
  await sleep(8000);
  log('the office is drawn');

  await page.evaluate(() => {
    const w = window as any;
    const { game, rig } = w.av;
    const room = (name: string) => game.world.rooms.find((r: any) => r.name === name);
    const door = (name: string) => game.world.doors.find((d: any) => d.roomId === room(name).id);
    const A = door('api'), B = door('coffee-shop');
    const points = [{ x: A.x, z: A.z - 3.6 }, { x: A.x, z: A.z + 0.4 }, { x: B.x, z: B.z - 1 }, { x: B.x, z: B.z + 1 }, { x: B.x - 0.4, z: B.z + 3.4 }];
    game.player.placeAt({ x: points[0]!.x, z: points[0]!.z, yaw: 0 });
    rig.yaw = 0;
    rig.pitch = 0.3;
    rig.goal = rig.tilt = null;
    w.walk = { points, A, B, done: false };
  });
  await sleep(10_000);
  await page.evaluate(() => {
    const w = window as any;
    w.avStep = true;
    w.av.r3().setFrameloop('never');
    w.t = 0;
  });
  log('drawing frame by frame now');

  const step = (): Promise<number> => page.evaluate(() => {
    const w = window as any;
    const from = performance.now();
    w.walk.step?.(1 / 30);
    w.t += 1 / 30;
    w.av.r3().advance(w.t, true);
    return performance.now() - from;
  });
  const shoot = async (): Promise<void> => {
    const ms = await step();
    await page.screenshot({ path: path.join(FRAMES, `f${String(frames++).padStart(5, '0')}.jpg`), type: 'jpeg', quality: 92 });
    if (frames <= 3 || frames % 30 === 0) log(`${frames} frames, the last one drawn in ${Math.round(ms)} ms`);
  };
  for (let i = 0; i < 12; i++) await step();
  await page.evaluate(() => (window as any).demo.caption('Walk from room to room, in third or first person', false));
  for (let i = 0; i < 18; i++) await shoot();
  await page.evaluate(() => {
    const w = window as any;
    const { game, rig, input, useGame } = w.av;
    const { points, A, B } = w.walk;
    const p = game.player;
    let i = 1;
    const turn = (from: number, to: number, k: number) => from + Math.atan2(Math.sin(to - from), Math.cos(to - from)) * Math.min(1, k);
    w.walk.step = (dt: number) => {
      while (i < points.length && Math.hypot(points[i].x - p.pos.x, points[i].z - p.pos.z) < (i === points.length - 1 ? 0.3 : 0.7)) i++;
      if (i >= points.length) {
        input.stick = { x: 0, y: 0 };
        w.walk.done = true;
        return;
      }
      const h = Math.atan2(points[i].x - p.pos.x, points[i].z - p.pos.z);
      const first = useGame.getState().mode === 'first';
      // In first person, a glance down the corridor on the way across it.
      const k = Math.max(0, Math.min(1, (p.pos.z - A.z - 0.3) / (B.z - A.z - 1.3)));
      rig.goal = null;
      rig.yaw = turn(rig.yaw, h - (first ? 1.4 * Math.sin(Math.PI * k) : 0), 4 * dt);
      rig.pitch += ((first ? 0.08 : 0.3) - rig.pitch) * Math.min(1, 4 * dt);
      const s = Math.sin(rig.yaw), c = Math.cos(rig.yaw), dx = Math.sin(h), dz = Math.cos(h);
      input.stick = { x: -c * dx + s * dz, y: s * dx + c * dz };
    };
  });
  let view = 0, after = 0;
  const switches: number[] = [];
  while (frames < 420 && after < 42) {
    const now = await page.evaluate(() => {
      const w = window as any;
      return { z: w.av.game.player.pos.z as number, A: w.walk.A.z as number, B: w.walk.B.z as number, done: w.walk.done as boolean };
    });
    if ((view === 0 && now.z > now.A + 0.2) || (view === 1 && now.z > now.B + 0.3)) {
      view++;
      switches.push(frames);
      await page.keyboard.press('KeyV');
    }
    if (now.done) after++;
    await shoot();
  }
  log(`views switched at frames ${switches.join(', ')} of ${frames}`);
} catch (e) {
  failed = true;
  console.error(e);
} finally {
  log(`errors on the page: ${JSON.stringify([...new Set(trouble)].slice(0, 8))}`);
  await browser.close().catch(() => undefined);
  await world.stop().catch(() => undefined);
}
if (frames > 30) execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-framerate', '30', '-i', path.join(FRAMES, 'f%05d.jpg'), '-vf', 'scale=1920:1080:flags=lanczos,format=yuv420p', '-c:v', 'libx264', '-preset', 'slow', '-crf', '19', '-movflags', '+faststart', path.join(OUT, 'walk.mp4')], { stdio: 'inherit' });
process.exit(failed ? 1 : 0);
