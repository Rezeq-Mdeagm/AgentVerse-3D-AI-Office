import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';
import type { Role, User } from '@agentverse/shared';
import type { Db, Row } from '../db/db.ts';
import { AppError } from '../lib/errors.ts';

const SCRYPT = { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const SESSION_DAYS = 30;

const derive = (password: string, salt: Buffer): Promise<Buffer> =>
  new Promise((resolve, reject) => scrypt(password.normalize('NFKC'), salt, 32, SCRYPT, (err, key) => (err ? reject(err) : resolve(key))));

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  return `scrypt$${salt.toString('base64')}$${(await derive(password, salt)).toString('base64')}`;
}
export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [, salt, hash] = stored.split('$');
  if (!salt || !hash) return false;
  const want = Buffer.from(hash, 'base64');
  const got = await derive(password, Buffer.from(salt, 'base64'));
  return want.length === got.length && timingSafeEqual(want, got);
}

const digest = (token: string): string => createHash('sha256').update(token).digest('hex');
const toUser = (r: Row): User => ({ id: r.id as string, username: r.username as string, displayName: r.display_name as string, role: r.role as Role });

const RANK: Record<Role, number> = { viewer: 0, manager: 1, owner: 2 };
export const atLeast = (user: User, role: Role): boolean => RANK[user.role] >= RANK[role];

export class Auth {
  /** Printed in the server console. Needed for first-time setup when the server is reachable from other machines. */
  readonly setupCode = randomBytes(5).toString('hex');
  private failures = new Map<string, { count: number; until: number }>();
  private readonly db: Db;
  private readonly now: () => number;
  constructor(db: Db, now: () => number = Date.now) {
    this.db = db;
    this.now = now;
  }

  async needsSetup(): Promise<boolean> {
    return (await this.db.query('SELECT 1 FROM users LIMIT 1')).length === 0;
  }

  async createUser(u: { username: string; password: string; displayName: string; role: Role }, onlyIfFirst = false): Promise<User> {
    const hash = await hashPassword(u.password);
    return this.db.tx(async (t) => {
      if (onlyIfFirst) {
        await t.query('LOCK TABLE users IN EXCLUSIVE MODE');
        if ((await t.query('SELECT 1 FROM users LIMIT 1')).length) throw new AppError(409, 'This office already has an owner. Sign in instead.');
      }
      const rows = await t.query(
        'INSERT INTO users (id, username, display_name, password_hash, role) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (username) DO NOTHING RETURNING *',
        [randomUUID(), u.username, u.displayName, hash, u.role],
      );
      if (!rows[0]) throw new AppError(409, `The username ${u.username} is taken.`);
      return toUser(rows[0]);
    });
  }

  async login(username: string, password: string, ip: string, userAgent: string): Promise<{ user: User; token: string; expires: Date }> {
    const key = `${ip}|${username}`;
    const f = this.failures.get(key);
    if (f && f.until > this.now()) {
      throw new AppError(429, `Too many wrong passwords. Try again in ${Math.ceil((f.until - this.now()) / 1000)} seconds.`);
    }
    const [row] = await this.db.query('SELECT * FROM users WHERE username = $1', [username]);
    // Hash even when the user does not exist, so response time gives nothing away.
    const ok = await verifyPassword(password, (row?.password_hash as string) ?? `scrypt$${Buffer.alloc(16).toString('base64')}$${Buffer.alloc(32).toString('base64')}`);
    if (!row || !ok) {
      const count = (f?.count ?? 0) + 1;
      this.failures.set(key, { count, until: count >= 5 ? this.now() + Math.min(15 * 60_000, 2 ** (count - 5) * 5000) : 0 });
      if (this.failures.size > 5000) this.failures.clear();
      throw new AppError(401, 'The username or password is wrong.');
    }
    this.failures.delete(key);
    return { user: toUser(row), ...(await this.openSession(row.id as string, userAgent)) };
  }

  async openSession(userId: string, userAgent: string): Promise<{ token: string; expires: Date }> {
    const token = randomBytes(32).toString('base64url');
    const expires = new Date(this.now() + SESSION_DAYS * 86_400_000);
    await this.db.query('INSERT INTO auth_sessions (id, user_id, expires_at, user_agent) VALUES ($1,$2,$3,$4)', [digest(token), userId, expires.toISOString(), userAgent.slice(0, 200)]);
    return { token, expires };
  }

  async userFor(token: string | undefined): Promise<User | null> {
    if (!token) return null;
    const [r] = await this.db.query('SELECT u.* FROM auth_sessions s JOIN users u ON u.id = s.user_id WHERE s.id = $1 AND s.expires_at > now()', [digest(token)]);
    return r ? toUser(r) : null;
  }

  async logout(token: string | undefined): Promise<void> {
    if (token) await this.db.query('DELETE FROM auth_sessions WHERE id = $1', [digest(token)]);
  }

  async users(): Promise<User[]> {
    return (await this.db.query('SELECT * FROM users ORDER BY created_at')).map(toUser);
  }

  async changePassword(userId: string, current: string, next: string, keepToken: string | undefined): Promise<void> {
    const [row] = await this.db.query('SELECT * FROM users WHERE id = $1', [userId]);
    if (!row || !(await verifyPassword(current, row.password_hash as string))) throw new AppError(403, 'Your current password is wrong.');
    await this.db.query('UPDATE users SET password_hash = $2 WHERE id = $1', [userId, await hashPassword(next)]);
    await this.db.query('DELETE FROM auth_sessions WHERE user_id = $1 AND id <> $2', [userId, keepToken ? digest(keepToken) : '']);
  }

  async removeUser(id: string): Promise<void> {
    await this.db.tx(async (t) => {
      const [u] = await t.query('SELECT role FROM users WHERE id = $1', [id]);
      if (!u) return;
      if (u.role === 'owner' && (await t.query("SELECT 1 FROM users WHERE role = 'owner' AND id <> $1", [id])).length === 0) throw new AppError(409, 'The last owner cannot be removed.');
      await t.query('DELETE FROM users WHERE id = $1', [id]);
    });
  }
}
