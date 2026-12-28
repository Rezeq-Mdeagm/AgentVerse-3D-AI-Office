import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';
import type { Db } from '../db/db.ts';

/** Provider keys at rest: AES-256-GCM with a key derived from the server secret. */
export class SecretBox {
  private readonly key: Buffer;
  private readonly db: Db;
  constructor(secret: Buffer, db: Db) {
    this.key = Buffer.from(hkdfSync('sha256', secret, 'agentverse', 'provider-secrets', 32));
    this.db = db;
  }

  seal(plain: string, name: string): string {
    const iv = randomBytes(12);
    const c = createCipheriv('aes-256-gcm', this.key, iv);
    c.setAAD(Buffer.from(name));
    const body = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
    return Buffer.concat([iv, c.getAuthTag(), body]).toString('base64');
  }

  open(sealed: string, name: string): string {
    const b = Buffer.from(sealed, 'base64');
    const d = createDecipheriv('aes-256-gcm', this.key, b.subarray(0, 12));
    d.setAAD(Buffer.from(name));
    d.setAuthTag(b.subarray(12, 28));
    return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8');
  }

  async set(name: string, plain: string): Promise<void> {
    const hint = `…${plain.slice(-4)}`;
    await this.db.query(
      `INSERT INTO secrets (name, ciphertext, hint) VALUES ($1, $2, $3)
       ON CONFLICT (name) DO UPDATE SET ciphertext = excluded.ciphertext, hint = excluded.hint, updated_at = now()`,
      [name, this.seal(plain, name), hint],
    );
  }
  async get(name: string): Promise<string | null> {
    const [r] = await this.db.query<{ ciphertext: string }>('SELECT ciphertext FROM secrets WHERE name = $1', [name]);
    if (!r) return null;
    try {
      return this.open(r.ciphertext, name);
    } catch {
      throw new Error(`The stored ${name} cannot be read because the server secret changed. Enter the key again.`);
    }
  }
  /** The last characters only. This is all the browser ever sees. */
  async hint(name: string): Promise<string | null> {
    const [r] = await this.db.query<{ hint: string }>('SELECT hint FROM secrets WHERE name = $1', [name]);
    return r?.hint ?? null;
  }
  async remove(name: string): Promise<void> {
    await this.db.query('DELETE FROM secrets WHERE name = $1', [name]);
  }
}
