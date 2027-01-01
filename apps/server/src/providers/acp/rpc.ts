import { spawn, type ChildProcess } from 'node:child_process';
import readline from 'node:readline';
import { VERSION } from '@agentverse/shared';
import { errorMessage } from '../../lib/errors.ts';
import type { Log } from '../../lib/log.ts';

/* The Agent Client Protocol is JSON-RPC, one message per line, over the pipes of the agent's program.
 * https://agentclientprotocol.com */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Params = Record<string, any>;

export interface Launch {
  command: string;
  args: string[];
  /** For a command line that a shell has to read, such as a batch file on Windows. */
  shell?: boolean;
}

export class AcpError extends Error {
  readonly code: number;
  constructor(message: string, code: number) {
    super(message);
    this.code = code;
  }
}

export interface AcpHandlers {
  /** The agent asks something. A thrown error goes back to it as one. */
  request(method: string, params: Params): Promise<unknown>;
  notify(method: string, params: Params): void;
  /** The program ended on its own. */
  lost(why: string): void;
}

export class AcpConnection {
  private readonly child: ChildProcess;
  private readonly handlers: AcpHandlers;
  private readonly log: Log;
  private readonly name: string;
  private readonly waiting = new Map<number, { resolve: (v: never) => void; reject: (e: Error) => void }>();
  private lastId = 0;
  private stderrTail = '';
  private closing = false;
  dead: string | null = null;

  constructor(name: string, launch: Launch, env: NodeJS.ProcessEnv, cwd: string, handlers: AcpHandlers, log: Log) {
    this.name = name;
    this.handlers = handlers;
    this.log = log;
    const stdio: ['pipe', 'pipe', 'pipe'] = ['pipe', 'pipe', 'pipe'];
    this.child = launch.shell
      ? spawn([launch.command, ...launch.args].join(' '), { cwd, env, stdio, shell: true, windowsHide: true })
      : spawn(launch.command, launch.args, { cwd, env, stdio, windowsHide: true });
    this.child.on('error', (e) => this.die(`${this.name} could not be started: ${errorMessage(e)}`));
    this.child.on('exit', (code) => this.die(`${this.name} stopped${code ? ` with code ${code}` : ''}.${this.stderrTail ? ` ${this.stderrTail.trim().split('\n').at(-1)}` : ''}`));
    this.child.stdin!.on('error', () => undefined);
    this.child.stderr!.on('data', (d: Buffer) => (this.stderrTail = (this.stderrTail + d.toString()).slice(-2000)));
    readline.createInterface({ input: this.child.stdout! }).on('line', (l) => this.line(l));
  }

  private die(why: string): void {
    if (this.dead) return;
    this.dead = why;
    for (const w of this.waiting.values()) w.reject(new Error(why));
    this.waiting.clear();
    if (this.closing) return;
    this.log.warn({ why }, 'agent program ended');
    this.handlers.lost(why);
  }

  private write(m: object): void {
    if (!this.dead) this.child.stdin!.write(`${JSON.stringify({ jsonrpc: '2.0', ...m })}\n`);
  }

  private line(text: string): void {
    let m: { id?: number | string; method?: string; params?: Params; result?: unknown; error?: { message: string; code: number; data?: unknown } };
    try {
      m = JSON.parse(text) as typeof m;
    } catch {
      return;
    }
    if (m.method && m.id !== undefined) void this.asked(m.id, m.method, m.params ?? {});
    else if (m.method) {
      try {
        this.handlers.notify(m.method, m.params ?? {});
      } catch (e) {
        this.log.warn({ err: errorMessage(e), method: m.method }, 'could not read what the agent reported');
      }
    } else if (typeof m.id === 'number') {
      const w = this.waiting.get(m.id);
      this.waiting.delete(m.id);
      if (m.error) {
        const detail = (m.error.data as { details?: unknown } | undefined)?.details;
        w?.reject(new AcpError(typeof detail === 'string' && detail ? `${m.error.message}: ${detail}` : m.error.message, m.error.code));
      } else w?.resolve(m.result as never);
    }
  }

  private async asked(id: number | string, method: string, params: Params): Promise<void> {
    try {
      this.write({ id, result: (await this.handlers.request(method, params)) ?? null });
    } catch (e) {
      this.write({ id, error: { code: e instanceof AcpError ? e.code : -32603, message: errorMessage(e) } });
    }
  }

  /** Without a time limit, a call waits as long as the agent works. */
  call<T = Params>(method: string, params: Params, timeoutMs: number | null = 60_000): Promise<T> {
    if (this.dead) return Promise.reject(new Error(this.dead));
    const id = ++this.lastId;
    return new Promise<T>((resolve, reject) => {
      const timer =
        timeoutMs === null
          ? null
          : setTimeout(() => {
              this.waiting.delete(id);
              reject(new Error(`${this.name} did not answer within ${Math.round(timeoutMs / 1000)} seconds (${method}).`));
            }, timeoutMs);
      this.waiting.set(id, {
        resolve: (v) => {
          if (timer) clearTimeout(timer);
          resolve(v);
        },
        reject: (e) => {
          if (timer) clearTimeout(timer);
          reject(e);
        },
      });
      this.write({ id, method, params });
    });
  }

  notify(method: string, params: Params): void {
    this.write({ method, params });
  }

  async close(): Promise<void> {
    this.closing = true;
    const child = this.child;
    if (child.exitCode !== null || child.signalCode !== null || !child.pid) return;
    const gone = new Promise<void>((r) => child.once('exit', () => r()));
    child.stdin!.end();
    const timer = setTimeout(() => {
      // A shell on Windows leaves the program behind when only the shell is stopped.
      if (process.platform === 'win32') spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true }).on('error', () => undefined);
      else child.kill();
    }, 2000);
    await Promise.race([gone, new Promise<void>((r) => setTimeout(r, 6000).unref())]);
    clearTimeout(timer);
  }
}

/**
 * The first words with every program: who we are, and what we can do for it. Programs write files through us, so that
 * nothing changes without your say. Reading they do for themselves: nobody here has unsaved changes that they could
 * miss, and Gemini CLI cannot make a new file when it has to ask somebody else whether there is one already.
 */
export const greet = (conn: AcpConnection, files: boolean): Promise<Params> =>
  conn.call('initialize', { protocolVersion: 1, clientCapabilities: { fs: { readTextFile: false, writeTextFile: files }, terminal: false }, clientInfo: { name: 'agentverse', title: 'AgentVerse', version: VERSION } }, 45_000);

const AUTH_REQUIRED = -32000;
export const notSignedIn = (e: unknown): boolean => e instanceof AcpError && (e.code === AUTH_REQUIRED || /auth|sign.?in|log.?in|api key/i.test(e.message));

/** Opens a session. Some programs first want to be told that they may use the key, or the sign-in they have stored. */
export async function enter<T>(conn: AcpConnection, hello: Params, hasKey: boolean, job: () => Promise<T>): Promise<T> {
  try {
    return await job();
  } catch (e) {
    if (!notSignedIn(e)) throw e;
    const ways = ((hello.authMethods ?? []) as Params[]).map((m) => String(m.id));
    const way = (hasKey ? ways.find((w) => /api.?key/i.test(w)) : undefined) ?? ways.find((w) => w.startsWith('cached'));
    if (!way) throw e;
    await conn.call('authenticate', { methodId: way, _meta: { headless: true } });
    return job();
  }
}
