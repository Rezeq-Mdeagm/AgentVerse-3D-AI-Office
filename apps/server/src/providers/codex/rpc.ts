import { spawn, type ChildProcess } from 'node:child_process';
import readline from 'node:readline';
import { VERSION } from '@agentverse/shared';
import { errorMessage } from '../../lib/errors.ts';
import type { Log } from '../../lib/log.ts';
import type { Program } from './program.ts';

// The parts of the protocol that are used here. "codex app-server generate-ts" prints all of it.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Params = Record<string, any>;

/** Whoever drives a thread hears what happens in it, and answers what it asks. */
export interface ThreadHandler {
  notify(method: string, params: Params): void;
  ask(method: string, params: Params): Promise<unknown>;
  lost(why: string): void;
}

export class RpcError extends Error {
  readonly code: number;
  constructor(message: string, code: number) {
    super(message);
    this.code = code;
  }
}

/** One Codex program that runs any number of threads. It speaks JSON-RPC, one message per line. */
export class CodexServer {
  private readonly child: ChildProcess;
  private readonly log: Log;
  private readonly waiting = new Map<number, { resolve: (v: never) => void; reject: (e: Error) => void }>();
  private readonly threads = new Map<string, ThreadHandler>();
  /** What a thread said before its handler was known, for example while it was still being opened. */
  private early: { thread: string; method: string; params: Params }[] = [];
  private readonly listeners = new Set<(method: string, params: Params) => void>();
  private lastId = 0;
  private stderrTail = '';
  private closing = false;
  dead: string | null = null;

  private constructor(p: Program, env: NodeJS.ProcessEnv, cwd: string, log: Log) {
    this.log = log;
    this.child = spawn(p.command, [...p.args, 'app-server'], { cwd, env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    this.child.on('error', (e) => this.die(`Codex could not be started: ${errorMessage(e)}`));
    this.child.on('exit', (code) => this.die(`Codex stopped${code ? ` with code ${code}` : ''}.${this.stderrTail ? ` ${this.stderrTail.trim().split('\n').at(-1)}` : ''}`));
    this.child.stdin!.on('error', () => undefined);
    this.child.stderr!.on('data', (d: Buffer) => (this.stderrTail = (this.stderrTail + d.toString()).slice(-2000)));
    readline.createInterface({ input: this.child.stdout! }).on('line', (l) => this.line(l));
  }

  static async start(p: Program, env: NodeJS.ProcessEnv, cwd: string, log: Log): Promise<CodexServer> {
    const s = new CodexServer(p, env, cwd, log);
    try {
      await s.call('initialize', { clientInfo: { name: 'agentverse', title: 'AgentVerse', version: VERSION }, capabilities: { experimentalApi: true, requestAttestation: false } }, 30_000);
      s.write({ method: 'initialized' });
      return s;
    } catch (e) {
      void s.close();
      throw e;
    }
  }

  private die(why: string): void {
    if (this.dead) return;
    this.dead = why;
    for (const w of this.waiting.values()) w.reject(new Error(why));
    this.waiting.clear();
    const handlers = new Set(this.threads.values());
    this.threads.clear();
    if (this.closing) return;
    this.log.warn({ why }, 'codex ended');
    for (const h of handlers) h.lost(why);
  }

  private write(m: object): void {
    this.child.stdin!.write(`${JSON.stringify({ jsonrpc: '2.0', ...m })}\n`);
  }

  private line(text: string): void {
    let m: { id?: number | string; method?: string; params?: Params; result?: unknown; error?: { message: string; code: number } };
    try {
      m = JSON.parse(text) as typeof m;
    } catch {
      return;
    }
    if (m.method && m.id !== undefined) void this.asked(m.id, m.method, m.params ?? {});
    else if (m.method) this.told(m.method, m.params ?? {});
    else if (typeof m.id === 'number') {
      const w = this.waiting.get(m.id);
      this.waiting.delete(m.id);
      if (m.error) w?.reject(new RpcError(m.error.message, m.error.code));
      else w?.resolve(m.result as never);
    }
  }

  private told(method: string, params: Params): void {
    // A helper that Codex starts has a thread of its own. It belongs to whoever started it, with all its messages and questions.
    const [parent, child] = method === 'thread/started' ? [params.thread?.parentThreadId, params.thread?.id] : params.item?.type === 'subAgentActivity' ? [params.threadId, params.item.agentThreadId] : [];
    const owner = parent ? this.threads.get(parent as string) : undefined, fresh = !!owner && !this.threads.has(child as string);
    const thread = (params.threadId ?? params.thread?.id) as string | undefined;
    if (thread) {
      const h = this.threads.get(thread);
      if (h) h.notify(method, params);
      else {
        this.early.push({ thread, method, params });
        if (this.early.length > 300) this.early.shift();
      }
    }
    if (fresh) this.attach(child as string, owner!);
    for (const l of this.listeners) l(method, params);
  }

  private async asked(id: number | string, method: string, params: Params): Promise<void> {
    const h = this.threads.get(params.threadId as string);
    try {
      if (!h) throw new Error('Nobody in the office handles this request.');
      this.write({ id, result: await h.ask(method, params) });
    } catch (e) {
      this.write({ id, error: { code: -32601, message: errorMessage(e) } });
    }
  }

  call<T = Params>(method: string, params: Params, timeoutMs = 60_000): Promise<T> {
    if (this.dead) return Promise.reject(new Error(this.dead));
    const id = ++this.lastId;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.waiting.delete(id);
        reject(new Error(`Codex did not answer within ${Math.round(timeoutMs / 1000)} seconds (${method}).`));
      }, timeoutMs);
      this.waiting.set(id, {
        resolve: (v) => (clearTimeout(timer), resolve(v)),
        reject: (e) => (clearTimeout(timer), reject(e)),
      });
      this.write({ id, method, params });
    });
  }

  attach(thread: string, h: ThreadHandler): void {
    this.threads.set(thread, h);
    const early = this.early.filter((e) => e.thread === thread);
    this.early = this.early.filter((e) => e.thread !== thread);
    for (const e of early) h.notify(e.method, e.params);
  }
  detach(h: ThreadHandler): void {
    for (const [id, x] of this.threads) if (x === h) this.threads.delete(id);
  }
  /** Things that belong to the account and not to one thread. */
  listen(fn: (method: string, params: Params) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** Codex ends by itself when nobody talks to it any more. */
  async close(): Promise<void> {
    this.closing = true;
    if (this.child.exitCode !== null || this.child.signalCode !== null || !this.child.pid) return;
    const gone = new Promise<void>((r) => this.child.once('exit', () => r()));
    this.child.stdin!.end();
    const timer = setTimeout(() => this.child.kill(), 3000);
    await Promise.race([gone, new Promise<void>((r) => setTimeout(r, 6000).unref())]);
    clearTimeout(timer);
  }
}
