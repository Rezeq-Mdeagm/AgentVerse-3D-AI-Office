import { createHash, randomUUID } from 'node:crypto';
import { rmSync } from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import type { Db } from '../db/db.ts';

/* One office has exactly one server that runs its agents. Two of them would start
 * every task twice, so whoever comes second has to notice before touching anything. */

export interface Claim {
  release(): Promise<void>;
}
/** Somebody else holds it. `by` is the address of that server. */
export interface Taken {
  by: string;
}

/**
 * Claims a data folder with an open local socket. The operating system closes it
 * together with the process, even after a crash, so nothing stale can stay behind.
 */
export async function claimFolder(dataDir: string, address: string): Promise<Claim | Taken> {
  const dir = path.resolve(dataDir), name = `agentverse-${createHash('sha256').update(process.platform === 'win32' ? dir.toLowerCase() : dir).digest('hex').slice(0, 16)}`;
  // Unix limits the length of a socket path to about 100 characters.
  const inside = path.join(dir, 'office.sock'), outside = path.join('/tmp', `${name}.sock`);
  const places = process.platform === 'win32' ? [`\\\\.\\pipe\\${name}`] : inside.length < 100 ? [inside, outside] : [outside];
  let failure: unknown;
  for (const at of places) {
    try {
      return await claimSocket(at, address);
    } catch (e) {
      // Some shared folders cannot hold sockets.
      failure = e;
    }
  }
  throw failure;
}

async function claimSocket(at: string, address: string): Promise<Claim | Taken> {
  for (let attempt = 0; ; attempt++) {
    const server = net.createServer((s) => {
      s.on('error', () => undefined);
      s.end(address);
    });
    try {
      await new Promise<void>((resolve, reject) => server.once('error', reject).listen(at, resolve));
      server.unref();
      return { release: () => new Promise((r) => server.close(() => r())) };
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EADDRINUSE' || attempt > 2) throw e;
      const by = await whoHolds(at);
      if (by !== null) return { by };
      // Left over from a crash: nobody answers any more.
      rmSync(at, { force: true });
    }
  }
}
function whoHolds(at: string): Promise<string | null> {
  return new Promise((resolve) => {
    let text = '';
    const s = net.connect(at);
    s.setTimeout(2000, () => (s.destroy(), resolve(text)));
    s.on('data', (d) => (text += String(d)));
    s.on('end', () => resolve(text));
    s.on('error', (e: NodeJS.ErrnoException) => resolve(['ECONNREFUSED', 'ENOENT'].includes(e.code ?? '') ? null : text));
  });
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Claims a shared database with a lease that the holder keeps renewing. It works through
 * connection poolers too, where locks tied to one connection do not. `lost` is called
 * when another server took over, for example after this one was cut off for a while.
 */
export async function claimDatabase(db: Db, address: string, lost: () => void, opts: { wait?: boolean; leaseMs?: number } = {}): Promise<Claim | Taken> {
  const id = randomUUID(), lease = opts.leaseMs ?? 12_000;
  const take = async (): Promise<boolean> =>
    (await db.query(
      `INSERT INTO settings (key, value) VALUES ('server', jsonb_build_object('id', $1::text, 'at', $2::text, 'until', now() + $3 * interval '1 millisecond'))
       ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = now()
       WHERE settings.value->>'id' = $1 OR (settings.value->>'until')::timestamptz < now() RETURNING key`,
      [id, address, lease],
    )).length > 0;
  const holder = async () => (await db.query<{ at: string; until: string }>(`SELECT value->>'at' AS at, value->>'until' AS until FROM settings WHERE key = 'server'`))[0];

  if (!(await take())) {
    let seen = await holder();
    if (opts.wait === false) return { by: seen?.at ?? '' };
    // Is it alive, or did it crash a moment ago? Only a living one renews its lease.
    for (;;) {
      await wait(lease / 24);
      if (await take()) break;
      const now = await holder();
      if (seen && now && now.until !== seen.until) return { by: now.at };
      seen ??= now;
    }
  }
  let busy = false;
  const timer = setInterval(() => {
    if (busy) return;
    busy = true;
    void take()
      .then((mine) => {
        if (mine) return;
        clearInterval(timer);
        lost();
      })
      // The database is away. Nobody else can take over through it either.
      .catch(() => undefined)
      .finally(() => (busy = false));
  }, lease / 3);
  timer.unref();
  return {
    release: async () => {
      clearInterval(timer);
      await db.query(`DELETE FROM settings WHERE key = 'server' AND value->>'id' = $1`, [id]).catch(() => undefined);
    },
  };
}

/** Whether something else already listens there. */
export function portFree(host: string, port: number): Promise<boolean> {
  if (!port) return Promise.resolve(true);
  return new Promise((resolve) => {
    const s = net.createServer();
    s.once('error', () => resolve(false));
    s.listen({ host, port }, () => s.close(() => resolve(true)));
  });
}
