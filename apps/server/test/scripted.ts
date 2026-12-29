import { promises as fs } from 'node:fs';
import { randomUUID } from 'node:crypto';
import type { Autonomy, ModelOption, PlanStep, ProviderCapabilities } from '@agentverse/shared';
import { oneLine } from '@agentverse/shared';
import type { AgentInput, AgentProvider, AgentSession, AsideResult, ProviderEvent, SessionContext, StoredSession } from '../src/providers/types.ts';
import { ToolRunner, newCallId } from '../src/providers/loop/tools.ts';
import { noUsage } from '../src/providers/loop/session.ts';
import { Gate, sleep } from '../src/lib/async.ts';
import { AppError, errorMessage, isAbort } from '../src/lib/errors.ts';

/* An agent that follows a script, for tests that need somebody who works but no model.
 * What it does is real: the files are written to disk, and the commands run. */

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

/** Whoever is hired to test runs the tests of the folder. Everybody else builds a rate limiter. */
const tests = (title: string): boolean => /\b(qa|test|quality)/i.test(title);

class Halt extends Error {}

class ScriptedSession implements AgentSession {
  private inbox: AgentInput[] = [];
  private running = false;
  private done: Promise<void> = Promise.resolve();
  private abort: AbortController | null = null;
  private readonly gate = new Gate();
  private readonly tools: ToolRunner;
  private steps: PlanStep[] = [];
  private files = new Set<string>();
  private lastRun: { command: string; ok: boolean } | null = null;
  private readonly ctx: SessionContext;
  private readonly speed: number;
  constructor(ctx: SessionContext, env: NodeJS.ProcessEnv, speed: number) {
    this.ctx = ctx;
    this.speed = speed;
    this.tools = new ToolRunner(ctx, env);
    ctx.emit({ type: 'ready', providerSessionId: ctx.resumeId ?? `scripted-${ctx.sessionId}`, model: 'scripted' });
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
      this.files.size ? `I changed ${[...this.files].join(', ')}.` : '',
      this.lastRun ? `My last command ${this.lastRun.ok ? 'passed' : 'failed'}.` : '',
    ];
    return parts.filter(Boolean).join(' ');
  }

  async aside(_question: string, onText: (t: string) => void): Promise<AsideResult> {
    const text = `Scripted reply. ${this.status()}`;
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
      if (input.mode === 'meeting') text = await this.say(`Scripted reply for the meeting. ${this.status()}`);
      else if (working) text = await this.job();
      else text = await this.say(`You said: ${oneLine(said, 90)}`);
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

  private job(): Promise<string> {
    return tests(this.ctx.title) ? this.check() : this.build();
  }

  private async build(): Promise<string> {
    await this.plan(['Write the rate limiter', 'Write the tests', 'Run the tests', 'Fix what fails', 'Hand in the result']);
    await this.write('src/rate-limiter.mjs', LIMITER_V1);
    await this.stepDone();
    await this.write('test/rate-limiter.test.mjs', LIMITER_TEST);
    await this.stepDone();
    const first = await this.run('node --test test/rate-limiter.test.mjs');
    await this.stepDone();
    if (!first.ok) {
      const r = await this.call('edit_file', { path: 'src/rate-limiter.mjs', old_text: 'recent.length <= this.limit', new_text: 'recent.length < this.limit' });
      if (!r.ok) throw new Halt(await this.say('I stopped, because the fix was not applied.'));
    }
    const second = await this.run('node --test test/rate-limiter.test.mjs');
    await this.stepDone();
    await this.office('submit_deliverable', { path: 'src/rate-limiter.mjs', title: 'Rate limiter', summary: 'A small module.' });
    await this.stepDone();
    return this.say(second.ok ? 'The rate limiter is done and its five tests pass.' : 'The rate limiter is written, but its tests still fail.');
  }

  private async check(): Promise<string> {
    await this.plan(['Look for tests', 'Run them', 'Write the report', 'Hand it in']);
    const list = await this.call('search_files', { pattern: 'node:test', path: '.' });
    const found = [...new Set(list.output.split('\n').filter((l) => /\.test\.m?js:/.test(l)).map((l) => l.split(':')[0]!))];
    await this.stepDone();
    if (!found.length) {
      await this.office('report_blocker', { reason: 'There are no tests in this folder yet.', needs: 'Somebody has to write some.' });
      return this.say('I found no tests here.');
    }
    const r = await this.run(`node --test ${found.join(' ')}`);
    await this.stepDone();
    await this.write('reports/test-report.md', `# Test report\n\nThe run ${r.ok ? 'passed' : 'failed'}.\n`);
    await this.stepDone();
    await this.office('submit_deliverable', { path: 'reports/test-report.md', title: 'Test report', summary: `The run ${r.ok ? 'passed' : 'failed'}.` });
    await this.stepDone();
    return this.say(r.ok ? 'Everything passed.' : 'Some tests fail.');
  }
}

/** Also keeps sessions of its own, the way Claude Code and Codex do, when a test puts some in. */
export class ScriptedProvider implements AgentProvider {
  readonly id = 'scripted';
  readonly label = 'Scripted';
  readonly description = 'For tests.';
  readonly docsUrl = null;
  readonly lead = { name: 'Scripty', head: 'crate' as const, color: '#8a6a4f' };
  readonly fields: AgentProvider['fields'] = [];
  readonly capabilities: ProviderCapabilities = { tools: true, interrupt: true, pause: 'between-steps', resumeSessions: true, attachExisting: true, observe: true, switchModel: false, effort: true, rename: true, compact: false, approvals: true, asides: true, webSearch: false };
  stored: StoredSession[] = [];
  openIn = new Map<string, 'busy' | 'idle'>();
  past: { type: 'prompt' | 'text'; text: string; at: string }[] = [];
  opened: SessionContext[] = [];
  efforts: (string | null)[] = [];
  private readonly env: NodeJS.ProcessEnv;
  private readonly speed: number;
  constructor(env: NodeJS.ProcessEnv, speed: number) {
    this.env = env;
    this.speed = speed;
  }
  async check() {
    return { state: 'ready' as const, detail: 'Always there.', setup: [] };
  }
  async models(): Promise<ModelOption[]> {
    return [{ id: 'scripted', label: 'Script' }];
  }
  async open(ctx: SessionContext): Promise<AgentSession> {
    if (!(await fs.stat(ctx.cwd).catch(() => null))) throw new AppError(409, 'The project folder is missing.');
    this.opened.push(ctx);
    const s = new ScriptedSession(ctx, this.env, this.speed);
    return Object.assign(s, { setEffort: async (e: string | null) => void this.efforts.push(e) });
  }
  async observe(ctx: SessionContext & { resumeId: string }): Promise<AgentSession> {
    ctx.emit({ type: 'ready', providerSessionId: ctx.resumeId });
    const no = () => Promise.reject(new AppError(409, 'Only watching.', { code: 'elsewhere' }));
    let busy = false;
    return {
      send: no, interrupt: no, close: async () => undefined,
      owner: (state) => {
        if ((state === 'busy') === busy) return;
        busy = !busy;
        ctx.emit(busy ? { type: 'turn-start' } : { type: 'turn-end', outcome: 'success', text: 'Done elsewhere.' });
      },
    };
  }
  async existingSessions(limit: number): Promise<StoredSession[]> {
    return [...this.stored].sort((a, b) => b.lastModified.localeCompare(a.lastModified)).slice(0, limit);
  }
  async openElsewhere() {
    return this.openIn;
  }
  async readPast(id: string, _cwd: string, since: number | null, emit: (e: ProviderEvent, at: string) => void): Promise<void> {
    if (!this.stored.some((s) => s.id === id)) return;
    for (const [i, p] of this.past.entries()) if (since === null || Date.parse(p.at) > since) emit(p.type === 'prompt' ? { type: 'prompt', text: p.text } : { type: 'text', id: `past-${i}`, text: p.text }, p.at);
  }
  async rename(id: string, title: string): Promise<void> {
    this.stored = this.stored.map((s) => (s.id === id ? { ...s, title } : s));
  }
}
