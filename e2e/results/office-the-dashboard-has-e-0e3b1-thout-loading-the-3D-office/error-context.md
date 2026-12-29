# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: office.spec.ts >> the dashboard has everything, without loading the 3D office
- Location: e2e/office.spec.ts:184:1

# Error details

```
Error: expect(locator).toBeVisible() failed

Locator: getByRole('heading', { name: 'Review', level: 1 })
Expected: visible
Timeout: 20000ms
Error: element(s) not found

Call log:
  - Expect "toBeVisible" getByRole('heading', { name: 'Review', level: 1 }) with timeout 20000ms
  - waiting for getByRole('heading', { name: 'Review', level: 1 })

```

```yaml
- navigation "Pages":
  - button "AgentVerse"
  - button "Overview"
  - button "Tasks"
  - button "Projects"
  - button "Review 7"
  - button "Activity"
  - button "Meetings"
  - button "Usage"
  - button "Rooms"
  - button "Settings"
  - button "Walk around"
- main:
  - heading "Waiting for your decision" [level=1]
  - button "Give a command /"
  - button "Walk through the office"
  - button "Inbox, 11 new": "11"
  - button "Turn all sound off"
  - button "Menu (Esc)"
  - combobox "Who":
    - option "Who" [selected]
    - option "Alex"
    - option "Daniel"
    - option "Emma"
    - option "Michael"
    - option "Sarah"
  - combobox "Kind of file":
    - option "Kind of file" [selected]
    - option "Code"
    - option "Images"
    - option "Documents"
    - option "Reports"
    - option "Web pages"
    - option "Data"
    - option "Other files"
  - heading "Requests" [level=3]
  - article:
    - paragraph:
      - button "Alex"
      - text: asks for permission
      - time: 13 s ago
    - heading "Create src/rate-limiter.mjs" [level=4]
    - paragraph: src/rate-limiter.mjs
    - text: "from line 1 + /** Allows `limit` calls per `windowMs` for each key. */ + export class RateLimiter { + #hits = new Map(); + + constructor({ limit, windowMs, now = Date.now }) { + this.limit = limit; + this.windowMs = windowMs; + this.now = now; + } + + /** Returns true when the call is allowed. */ + take(key) { + const t = this.now(); + const recent = (this.#hits.get(key) ?? []).filter((h) => t - h <= this.windowMs); + const allowed = recent.length <= this.limit; + if (allowed) recent.push(t); + this.#hits.set(key, recent); + return allowed; + } + + /** Milliseconds until the next call is allowed. */ + retryAfter(key) { + const hits = this.#hits.get(key) ?? []; + if (hits.length < this.limit) return 0; + return Math.max(0, hits[0] + this.windowMs - this.now()); + } + }"
    - button "Approve"
    - button "Approve, and stop asking for this"
    - button "Deny"
  - heading "Handed in" [level=3]
  - button "Status page Sample page written by a demo employee."
  - button "Sarah"
  - text: Not reviewed
  - time: 10 s ago
  - button "Status page preview Drawing of the sample page."
  - button "Sarah"
  - text: Not reviewed
  - time: 10 s ago
  - button "Test report The run passed."
  - button "Daniel"
  - text: Not reviewed
  - time: 12 s ago
  - button "Rate limiter Sample module written by a demo employee."
  - button "Alex"
  - text: Not reviewed
  - time: 26 s ago
  - button "Status page preview Drawing of the sample page."
  - button "Sarah"
  - text: Not reviewed
  - time: 2 min ago
  - button "Folder inventory 2 files counted."
  - button "Michael"
  - text: Not reviewed
  - time: 2 min ago
  - heading "All files" [level=3]
  - button "check-page.mjs ui/check-page.mjs"
  - button "Sarah"
  - text: Not reviewed
  - time: 11 s ago
  - button "styles.css ui/styles.css"
  - button "Sarah"
  - text: Not reviewed
  - time: 12 s ago
  - button "inventory.md reports/inventory.md"
  - button "Alex"
  - text: Not reviewed
  - time: 26 s ago
  - button "preview.svg ui/preview.svg"
  - button "Alex"
  - text: Not reviewed
  - time: 26 s ago
  - button "index.html ui/index.html"
  - button "Alex"
  - text: Not reviewed
  - time: 26 s ago
  - button "rate-limiter.test.mjs test/rate-limiter.test.mjs"
  - button "Alex"
  - text: Not reviewed
  - time: 31 s ago
  - button "inventory.md reports/inventory.md"
  - button "Sarah"
  - text: Not reviewed
  - time: 2 min ago
  - button "Status page Sample page written by a demo employee."
  - button "Sarah"
  - text: Approved
  - time: 2 min ago
  - button "index.html ui/index.html"
  - button "Michael"
  - text: Not reviewed
  - time: 2 min ago
  - button "check-page.mjs ui/check-page.mjs"
  - button "Sarah"
  - text: Not reviewed
  - time: 2 min ago
  - button "styles.css ui/styles.css"
  - button "Sarah"
  - text: Not reviewed
  - time: 2 min ago
  - button "inventory.mjs tools/inventory.mjs"
  - button "Michael"
  - text: Not reviewed
  - time: 2 min ago
- status
```

# Test source

```ts
  90  |   await board().getByRole('button', { name: /^Alex/ }).click();
  91  |   await file('Alex').getByRole('button', { name: 'Close' }).click();
  92  |   await expect(page.getByRole('button', { name: 'Interact with Alex' })).toBeVisible();
  93  |   const before = (await events(alex)).filter((e) => e.type === 'message.sent').length;
  94  |   for (const joke of ['Slap', 'Coffee', 'High five']) {
  95  |     await page.keyboard.press('KeyE');
  96  |     await page.getByRole('menuitem', { name: joke }).click();
  97  |     await page.waitForTimeout(600);
  98  |     // Handing something over takes a step or two. Come back for the next one.
  99  |     await board().getByRole('button', { name: /^Alex/ }).click();
  100 |     await file('Alex').getByRole('button', { name: 'Close' }).click();
  101 |   }
  102 |   expect((await events(alex)).filter((e) => e.type === 'message.sent').length).toBe(before);
  103 | });
  104 | 
  105 | test('the five screens, one of them large', async () => {
  106 |   await page.keyboard.press('KeyF');
  107 |   await expect(page.getByText('Click a screen to open it large')).toBeVisible();
  108 |   await page.waitForTimeout(1500);
  109 |   await page.locator('canvas').click({ position: { x: 600, y: 470 } });
  110 |   const screen = page.getByRole('dialog', { name: /Alex/ });
  111 |   await expect(screen).toBeVisible();
  112 |   await expect(screen).toContainText('rate-limiter.mjs');
  113 |   await page.keyboard.press('Escape');
  114 |   await page.keyboard.press('Escape');
  115 | });
  116 | 
  117 | test('approving a change lets the work go on, and the next person starts after the review', async () => {
  118 |   await visit('Alex', 'Review');
  119 |   await expect(file('Alex')).toContainText('export class RateLimiter');
  120 |   // Files and commands are two kinds of permission, so Alex asks twice.
  121 |   for (const what of ['src/rate-limiter.mjs', 'node']) {
  122 |     const card = file('Alex').getByRole('article').filter({ hasText: what }).filter({ has: page.getByRole('button', { name: 'Deny' }) });
  123 |     await card.getByRole('button', { name: 'Approve, and stop asking for this' }).click({ timeout: 60_000 });
  124 |   }
  125 |   await expect.poll(async () => (await task('Build a rate limiter'))?.status, { timeout: 60_000 }).toBe('review');
  126 |   expect((await task('Test the rate limiter'))?.status).toBe('queued');
  127 |   await file('Alex').getByRole('article').filter({ hasText: 'Build a rate limiter' }).getByRole('button', { name: /^Approve/ }).click();
  128 |   await expect.poll(async () => (await task('Build a rate limiter'))?.status).toBe('done');
  129 |   await expect.poll(async () => (await task('Test the rate limiter'))?.status, { timeout: 60_000 }).toBe('done');
  130 |   await file('Alex').getByRole('button', { name: 'Close' }).click();
  131 | });
  132 | 
  133 | test('files can be opened, and pages from agents run in a closed box', async () => {
  134 |   await page.goto('/desk/floor');
  135 |   await expect.poll(async () => (await task('Build a status page'))?.status, { timeout: 60_000 }).toBe('done');
  136 |   await visit('Sarah', 'Review');
  137 |   await file('Sarah').getByRole('button', { name: /^Status page Sample/ }).click();
  138 |   const win = page.getByRole('dialog', { name: /Status page/ });
  139 |   const frame = win.frameLocator('iframe');
  140 |   await expect(frame.locator('body')).not.toBeEmpty();
  141 |   expect(await win.locator('iframe').getAttribute('sandbox')).toBe('allow-scripts');
  142 |   await win.getByRole('button', { name: 'Approve' }).click();
  143 |   await expect.poll(async () => (await state()).artifacts.find((a) => a.title === 'Status page')?.reviewStatus).toBe('approved');
  144 |   await win.getByRole('button', { name: 'Close' }).click();
  145 | });
  146 | 
  147 | test('a conversation, with an honest answer from a demo employee', async () => {
  148 |   await visit('Sarah', 'Talk');
  149 |   await page.getByLabel('Message to Sarah').fill('How far are you with the page?');
  150 |   await page.getByLabel('Message to Sarah').press('Enter');
  151 |   await expect(file('Sarah')).toContainText('Demo mode: I am scripted');
  152 |   await file('Sarah').getByRole('button', { name: 'Close' }).click();
  153 | });
  154 | 
  155 | test('the sentence from the brief becomes a project with three tasks', async () => {
  156 |   await page.keyboard.press('Slash');
  157 |   const bar = page.getByRole('dialog', { name: 'Give a command' });
  158 |   await bar.getByLabel('Command').fill('Create a new project called E-commerce Website. Assign Alex to the backend, Sarah to the frontend, and Daniel to testing.');
  159 |   await bar.getByLabel('Command').press('Enter');
  160 |   await expect(bar).toContainText('This is what will happen');
  161 |   // Nothing has happened yet.
  162 |   expect((await state()).projects.some((p) => p.name === 'E-commerce Website')).toBe(false);
  163 |   await bar.getByRole('button', { name: /^Do all/ }).click();
  164 |   await expect(bar).toContainText('Done');
  165 |   await bar.getByRole('button', { name: 'Close' }).last().click();
  166 |   const s = await state(), project = s.projects.find((p) => p.name === 'E-commerce Website')!;
  167 |   const tasks = s.tasks.filter((t) => t.projectId === project.id);
  168 |   expect(tasks.map((t) => s.employees.find((e) => e.id === t.employeeId)?.name).sort()).toEqual(['Alex', 'Daniel', 'Sarah']);
  169 |   expect(tasks.find((t) => s.employees.find((e) => e.id === t.employeeId)?.name === 'Daniel')?.dependsOn).toHaveLength(2);
  170 | });
  171 | 
  172 | test('work goes on while no browser is open', async () => {
  173 |   const daniel = await idOf('Daniel');
  174 |   await page.close();
  175 |   await context.request.post(`/api/tasks`, { data: { title: 'Work while I am away', employeeId: daniel, priority: 3 } });
  176 |   await expect.poll(async () => (await task('Work while I am away'))?.status, { timeout: 60_000 }).toBe('done');
  177 |   page = await context.newPage();
  178 |   listen(page);
  179 |   await page.goto('/desk/tasks');
  180 |   await expect(page.getByText('Work while I am away').first()).toBeVisible();
  181 |   expect((await events(daniel)).some((e) => e.type === 'task.finished')).toBe(true);
  182 | });
  183 | 
  184 | test('the dashboard has everything, without loading the 3D office', async () => {
  185 |   const loaded: string[] = [];
  186 |   page.on('request', (r) => loaded.push(r.url()));
  187 |   await page.goto('/desk/floor');
  188 |   for (const [link, heading] of [['Overview', 'Who is doing what'], ['Tasks', 'Tasks'], ['Projects', 'Projects'], ['Review', 'Review'], ['Activity', 'Activity'], ['Meetings', 'Meetings'], ['Usage', 'Usage'], ['Rooms', 'Rooms'], ['Settings', 'Settings']] as const) {
  189 |     await page.getByRole('navigation').getByRole('link', { name: new RegExp(`^${link}`) }).or(page.getByRole('navigation').getByRole('button', { name: new RegExp(`^${link}`) })).first().click();
> 190 |     await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible();
      |                                                                          ^ Error: expect(locator).toBeVisible() failed
  191 |   }
  192 |   expect(loaded.filter((u) => /Office3D/.test(u))).toEqual([]);
  193 |   await expect(page.locator('canvas')).toHaveCount(0);
  194 | });
  195 | 
  196 | test('a new room is drawn on the plan and stands in the office', async () => {
  197 |   await page.goto('/desk/office');
  198 |   await page.getByRole('button', { name: 'Project room', exact: true }).click();
  199 |   await page.getByLabel('Name', { exact: true }).fill('Launch room');
  200 |   await page.getByRole('button', { name: 'Save the plan' }).click();
  201 |   await expect.poll(async () => (await state()).rooms.some((r) => r.name === 'Launch room')).toBe(true);
  202 | });
  203 | 
  204 | test('letting someone go keeps the session and the files', async () => {
  205 |   const sarah = await idOf('Sarah');
  206 |   await expect.poll(async () => (await state()).tasks.filter((t) => t.employeeId === sarah && ['running', 'queued'].includes(t.status)).length, { timeout: 90_000 }).toBe(0);
  207 |   const before = await state(), session = before.employees.find((e) => e.id === sarah)!.sessionId!, files = before.artifacts.filter((a) => a.employeeId === sarah).length;
  208 |   expect(files).toBeGreaterThan(0);
  209 |   await page.goto('/desk/floor');
  210 |   await page.getByRole('button', { name: 'Talk to Sarah' }).click();
  211 |   await file('Sarah').getByRole('tab', { name: 'Profile' }).click();
  212 |   await file('Sarah').getByRole('button', { name: /Let Sarah go/ }).click();
  213 |   const ask = page.getByRole('dialog', { name: /Let Sarah go/ });
  214 |   await expect(ask).toContainText(/session/i);
  215 |   await ask.getByRole('button', { name: /Let Sarah go/ }).click();
  216 |   await expect.poll(async () => (await state()).employees.some((e) => e.id === sarah)).toBe(false);
  217 |   const after = await state();
  218 |   expect(after.sessions.find((s) => s.id === session)?.state).not.toBe('ended');
  219 |   expect(after.artifacts.filter((a) => a.employeeId === sarah)).toHaveLength(files);
  220 | });
  221 | 
  222 | test('a visitor sees everything and can change nothing', async ({ browser }) => {
  223 |   await page.goto('/desk/settings');
  224 |   await page.getByRole('tab', { name: /Accounts|People/ }).or(page.getByRole('button', { name: /Accounts|People/ })).first().click();
  225 |   await page.getByLabel('Name', { exact: true }).fill('Vera');
  226 |   await page.getByLabel('User name').fill('vera');
  227 |   await page.getByLabel('First password').fill('only looking around');
  228 |   await page.getByLabel('Role').selectOption('viewer');
  229 |   await page.getByRole('button', { name: 'Add account' }).click();
  230 |   await expect(page.getByText('Viewer, may only look').first()).toBeVisible();
  231 | 
  232 |   const other = await browser.newContext();
  233 |   await calm(other);
  234 |   const guest = await other.newPage();
  235 |   listen(guest);
  236 |   await guest.goto('/desk/floor');
  237 |   await guest.getByLabel('User name').fill('vera');
  238 |   await guest.getByLabel('Password').fill('only looking around');
  239 |   await guest.getByRole('button', { name: 'Sign in' }).click();
  240 |   await expect(guest.getByRole('heading', { level: 1, name: 'Who is doing what' })).toBeVisible();
  241 |   await expect(guest.getByRole('button', { name: 'Hire someone' })).toHaveCount(0);
  242 |   await expect(guest.getByRole('button', { name: 'Give a command' })).toHaveCount(0);
  243 |   const no = await other.request.post('/api/tasks', { data: { title: 'Sneaky' } });
  244 |   expect(no.status()).toBe(403);
  245 |   await other.close();
  246 | });
  247 | 
  248 | test('it fits on a phone', async ({ browser }) => {
  249 |   const phone = await browser.newContext({ viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true, storageState: await context.storageState() });
  250 |   await calm(phone);
  251 |   const p = await phone.newPage();
  252 |   listen(p);
  253 |   for (const at of ['floor', 'tasks', 'projects', 'review', 'activity', 'usage', 'office', 'settings']) {
  254 |     await p.goto(`/desk/${at}`);
  255 |     await expect(p.getByRole('heading', { level: 1 })).toBeVisible();
  256 |     expect(await p.evaluate(() => document.documentElement.scrollWidth - innerWidth), `${at} is wider than the screen`).toBeLessThanOrEqual(1);
  257 |   }
  258 |   await p.goto('/');
  259 |   await lit(p);
  260 |   await expect(p.getByRole('region', { name: 'Employees' })).toBeVisible();
  261 |   await phone.close();
  262 | });
  263 | 
  264 | test('signing out closes the door', async () => {
  265 |   await context.request.post('/api/logout', { data: {} });
  266 |   await page.goto('/');
  267 |   await expect(page.getByRole('heading', { name: /Welcome back to Northwind Labs/ })).toBeVisible();
  268 |   expect((await context.request.get('/api/state')).status()).toBe(401);
  269 | });
  270 | 
```