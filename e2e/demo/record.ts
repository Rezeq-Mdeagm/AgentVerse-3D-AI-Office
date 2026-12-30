/* Records the demo video: the story in models.ts, played in a real browser, with captions. */
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { chromium, type Locator, type Page } from '@playwright/test';
import type { Employee, Snapshot } from '@agentverse/shared';
import { PROMPT } from './models.ts';
import { overlay } from './overlay.ts';
import { demoWorld } from './world.ts';

const OUT = 'demo-output', FRAMES = 'demo-frames';
const WIDTH = 1280, HEIGHT = 720;
mkdirSync(OUT, { recursive: true });
rmSync(FRAMES, { recursive: true, force: true });
mkdirSync(FRAMES, { recursive: true });

const world = await demoWorld(4395);
const angle = process.env.ANGLE ?? (process.platform === 'darwin' ? 'metal' : 'swiftshader');
const browser = await chromium.launch({
  channel: 'chromium',
  args: [`--use-angle=${angle}`, '--enable-gpu', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader', '--hide-scrollbars', '--autoplay-policy=no-user-gesture-required'],
});
const context = await browser.newContext({ viewport: { width: WIDTH, height: HEIGHT }, deviceScaleFactor: 1.5 });
const t0 = Date.now();
const log = (s: string): void => console.log(`[${((Date.now() - t0) / 1000).toFixed(1)}s] ${s}`);
const trouble: string[] = [];

const state = async (): Promise<Snapshot> => (await context.request.get(`${world.url}/api/state`)).json();
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
async function until<T>(what: string, get: () => Promise<T | undefined | false | null>, ms = 90_000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = await get();
    if (v) return v;
    if (Date.now() > end) throw new Error(`Timed out: ${what}`);
    await sleep(250);
  }
}
async function post(url: string, data: unknown, method: 'post' | 'patch' = 'post'): Promise<void> {
  const r = await context.request[method](`${world.url}${url}`, { data });
  if (!r.ok()) throw new Error(`${url}: ${r.status()} ${await r.text()}`);
}

let page: Page;
let failed = false;
const frames: { at: number; file: string }[] = [];
const marks: { at: number; name: string; speed: number }[] = [];
try {
  await post('/api/setup', { username: 'boss', password: 'correct horse battery', displayName: 'Boss', companyName: 'AgentVerse Studio' });
  // Hiring goes ahead without a question, so the one request you see is for the file.
  await post('/api/settings', { handoffPolicy: 'auto' }, 'patch');
  const first = await until('the sessions at their desks', async () => {
    const s = await state();
    return s.employees.filter((e) => e.role === 'session').length >= 6 && s;
  });
  // Names come by chance, and two of them are taken by the people hired in the story.
  const spare = ['Iris', 'Otis', 'Tilda', 'Sven', 'Juna', 'Remy'];
  for (const e of first.employees.filter((x) => ['maya', 'leo'].includes(x.name.toLowerCase()))) {
    const taken = new Set((await state()).employees.map((x) => x.name));
    await post(`/api/employees/${e.id}`, { name: spare.find((n) => !taken.has(n))! }, 'patch');
  }
  // The one at the api desk keeps the name of the first take.
  const { rooms, employees } = await state();
  const apiOne = employees.find((e) => e.role === 'session' && rooms.find((r) => r.id === e.roomId)?.name === 'api');
  if (apiOne && !employees.some((x) => x.name === 'Marta')) await post(`/api/employees/${apiOne.id}`, { name: 'Marta' }, 'patch');

  // The loader that runs this file names every function with a helper, which the page does not have.
  await context.addInitScript('globalThis.__name = (f) => f;');
  await context.addInitScript((quality) => {
    if (window.top === window && !localStorage.getItem('agentverse.prefs')) localStorage.setItem('agentverse.prefs', JSON.stringify({ quality, adaptive: false, introSeen: 99, speak: false }));
  }, process.env.QUALITY ?? (angle === 'swiftshader' ? 'medium' : 'high'));
  await context.addInitScript(overlay);
  page = await context.newPage();
  page.on('pageerror', (e) => trouble.push(e.message));
  page.on('console', (m) => m.type() === 'error' && trouble.push(m.text()));
  await page.goto(world.url);
  await page.waitForFunction(() => document.documentElement.dataset.scene === 'ready', null, { timeout: 180_000 });
  log(`renderer: ${await page.evaluate(() => {
    const gl = document.createElement('canvas').getContext('webgl2');
    const info = gl?.getExtension('WEBGL_debug_renderer_info');
    return gl && info ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) : 'unknown';
  })}`);
  await sleep(4000);
  log(`frames per second on the page: ${await page.evaluate(() => new Promise<number>((done) => {
    let n = 0;
    const from = performance.now();
    const tick = (): void => {
      n++;
      if (performance.now() - from < 3000) requestAnimationFrame(tick);
      else done(Math.round((n / (performance.now() - from)) * 1000));
    };
    requestAnimationFrame(tick);
  }))}`);

  /* ---------- the little helpers of the camera crew ---------- */
  const caption = (text: string, top = false): Promise<void> => page.evaluate(([t, up]) => (window as never as { demo: { caption(t: string, up: boolean): void } }).demo.caption(t as string, up as boolean), [text, top]);
  const card = (title: string, line: string, small = ''): Promise<void> => page.evaluate((a) => (window as never as { demo: { card(...x: string[]): void } }).demo.card(...a), [title, line, small]);
  const uncard = (): Promise<void> => page.evaluate(() => (window as never as { demo: { uncard(): void } }).demo.uncard());
  const mark = (name: string, speed = 1): void => {
    marks.push({ at: Date.now() / 1000, name, speed });
    log(name);
  };
  let at = { x: WIDTH / 2, y: HEIGHT / 2 };
  async function glide(x: number, y: number, ms = 520): Promise<void> {
    const from = { ...at }, start = Date.now();
    for (;;) {
      const k = Math.min(1, (Date.now() - start) / ms), e = k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2;
      await page.mouse.move(from.x + (x - from.x) * e, from.y + (y - from.y) * e);
      if (k >= 1) break;
      await sleep(16);
    }
    at = { x, y };
  }
  async function click(target: Locator, ms = 520): Promise<void> {
    await target.waitFor({ state: 'visible', timeout: 60_000 });
    const b = (await target.boundingBox())!;
    await glide(b.x + Math.min(b.width / 2, 160), b.y + b.height / 2, ms);
    await sleep(140);
    await target.click({ timeout: 30_000 });
  }
  const board = () => page.getByRole('region', { name: 'Employees' });
  const onBoard = (name: string) => board().getByRole('button', { name: new RegExp(`^${name} (?!API)`) });
  const file = (name: string) => page.getByRole('dialog', { name: `${name}'s file`, exact: true });
  const closeFile = async (name: string): Promise<void> => {
    if (await file(name).isVisible()) await click(file(name).getByRole('button', { name: 'Close', exact: true }), 300);
  };
  const shot = (name: string) => page.screenshot({ path: path.join(OUT, `${name}.jpg`), type: 'jpeg', quality: 70 });

  /* ---------- rolling ---------- */
  const client = await context.newCDPSession(page);
  client.on('Page.screencastFrame', ({ data, metadata, sessionId }) => {
    const name = `f${String(frames.length).padStart(6, '0')}.jpg`;
    writeFileSync(path.join(FRAMES, name), Buffer.from(data, 'base64'));
    frames.push({ at: metadata.timestamp ?? Date.now() / 1000, file: name });
    void client.send('Page.screencastFrameAck', { sessionId }).catch(() => undefined);
  });
  await card('AgentVerse', 'Your AI tools, working as a team in a 3D office');
  await sleep(700);
  await client.send('Page.startScreencast', { format: 'jpeg', quality: 92, maxWidth: 1920, maxHeight: 1080, everyNthFrame: 1 });
  mark('title');
  await sleep(2600);
  await uncard();

  mark('the office');
  await caption('Claude, OpenAI and Gemini each have a desk at the front');
  await sleep(3600);
  await shot('01-front-desk');
  await caption('Every project folder gets its own room');
  await page.keyboard.press('KeyM');
  await sleep(3200);
  await shot('02-overview');
  await page.keyboard.press('KeyM');
  await sleep(700);

  mark('asking');
  await caption('Ask Claude for something, like texting a colleague');
  await click(onBoard('Claude'));
  const box = page.getByLabel('Message to Claude', { exact: true });
  await click(box);
  await box.pressSequentially(PROMPT, { delay: 55 });
  await sleep(500);
  await box.press('Enter');
  await page.getByText("On it. I'm getting you a small team", { exact: false }).first().waitFor({ timeout: 60_000 });
  await sleep(1800);
  await shot('03-asked');

  mark('the team');
  await caption('Claude hires a designer and a copywriter, and opens a new room');
  const builder = await until<Employee>('the builder', async () => (await state()).employees.find((e) => e.role === 'session' && /Harbor Beans/.test(e.title)));
  // Names come by chance. One that sounds like "Leo" would confuse.
  await post(`/api/employees/${builder.id}`, { name: 'Sam' }, 'patch');
  builder.name = 'Sam';
  await sleep(1200);
  await closeFile('Claude');
  await click(onBoard('Maya'));
  await sleep(600);
  await closeFile('Maya');
  await sleep(1000);
  await shot('04-team');

  // Sped up a little: walking takes its time.
  mark('talking', 1.35);
  await caption('Sam, the builder, walks over to ask Maya about the look');
  world.models.release('team');
  await sleep(5500);
  await shot('05-talking');
  await sleep(5500);
  await caption('Then the copywriter and the designer check the headline');
  world.models.release('words');
  await sleep(6000);
  await shot('06-talking');
  await sleep(5500);
  await shot('07-talking');
  await sleep(4500);

  mark('phone');
  await click(onBoard(builder.name), 350);
  await closeFile(builder.name);
  await caption('Your phone buzzes when they need you');
  world.models.release('write');
  const buzz = page.getByRole('status', { name: 'Phone' }).getByRole('button', { name: `${builder.name} needs your approval` });
  await buzz.waitFor({ timeout: 30_000 });
  await sleep(1700);
  await shot('08-buzz');
  await click(buzz);
  const phone = page.getByRole('dialog', { name: 'Phone' });
  await phone.getByRole('button', { name: 'Approve', exact: true }).waitFor();
  await caption('Look at what they want to do, then approve');
  await sleep(3000);
  await shot('09-review');
  await click(phone.getByRole('button', { name: 'Approve', exact: true }));
  await sleep(1300);
  await page.keyboard.press('Escape');
  await until('the deliverable', async () => (await state()).artifacts.some((a) => a.title === 'Harbor Beans launch page'));

  mark('screens');
  await click(onBoard(builder.name), 300);
  await closeFile(builder.name);
  await sleep(500);
  await page.keyboard.press('KeyF');
  await caption('Open their screens to see the work', true);
  await sleep(3800);
  await shot('10-screens');
  await page.keyboard.press('Escape');
  await sleep(700);

  mark('result');
  await caption('The result, ready to review');
  await click(onBoard(builder.name), 400);
  await click(file(builder.name).getByRole('tab', { name: /^Review/ }));
  await click(file(builder.name).getByRole('button', { name: /^Harbor Beans launch page/ }).first());
  const win = page.getByRole('dialog', { name: /Harbor Beans launch page/ });
  const site = win.frameLocator('iframe');
  await site.getByRole('heading', { name: 'Coffee by the water' }).waitFor();
  await sleep(3200);
  await shot('11-result');
  await click(site.getByRole('button', { name: 'Come say hi' }));
  await sleep(1500);
  await click(win.getByRole('button', { name: 'Approve' }));
  await sleep(900);
  await click(win.getByRole('button', { name: 'Close' }), 300);
  await closeFile(builder.name);

  mark('chat');
  await caption('Chat with any of them');
  await click(onBoard('Maya'), 400);
  const toMaya = page.getByLabel('Message to Maya', { exact: true });
  await click(toMaya, 300);
  await toMaya.pressSequentially('Love the colours, Maya!', { delay: 45 });
  await toMaya.press('Enter');
  await file('Maya').getByText('Thank you! I had fun with that one.').first().waitFor({ timeout: 45_000 });
  await sleep(1800);
  await shot('12-chat');
  await closeFile('Maya');

  mark('slap');
  await caption('And if somebody deserves it…');
  await click(onBoard('Claude'), 400);
  await closeFile('Claude');
  await sleep(900);
  await page.getByRole('button', { name: 'Interact with Claude' }).waitFor();
  await page.keyboard.press('KeyE');
  await sleep(700);
  await click(page.getByRole('menuitem', { name: 'Slap' }), 450);
  await sleep(1100);
  await shot('13-slap');
  log(`what Claude says about it: ${JSON.stringify(await page.locator('.tag-says[data-game="yes"]').allInnerTexts())}`);
  await sleep(1400);
  await shot('14-slapped');
  await sleep(1600);
  await caption('');

  /* A short walk: out of the api room, across the corridor in first person, into the coffee shop. */
  await sleep(600);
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
    document.getElementById('demo-pointer')!.style.display = 'none';
    w.walk = { points, A, B, done: false };
  });
  await sleep(1500);
  mark('walk');
  await caption('Walk from room to room, in third or first person');
  await sleep(500);
  await page.evaluate(() => {
    const w = window as any;
    const { game, rig, input, useGame } = w.av;
    const { points, A, B } = w.walk;
    const p = game.player;
    let i = 1, last = performance.now();
    const turn = (from: number, to: number, k: number) => from + Math.atan2(Math.sin(to - from), Math.cos(to - from)) * Math.min(1, k);
    const tick = (now: number) => {
      const dt = Math.max(0, Math.min(0.1, (now - last) / 1000));
      last = now;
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
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  await page.waitForFunction(() => (window as any).av.game.player.pos.z > (window as any).walk.A.z + 0.2, null, { timeout: 30_000 });
  await page.keyboard.press('KeyV');
  await page.waitForFunction(() => (window as any).av.game.player.pos.z > (window as any).walk.B.z + 0.3, null, { timeout: 30_000 });
  await page.keyboard.press('KeyV');
  await page.waitForFunction(() => (window as any).walk.done, null, { timeout: 30_000 });
  await sleep(1400);
  mark('walk end');
  await shot('15-walk');
  await caption('');
  await card('AgentVerse', 'Claude, OpenAI and Gemini as one team', 'Demo with scripted AI replies');
  mark('end');
  await sleep(3000);
  await client.send('Page.stopScreencast');
} catch (e) {
  failed = true;
  console.error(e);
  await page!?.screenshot({ path: path.join(OUT, 'failed.jpg'), type: 'jpeg', quality: 70 }).catch(() => undefined);
} finally {
  log(`errors on the page: ${JSON.stringify([...new Set(trouble)].slice(0, 8))}`);
  await browser.close().catch(() => undefined);
  await world.stop().catch(() => undefined);
}

/* ---------- the cutting room ---------- */
if (frames.length > 1) {
  const speed = (at: number): number => [...marks].reverse().find((m) => m.at <= at)?.speed ?? 1;
  const list = frames.map((f, i) => `file '${f.file}'\nduration ${Math.max(0.001, ((frames[i + 1]?.at ?? f.at + 1) - f.at) / speed(f.at)).toFixed(4)}`).join('\n');
  writeFileSync(path.join(FRAMES, 'list.txt'), `${list}\nfile '${frames.at(-1)!.file}'\n`);
  const seconds = frames.at(-1)!.at - frames[0]!.at;
  log(`${frames.length} frames over ${seconds.toFixed(1)}s, ${(frames.length / seconds).toFixed(1)} per second`);
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', path.join(FRAMES, 'list.txt'), '-vf', 'fps=30,scale=1920:1080:flags=lanczos,format=yuv420p', '-c:v', 'libx264', '-preset', 'slow', '-crf', '21', '-movflags', '+faststart', path.join(OUT, 'agentverse-demo.mp4')], { stdio: 'inherit' });
}
writeFileSync(path.join(OUT, 'marks.json'), JSON.stringify(marks.map((m) => ({ name: m.name, at: +(m.at - (frames[0]?.at ?? m.at)).toFixed(1) })), null, 1));
process.exit(failed ? 1 : 0);
