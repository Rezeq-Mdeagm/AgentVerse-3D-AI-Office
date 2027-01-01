import { EMPTY_USAGE, estimateCost, type Autonomy, type Usage } from '@agentverse/shared';
import type { AgentInput, AgentSession, AsideResult, SessionContext } from '../types.ts';
import { Gate } from '../../lib/async.ts';
import { AppError, errorMessage, isAbort } from '../../lib/errors.ts';
import { said, type Said } from '../pictures.ts';
import { ToolRunner, type ToolCall, type ToolSpec } from './tools.ts';

export type StreamPart =
  | { kind: 'text'; id: string; text: string }
  | { kind: 'reasoning'; id: string; text: string }
  | { kind: 'tool-json'; id: string; name: string; json: string }
  /** A tool the provider runs on its own servers, such as web search. */
  | { kind: 'hosted-start'; id: string; name: string; input: Record<string, unknown> }
  | { kind: 'hosted-end'; id: string; ok: boolean; output: string }
  /** Something the person should know about this model. */
  | { kind: 'notice'; text: string };

export interface ModelStep {
  /** Finished pieces of the reply, in order. */
  said: { kind: 'text' | 'reasoning'; id: string; text: string }[];
  calls: ToolCall[];
  usage: Usage;
  /** What it cost, when the server says so itself. Otherwise it is estimated from the list prices. */
  costUsd?: number | null;
  stop: 'end' | 'tools' | 'length' | 'refusal' | 'continue';
  /** Provider-native items to add to the history. */
  items: unknown[];
}

export interface StepRequest {
  system: string;
  history: unknown[];
  tools: ToolSpec[];
  /** Tools stay declared, because the history mentions them, but may not be called. */
  forbidTools?: boolean;
  effort?: string | null;
  signal: AbortSignal;
  emit(p: StreamPart): void;
}

/** One model API. It owns the shape of the history it is given. */
export interface ModelClient {
  readonly model: string;
  /** How many tokens a conversation may have, where that is known. */
  readonly window: number | null;
  step(req: StepRequest): Promise<ModelStep>;
  user(m: Said): unknown;
  /** Tool results, followed by anything the CEO said in the meantime. */
  results(results: { call: ToolCall; ok: boolean; output: string }[], extra: Said[]): unknown[];
  /** Tool calls in the history that never got a result, for example after an interruption. */
  openCalls(history: unknown[]): ToolCall[];
  /** Replaces the text of old tool results to make room. */
  shrink(history: unknown[], keepLast: number): unknown[];
}

const MAX_STEPS = 200;
/** Old tool output goes once a conversation is this long, or fills this much of what the model can hold. */
const SHRINK_AT = { tokens: 150_000, share: 0.7 };
const TOO_LONG = /context.{0,20}(length|window|size|limit)|too many tokens|maximum.{0,30}tokens|prompt is too long|input is too long|exceeds?.{0,40}tokens/i;

/**
 * The agent loop for plain model APIs: ask the model, run the tools it calls,
 * give back the results, repeat until it is finished. The conversation is stored
 * after every step, so it survives a restart of the server.
 */
export class LoopSession implements AgentSession {
  private history: unknown[] = [];
  private inbox: AgentInput[] = [];
  private running = false;
  private done: Promise<void> = Promise.resolve();
  private abort: AbortController | null = null;
  private gate = new Gate();
  private closed = false;
  private readonly tools: ToolRunner;
  private readonly ctx: SessionContext;
  private readonly makeClient: (model: string | null) => Promise<ModelClient>;
  private client: ModelClient;
  private effort: string | null;

  private constructor(ctx: SessionContext, client: ModelClient, makeClient: (model: string | null) => Promise<ModelClient>, env: NodeJS.ProcessEnv) {
    this.ctx = ctx;
    this.client = client;
    this.makeClient = makeClient;
    this.effort = ctx.effort;
    this.tools = new ToolRunner(ctx, env);
  }

  static async open(ctx: SessionContext, makeClient: (model: string | null) => Promise<ModelClient>, env: NodeJS.ProcessEnv): Promise<LoopSession> {
    const s = new LoopSession(ctx, await makeClient(ctx.model), makeClient, env);
    s.history = await ctx.history.load();
    ctx.emit({ type: 'ready', providerSessionId: ctx.resumeId ?? ctx.sessionId, model: s.client.model });
    return s;
  }

  async send(input: AgentInput): Promise<void> {
    if (this.closed) throw new AppError(409, 'This session is closed.');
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
  }
  async resume(): Promise<void> {
    this.gate.open();
  }

  async setModel(model: string | null): Promise<void> {
    this.client = await this.makeClient(model);
  }
  async setEffort(effort: string | null): Promise<void> {
    this.effort = effort;
  }
  async setAutonomy(a: Autonomy): Promise<void> {
    this.tools.setAutonomy(a);
  }

  async close(): Promise<void> {
    this.closed = true;
    await this.interrupt();
  }

  async aside(question: string, onText: (t: string) => void, signal: AbortSignal): Promise<AsideResult> {
    const open = this.client.openCalls(this.history), asked = { text: question, pictures: [] };
    const history = [
      ...this.history,
      ...(open.length ? this.client.results(open.map((call) => ({ call, ok: false, output: 'Still running.' })), [asked]) : [this.client.user(asked)]),
    ];
    const r = await this.client.step({
      system: this.ctx.systemPrompt,
      history,
      tools: this.tools.specs(),
      forbidTools: true,
      signal,
      emit: (p) => p.kind === 'text' && onText(p.text),
    });
    const text = r.said.filter((s) => s.kind === 'text').map((s) => s.text).join('\n').trim();
    return { text, usage: r.usage, model: this.client.model, costUsd: this.cost(r) };
  }

  private cost(r: ModelStep): number | null {
    return r.costUsd ?? estimateCost(this.client.model, r.usage);
  }

  /** Clears old tool output. Says whether that made the conversation any shorter. */
  private async shrink(keepLast: number): Promise<boolean> {
    const before = JSON.stringify(this.history).length;
    this.history = this.client.shrink(this.history, keepLast);
    if (JSON.stringify(this.history).length >= before) return false;
    await this.ctx.history.replace(this.history);
    this.ctx.emit({ type: 'notice', level: 'info', text: 'The conversation is getting long, so older tool output was cleared from memory.' });
    return true;
  }

  private async add(items: unknown[]): Promise<void> {
    if (!items.length) return;
    this.history.push(...items);
    await this.ctx.history.append(items);
  }

  /** What the CEO said since the last look. */
  private heard(): Promise<Said[]> {
    return Promise.all(this.inbox.splice(0).map(said));
  }

  private async checkpoint(signal: AbortSignal): Promise<void> {
    if (this.gate.isClosed) this.ctx.emit({ type: 'pause-effective' });
    await this.gate.wait(signal);
    signal.throwIfAborted();
  }

  private async drain(): Promise<void> {
    this.running = true;
    try {
      while (this.inbox.length && !this.closed) await this.turn();
    } finally {
      this.running = false;
    }
  }

  private async turn(): Promise<void> {
    const { ctx } = this;
    const abort = (this.abort = new AbortController());
    const signal = abort.signal;
    let lastText = '';
    ctx.emit({ type: 'turn-start' });
    try {
      const open = this.client.openCalls(this.history);
      const heard = await this.heard();
      if (open.length) await this.add(this.client.results(open.map((call) => ({ call, ok: false, output: 'This was interrupted and did not finish.' })), heard));
      else await this.add(heard.map((m) => this.client.user(m)));

      for (let step = 0; ; step++) {
        if (step >= MAX_STEPS) {
          ctx.emit({ type: 'turn-end', outcome: 'limit', text: lastText, error: `Stopped after ${MAX_STEPS} steps. Send a message to let it continue.` });
          return;
        }
        await this.checkpoint(signal);
        this.tools.unheard = false;
        const ask = () => this.client.step({
          system: ctx.systemPrompt,
          history: this.history,
          tools: this.tools.specs(),
          effort: this.effort,
          signal,
          emit: (p) => this.forward(p),
        });
        const r = await ask().catch(async (e: unknown) => {
          // Small models are full sooner than anybody knew. With less to read they can go on.
          if (signal.aborted || !TOO_LONG.test(errorMessage(e)) || !(await this.shrink(4))) throw e;
          return ask();
        });
        await this.add(r.items);
        ctx.emit({ type: 'usage', usage: r.usage, model: this.client.model, costUsd: this.cost(r) });
        const read = r.usage.inputTokens + r.usage.cacheReadTokens + r.usage.cacheWriteTokens;
        if (this.client.window && read) ctx.emit({ type: 'context', used: read + r.usage.outputTokens, max: this.client.window });
        for (const s of r.said) {
          if (!s.text.trim()) continue;
          ctx.emit({ type: s.kind, id: s.id, text: s.text });
          if (s.kind === 'text') lastText = s.text;
        }
        if (r.stop === 'refusal') {
          ctx.emit({ type: 'turn-end', outcome: 'error', text: lastText, error: 'The model declined to continue with this request.' });
          return;
        }
        if (read > Math.min(SHRINK_AT.tokens, (this.client.window ?? Infinity) * SHRINK_AT.share)) await this.shrink(12);
        if (r.calls.length === 0) {
          if (r.stop === 'continue') continue;
          if (this.inbox.length) {
            await this.add((await this.heard()).map((m) => this.client.user(m)));
            continue;
          }
          if (r.stop === 'length') {
            ctx.emit({ type: 'turn-end', outcome: 'limit', text: lastText, error: 'The reply hit the length limit. Send "continue" to let it go on.' });
            return;
          }
          break;
        }
        const results: { call: ToolCall; ok: boolean; output: string }[] = [];
        for (const call of r.calls) {
          await this.checkpoint(signal);
          results.push({ call, ...(await this.tools.run(call, signal)) });
        }
        await this.add(this.client.results(results, await this.heard()));
      }
      ctx.emit({ type: 'turn-end', outcome: 'success', text: lastText });
    } catch (e) {
      if (isAbort(e) || signal.aborted) ctx.emit({ type: 'turn-end', outcome: 'interrupted', text: lastText });
      else {
        ctx.log.warn({ err: errorMessage(e) }, 'agent turn failed');
        ctx.emit({ type: 'turn-end', outcome: 'error', text: lastText, error: explain(e) });
      }
    } finally {
      this.abort = null;
    }
  }

  private forward(p: StreamPart): void {
    const { ctx } = this;
    if (p.kind === 'text') ctx.emit({ type: 'text-delta', id: p.id, text: p.text });
    else if (p.kind === 'reasoning') ctx.emit({ type: 'reasoning-delta', id: p.id, text: p.text });
    else if (p.kind === 'tool-json') ctx.emit({ type: 'tool-input-delta', callId: p.id, name: p.name, json: p.json });
    else if (p.kind === 'hosted-start') ctx.emit({ type: 'tool-start', callId: p.id, name: p.name, input: p.input });
    else if (p.kind === 'notice') ctx.emit({ type: 'notice', level: 'warning', text: p.text });
    else ctx.emit({ type: 'tool-end', callId: p.id, ok: p.ok, output: p.output });
  }
}

/** Turns an API error into something a person can act on. */
export function explain(e: unknown): string {
  const status = (e as { status?: number }).status;
  const msg = errorMessage(e).replace(/^\d{3}\s*/, '');
  if (status === 401) return 'The API key was not accepted. Check it in the settings, under Tools and keys.';
  if (status === 403) return `The provider refused access: ${msg}`;
  if (status === 404) return `The model or address was not found: ${msg}`;
  if (status === 429) return `The provider's rate or spending limit was reached: ${msg}`;
  if (status !== undefined && status >= 500) return `The provider had a problem (${status}). Try again in a moment.`;
  if (/ECONNREFUSED|ENOTFOUND|fetch failed|Connection error/i.test(msg)) return 'The provider could not be reached. Check the network and the address.';
  return msg;
}

export const addUsage = (a: Usage, b: Usage): Usage => ({
  inputTokens: a.inputTokens + b.inputTokens,
  outputTokens: a.outputTokens + b.outputTokens,
  cacheReadTokens: a.cacheReadTokens + b.cacheReadTokens,
  cacheWriteTokens: a.cacheWriteTokens + b.cacheWriteTokens,
});
export const noUsage = (): Usage => ({ ...EMPTY_USAGE });
