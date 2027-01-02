import { readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import type { AgentEvent, Employee, Snapshot } from '@agentverse/shared';

/* One day in the office of somebody who has used Claude Code for a while. Everything is real: the
 * server, its database, Claude Code and its stored sessions, files on disk and commands that run.
 * Only the model's words are written down beforehand, in stand-in.ts. */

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
    if (window.top === window && !localStorage.getItem('agentverse.prefs')) localStorage.setItem('agentverse.prefs', JSON.stringify({ quality: 'low', adaptive: false, introSeen: 99, stepsDone: true, weather: 'clear', speak: false }));
  });
}
const lit = (p: Page) => p.waitForFunction(() => document.documentElement.dataset.scene === 'ready', null, { timeout: 90_000 });
const state = async (): Promise<Snapshot> => (await context.request.get('/api/state')).json();
const events = async (employeeId: string): Promise<AgentEvent[]> => (await context.request.get(`/api/events?employeeId=${employeeId}&limit=500`)).json();
const task = async (title: string) => (await state()).tasks.find((t) => t.title === title);
/** People get their names by chance, so the tests know them by what they do. */
const who = async (title: RegExp): Promise<Employee> => (await state()).employees.find((e) => title.test(e.title))!;
const roomOf = async (e: Employee): Promise<string | undefined> => (await state()).rooms.find((r) => r.id === e.roomId)?.name;
const file = (name: string) => page.getByRole('dialog', { name: `${name}'s file`, exact: true });
const board = () => page.getByRole('region', { name: 'Employees' });
// The leads are faces with a comma after the name, everybody else has a line of text.
const onBoard = (name: string) => board().getByRole('button', { name: new RegExp(`^${name}(,| (?!API))`) });

/** Clicks a name in the list, which puts you next to that person and opens the file. */
async function goTo(name: string, tab = 'Talk'): Promise<void> {
  if (!(await file(name).isVisible())) await onBoard(name).click();
  await file(name).getByRole('tab', { name: new RegExp(`^${tab}`) }).click();
}
async function say(name: string, text: string): Promise<void> {
  await page.getByLabel(`Message to ${name}`, { exact: true }).fill(text);
  await page.getByLabel(`Message to ${name}`, { exact: true }).press('Enter');
}
const closeFile = (name: string) => file(name).getByRole('button', { name: 'Close', exact: true }).click();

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

test('the first visit creates the owner, and your sessions are already at their desks', async () => {
  await page.goto('/');
  await page.getByLabel('Your name').fill('Robin');
  await page.getByLabel('Company name').fill('Northwind Labs');
  await page.getByLabel('User name').fill('robin');
  await page.getByLabel('Password').fill('correct horse battery');
  await page.getByRole('button', { name: 'Open the office' }).click();
  await lit(page);
  await expect(board()).toContainText('Northwind Labs');
  // One room per folder, one person per session, and one lead for every tool that is connected.
  for (const folder of ['shop', 'weather-app', 'api']) await expect(board().getByText(folder, { exact: true })).toBeVisible({ timeout: 60_000 });
  await expect(onBoard('Claude')).toBeVisible();
  const s = await state();
  expect(s.employees.filter((e) => e.role === 'session').map((e) => e.title).sort()).toEqual(['Add a coupon field to the checkout', 'Fix the rounding in the cart total', 'Set up the release build', 'Show the wind direction on the map', 'Why is the product page so slow?', 'Write tests for the login endpoint']);
  expect(await roomOf(await who(/coupon/))).toBe('shop');
  expect(await roomOf(await who(/wind/))).toBe('weather-app');
  // Nobody here is made up.
  expect(s.employees.every((e) => e.role !== 'staff')).toBe(true);
});

test('walking, jumping, looking around and the menu', async () => {
  await page.locator('canvas').click({ position: { x: 700, y: 350 } });
  // Straight ahead, down the hall, stands a sofa. The hint appears once the player has really walked up to it.
  await page.keyboard.down('ShiftLeft');
  await page.keyboard.down('KeyW');
  await expect(page.getByRole('button', { name: 'Sit down' })).toBeVisible({ timeout: 90_000 });
  await page.keyboard.up('KeyW');
  await page.keyboard.up('ShiftLeft');
  await page.keyboard.press('KeyE');
  await expect(page.getByRole('button', { name: 'Stand up' })).toBeVisible();
  await page.keyboard.press('Space');
  await expect(page.getByRole('button', { name: 'Stand up' })).toBeHidden();
  await page.keyboard.press('KeyV');
  await expect(page.getByRole('button', { name: /^Leave first person/ })).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('KeyV');
  await expect(page.getByRole('button', { name: /^First person/ })).toHaveAttribute('aria-pressed', 'false');
  await page.keyboard.press('KeyM');
  await expect(page.getByText('Click a person or a room to go there')).toBeVisible();
  await page.keyboard.press('KeyM');
  await page.keyboard.press('Escape');
  const menu = page.getByRole('dialog', { name: 'Menu' });
  await expect(menu).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
});

test('the view from above stays when the graphics change', async () => {
  const above = page.getByText('Click a person or a room to go there');
  // Another level builds the whole picture again.
  const draw = async (level: 'Low' | 'Medium') => {
    await page.getByRole('button', { name: 'Open the dashboard' }).click();
    await page.getByRole('navigation').getByRole('button', { name: /^Settings/ }).click();
    await page.getByRole('tab', { name: 'Graphics' }).click();
    await page.getByRole('radiogroup', { name: 'Quality' }).getByRole('radio', { name: level }).click();
    await page.getByRole('button', { name: 'Walk around' }).click();
  };
  await page.keyboard.press('KeyM');
  await expect(above).toBeVisible();
  await draw('Medium');
  await expect(above).toBeVisible();
  await draw('Low');
  await expect(above).toBeVisible();
  await page.keyboard.press('KeyM');
  await expect(above).toBeHidden();
});

test('a name in the menu puts you next to that person, with everything said so far', async () => {
  const e = await who(/product page/);
  await page.keyboard.press('Escape');
  const menu = page.getByRole('dialog', { name: 'Menu' });
  await menu.getByLabel('Find a person, room or floor').fill('product page');
  await menu.getByRole('button', { name: new RegExp(`^${e.name}`) }).click();
  await expect(menu).toBeHidden();
  await expect(page.getByRole('button', { name: `Interact with ${e.name}` })).toBeVisible();
  // What was said in the terminal, before this office existed.
  await expect(file(e.name).getByRole('log')).toContainText('The page loads all 48 pictures at once');
  await closeFile(e.name);
});

test('slaps and high fives get an answer in the game and never reach the agent', async () => {
  const e = await who(/coupon/), sent = async () => (await events(e.id)).filter((x) => x.type === 'message.sent' && !x.past).length;
  await onBoard(e.name).click();
  await closeFile(e.name);
  const answer = page.locator('.tag-says[data-game="yes"]');
  for (const joke of ['Slap', 'High five', 'Shake hands', 'Pat on the back']) {
    await expect(answer).toHaveCount(0, { timeout: 30_000 });
    await expect(page.getByRole('button', { name: `Interact with ${e.name}` })).toBeVisible();
    await page.keyboard.press('KeyE');
    await page.getByRole('menuitem', { name: joke }).click();
    await expect(answer.first(), joke).toBeVisible({ timeout: 30_000 });
  }
  // One key does the last one again.
  await expect(answer).toHaveCount(0, { timeout: 30_000 });
  await page.keyboard.press('KeyG');
  await expect(answer.first()).toBeVisible({ timeout: 30_000 });
  expect(await sent()).toBe(0);
});

test('a session goes on where it was, with a file, more effort and your permission', async () => {
  const e = await who(/product page/);
  await goTo(e.name);
  await file(e.name).locator('input[type=file]').setInputFiles({ name: 'limits.csv', mimeType: 'text/csv', buffer: Buffer.from('key,limit\nshop,3\n') });
  await expect(file(e.name).getByRole('list', { name: 'Attached files' })).toContainText('17 bytes');
  await file(e.name).getByLabel('Effort').selectOption('high');
  await say(e.name, 'Add a rate limiter to the shop and cover it with tests');
  // Files and commands are two kinds of permission, so there are two questions.
  await file(e.name).getByRole('tab', { name: /^Review/ }).click();
  for (const what of ['rate-limiter.mjs', 'node --test']) {
    const card = file(e.name).getByRole('article').filter({ hasText: what }).filter({ has: page.getByRole('button', { name: 'Deny' }) });
    await card.first().getByRole('button', { name: 'Approve, and stop asking for this' }).click({ timeout: 60_000 });
  }
  await file(e.name).getByRole('tab', { name: /^Talk/ }).click();
  await expect(file(e.name).getByRole('log')).toContainText('The rate limiter is ready', { timeout: 60_000 });
  const all = await events(e.id);
  expect(all.find((x) => x.type === 'message.sent' && !x.past)).toMatchObject({ attachments: [{ name: 'limits.csv', size: 17 }] });
  // The first run fails for a reason, the second one passes.
  expect(all.flatMap((x) => (x.type === 'tool.ended' && x.category === 'test' ? [x.ok] : [])).sort()).toEqual([false, true]);
  const s = await state(), session = s.sessions.find((x) => x.id === s.employees.find((x) => x.id === e.id)!.sessionId)!;
  expect(readFileSync(path.join(session.cwd, 'rate-limiter.mjs'), 'utf8')).toContain('recent.length < this.limit');
  // The title stays what it was, whatever was said last.
  expect(s.employees.find((x) => x.id === e.id)).toMatchObject({ title: 'Why is the product page so slow?', effort: 'high' });
});

test('the five screens, one of them large', async () => {
  const e = await who(/product page/);
  await closeFile(e.name);
  await page.keyboard.press('KeyF');
  await expect(page.getByText('Click a screen to open it large')).toBeVisible();
  const screen = page.getByRole('dialog', { name: new RegExp(`^${e.name}, `) });
  // Clicks count from the moment the view has arrived at the desk. On a slow computer that takes a while.
  await expect(async () => {
    await page.locator('canvas').click({ position: { x: 600, y: 470 } });
    await expect(screen).toBeVisible({ timeout: 2000 });
  }).toPass({ timeout: 60_000 });
  await expect(screen).toContainText('rate-limiter.mjs');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
});

test('something else said while a request is open drops the request', async () => {
  const e = await who(/wind direction/);
  await goTo(e.name);
  const requests = file(e.name).getByRole('article').filter({ has: page.getByRole('button', { name: 'Deny' }) });
  await say(e.name, 'Add a rate limiter to the shop and cover it with tests');
  await expect(requests).toHaveCount(1, { timeout: 60_000 });
  await say(e.name, 'What is the weather like?');
  await expect(requests).toHaveCount(0);
  await expect(file(e.name).getByRole('log')).toContainText(/Skipped: Create .*rate-limiter\.mjs/);
  await expect(file(e.name).getByRole('log')).toContainText('Got it. Tell me when you want me to start.', { timeout: 30_000 });
  await expect.poll(async () => (await state()).employees.find((x) => x.id === e.id)?.status).toBe('completed');
  expect((await state()).approvals.filter((a) => a.employeeId === e.id && a.status === 'pending')).toEqual([]);
  await closeFile(e.name);
});

test('the lead at the front desk chats, looks into the folders and calls somebody', async () => {
  const e = await who(/release build/);
  await goTo('Claude');
  await say('Claude', 'What is going on in my folders?');
  await expect(file('Claude').getByRole('log')).toContainText('Three folders have sessions');
  const lead = await who(/^Claude Code lead$/);
  expect((await events(lead.id)).some((x) => x.type === 'tool.ended' && x.name === 'mcp__office__list_sessions' && x.ok && x.output.includes('coupon'))).toBe(true);
  await say('Claude', `Ask ${e.name} to write the release notes.`);
  // You said whom to call, so nobody asks you again.
  await expect(file('Claude').getByRole('log')).toContainText(`${e.name} has it now`);
  // In the office, one of them tells the other one: next to the desk, or on the phone.
  await expect(page.locator('.tag-says[data-game=talk]')).toHaveText('Write the release notes', { timeout: 60_000 });
  await expect.poll(async () => (await task('Write the release notes'))?.status, { timeout: 60_000 }).toBe('done');
  expect(await task('Write the release notes')).toMatchObject({ employeeId: e.id, createdByEmployeeId: lead.id });
  await closeFile('Claude');
});

test('another AI takes over in the middle of a conversation', async () => {
  const before = await who(/release build/), old = (await state()).sessions.find((x) => x.id === before.sessionId)!;
  await goTo(before.name);
  await file(before.name).getByRole('button', { name: /Switch the AI or the model$/ }).first().click();
  const form = page.getByRole('dialog', { name: 'Switch the AI' });
  const ais = form.getByRole('radiogroup', { name: 'Which AI' });
  await expect(ais.getByRole('radio', { checked: true })).toHaveAccessibleName(/Claude Code/);
  await ais.getByRole('radio', { name: /with an API key/ }).check({ force: true });
  await expect(form.getByRole('switch', { name: /Bring the conversation along/ })).toBeChecked();
  await form.getByRole('button', { name: /^Switch to/ }).click();
  await expect(form).toBeHidden({ timeout: 60_000 });
  // Somebody new sits in the same folder, and the old session is still where it was.
  const after = (await state()).employees.find((x) => x.provider === 'anthropic' && x.role === 'session')!, now = (await state()).sessions.find((x) => x.id === after.sessionId)!;
  expect(now).toMatchObject({ cwd: old.cwd, continues: old.id });
  expect(await roomOf(after)).toBe(await roomOf(before));
  await expect(file(after.name)).toBeVisible();
  // It can only know this from what was said before it came.
  await say(after.name, 'What is left to do?');
  await expect(file(after.name).getByRole('log')).toContainText('It needs the signing key in the environment', { timeout: 60_000 });
  await closeFile(after.name);
});

test('two AIs answer the same question without names, and the office keeps the score', async () => {
  await page.keyboard.press('Escape');
  await page.getByRole('dialog', { name: 'Menu' }).getByRole('button', { name: 'Ask a council' }).click();
  const form = page.getByRole('dialog', { name: 'Ask a council' });
  await form.getByLabel('What is the question?').fill('Tabs or spaces?');
  await form.getByRole('switch', { name: /^Blind comparison/ }).check({ force: true });
  await form.getByRole('button', { name: 'Ask them all' }).click();
  const answers = page.getByRole('article', { name: /^Answer [AB]$/ });
  await expect(answers).toHaveCount(2);
  await answers.last().getByRole('button', { name: 'Best answer' }).click({ timeout: 90_000 });
  // Only now it says who it was.
  await expect(page.getByText('You chose without knowing, and it was')).toBeVisible();
  await expect(answers).toHaveCount(0);
  const m = (await state()).meetings.find((x) => x.topic === 'Tabs or spaces?')!, tool = (await state()).employees.find((x) => x.id === m.best!.employeeId)!.provider;
  expect(m).toMatchObject({ blind: true, best: { provider: tool } });
  expect(await (await context.request.get('/api/scores')).json()).toContainEqual({ provider: tool, wins: 1, councils: 1 });
  await page.getByRole('button', { name: 'Scoreboard' }).click();
  await expect(page.getByRole('heading', { name: 'Whose answers you liked best' })).toBeVisible();
  await page.getByRole('button', { name: 'Walk around' }).click();
  await lit(page);
});

test('a photo with everybody in it, and a round at the arcade machine', async () => {
  await page.keyboard.press('KeyC');
  await page.getByRole('button', { name: 'Say cheese' }).click();
  await expect(page.locator('.tag')).toHaveCount(0);
  await page.getByRole('radio', { name: 'Old film' }).click();
  await page.getByRole('button', { name: 'Take the photo' }).click();
  const photo = page.getByRole('dialog', { name: 'Your photo' });
  await expect(photo.locator('canvas')).toBeVisible({ timeout: 90_000 });
  const [saved] = await Promise.all([page.waitForEvent('download'), photo.getByRole('button', { name: 'Save the photo' }).click()]);
  expect(saved.suggestedFilename()).toMatch(/^office-\d{4}-\d\d-\d\d-\d{6}\.png$/);
  // A real picture with something on it, and not an empty canvas.
  expect(readFileSync((await saved.path())!).length).toBeGreaterThan(100_000);
  await photo.getByRole('button', { name: 'Close' }).click();
  await page.getByRole('button', { name: 'Put the camera away' }).click();
  await expect(board()).toBeVisible();

  await page.keyboard.press('KeyP');
  await page.getByRole('dialog', { name: 'Phone' }).getByRole('button', { name: 'Bug hunt' }).click();
  const game = page.getByRole('dialog', { name: 'Bug hunt' });
  await game.getByRole('button', { name: 'Play', exact: true }).click();
  await expect(game.getByRole('button', { name: 'Play', exact: true })).toBeHidden();
  await page.keyboard.press('Space');
  await expect(game.getByText('Paused')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(game).toBeHidden();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Phone' })).toBeHidden();
});

test('subagents stand with whoever called them, and leave when they are done', async () => {
  const e = await who(/rounding/);
  await goTo(e.name);
  await say(e.name, 'Go through the whole project and tell me what is missing');
  const notes = file(e.name).getByRole('list', { name: 'Subagents at work' });
  await expect(notes.getByRole('listitem')).toHaveCount(3);
  await expect(notes).toContainText('Find missing tests');
  await expect(page.locator('.tag-guest')).toHaveCount(3);
  await expect(notes).toBeHidden({ timeout: 60_000 });
  await expect(file(e.name).getByRole('log')).toContainText('All three are back');
  await closeFile(e.name);
});

test('whatever is far away happens on the phone', async () => {
  const e = await who(/login endpoint/), phone = page.getByRole('dialog', { name: 'Phone' });
  await context.request.post(`/api/employees/${e.id}/messages`, { data: { text: 'Add a rate limiter' } });
  // The phone looks up from the edge of the screen. A click opens what it is about.
  await page.getByRole('status', { name: 'Phone' }).getByRole('button', { name: `${e.name} needs your approval` }).click({ timeout: 60_000 });
  await expect(phone).toContainText(e.name);
  await phone.getByRole('button', { name: 'Approve', exact: true }).click();
  await expect(phone.getByRole('log')).toContainText(/Approved: Create .*rate-limiter\.mjs/);
  // The work goes on to the next request. Asked before that, the question would be answered on the side,
  // so what comes back would depend on how fast this computer is.
  await expect(phone.getByRole('button', { name: 'Approve', exact: true })).toBeVisible({ timeout: 60_000 });
  await phone.getByLabel(`Message to ${e.name}`, { exact: true }).fill('What is the weather like?');
  await page.keyboard.press('Enter');
  await expect(phone.getByRole('log')).toContainText('Got it. Tell me when you want me to start.', { timeout: 60_000 });
  await phone.getByRole('button', { name: 'Home', exact: true }).click();
  await phone.getByRole('button', { name: /^Requests/ }).click();
  await expect(phone).toContainText('Nobody waits for you');
  await phone.getByRole('button', { name: 'Back' }).click();
  await phone.getByRole('button', { name: 'First person' }).click();
  await expect(phone.getByRole('button', { name: 'First person' })).toHaveAttribute('aria-pressed', 'true');
  await phone.getByRole('button', { name: 'First person' }).click();
  await phone.getByRole('button', { name: 'Messages' }).click();
  await phone.getByRole('button', { name: new RegExp(`^${e.name}`) }).click();
  await phone.getByRole('button', { name: `Go to ${e.name}` }).click();
  await expect(phone).toBeHidden();
  await expect(file(e.name)).toBeVisible();
  await closeFile(e.name);
  await page.keyboard.press('KeyP');
  await expect(phone).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(phone).toBeHidden();
});

test('hiring needs nothing but a description', async () => {
  await board().getByRole('button', { name: 'Hire' }).click();
  const form = page.getByRole('dialog', { name: 'Hire someone' });
  await form.getByLabel('What should they do?').fill('Reviews every change in the shop for security problems');
  await expect(form.getByLabel('Job title')).not.toHaveValue('');
  const name = await form.getByLabel('Name', { exact: true }).inputValue(), title = await form.getByLabel('Job title').inputValue();
  expect(name).toMatch(/^\p{Lu}\p{L}+$/u);
  await form.getByLabel('Folder', { exact: true }).selectOption({ label: 'shop' });
  await form.getByRole('button', { name: 'Hire and connect' }).click();
  await expect(form).toBeHidden({ timeout: 60_000 });
  // You stand next to them, in the room of the folder.
  await expect(file(name)).toContainText(title);
  const e = (await state()).employees.find((x) => x.name === name)!;
  expect(e).toMatchObject({ role: 'staff', title, provider: 'claude-agent', responsibilities: 'Reviews every change in the shop for security problems' });
  expect(await roomOf(e)).toBe('shop');
  await say(name, 'Hello');
  await expect(file(name).getByRole('log')).toContainText('Got it. Tell me when you want me to start.');
  await closeFile(name);
});

test('a new session gets a desk in the room of its folder', async () => {
  await board().getByRole('button', { name: 'Session' }).click();
  const form = page.getByRole('dialog', { name: 'New session' });
  await form.getByLabel('What should be done?').fill('Show a landing page for the forecast');
  await form.getByLabel('Folder', { exact: true }).selectOption({ label: 'weather-app' });
  await form.getByRole('button', { name: 'Start the session' }).click();
  await expect(form).toBeHidden({ timeout: 60_000 });
  const e = await who(/landing page/);
  expect(await roomOf(e)).toBe('weather-app');
  await file(e.name).getByRole('button', { name: 'Approve, and stop asking for this' }).click({ timeout: 60_000 });
  await expect(file(e.name).getByRole('log')).toContainText('The page is ready', { timeout: 60_000 });
  await closeFile(e.name);
});

test('pages made by agents open in a closed box', async () => {
  const e = await who(/landing page/);
  await page.goto('/desk/floor');
  await page.getByRole('button', { name: `Talk to ${e.name}` }).click();
  await file(e.name).getByRole('tab', { name: /^Review/ }).click();
  await file(e.name).getByRole('button', { name: /^Landing page/ }).first().click();
  const win = page.getByRole('dialog', { name: /Landing page/ });
  await expect(win.frameLocator('iframe').locator('body')).toContainText('Coffee by the water');
  expect(await win.locator('iframe').getAttribute('sandbox')).toBe('allow-scripts');
  await win.getByRole('button', { name: 'Approve' }).click();
  await expect.poll(async () => (await state()).artifacts.find((a) => a.title === 'Landing page')?.reviewStatus).toBe('approved');
  await win.getByRole('button', { name: 'Close' }).click();
  await closeFile(e.name);
});

test('every session on the computer is in one list, with or without a desk', async () => {
  const e = await who(/login endpoint/);
  await page.goto('/desk/sessions');
  for (const folder of ['shop', 'weather-app', 'api']) await expect(page.getByRole('region', { name: folder, exact: true })).toBeVisible();
  const api = page.getByRole('region', { name: 'api', exact: true });
  await expect(api).toContainText(e.name);
  await page.getByRole('navigation').getByRole('button', { name: 'Overview' }).click();
  await page.getByRole('button', { name: `Talk to ${e.name}` }).click();
  await file(e.name).getByRole('button', { name: 'Put away' }).click();
  await expect.poll(async () => (await state()).employees.some((x) => x.id === e.id)).toBe(false);
  await page.getByRole('navigation').getByRole('button', { name: 'Sessions', exact: true }).click();
  // The session itself is where it was, and a desk is one click away.
  await api.getByRole('button', { name: 'Give it a desk' }).click();
  await expect.poll(async () => (await state()).employees.find((x) => /login endpoint/.test(x.title))?.name).toBe(e.name);
});

test('another floor, a room on it, and the elevator', async () => {
  await page.goto('/desk/office');
  await page.getByRole('button', { name: 'Add a floor' }).click();
  await expect.poll(async () => (await state()).floors.length).toBe(2);
  await page.getByRole('button', { name: 'Team room', exact: true }).click();
  await page.getByLabel('Name', { exact: true }).fill('Launch room');
  await page.getByRole('button', { name: 'Save the plan' }).click();
  await expect.poll(async () => (await state()).rooms.find((r) => r.name === 'Launch room')?.floorId).toBe((await state()).floors.find((f) => f.level === 1)!.id);
  await page.getByRole('button', { name: 'Walk around' }).click();
  await lit(page);
  const floors = page.getByRole('navigation', { name: 'Floors' });
  await floors.getByRole('button').first().click();
  await expect(floors.getByRole('button').first()).toHaveAttribute('aria-current', 'true');
  // A name on another floor takes you there as well.
  await onBoard('Claude').click();
  await expect(floors.getByRole('button').last()).toHaveAttribute('aria-current', 'true');
  await expect(page.getByRole('button', { name: 'Interact with Claude' })).toBeVisible();
  await closeFile('Claude');
});

test('the sentence from the brief becomes a project with three tasks', async () => {
  for (const [name, title] of [['Alex', 'Backend Developer'], ['Sarah', 'Frontend Developer'], ['Daniel', 'QA Engineer']]) expect((await context.request.post('/api/employees', { data: { name, title, provider: 'claude-agent', autonomy: 'full' } })).ok()).toBe(true);
  await page.goto('/desk/floor');
  await expect(page.getByRole('button', { name: 'Talk to Daniel' })).toBeVisible();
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
  const daniel = (await state()).employees.find((e) => e.name === 'Daniel')!.id;
  await page.close();
  await context.request.post('/api/tasks', { data: { title: 'Work while I am away', employeeId: daniel, priority: 3 } });
  await expect.poll(async () => (await task('Work while I am away'))?.status, { timeout: 90_000 }).toBe('done');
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
  for (const [link, heading] of [['Overview', 'Who is doing what'], ['Sessions', 'All sessions, by folder'], ['Tasks', 'Tasks'], ['Projects', 'Projects'], ['Review', 'Waiting for your decision'], ['Activity', 'Everything that happened'], ['Meetings', 'Meetings'], ['Usage', 'Tokens, cost and time'], ['Rooms', 'Rooms and floors'], ['Settings', 'Settings']] as const) {
    await page.getByRole('navigation').getByRole('button', { name: new RegExp(`^${link}`) }).click();
    await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible();
  }
  expect(loaded.filter((u) => /Office3D/.test(u))).toEqual([]);
  await expect(page.locator('canvas')).toHaveCount(0);
});

test('letting someone go keeps the session and the files, and they can come back', async () => {
  const sarah = (await state()).employees.find((e) => e.name === 'Sarah')!.id;
  await expect.poll(async () => (await state()).tasks.filter((t) => t.employeeId === sarah && ['running', 'queued'].includes(t.status)).length, { timeout: 90_000 }).toBe(0);
  const session = (await state()).employees.find((e) => e.id === sarah)!.sessionId!;
  expect(session).toBeTruthy();
  await page.goto('/desk/floor');
  await page.getByRole('button', { name: 'Talk to Sarah' }).click();
  await file('Sarah').getByRole('tab', { name: 'Profile' }).click();
  await file('Sarah').getByRole('button', { name: /Let Sarah go/ }).click();
  const ask = page.getByRole('dialog', { name: /Let Sarah go/ });
  await expect(ask).toContainText(/session/i);
  await ask.getByRole('button', { name: 'Let go' }).click();
  await expect.poll(async () => (await state()).employees.some((e) => e.id === sarah)).toBe(false);
  expect((await state()).sessions.find((s) => s.id === session)?.state).not.toBe('ended');
  await page.getByText(/^People who left/).click();
  await page.getByRole('listitem').filter({ hasText: 'Sarah' }).getByRole('button', { name: 'Bring back' }).click();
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
  for (const no of ['Hire someone', 'New session', 'Give a command']) await expect(guest.getByRole('button', { name: no })).toHaveCount(0);
  expect((await other.request.post('/api/tasks', { data: { title: 'Sneaky' } })).status()).toBe(403);
  expect((await other.request.post('/api/sessions', { data: { provider: 'claude-agent', path: '/' } })).status()).toBe(403);
  await other.close();
});

test('somebody who comes for the first time is shown around', async ({ browser }) => {
  const first = await browser.newContext({ storageState: { cookies: (await context.storageState()).cookies, origins: [] } });
  await first.addInitScript(() => {
    if (window.top === window && !localStorage.getItem('agentverse.prefs')) localStorage.setItem('agentverse.prefs', JSON.stringify({ quality: 'low', adaptive: false, speak: false }));
  });
  const p = await first.newPage();
  listen(p);
  await p.goto('/');
  await lit(p);
  const welcome = p.getByRole('region', { name: 'Welcome' });
  await expect(welcome).toContainText('Welcome to your office');
  await welcome.getByRole('button', { name: 'Look around' }).click();
  await expect(welcome).toBeHidden();
  const steps = p.getByRole('region', { name: 'First steps' });
  // What is there already is ticked off.
  await expect(steps.getByRole('button', { name: 'Connect your first AI' })).toBeDisabled();
  await steps.getByRole('button', { name: 'Switch to another AI or model' }).click();
  await expect(p.getByRole('dialog', { name: 'Switch the AI' })).toBeVisible();
  await p.keyboard.press('Escape');
  await steps.getByRole('button', { name: 'Hide this' }).click();
  await expect(steps).toBeHidden();
  await first.close();
});

test('it fits on a phone', async ({ browser }) => {
  const phone = await browser.newContext({ viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true, storageState: await context.storageState() });
  await calm(phone);
  const p = await phone.newPage();
  listen(p);
  for (const at of ['floor', 'sessions', 'tasks', 'projects', 'review', 'activity', 'usage', 'office', 'settings']) {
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
