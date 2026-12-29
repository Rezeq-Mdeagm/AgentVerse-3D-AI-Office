import { spawn } from 'node:child_process';
import { abortError } from './async.ts';

export interface RunResult {
  exitCode: number | null;
  output: string;
  timedOut: boolean;
}

const SECRET_NAME = /(^|_)(KEY|TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIALS?|AUTH)(_|$)/i;
const PRIVATE = new Set(['DATABASE_URL', 'REDIS_URL']);

/** Commands run by agents never see the server's own keys or database address. */
export function commandEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(env)) {
    if (SECRET_NAME.test(k) || PRIVATE.has(k) || k.startsWith('AGENTVERSE_')) continue;
    out[k] = v;
  }
  return { ...out, CI: env.CI ?? '1', NO_COLOR: '1', FORCE_COLOR: '0' };
}

function killTree(pid: number): void {
  if (process.platform === 'win32') spawn('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true }).on('error', () => undefined);
  else {
    try {
      process.kill(-pid, 'SIGTERM');
      setTimeout(() => {
        try {
          process.kill(-pid, 'SIGKILL');
        } catch {
          /* already gone */
        }
      }, 2000).unref();
    } catch {
      /* already gone */
    }
  }
}

const HEAD = 60_000, TAIL = 60_000;

/** Runs a shell command in a folder, streams its output and stops the whole process tree on abort. */
export function runCommand(command: string, opts: { cwd: string; env: NodeJS.ProcessEnv; timeoutMs: number; signal?: AbortSignal; onOutput?: (text: string) => void }): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    if (opts.signal?.aborted) return reject(abortError());
    // Windows commands answer in an old character set unless they are told otherwise.
    const line = process.platform === 'win32' ? `chcp 65001 >nul & ${command}` : command;
    const child = spawn(line, { cwd: opts.cwd, env: commandEnv(opts.env), shell: true, detached: process.platform !== 'win32', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let head = '', tail = '', dropped = 0, timedOut = false, aborted = false;
    const add = (s: string) => {
      opts.onOutput?.(s);
      if (head.length < HEAD) head += s;
      else {
        tail += s;
        if (tail.length > TAIL * 2) {
          dropped += tail.length - TAIL;
          tail = tail.slice(-TAIL);
        }
      }
    };
    // As text, so a letter that is split over two pieces stays whole.
    child.stdout.setEncoding('utf8').on('data', add);
    child.stderr.setEncoding('utf8').on('data', add);
    const timer = setTimeout(() => {
      timedOut = true;
      if (child.pid) killTree(child.pid);
    }, opts.timeoutMs);
    const onAbort = () => {
      aborted = true;
      if (child.pid) killTree(child.pid);
    };
    opts.signal?.addEventListener('abort', onAbort, { once: true });
    const finish = () => {
      clearTimeout(timer);
      opts.signal?.removeEventListener('abort', onAbort);
    };
    child.on('error', (e) => {
      finish();
      reject(e);
    });
    child.on('close', (code) => {
      finish();
      if (aborted) return reject(abortError());
      const output = head + (dropped ? `\n[${dropped} characters left out]\n` : '') + tail;
      resolve({ exitCode: code, output, timedOut });
    });
  });
}
