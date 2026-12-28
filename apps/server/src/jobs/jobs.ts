import type { Db } from '../db/db.ts';
import type { Log } from '../lib/log.ts';
import { errorMessage } from '../lib/errors.ts';

type Handler = (payload: Record<string, unknown>) => Promise<void>;

/**
 * Background jobs in the database, so they survive restarts and are never run
 * twice at the same time, even with several server processes.
 */
export class Jobs {
  private readonly handlers = new Map<string, Handler>();
  private readonly every = new Map<string, number>();
  private timer: NodeJS.Timeout | null = null;
  private working = false;
  private readonly db: Db;
  private readonly log: Log;
  constructor(db: Db, log: Log) {
    this.db = db;
    this.log = log;
  }

  on(kind: string, fn: Handler): void {
    this.handlers.set(kind, fn);
  }
  /** Registers a job that repeats. */
  async repeat(kind: string, everyMs: number, fn: () => Promise<void>): Promise<void> {
    this.on(kind, fn);
    this.every.set(kind, everyMs);
    await this.db.query(`INSERT INTO jobs (kind, unique_key, run_at, max_attempts) VALUES ($1, $1, now() + $2 * interval '1 millisecond', 1000000) ON CONFLICT (unique_key) DO NOTHING`, [kind, everyMs]);
  }
  async add(kind: string, payload: Record<string, unknown>, delayMs = 0): Promise<void> {
    await this.db.query(`INSERT INTO jobs (kind, payload, run_at) VALUES ($1, $2::jsonb, now() + $3 * interval '1 millisecond')`, [kind, JSON.stringify(payload), delayMs]);
  }

  start(pollMs = 1000): void {
    this.timer = setInterval(() => void this.poll(), pollMs);
  }
  async stop(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    while (this.working) await new Promise((r) => setTimeout(r, 20));
  }

  async poll(): Promise<void> {
    if (this.working) return;
    this.working = true;
    try {
      for (;;) {
        const [job] = await this.db.query<{ id: number; kind: string; payload: Record<string, unknown>; attempts: number; max_attempts: number }>(
          `UPDATE jobs SET locked_until = now() + interval '5 minutes', attempts = attempts + 1
           WHERE id = (SELECT id FROM jobs WHERE run_at <= now() AND (locked_until IS NULL OR locked_until < now()) AND kind = ANY($1::text[]) ORDER BY run_at LIMIT 1 FOR UPDATE SKIP LOCKED)
           RETURNING id, kind, payload, attempts, max_attempts`,
          [[...this.handlers.keys()]],
        );
        if (!job) break;
        const again = this.every.get(job.kind);
        try {
          await this.handlers.get(job.kind)!(job.payload);
          if (again) await this.db.query(`UPDATE jobs SET locked_until = NULL, attempts = 0, last_error = NULL, run_at = now() + $2 * interval '1 millisecond' WHERE id = $1`, [job.id, again]);
          else await this.db.query('DELETE FROM jobs WHERE id = $1', [job.id]);
        } catch (e) {
          const text = errorMessage(e);
          this.log.warn({ job: job.kind, attempt: job.attempts, err: text }, 'background job failed');
          if (!again && job.attempts >= job.max_attempts) await this.db.query('DELETE FROM jobs WHERE id = $1', [job.id]);
          else await this.db.query(`UPDATE jobs SET locked_until = NULL, last_error = $2, run_at = now() + $3 * interval '1 millisecond' WHERE id = $1`, [job.id, text, again ?? Math.min(300_000, 1000 * 2 ** job.attempts)]);
        }
      }
    } catch (e) {
      this.log.error({ err: errorMessage(e) }, 'job queue is not reachable');
    } finally {
      this.working = false;
    }
  }
}
