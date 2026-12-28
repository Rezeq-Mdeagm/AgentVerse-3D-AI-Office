import { randomUUID } from 'node:crypto';
import { Redis } from 'ioredis';
import type { ServerMessage } from '@agentverse/shared';
import type { Log } from '../lib/log.ts';
import type { Fanout, LiveListener } from './live.ts';

/** Shares live messages between several server processes that use one database. */
export function redisFanout(url: string, log: Log): Fanout {
  const me = randomUUID();
  const channel = 'agentverse:live';
  const pub = new Redis(url), sub = new Redis(url);
  for (const c of [pub, sub]) c.on('error', (err) => log.error({ err: err.message }, 'redis connection error'));
  void sub.subscribe(channel);
  const listeners: LiveListener[] = [];
  sub.on('message', (_c, raw) => {
    const { from, m } = JSON.parse(raw) as { from: string; m: ServerMessage };
    if (from !== me) for (const fn of listeners) fn(m);
  });
  return {
    publish: (m) => void pub.publish(channel, JSON.stringify({ from: me, m })).catch((err: Error) => log.warn({ err: err.message }, 'redis publish failed')),
    onMessage: (fn) => void listeners.push(fn),
    close: async () => {
      pub.disconnect();
      sub.disconnect();
    },
  };
}
