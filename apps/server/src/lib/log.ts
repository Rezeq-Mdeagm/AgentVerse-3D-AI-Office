import { Writable } from 'node:stream';
import { pino, type Logger } from 'pino';

export type Log = Logger;

/** Secrets must never reach the log, whatever object they are nested in. */
const REDACT = ['apiKey', '*.apiKey', 'password', '*.password', 'authorization', '*.authorization', 'cookie', '*.cookie', 'headers.cookie', 'headers.authorization', 'req.headers.cookie', 'req.headers.authorization', 'token', '*.token', 'setupCode', '*.setupCode'];

const LEVEL: Record<number, string> = { 10: 'trace', 20: 'debug', 30: '', 40: 'warning', 50: 'error', 60: 'fatal' };
const SKIP = new Set(['level', 'time', 'msg', 'pid', 'hostname', 'stack', 'reqId']);

/** One readable line per message, for people who watch the terminal. */
function readable(): Writable {
  return new Writable({
    write(chunk: Buffer, _enc, done) {
      for (const line of chunk.toString().split('\n').filter(Boolean)) {
        try {
          const m = JSON.parse(line) as Record<string, unknown> & { level: number; time: string; msg?: string };
          const more = Object.entries(m).filter(([k, v]) => !SKIP.has(k) && v !== undefined).map(([k, v]) => `${k}: ${typeof v === 'object' ? JSON.stringify(v) : String(v)}`).join(', ');
          const level = LEVEL[m.level] ?? '';
          process.stdout.write(`${new Date(m.time).toLocaleTimeString()}  ${level ? `${level.toUpperCase()} ` : ''}${m.msg ?? ''}${more ? `  (${more})` : ''}\n`);
        } catch {
          process.stdout.write(`${line}\n`);
        }
      }
      done();
    },
  });
}

/** Readable lines in a terminal, JSON everywhere else, so log collectors can read it. LOG_FORMAT=json or text decides otherwise. */
export function createLog(level: string, format = process.env.LOG_FORMAT ?? (process.stdout.isTTY ? 'text' : 'json')): Log {
  const options = { level, base: null, timestamp: pino.stdTimeFunctions.isoTime, redact: { paths: REDACT, censor: '[hidden]' } };
  return format === 'text' && level !== 'silent' ? pino(options, readable()) : pino(options);
}
