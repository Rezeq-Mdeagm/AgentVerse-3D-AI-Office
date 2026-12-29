import { randomUUID } from 'node:crypto';
import { Redis } from 'ioredis';
import type { ServerMessage } from '@agentverse/shared';
import { AppError } from '../lib/errors.ts';
import type { Log } from '../lib/log.ts';
import type { Fanout, LiveListener } from './live.ts';

/** A request that one server passes on to the server that runs the agents. */
export interface RelayCall {
  method: string;
  url: string;
  headers: Record<string, string>;
  body: string | null;
}
export interface RelayReply {
  status: number;
  headers: Record<string, string>;
  /** Base64, because answers can be files. */
  body: string;
}
export interface Relay {
  call(c: RelayCall): Promise<RelayReply>;
  /** Called by the server that runs the agents. From then on it answers the others. */
  serve(fn: (c: RelayCall) => Promise<RelayReply>): Promise<void>;
}

const CALL_MS = 150_000;

/** Connects several servers of one office: live messages go to all of them, requests to the one that runs the agents. */
export function redisBus(url: string, officeId: string, log: Log): Fanout & Relay {
  const me = randomUUID(), ch = (name: string) => `agentverse:${officeId}:${name}`;
  const pub = new Redis(url), sub = new Redis(url);
  for (const c of [pub, sub]) c.on('error', (err) => log.error({ err: err.message }, 'redis connection error'));
  const listeners: LiveListener[] = [], open = new Map<string, (r: RelayReply) => void>();
  let handler: ((c: RelayCall) => Promise<RelayReply>) | null = null;
  const send = (name: string, m: object) => pub.publish(ch(name), JSON.stringify(m));
  void sub.subscribe(ch('live'), ch(`reply:${me}`)).catch((err: Error) => log.error({ err: err.message }, 'redis is not reachable'));
  sub.on('message', (name: string, raw: string) => {
    const m = JSON.parse(raw) as { from: string; id: string; m: ServerMessage; call: RelayCall; reply: RelayReply };
    if (name === ch('live')) {
      if (m.from !== me) for (const fn of listeners) fn(m.m);
    } else if (name === ch('call')) {
      if (handler) void handler(m.call).then((reply) => send(`reply:${m.from}`, { id: m.id, reply })).catch((err: Error) => log.error({ err: err.message }, 'could not answer another server'));
    } else {
      open.get(m.id)?.(m.reply);
      open.delete(m.id);
    }
  });
  return {
    publish: (m) => void send('live', { from: me, m }).catch((err: Error) => log.warn({ err: err.message }, 'redis publish failed')),
    onMessage: (fn) => void listeners.push(fn),
    serve: async (fn) => {
      handler = fn;
      await sub.subscribe(ch('call'));
    },
    call: (call) => {
      const id = randomUUID();
      return new Promise((resolve, reject) => {
        const fail = (text: string) => {
          clearTimeout(timer);
          open.delete(id);
          reject(new AppError(503, text, { hint: 'Try again in a few seconds.' }));
        };
        const timer = setTimeout(() => fail('The server that runs the agents did not answer.'), CALL_MS);
        open.set(id, (r) => (clearTimeout(timer), resolve(r)));
        send('call', { from: me, id, call }).then((n) => n || fail('No server runs the agents at the moment.'), () => fail('Redis cannot be reached.'));
      });
    },
    close: async () => {
      pub.disconnect();
      sub.disconnect();
    },
  };
}
