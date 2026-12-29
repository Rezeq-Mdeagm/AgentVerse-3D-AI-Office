import { promises as fs } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import type { Autonomy, ModelOption, PlanStep, ProviderCapabilities } from '@agentverse/shared';
import { oneLine } from '@agentverse/shared';
import type { AgentInput, AgentProvider, AgentSession, AsideResult, SessionContext } from './types.ts';
import { ToolRunner, newCallId } from './loop/tools.ts';
import { noUsage } from './loop/session.ts';
import { Gate, sleep } from '../lib/async.ts';
import { AppError, errorMessage, isAbort } from '../lib/errors.ts';

/* A scripted employee for looking around without any AI account.
 * It never pretends to understand anything. What it does is real, though:
 * the files are written to disk, the commands run, and the results shown are theirs. */

const LIMITER_V1 = `/** Allows \`limit\` calls per \`windowMs\` for each key. */
export class RateLimiter {
  #hits = new Map();

  constructor({ limit, windowMs, now = Date.now }) {
    this.limit = limit;
    this.windowMs = windowMs;
    this.now = now;
  }

  /** Returns true when the call is allowed. */
  take(key) {
    const t = this.now();
    const recent = (this.#hits.get(key) ?? []).filter((h) => t - h <= this.windowMs);
    const allowed = recent.length <= this.limit;
    if (allowed) recent.push(t);
    this.#hits.set(key, recent);
    return allowed;
  }

  /** Milliseconds until the next call is allowed. */
  retryAfter(key) {
    const hits = this.#hits.get(key) ?? [];
    if (hits.length < this.limit) return 0;
    return Math.max(0, hits[0] + this.windowMs - this.now());
  }
}
`;

const LIMITER_TEST = `import test from 'node:test';
import assert from 'node:assert/strict';
import { RateLimiter } from '../src/rate-limiter.mjs';

const make = () => {
  let t = 1000;
  const limiter = new RateLimiter({ limit: 3, windowMs: 100, now: () => t });
  return { limiter, tick: (ms) => (t += ms) };
};

test('allows calls up to the limit', () => {
  const { limiter } = make();
  assert.deepEqual([1, 2, 3].map(() => limiter.take('a')), [true, true, true]);
});

test('refuses the call after the limit', () => {
  const { limiter } = make();
  for (let i = 0; i < 3; i++) limiter.take('a');
  assert.equal(limiter.take('a'), false);
});

test('allows calls again when the window has passed', () => {
  const { limiter, tick } = make();
  for (let i = 0; i < 3; i++) limiter.take('a');
  tick(101);
  assert.equal(limiter.take('a'), true);
});

test('keeps keys apart', () => {
  const { limiter } = make();
  for (let i = 0; i < 3; i++) limiter.take('a');
  assert.equal(limiter.take('b'), true);
});

test('says how long to wait', () => {
  const { limiter, tick } = make();
  for (let i = 0; i < 3; i++) limiter.take('a');
  tick(40);
  assert.equal(limiter.retryAfter('a'), 60);
});
`;

const PAGE = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Office status</title>
    <link rel="stylesheet" href="styles.css" />
  </head>
  <body>
    <main>
      <h1>Office status</h1>
      <ul class="board">
        <li data-state="ok"><b>Door</b><span>Open</span></li>
        <li data-state="ok"><b>Coffee</b><span>Fresh</span></li>
        <li data-state="warn"><b>Printer</b><span>Low on paper</span></li>
      </ul>
      <button type="button">Refresh</button>
    </main>
  </body>
</html>
`;
const CSS = `:root {
  --ink: #1f2a44;
  --ok: #2f8f63;
  --warn: #b7791f;
}
body {
  margin: 0;
  font: 18px/1.5 system-ui, sans-serif;
  color: var(--ink);
  background: #eef3fb;
}
main {
  max-width: 34rem;
  margin: 12vh auto;
  padding: 0 1.5rem;
}
.board {
  list-style: none;
  padding: 0;
  display: grid;
  gap: 0.5rem;
}
.board li {
  display: flex;
  justify-content: space-between;
  padding: 0.9rem 1.1rem;
  background: #fff;
  border-left: 6px solid var(--ok);
}
.board li[data-state='warn'] {
  border-color: var(--warn);
}
button {
  font: inherit;
  padding: 0.6rem 1.2rem;
  border: 0;
  color: #fff;
  background: var(--ink);
}
`;
const PREVIEW = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 400" font-family="system-ui, sans-serif" fill="#1f2a44">
  <rect width="640" height="400" fill="#eef3fb"/>
  <text x="120" y="96" font-size="34" font-weight="700">Office status</text>
  <g font-size="19">
    <g transform="translate(120 124)"><rect width="400" height="52" fill="#fff"/><rect width="6" height="52" fill="#2f8f63"/><text x="24" y="33" font-weight="700">Door</text><text x="376" y="33" text-anchor="end">Open</text></g>
    <g transform="translate(120 184)"><rect width="400" height="52" fill="#fff"/><rect width="6" height="52" fill="#2f8f63"/><text x="24" y="33" font-weight="700">Coffee</text><text x="376" y="33" text-anchor="end">Fresh</text></g>
    <g transform="translate(120 244)"><rect width="400" height="52" fill="#fff"/><rect width="6" height="52" fill="#b7791f"/><text x="24" y="33" font-weight="700">Printer</text><text x="376" y="33" text-anchor="end">Low on paper</text></g>
  </g>
  <rect x="120" y="318" width="116" height="44"/><text x="178" y="346" font-size="18" fill="#fff" text-anchor="middle">Refresh</text>
</svg>
`;
const PAGE_CHECK = `import { readFile, access } from 'node:fs/promises';

const here = (file) => new URL(file, import.meta.url);
const html = await readFile(here('index.html'), 'utf8');
const checks = [
  ['has a title', /<title>[^<]+<\\/title>/.test(html)],
  ['sets the language', /<html lang=/.test(html)],
  ['works on phones', /name="viewport"/.test(html)],
  ['has one main heading', (html.match(/<h1/g) ?? []).length === 1],
];
for (const [, href] of html.matchAll(/href="([^"]+)"/g)) {
  checks.push([\`\${href} exists\`, await access(here(href)).then(() => true, () => false)]);
}
for (const [name, ok] of checks) console.log(ok ? 'pass' : 'FAIL', name);
process.exit(checks.every(([, ok]) => ok) ? 0 : 1);
`;
const INVENTORY = `import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';

const skip = new Set(['node_modules', '.git', 'reports']);
const rows = new Map();
async function scan(dir) {
  for (const e of await readdir(dir, { withFileTypes: true })) {
    if (skip.has(e.name)) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) await scan(p);
    else {
      const type = path.extname(e.name) || '(none)';
      const lines = (await readFile(p, 'utf8')).split('\\n').length;
      const r = rows.get(type) ?? { files: 0, lines: 0 };
      rows.set(type, { files: r.files + 1, lines: r.lines + lines });
    }
  }
}
await scan('.');
console.log(JSON.stringify(Object.fromEntries([...rows].sort((a, b) => b[1].lines - a[1].lines))));
`;
const RENAMER = `/** Turns any title into a safe file name. */
export function safeName(title) {
  return title
    .normalize('NFKD')
    .replace(/[\\u0300-\\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}
`;
const RENAMER_TEST = `import test from 'node:test';
import assert from 'node:assert/strict';
import { safeName } from '../src/safe-name.mjs';

test('replaces spaces and symbols', () => assert.equal(safeName('Q3 report (final)!'), 'q3-report-final'));
test('removes accents', () => assert.equal(safeName('Café Émile'), 'cafe-emile'));
test('keeps clean names', () => assert.equal(safeName('notes-2027'), 'notes-2027'));
`;

type Kind = 'backend' | 'frontend' | 'qa' | 'research' | 'automation';
function kindOf(title: string): Kind {
  const t = title.toLowerCase();
  if (/\b(qa|test|quality)/.test(t)) return 'qa';
  if (/front|design|ui|ux|web/.test(t)) return 'frontend';
  if (/research|analyst|data|market/.test(t)) return 'research';
  if (/automation|content|assistant|ops/.test(t)) return 'automation';
  return 'backend';
}
const JOB: Record<Kind, string> = {
  backend: 'build a small rate limiter with tests',
  frontend: 'build a small status page with a preview image',
  qa: 'run the tests in this folder and write a report',
  research: 'count what is in this folder and write a report',
  automation: 'write a small file-name helper with tests',
};

class Halt extends Error {}

class DemoSession implements AgentSession {
  private inbox: AgentInput[] = [];
  private running = false;
  private done: Promise<void> = Promise.resolve();
  private abort: AbortController | null = null;
  private readonly gate = new Gate();
  private readonly tools: ToolRunner;
  private steps: PlanStep[] = [];
  private files = new Set<string>();
  private lastRun: { command: string; ok: boolean } | null = null;
  private readonly kind: Kind;
  private readonly ctx: SessionContext;
  private readonly speed: number;
  /** A second run of the same job goes into its own folder, so there is something new to see. */
  private round = '';
  constructor(ctx: SessionContext, env: NodeJS.ProcessEnv, speed: number) {
    this.ctx = ctx;
    this.speed = speed;
    this.kind = kindOf(ctx.title);
    this.tools = new ToolRunner(ctx, env);
    ctx.emit({ type: 'ready', providerSessionId: ctx.resumeId ?? `demo-${ctx.sessionId}`, model: 'scripted' });
  }

  async send(input: AgentInput): Promise<void> {
    this.inbox.push(input);
    if (!this.running) this.done = this.drain();
  }
  async interrupt(): Promise<void> {
    this.inbox = [];
    this.gate.open();
    this.abort?.abort();
    await this.done;
  }
  async pause(): Promise<void> {
    this.gate.close();
    if (!this.running) this.ctx.emit({ type: 'pause-effective' });
  }
  async resume(): Promise<void> {
    this.gate.open();
  }
  async setAutonomy(a: Autonomy): Promise<void> {
    this.tools.setAutonomy(a);
  }
  async close(): Promise<void> {
    await this.interrupt();
  }

  private status(): string {
    const done = this.steps.filter((s) => s.status === 'done').length;
    const now = this.steps.find((s) => s.status === 'active');
    const parts = [
      now ? `I am on step ${done + 1} of ${this.steps.length}: ${now.title.toLowerCase()}.` : this.steps.length ? `I finished ${done} of ${this.steps.length} steps.` : 'I have not started a job yet.',
      this.files.size ? `I changed ${[...this.files].map((f) => path.basename(f)).join(', ')}.` : '',
      this.lastRun ? `My last command ${this.lastRun.ok ? 'passed' : 'failed'}.` : '',
    ];
    return parts.filter(Boolean).join(' ');
  }

  async aside(_question: string, onText: (t: string) => void): Promise<AsideResult> {
    const text = `Demo reply. ${this.status()} Connect a real provider to have a real conversation with me.`;
    onText(text);
    return { text, usage: noUsage(), model: null, costUsd: 0 };
  }

  private async drain(): Promise<void> {
    this.running = true;
    try {
      while (this.inbox.length) await this.turn(this.inbox.shift()!);
    } finally {
      this.running = false;
    }
  }

  private async turn(input: AgentInput): Promise<void> {
    const abort = (this.abort = new AbortController());
    this.ctx.emit({ type: 'turn-start' });
    let text = '';
    try {
      // Notes from the office stand in brackets in front of what was said.
      const said = input.text.replace(/^(\s*\[[^\]]*\]\s*)+/, '');
      const working = ['task', 'handoff'].includes(input.mode) || /\b(build|start|make|create|write|implement|fix|run|test)\b/i.test(said);
      if (input.mode === 'meeting') text = await this.say(`Demo reply for the meeting. ${this.status()}`);
      else if (working) text = await this.job();
      else text = await this.say(`Demo mode: I am scripted, so I cannot act on "${oneLine(said, 90)}". ${this.status()}`);
      this.ctx.emit({ type: 'turn-end', outcome: 'success', text });
    } catch (e) {
      if (isAbort(e) || abort.signal.aborted) this.ctx.emit({ type: 'turn-end', outcome: 'interrupted', text });
      else if (e instanceof Halt) this.ctx.emit({ type: 'turn-end', outcome: 'success', text: e.message });
      else this.ctx.emit({ type: 'turn-end', outcome: 'error', text, error: errorMessage(e) });
    } finally {
      this.abort = null;
    }
  }

  private get signal(): AbortSignal {
    return this.abort!.signal;
  }
  private async wait(ms: number): Promise<void> {
    await sleep(ms / this.speed, this.signal);
  }
  private async point(): Promise<void> {
    if (this.gate.isClosed) this.ctx.emit({ type: 'pause-effective' });
    await this.gate.wait(this.signal);
    this.signal.throwIfAborted();
  }

  private async say(text: string): Promise<string> {
    await this.point();
    const id = randomUUID();
    for (const part of text.match(/\S+\s*/g) ?? []) {
      this.ctx.emit({ type: 'text-delta', id, text: part });
      await this.wait(45);
    }
    this.ctx.emit({ type: 'text', id, text });
    return text;
  }
  private async plan(titles: string[]): Promise<void> {
    this.steps = titles.map((title, i) => ({ id: String(i + 1), title, status: i === 0 ? 'active' : 'pending' }));
    this.ctx.emit({ type: 'plan', steps: this.steps });
    await this.wait(700);
  }
  private async stepDone(): Promise<void> {
    const i = this.steps.findIndex((s) => s.status === 'active');
    this.steps = this.steps.map((s, k) => (k === i ? { ...s, status: 'done' } : k === i + 1 ? { ...s, status: 'active' } : s));
    this.ctx.emit({ type: 'plan', steps: this.steps });
    await this.wait(500);
  }

  private async call(name: string, input: Record<string, unknown>): Promise<{ ok: boolean; output: string }> {
    await this.point();
    const id = newCallId();
    const json = JSON.stringify(input);
    this.ctx.emit({ type: 'tool-input-delta', callId: id, name, json: '' });
    for (let i = 0; i < json.length; i += 24) {
      this.ctx.emit({ type: 'tool-input-delta', callId: id, name, json: json.slice(i, i + 24) });
      await this.wait(40);
    }
    const r = await this.tools.run({ id, name, input }, this.signal);
    await this.wait(600);
    return r;
  }
  private async write(file: string, content: string): Promise<void> {
    const r = await this.call('write_file', { path: file, content });
    if (!r.ok) throw new Halt(await this.say(`I stopped, because I was not allowed to write ${file}.`));
    this.files.add(file);
  }
  private async run(command: string): Promise<{ ok: boolean; output: string }> {
    const r = await this.call('run_command', { command });
    if (/did not allow|Nobody answered/.test(r.output)) throw new Halt(await this.say('I stopped, because I was not allowed to run the command.'));
    this.lastRun = { command, ok: r.ok };
    return r;
  }
  private async office(name: string, input: Record<string, unknown>): Promise<void> {
    if (this.ctx.tools.some((t) => t.name === name)) await this.call(name, input);
  }

  private async pickRound(): Promise<void> {
    const main: Record<Kind, string> = { backend: 'src/rate-limiter.mjs', frontend: 'ui/index.html', qa: '', research: 'tools/inventory.mjs', automation: 'src/safe-name.mjs' };
    this.round = '';
    for (let n = 2; main[this.kind] && (await fs.stat(path.join(this.ctx.cwd, this.round + main[this.kind])).catch(() => null)); n++) this.round = `round-${n}/`;
  }

  private async job(): Promise<string> {
    await this.pickRound();
    const at = (file: string) => this.round + file;
    await this.say(`Demo mode: I am scripted, so I cannot work on your request itself. I will ${JOB[this.kind]} instead. The files and commands are real.`);
    switch (this.kind) {
      case 'backend': {
        await this.plan(['Write the rate limiter', 'Write the tests', 'Run the tests', 'Fix what fails', 'Hand in the result']);
        await this.write(at('src/rate-limiter.mjs'), LIMITER_V1);
        await this.stepDone();
        await this.write(at('test/rate-limiter.test.mjs'), LIMITER_TEST);
        await this.stepDone();
        const first = await this.run(`node --test ${at('test/rate-limiter.test.mjs')}`);
        await this.stepDone();
        if (!first.ok) {
          await this.say('One check is off by one: the limiter allows one call too many. I will change the comparison and run the tests again.');
          const r = await this.call('edit_file', { path: at('src/rate-limiter.mjs'), old_text: 'recent.length <= this.limit', new_text: 'recent.length < this.limit' });
          if (!r.ok) throw new Halt(await this.say('I stopped, because the fix was not applied.'));
        }
        const second = await this.run(`node --test ${at('test/rate-limiter.test.mjs')}`);
        await this.stepDone();
        await this.office('submit_deliverable', { path: at('src/rate-limiter.mjs'), title: 'Rate limiter', summary: 'Sample module written by a demo employee.' });
        await this.stepDone();
        return this.say(second.ok ? 'The rate limiter is done and its five tests pass.' : 'The rate limiter is written, but its tests still fail. See the terminal.');
      }
      case 'frontend': {
        await this.plan(['Write the page', 'Write the styles', 'Check the page', 'Draw a preview', 'Hand in the result']);
        await this.write(at('ui/index.html'), PAGE);
        await this.stepDone();
        await this.write(at('ui/styles.css'), CSS);
        await this.stepDone();
        await this.write(at('ui/check-page.mjs'), PAGE_CHECK);
        const r = await this.run(`node ${at('ui/check-page.mjs')}`);
        await this.stepDone();
        await this.write(at('ui/preview.svg'), PREVIEW);
        await this.stepDone();
        await this.office('submit_deliverable', { path: at('ui/preview.svg'), title: 'Status page preview', summary: 'Drawing of the sample page.' });
        await this.office('submit_deliverable', { path: at('ui/index.html'), title: 'Status page', summary: 'Sample page written by a demo employee.' });
        await this.stepDone();
        return this.say(r.ok ? 'The status page is ready and passes its checks.' : 'The status page is written, but a check failed. See the terminal.');
      }
      case 'qa': {
        await this.plan(['Look for tests', 'Run them', 'Write the report', 'Hand it in']);
        const list = await this.call('search_files', { pattern: 'node:test', path: '.' });
        const found = [...new Set(list.output.split('\n').filter((l) => /\.test\.m?js:/.test(l)).map((l) => l.split(':')[0]!))];
        await this.stepDone();
        if (!found.length) {
          await this.office('report_blocker', { reason: 'There are no tests in this folder yet.', needs: 'Ask a developer to add tests, then give me the task again.' });
          return this.say('I found no tests here, so there is nothing to run yet.');
        }
        const r = await this.run(`node --test ${found.join(' ')}`);
        await this.stepDone();
        const count = (w: string) => /(\d+)/.exec(new RegExp(`^. ${w} (\\d+)`, 'm').exec(r.output)?.[0] ?? '')?.[1] ?? '?';
        await this.write('reports/test-report.md', `# Test report\n\nCommand: \`node --test ${found.join(' ')}\`\n\n| Result | Count |\n|---|---|\n| Passed | ${count('pass')} |\n| Failed | ${count('fail')} |\n\nThe run ${r.ok ? 'passed' : 'failed'}.\n`);
        await this.stepDone();
        await this.office('submit_deliverable', { path: 'reports/test-report.md', title: 'Test report', summary: `The run ${r.ok ? 'passed' : 'failed'}.` });
        await this.stepDone();
        return this.say(`I ran ${found.length} test file${found.length === 1 ? '' : 's'}. ${r.ok ? 'Everything passed.' : 'Some tests fail. The report has the details.'}`);
      }
      case 'research': {
        await this.plan(['Write the counting script', 'Count the files', 'Write the report', 'Hand it in']);
        await this.write(at('tools/inventory.mjs'), INVENTORY);
        await this.stepDone();
        const r = await this.run(`node ${at('tools/inventory.mjs')}`);
        await this.stepDone();
        const rows = r.ok ? (Object.entries(JSON.parse(r.output.trim().split('\n').at(-1)!)) as [string, { files: number; lines: number }][]) : [];
        await this.write(at('reports/inventory.md'), `# What is in this folder\n\n| Type | Files | Lines |\n|---|---|---|\n${rows.map(([t, v]) => `| ${t} | ${v.files} | ${v.lines} |`).join('\n')}\n`);
        await this.stepDone();
        await this.office('submit_deliverable', { path: at('reports/inventory.md'), title: 'Folder inventory', summary: `${rows.reduce((n, [, v]) => n + v.files, 0)} files counted.` });
        await this.stepDone();
        return this.say(`The inventory is done: ${rows.reduce((n, [, v]) => n + v.files, 0)} files of ${rows.length} types.`);
      }
      case 'automation': {
        await this.plan(['Write the helper', 'Write the tests', 'Run the tests', 'Hand in the result']);
        await this.write(at('src/safe-name.mjs'), RENAMER);
        await this.stepDone();
        await this.write(at('test/safe-name.test.mjs'), RENAMER_TEST);
        await this.stepDone();
        const r = await this.run(`node --test ${at('test/safe-name.test.mjs')}`);
        await this.stepDone();
        await this.office('submit_deliverable', { path: at('src/safe-name.mjs'), title: 'File-name helper', summary: 'Sample helper written by a demo employee.' });
        await this.stepDone();
        return this.say(r.ok ? 'The helper is done and its three tests pass.' : 'The helper is written, but its tests fail. See the terminal.');
      }
    }
  }
}

export class DemoProvider implements AgentProvider {
  readonly id = 'demo';
  readonly label = 'Demo (scripted, no AI)';
  readonly description = 'Runs a fixed sample job so you can try the office without any account. It cannot understand requests. Its files, commands and test results are real.';
  readonly docsUrl = null;
  readonly demo = true;
  readonly fields: AgentProvider['fields'] = [];
  readonly capabilities: ProviderCapabilities = { tools: true, interrupt: true, pause: 'between-steps', resumeSessions: false, attachExisting: false, observe: false, switchModel: false, approvals: true, asides: true, webSearch: false };
  private readonly env: NodeJS.ProcessEnv;
  private readonly speed: number;
  constructor(env: NodeJS.ProcessEnv, speed: number) {
    this.env = env;
    this.speed = speed;
  }
  async check() {
    return { state: 'ready' as const, detail: 'Always available. Nothing here comes from an AI model.', setup: [] };
  }
  async models(): Promise<ModelOption[]> {
    return [{ id: 'scripted', label: 'Scripted sample job' }];
  }
  async open(ctx: SessionContext): Promise<AgentSession> {
    if (!(await fs.stat(ctx.cwd).catch(() => null))) throw new AppError(409, 'The project folder is missing.');
    return new DemoSession(ctx, this.env, this.speed);
  }
}
