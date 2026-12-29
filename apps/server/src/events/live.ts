import type { AgentEvent, EntityMap, EntityName, EventBody, EventMeta, LiveDelta, ServerMessage } from '@agentverse/shared';
import type { Db } from '../db/db.ts';
import type { Log } from '../lib/log.ts';

export type LiveListener = (m: ServerMessage) => void;
/** `at` is only given for things that happened before they were read, together with `past`. */
export type EventContext = Partial<Omit<EventMeta, 'seq'>>;

/** Sends messages to other server processes and receives theirs. */
export interface Fanout {
  publish(m: ServerMessage): void;
  onMessage(fn: LiveListener): void;
  close(): Promise<void>;
}

interface Pending {
  body: EventBody;
  ctx: EventContext;
  resolve: (e: AgentEvent) => void;
  reject: (e: unknown) => void;
}

/**
 * The real-time event system. Everything the office shows passes through here:
 * activity events are stored in order and then sent; entity changes and streaming
 * text are sent straight away.
 */
export class Live {
  private listeners = new Set<LiveListener>();
  private eventListeners = new Set<(e: AgentEvent) => void>();
  private queue: Pending[] = [];
  private flushing: Promise<void> | null = null;
  private readonly db: Db;
  private readonly log: Log;
  private readonly fanout: Fanout | null;

  constructor(db: Db, log: Log, fanout: Fanout | null = null) {
    this.db = db;
    this.log = log;
    this.fanout = fanout;
    fanout?.onMessage((m) => this.deliver(m));
  }

  subscribe(fn: LiveListener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
  /** Server-side reactions to stored events, such as notifications. */
  onEvent(fn: (e: AgentEvent) => void): () => void {
    this.eventListeners.add(fn);
    return () => this.eventListeners.delete(fn);
  }

  private deliver(m: ServerMessage): void {
    for (const fn of this.listeners) {
      try {
        fn(m);
      } catch (err) {
        this.log.error({ err }, 'live listener failed');
      }
    }
  }
  send(m: ServerMessage): void {
    this.deliver(m);
    this.fanout?.publish(m);
  }

  upsert<K extends EntityName>(entity: K, ...items: EntityMap[K][]): void {
    if (items.length) this.send({ t: 'upsert', entity, items });
  }
  remove(entity: EntityName, ...ids: string[]): void {
    if (ids.length) this.send({ t: 'remove', entity, ids });
  }
  delta(d: LiveDelta): void {
    this.send({ t: 'delta', items: [d] });
  }

  /** Stores an event and then sends it. Events keep the order in which they were recorded. */
  record(body: EventBody, ctx: EventContext = {}): Promise<AgentEvent> {
    const p = new Promise<AgentEvent>((resolve, reject) => this.queue.push({ body, ctx, resolve, reject }));
    this.flushing ??= this.flush().finally(() => (this.flushing = null));
    return p;
  }

  /** Resolves once everything recorded so far is stored. */
  async settled(): Promise<void> {
    while (this.flushing) await this.flushing;
  }

  private async flush(): Promise<void> {
    await Promise.resolve();
    while (this.queue.length) {
      const batch = this.queue.splice(0, 100);
      try {
        const params: unknown[] = [];
        const values = batch.map(({ body, ctx }) => {
          const { type, ...rest } = body;
          const at = params.length;
          params.push(type, ctx.employeeId ?? null, ctx.sessionId ?? null, ctx.taskId ?? null, ctx.past ?? false, ctx.at ?? null, JSON.stringify(rest));
          return `($${at + 1}, $${at + 2}::uuid, $${at + 3}::uuid, $${at + 4}::uuid, $${at + 5}::boolean, coalesce($${at + 6}::timestamptz, now()), $${at + 7}::jsonb)`;
        });
        const rows = await this.db.query<{ seq: number; at: string }>(
          `INSERT INTO events (type, employee_id, session_id, task_id, past, at, body) VALUES ${values.join(', ')} RETURNING seq, at`,
          params,
        );
        const items = batch.map(({ body, ctx }, i): AgentEvent => ({
          seq: rows[i]!.seq,
          at: rows[i]!.at,
          employeeId: ctx.employeeId ?? null,
          sessionId: ctx.sessionId ?? null,
          taskId: ctx.taskId ?? null,
          past: ctx.past ?? false,
          ...body,
        }));
        // What was read from the history of a session is fetched by whoever wants to see it. For the rest of the office it is not news.
        const news = items.filter((e) => !e.past);
        if (news.length) this.send({ t: 'events', items: news });
        for (const [i, e] of items.entries()) {
          batch[i]!.resolve(e);
          for (const fn of this.eventListeners) {
            try {
              fn(e);
            } catch (err) {
              this.log.error({ err, type: e.type }, 'event reaction failed');
            }
          }
        }
      } catch (err) {
        this.log.error({ err }, 'could not store events');
        for (const b of batch) b.reject(err);
      }
    }
  }
}

export function eventFromRow(r: Record<string, unknown>): AgentEvent {
  return {
    seq: Number(r.seq),
    at: r.at as string,
    employeeId: r.employee_id as string | null,
    sessionId: r.session_id as string | null,
    taskId: r.task_id as string | null,
    past: r.past as boolean,
    type: r.type as string,
    ...(r.body as object),
  } as AgentEvent;
}
