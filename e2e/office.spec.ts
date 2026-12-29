import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import type { AgentEvent, Snapshot } from '@agentverse/shared';

/* One day in the office, from opening the door for the first time to a visitor who may only look.
 * The employees are the scripted demo ones, but everything around them is real: the server, its
 * database, the live connection, files on disk and commands that run. */

test.describe.configure({ mode: 'serial' });

let context: BrowserContext;
let page: Page;
const trouble: string[] = [];
const HARMLESS = /THREE\.Clock|GPU stall|swiftshader|GL Driver/i;

function listen(p: Page): void {
  p.on('console', (m) => m.type() === 'error' && !HARMLESS.test(m.text()) && trouble.push(m.text()));
  p.on('pageerror', (e) => trouble.push(e.stack ?? e.message));
}
/** A small, plain picture, so the software renderer keeps up. */
async function calm(c: BrowserContext): Promise<void> {
  await c.addInitScript(() => {
    // Pages made by agents run without storage. Only the app itself has settings.
    if (window.top === window && !localStorage.getItem('agentverse.prefs')) localStorage.setItem('agentverse.prefs', JSON.stringify({ quality: 'low', adaptive: false, introDone: true }));
  });
}
const lit = (p: Page) => p.waitForFunction(() => document.documentElement.dataset.scene === 'ready', null, { timeout: 90_000 });
const state = async (): Promise<Snapshot> => (await context.request.get('/api/state')).json();
const events = async (employeeId: string): Promise<AgentEvent[]> => (await context.request.get(`/api/events?employeeId=${employeeId}&limit=500`)).json();
const idOf = async (name: string): Promise<string> => (await state()).employees.find((e) => e.name === name)!.id;
const task = async (title: string) => (await state()).tasks.find((t) => t.title === title);
const file = (name: string) => page.getByRole('dialog', { name: `${name}'s file` });
const board = () => page.getByRole('region', { name: 'Employees' });

/** Opens someone's file from the list, wherever we are. */
async function visit(name: string, tab: string): Promise<void> {
  if (!(await file(name).isVisible())) await (page.url().includes('/desk') ? page.getByRole('button', { name: `Talk to ${name}` }) : board().getByRole('button', { name: new RegExp(`^${name}`) })).click();
  await file(name).getByRole('tab', { name: new RegExp(`^${tab}`) }).click();
}

test.beforeAll(async ({ browser }) => {
  context = await browser.newContext();
  await calm(context);
  page = await context.newPage();
  listen(page);
});
test.afterAll(async () => {
  await context.close();
});
test.afterEach(() => {
  expect(trouble.splice(0), 'errors in the browser console').toEqual([]);
});

test('the first visit creates the owner and opens the office', async () => {
  await page.goto('/');
  await page.getByLabel('Your name').fill('Robin');
  await page.getByLabel('Company name').fill('Northwind Labs');
  await page.getByLabel('User name').fill('robin');
  await page.getByLabel('Password').fill('correct horse battery');
  await page.getByRole('button', { name: 'Open the office' }).click();
  await lit(page);
  await expect(board()).toContainText('Northwind Labs');
  for (const n of ['Alex', 'Sarah', 'Daniel', 'Michael', 'Emma']) await expect(board()).toContainText(n);
  // Scripted employees are never presented as real ones.
  await expect(board().getByText('demo', { exact: true })).toHaveCount(5);
});

test('walking, jumping, looking around and the menu', async () => {
  await page.locator('canvas').click({ position: { x: 700, y: 350 } });
  // Straight ahead stands a sofa. The hint appears once the player has really walked up to it.
  await page.keyboard.down('KeyW');
  await expect(page.getByRole('button', { name: 'Sit down' })).toBeVisible({ timeout: 60_000 });
  await page.keyboard.up('KeyW');
  await page.keyboard.press('KeyE');
  await expect(page.getByRole('button', { name: 'Stand up' })).toBeVisible();
  await page.keyboard.press('Space');
  await expect(page.getByRole('button', { name: 'Stand up' })).toBeHidden();
  await page.keyboard.press('KeyV');
  await page.keyboard.press('KeyV');
  await page.keyboard.press('KeyM');
  await expect(page.getByText('Click a person or a room to go there')).toBeVisible();
  await page.keyboard.press('KeyM');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Menu' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Menu' })).toBeHidden();
});

test('jokes stay in the game and never reach the agent', async () => {
  const alex = await idOf('Alex');
  await board().getByRole('button', { name: /^Alex/ }).click();
  await file('Alex').getByRole('button', { name: 'Close' }).click();
  await expect(page.getByRole('button', { name: 'Interact with Alex' })).toBeVisible();
  const before = (await events(alex)).filter((e) => e.type === 'message.sent').length;
  for (const joke of ['Slap', 'Coffee', 'High five']) {
    await page.keyboard.press('KeyE');
    await page.getByRole('menuitem', { name: joke }).click();
    await page.waitForTimeout(600);
    // Handing something over takes a step or two. Come back for the next one.
    await board().getByRole('button', { name: /^Alex/ }).click();
    await file('Alex').getByRole('button', { name: 'Close' }).click();
  }
  expect((await events(alex)).filter((e) => e.type === 'message.sent').length).toBe(before);
});

test('the five screens, one of them large', async () => {
  await page.keyboard.press('KeyF');
  await expect(page.getByText('Click a screen to open it large')).toBeVisible();
  const screen = page.getByRole('dialog', { name: /Alex/ });
  // Clicks count from the moment the view has arrived at the desk. On a slow computer that takes a while.
  await expect(async () => {
    await page.locator('canvas').click({ position: { x: 600, y: 470 } });
    await expect(screen).toBeVisible({ timeout: 2000 });
  }).toPass({ timeout: 60_000 });
  await expect(screen).toContainText('rate-limiter.mjs');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
});

test('approving a change lets the work go on, and the next person starts after the review', async () => {
  await visit('Alex', 'Review');
  await expect(file('Alex')).toContainText('export class RateLimiter');
  // Files and commands are two kinds of permission, so Alex asks twice.
  for (const what of ['src/rate-limiter.mjs', 'node']) {
    const card = file('Alex').getByRole('article').filter({ hasText: what }).filter({ has: page.getByRole('button', { name: 'Deny' }) });
    await card.getByRole('button', { name: 'Approve, and stop asking for this' }).click({ timeout: 60_000 });
  }
  await expect.poll(async () => (await task('Build a rate limiter'))?.status, { timeout: 60_000 }).toBe('review');
  expect((await task('Test the rate limiter'))?.status).toBe('queued');
  await file('Alex').getByRole('article').filter({ hasText: 'Build a rate limiter' }).getByRole('button', { name: /^Approve/ }).click();
  await expect.poll(async () => (await task('Build a rate limiter'))?.status).toBe('done');
  await expect.poll(async () => (await task('Test the rate limiter'))?.status, { timeout: 60_000 }).toBe('done');
  await file('Alex').getByRole('button', { name: 'Close' }).click();
});

test('files can be opened, and pages from agents run in a closed box', async () => {
  await page.goto('/desk/floor');
  await expect.poll(async () => (await task('Build a status page'))?.status, { timeout: 60_000 }).toBe('done');
  await visit('Sarah', 'Review');
  await file('Sarah').getByRole('button', { name: /^Status page Sample/ }).click();
  const win = page.getByRole('dialog', { name: /Status page/ });
  const frame = win.frameLocator('iframe');
  await expect(frame.locator('body')).not.toBeEmpty();
  expect(await win.locator('iframe').getAttribute('sandbox')).toBe('allow-scripts');
  await win.getByRole('button', { name: 'Approve' }).click();
  await expect.poll(async () => (await state()).artifacts.find((a) => a.title === 'Status page')?.reviewStatus).toBe('approved');
  await win.getByRole('button', { name: 'Close' }).click();
});

test('a conversation, with an honest answer from a demo employee', async () => {
  await visit('Sarah', 'Talk');
  await page.getByLabel('Message to Sarah').fill('How far are you with the page?');
  await page.getByLabel('Message to Sarah').press('Enter');
  await expect(file('Sarah')).toContainText('Demo mode: I am scripted');
  await file('Sarah').getByRole('button', { name: 'Close' }).click();
});

test('the sentence from the brief becomes a project with three tasks', async () => {
  await page.keyboard.press('Slash');
  const bar = page.getByRole('dialog', { name: 'Give a command' });
  await bar.getByLabel('Command').fill('Create a new project called E-commerce Website. Assign Alex to the backend, Sarah to the frontend, and Daniel to testing.');
  await bar.getByLabel('Command').press('Enter');
  await expect(bar).toContainText('This is what will happen');
  // Nothing has happened yet.
  expect((await state()).projects.some((p) => p.name === 'E-commerce Website')).toBe(false);
  await bar.getByRole('button', { name: /^Do all/ }).click();
  await expect(bar).toContainText('Done');
  await bar.getByRole('button', { name: 'Close' }).last().click();
  const s = await state(), project = s.projects.find((p) => p.name === 'E-commerce Website')!;
  const tasks = s.tasks.filter((t) => t.projectId === project.id);
  expect(tasks.map((t) => s.employees.find((e) => e.id === t.employeeId)?.name).sort()).toEqual(['Alex', 'Daniel', 'Sarah']);
  expect(tasks.find((t) => s.employees.find((e) => e.id === t.employeeId)?.name === 'Daniel')?.dependsOn).toHaveLength(2);
});

test('work goes on while no browser is open', async () => {
  const daniel = await idOf('Daniel');
  await page.close();
  await context.request.post(`/api/tasks`, { data: { title: 'Work while I am away', employeeId: daniel, priority: 3 } });
  await expect.poll(async () => (await task('Work while I am away'))?.status, { timeout: 60_000 }).toBe('done');
  page = await context.newPage();
  listen(page);
  await page.goto('/desk/tasks');
  await expect(page.getByText('Work while I am away').first()).toBeVisible();
  expect((await events(daniel)).some((e) => e.type === 'task.finished')).toBe(true);
});

test('the dashboard has everything, without loading the 3D office', async () => {
  const loaded: string[] = [];
  page.on('request', (r) => loaded.push(r.url()));
  await page.goto('/desk/floor');
  for (const [link, heading] of [['Overview', 'Who is doing what'], ['Tasks', 'Tasks'], ['Projects', 'Projects'], ['Review', 'Waiting for your decision'], ['Activity', 'Everything that happened'], ['Meetings', 'Meetings'], ['Usage', 'Tokens, cost and time'], ['Rooms', 'Your office plan'], ['Settings', 'Settings']] as const) {
    await page.getByRole('navigation').getByRole('button', { name: new RegExp(`^${link}`) }).click();
    await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible();
  }
  expect(loaded.filter((u) => /Office3D/.test(u))).toEqual([]);
  await expect(page.locator('canvas')).toHaveCount(0);
});

test('a new room is drawn on the plan and stands in the office', async () => {
  await page.goto('/desk/office');
  await page.getByRole('button', { name: 'Project room', exact: true }).click();
  await page.getByLabel('Name', { exact: true }).fill('Launch room');
  await page.getByRole('button', { name: 'Save the plan' }).click();
  await expect.poll(async () => (await state()).rooms.some((r) => r.name === 'Launch room')).toBe(true);
});

test('letting someone go keeps the session and the files, and they can come back', async () => {
  const sarah = await idOf('Sarah');
  await expect.poll(async () => (await state()).tasks.filter((t) => t.employeeId === sarah && ['running', 'queued'].includes(t.status)).length, { timeout: 90_000 }).toBe(0);
  const before = await state(), session = before.employees.find((e) => e.id === sarah)!.sessionId!, files = before.artifacts.filter((a) => a.employeeId === sarah).length;
  expect(files).toBeGreaterThan(0);
  await page.goto('/desk/floor');
  await page.getByRole('button', { name: 'Talk to Sarah' }).click();
  await file('Sarah').getByRole('tab', { name: 'Profile' }).click();
  await file('Sarah').getByRole('button', { name: /Let Sarah go/ }).click();
  const ask = page.getByRole('dialog', { name: /Let Sarah go/ });
  await expect(ask).toContainText(/session/i);
  await ask.getByRole('button', { name: 'Let go' }).click();
  await expect.poll(async () => (await state()).employees.some((e) => e.id === sarah)).toBe(false);
  const after = await state();
  expect(after.sessions.find((s) => s.id === session)?.state).not.toBe('ended');
  expect(after.artifacts.filter((a) => a.employeeId === sarah)).toHaveLength(files);
  await page.getByText('People who left (1)').click();
  await page.getByRole('button', { name: 'Bring back' }).click();
  await expect.poll(async () => (await state()).employees.find((e) => e.id === sarah)?.sessionId).toBe(session);
});

test('a visitor sees everything and can change nothing', async ({ browser }) => {
  await page.goto('/desk/settings');
  await page.getByRole('tab', { name: 'Accounts' }).click();
  await page.getByLabel('Name', { exact: true }).fill('Vera');
  await page.getByLabel('User name').fill('vera');
  await page.getByLabel('First password').fill('only looking around');
  await page.getByLabel('Role').selectOption('viewer');
  await page.getByRole('button', { name: 'Add account' }).click();
  await expect(page.getByText('Viewer, may only look').first()).toBeVisible();

  const other = await browser.newContext();
  await calm(other);
  const guest = await other.newPage();
  listen(guest);
  await guest.goto('/desk/floor');
  await guest.getByLabel('User name').fill('vera');
  await guest.getByLabel('Password').fill('only looking around');
  await guest.getByRole('button', { name: 'Sign in' }).click();
  await expect(guest.getByRole('heading', { level: 1, name: 'Who is doing what' })).toBeVisible();
  await expect(guest.getByRole('button', { name: 'Hire someone' })).toHaveCount(0);
  await expect(guest.getByRole('button', { name: 'Give a command' })).toHaveCount(0);
  const no = await other.request.post('/api/tasks', { data: { title: 'Sneaky' } });
  expect(no.status()).toBe(403);
  await other.close();
});

test('it fits on a phone', async ({ browser }) => {
  const phone = await browser.newContext({ viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true, storageState: await context.storageState() });
  await calm(phone);
  const p = await phone.newPage();
  listen(p);
  for (const at of ['floor', 'tasks', 'projects', 'review', 'activity', 'usage', 'office', 'settings']) {
    await p.goto(`/desk/${at}`);
    await expect(p.getByRole('heading', { level: 1 })).toBeVisible();
    expect(await p.evaluate(() => document.documentElement.scrollWidth - innerWidth), `${at} is wider than the screen`).toBeLessThanOrEqual(1);
  }
  await p.goto('/');
  await lit(p);
  await expect(p.getByRole('region', { name: 'Employees' })).toBeVisible();
  await phone.close();
});

test('signing out closes the door', async () => {
  await context.request.post('/api/logout', { data: {} });
  await page.goto('/');
  await expect(page.getByRole('heading', { name: /Welcome back to Northwind Labs/ })).toBeVisible();
  expect((await context.request.get('/api/state')).status()).toBe(401);
});
