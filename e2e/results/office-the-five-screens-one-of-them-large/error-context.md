# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: office.spec.ts >> the five screens, one of them large
- Location: e2e/office.spec.ts:98:1

# Error details

```
Error: expect(locator).toContainText(expected) failed

Locator: getByRole('dialog', { name: /Alex/ })
Expected substring: "rate-limiter.mjs"
Received string:    "AlexLive activityCode and terminalTimelineDeliverablesProgressNo files changed yetCode appears here while Alex writes it.No commands yet"
Timeout: 20000ms

Call log:
  - Expect "toContainText" getByRole('dialog', { name: /Alex/ }) with timeout 20000ms
  - waiting for getByRole('dialog', { name: /Alex/ })
    38 × locator resolved to <div role="dialog" tabindex="-1" aria-label="Alex, Code and terminal" class="pointer-events-auto absolute flex flex-col outline-none overflow-hidden rounded-lg bg-sheet shadow-win rounded-none! bg-carbon! text-[#dbe4f3]">…</div>
       - unexpected value "AlexLive activityCode and terminalTimelineDeliverablesProgressNo files changed yetCode appears here while Alex writes it.No commands yet"

```

```yaml
- dialog "Alex, Code and terminal":
  - button "Alex"
  - tablist "Monitors":
    - tab "Live activity"
    - tab "Code and terminal" [selected]
    - tab "Timeline"
    - tab "Deliverables"
    - tab "Progress"
  - button "Leave full screen"
  - button "Close"
  - navigation "Changed files":
    - paragraph: No files changed yet
  - paragraph: Code appears here while Alex writes it.
  - navigation "Commands"
  - paragraph: No commands yet
```

# Test source

```ts
  5   |  * The employees are the scripted demo ones, but everything around them is real: the server, its
  6   |  * database, the live connection, files on disk and commands that run. */
  7   | 
  8   | test.describe.configure({ mode: 'serial' });
  9   | 
  10  | let context: BrowserContext;
  11  | let page: Page;
  12  | const trouble: string[] = [];
  13  | const HARMLESS = /THREE\.Clock|GPU stall|swiftshader|GL Driver/i;
  14  | 
  15  | function listen(p: Page): void {
  16  |   p.on('console', (m) => m.type() === 'error' && !HARMLESS.test(m.text()) && trouble.push(m.text()));
  17  |   p.on('pageerror', (e) => trouble.push(e.stack ?? e.message));
  18  | }
  19  | /** A small, plain picture, so the software renderer keeps up. */
  20  | async function calm(c: BrowserContext): Promise<void> {
  21  |   await c.addInitScript(() => {
  22  |     if (!localStorage.getItem('agentverse.prefs')) localStorage.setItem('agentverse.prefs', JSON.stringify({ quality: 'low', adaptive: false, introDone: true }));
  23  |   });
  24  | }
  25  | const lit = (p: Page) => p.waitForFunction(() => document.documentElement.dataset.scene === 'ready', null, { timeout: 90_000 });
  26  | const state = async (): Promise<Snapshot> => (await context.request.get('/api/state')).json();
  27  | const events = async (employeeId: string): Promise<AgentEvent[]> => (await context.request.get(`/api/events?employeeId=${employeeId}&limit=500`)).json();
  28  | const idOf = async (name: string): Promise<string> => (await state()).employees.find((e) => e.name === name)!.id;
  29  | const task = async (title: string) => (await state()).tasks.find((t) => t.title === title);
  30  | const file = (name: string) => page.getByRole('dialog', { name: `${name}'s file` });
  31  | const board = () => page.getByRole('region', { name: 'Employees' });
  32  | 
  33  | test.beforeAll(async ({ browser }) => {
  34  |   context = await browser.newContext();
  35  |   await calm(context);
  36  |   page = await context.newPage();
  37  |   listen(page);
  38  | });
  39  | test.afterAll(async () => {
  40  |   await context.close();
  41  | });
  42  | test.afterEach(() => {
  43  |   expect(trouble.splice(0), 'errors in the browser console').toEqual([]);
  44  | });
  45  | 
  46  | test('the first visit creates the owner and opens the office', async () => {
  47  |   await page.goto('/');
  48  |   await page.getByLabel('Your name').fill('Robin');
  49  |   await page.getByLabel('Company name').fill('Northwind Labs');
  50  |   await page.getByLabel('User name').fill('robin');
  51  |   await page.getByLabel('Password').fill('correct horse battery');
  52  |   await page.getByRole('button', { name: 'Open the office' }).click();
  53  |   await lit(page);
  54  |   await expect(board()).toContainText('Northwind Labs');
  55  |   for (const n of ['Alex', 'Sarah', 'Daniel', 'Michael', 'Emma']) await expect(board()).toContainText(n);
  56  |   // Scripted employees are never presented as real ones.
  57  |   await expect(board().getByText('demo', { exact: true })).toHaveCount(5);
  58  | });
  59  | 
  60  | test('walking, jumping, looking around and the menu', async () => {
  61  |   await page.locator('canvas').click({ position: { x: 700, y: 350 } });
  62  |   // Straight ahead stands a sofa. The hint appears once the player has really walked up to it.
  63  |   await page.keyboard.down('KeyW');
  64  |   await expect(page.getByRole('button', { name: 'Sit down' })).toBeVisible({ timeout: 60_000 });
  65  |   await page.keyboard.up('KeyW');
  66  |   await page.keyboard.press('KeyE');
  67  |   await expect(page.getByRole('button', { name: 'Stand up' })).toBeVisible();
  68  |   await page.keyboard.press('Space');
  69  |   await expect(page.getByRole('button', { name: 'Stand up' })).toBeHidden();
  70  |   await page.keyboard.press('KeyV');
  71  |   await page.keyboard.press('KeyV');
  72  |   await page.keyboard.press('KeyM');
  73  |   await expect(page.getByText('Click a person or a room to go there')).toBeVisible();
  74  |   await page.keyboard.press('KeyM');
  75  |   await page.keyboard.press('Escape');
  76  |   await expect(page.getByRole('dialog', { name: 'Menu' })).toBeVisible();
  77  |   await page.keyboard.press('Escape');
  78  |   await expect(page.getByRole('dialog', { name: 'Menu' })).toBeHidden();
  79  | });
  80  | 
  81  | test('jokes stay in the game and never reach the agent', async () => {
  82  |   const alex = await idOf('Alex');
  83  |   await board().getByRole('button', { name: /^Alex/ }).click();
  84  |   await file('Alex').getByRole('button', { name: 'Close' }).click();
  85  |   await expect(page.getByRole('button', { name: 'Interact with Alex' })).toBeVisible();
  86  |   const before = (await events(alex)).filter((e) => e.type === 'message.sent').length;
  87  |   for (const joke of ['Slap', 'Coffee', 'High five']) {
  88  |     await page.keyboard.press('KeyE');
  89  |     await page.getByRole('menuitem', { name: joke }).click();
  90  |     await page.waitForTimeout(600);
  91  |     // Handing something over takes a step or two. Come back for the next one.
  92  |     await board().getByRole('button', { name: /^Alex/ }).click();
  93  |     await file('Alex').getByRole('button', { name: 'Close' }).click();
  94  |   }
  95  |   expect((await events(alex)).filter((e) => e.type === 'message.sent').length).toBe(before);
  96  | });
  97  | 
  98  | test('the five screens, one of them large', async () => {
  99  |   await page.keyboard.press('KeyF');
  100 |   await expect(page.getByText('Click a screen to open it large')).toBeVisible();
  101 |   await page.waitForTimeout(1500);
  102 |   await page.locator('canvas').click({ position: { x: 600, y: 470 } });
  103 |   const screen = page.getByRole('dialog', { name: /Alex/ });
  104 |   await expect(screen).toBeVisible();
> 105 |   await expect(screen).toContainText('rate-limiter.mjs');
      |                        ^ Error: expect(locator).toContainText(expected) failed
  106 |   await page.keyboard.press('Escape');
  107 |   await page.keyboard.press('Escape');
  108 | });
  109 | 
  110 | test('approving a change lets the work go on, and the next person starts after the review', async () => {
  111 |   await board().getByRole('button', { name: /^Alex/ }).click();
  112 |   await file('Alex').getByRole('tab', { name: /Review/ }).click();
  113 |   await expect(file('Alex')).toContainText('export class RateLimiter');
  114 |   await file('Alex').getByRole('button', { name: 'Approve, and stop asking for this' }).first().click();
  115 |   // Commands are a different kind of permission, so Alex asks once more.
  116 |   await expect(async () => {
  117 |     if ((await task('Build a rate limiter'))?.status === 'review') return;
  118 |     await file('Alex').getByRole('button', { name: 'Approve, and stop asking for this' }).first().click({ timeout: 1000 });
  119 |     expect((await task('Build a rate limiter'))?.status).toBe('review');
  120 |   }).toPass({ timeout: 60_000 });
  121 |   expect((await task('Test the rate limiter'))?.status).toBe('queued');
  122 |   await file('Alex').getByRole('button', { name: 'Approve the result' }).or(file('Alex').getByRole('button', { name: /^Approve/ })).first().click();
  123 |   await expect.poll(async () => (await task('Build a rate limiter'))?.status).toBe('done');
  124 |   await expect.poll(async () => (await task('Test the rate limiter'))?.status, { timeout: 60_000 }).toBe('done');
  125 |   await file('Alex').getByRole('button', { name: 'Close' }).click();
  126 | });
  127 | 
  128 | test('files can be opened, and pages from agents run in a closed box', async () => {
  129 |   await expect.poll(async () => (await task('Build a status page'))?.status, { timeout: 60_000 }).toBe('done');
  130 |   await board().getByRole('button', { name: /^Sarah/ }).click();
  131 |   await file('Sarah').getByRole('tab', { name: /Review/ }).click();
  132 |   await file('Sarah').getByRole('button', { name: /^Status page Sample/ }).click();
  133 |   const win = page.getByRole('dialog', { name: /Status page/ });
  134 |   const frame = win.frameLocator('iframe');
  135 |   await expect(frame.locator('body')).not.toBeEmpty();
  136 |   expect(await win.locator('iframe').getAttribute('sandbox')).toBe('allow-scripts');
  137 |   await win.getByRole('button', { name: 'Approve' }).click();
  138 |   await expect.poll(async () => (await state()).artifacts.find((a) => a.title === 'Status page')?.reviewStatus).toBe('approved');
  139 |   await win.getByRole('button', { name: 'Close' }).click();
  140 | });
  141 | 
  142 | test('a conversation, with an honest answer from a demo employee', async () => {
  143 |   await page.getByLabel('Message to Sarah').fill('How far are you with the page?').catch(async () => {
  144 |     await file('Sarah').getByRole('tab', { name: 'Talk' }).click();
  145 |     await page.getByLabel('Message to Sarah').fill('How far are you with the page?');
  146 |   });
  147 |   await page.getByLabel('Message to Sarah').press('Enter');
  148 |   await expect(file('Sarah')).toContainText('Demo mode: I am scripted');
  149 |   await file('Sarah').getByRole('button', { name: 'Close' }).click();
  150 | });
  151 | 
  152 | test('the sentence from the brief becomes a project with three tasks', async () => {
  153 |   await page.keyboard.press('Slash');
  154 |   const bar = page.getByRole('dialog', { name: 'Give a command' });
  155 |   await bar.getByLabel('Command').fill('Create a new project called E-commerce Website. Assign Alex to the backend, Sarah to the frontend, and Daniel to testing.');
  156 |   await bar.getByLabel('Command').press('Enter');
  157 |   await expect(bar).toContainText('This is what will happen');
  158 |   // Nothing has happened yet.
  159 |   expect((await state()).projects.some((p) => p.name === 'E-commerce Website')).toBe(false);
  160 |   await bar.getByRole('button', { name: /^Do all/ }).click();
  161 |   await expect(bar).toContainText('Done');
  162 |   await bar.getByRole('button', { name: 'Close' }).last().click();
  163 |   const s = await state(), project = s.projects.find((p) => p.name === 'E-commerce Website')!;
  164 |   const tasks = s.tasks.filter((t) => t.projectId === project.id);
  165 |   expect(tasks.map((t) => s.employees.find((e) => e.id === t.employeeId)?.name).sort()).toEqual(['Alex', 'Daniel', 'Sarah']);
  166 |   expect(tasks.find((t) => s.employees.find((e) => e.id === t.employeeId)?.name === 'Daniel')?.dependsOn).toHaveLength(2);
  167 | });
  168 | 
  169 | test('work goes on while no browser is open', async () => {
  170 |   const daniel = await idOf('Daniel');
  171 |   await page.close();
  172 |   await context.request.post(`/api/tasks`, { data: { title: 'Work while I am away', employeeId: daniel, priority: 3 } });
  173 |   await expect.poll(async () => (await task('Work while I am away'))?.status, { timeout: 60_000 }).toBe('done');
  174 |   page = await context.newPage();
  175 |   listen(page);
  176 |   await page.goto('/desk/tasks');
  177 |   await expect(page.getByText('Work while I am away').first()).toBeVisible();
  178 |   expect((await events(daniel)).some((e) => e.type === 'task.finished')).toBe(true);
  179 | });
  180 | 
  181 | test('the dashboard has everything, without loading the 3D office', async () => {
  182 |   const loaded: string[] = [];
  183 |   page.on('request', (r) => loaded.push(r.url()));
  184 |   await page.goto('/desk/floor');
  185 |   for (const [link, heading] of [['Overview', 'Who is doing what'], ['Tasks', 'Tasks'], ['Projects', 'Projects'], ['Review', 'Review'], ['Activity', 'Activity'], ['Meetings', 'Meetings'], ['Usage', 'Usage'], ['Rooms', 'Rooms'], ['Settings', 'Settings']] as const) {
  186 |     await page.getByRole('navigation').getByRole('link', { name: new RegExp(`^${link}`) }).or(page.getByRole('navigation').getByRole('button', { name: new RegExp(`^${link}`) })).first().click();
  187 |     await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible();
  188 |   }
  189 |   expect(loaded.filter((u) => /Office3D/.test(u))).toEqual([]);
  190 |   await expect(page.locator('canvas')).toHaveCount(0);
  191 | });
  192 | 
  193 | test('a new room is drawn on the plan and stands in the office', async () => {
  194 |   await page.goto('/desk/office');
  195 |   await page.getByRole('button', { name: 'Project room', exact: true }).click();
  196 |   await page.getByLabel('Name', { exact: true }).fill('Launch room');
  197 |   await page.getByRole('button', { name: 'Save the plan' }).click();
  198 |   await expect.poll(async () => (await state()).rooms.some((r) => r.name === 'Launch room')).toBe(true);
  199 | });
  200 | 
  201 | test('letting someone go keeps the session and the files', async () => {
  202 |   const sarah = await idOf('Sarah');
  203 |   await expect.poll(async () => (await state()).tasks.filter((t) => t.employeeId === sarah && ['running', 'queued'].includes(t.status)).length, { timeout: 90_000 }).toBe(0);
  204 |   const before = await state(), session = before.employees.find((e) => e.id === sarah)!.sessionId!, files = before.artifacts.filter((a) => a.employeeId === sarah).length;
  205 |   expect(files).toBeGreaterThan(0);
```