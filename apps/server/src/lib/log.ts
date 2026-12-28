import { pino, type Logger } from 'pino';

export type Log = Logger;

/** Secrets must never reach the log, whatever object they are nested in. */
const REDACT = ['apiKey', '*.apiKey', 'password', '*.password', 'authorization', '*.authorization', 'cookie', '*.cookie', 'headers.cookie', 'headers.authorization', 'req.headers.cookie', 'req.headers.authorization', 'token', '*.token', 'setupCode', '*.setupCode'];

export function createLog(level: string): Log {
  return pino({ level, redact: { paths: REDACT, censor: '[hidden]' }, base: null, timestamp: pino.stdTimeFunctions.isoTime });
}
