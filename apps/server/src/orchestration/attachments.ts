import { createReadStream, promises as fs, type ReadStream } from 'node:fs';
import path from 'node:path';
import type { Attachment } from '@agentverse/shared';
import type { Store } from '../db/store.ts';
import { AppError, notFound } from '../lib/errors.ts';
import type { GivenFile } from '../providers/types.ts';
import { classify } from './artifacts.ts';

export const MAX_ATTACHMENT = 30 * 1024 * 1024;
const PNG = [0x89, 0x50, 0x4e, 0x47], JPG = [0xff, 0xd8, 0xff], GIF = [0x47, 0x49, 0x46, 0x38];

/** The name a file may have on any computer. */
export function safeName(name: string): string {
  const base = (name.split(/[\\/]/).at(-1) ?? '').normalize('NFC').replace(/[\u0000-\u001f<>:"|?*]/g, '_').replace(/^\.+|[. ]+$/g, '').slice(-120);
  return /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(base) || !base ? `file-${base}` : base;
}

/** Files you give to agents along with a message or a task. Each one lies in a folder of its own, so names never clash. */
export class Attachments {
  private readonly store: Store;
  private readonly dir: string;
  constructor(store: Store, dataDir: string) {
    this.store = store;
    this.dir = path.join(dataDir, 'attachments');
  }

  private fileOf(a: Attachment): string {
    return path.join(this.dir, a.id, a.name);
  }

  async save(name: string, data: Buffer): Promise<Attachment> {
    if (!data.length) throw new AppError(400, 'The file is empty.');
    const safe = safeName(name);
    // What a picture is, its first bytes say best. Pasted ones often have no useful name.
    const starts = (sig: number[]) => sig.every((b, i) => data[i] === b);
    const mime = starts(PNG) ? 'image/png' : starts(JPG) ? 'image/jpeg' : starts(GIF) ? 'image/gif' : data.subarray(0, 4).toString('latin1') === 'RIFF' && data.subarray(8, 12).toString('latin1') === 'WEBP' ? 'image/webp' : classify(safe).mime;
    const a = await this.store.attachments.insert({ name: safe, mime, size: data.length });
    await fs.mkdir(path.dirname(this.fileOf(a)), { recursive: true });
    await fs.writeFile(this.fileOf(a), data);
    return a;
  }

  async find(ids: string[]): Promise<Attachment[]> {
    if (!ids.length) return [];
    const rows = new Map((await this.store.attachments.where('WHERE id = ANY($1::uuid[])', [ids])).map((a) => [a.id, a]));
    return ids.map((id) => {
      const a = rows.get(id);
      if (!a) throw notFound('An attached file');
      return a;
    });
  }
  /** With the place where agents can read them. */
  async files(ids: string[]): Promise<GivenFile[]> {
    return (await this.find(ids)).map((a) => ({ ...a, path: this.fileOf(a) }));
  }

  async open(id: string): Promise<{ file: Attachment; stream: ReadStream }> {
    const [file] = await this.find([id]);
    if (!(await fs.stat(this.fileOf(file!)).catch(() => null))) throw new AppError(410, 'The stored copy of this file is missing.');
    return { file: file!, stream: createReadStream(this.fileOf(file!)) };
  }

  /** Forgets files that nobody has used for a long time. */
  async clean(days: number): Promise<void> {
    const old = await this.store.db.query<{ id: string }>(
      `DELETE FROM attachments a WHERE created_at < now() - $1 * interval '1 day' AND NOT EXISTS (SELECT 1 FROM tasks t WHERE t.status NOT IN ('done','failed','cancelled') AND t.attachments @> jsonb_build_array(jsonb_build_object('id', a.id::text))) RETURNING id`,
      [days],
    );
    await Promise.all(old.map((a) => fs.rm(path.join(this.dir, a.id), { recursive: true, force: true })));
  }
}
