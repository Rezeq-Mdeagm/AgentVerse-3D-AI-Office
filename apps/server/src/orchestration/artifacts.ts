import { createReadStream, promises as fs, type ReadStream } from 'node:fs';
import path from 'node:path';
import { baseName, type Artifact, type ArtifactKind, type ArtifactVersion, type ReviewStatus } from '@agentverse/shared';
import type { Store } from '../db/store.ts';
import type { Live } from '../events/live.ts';
import type { Log } from '../lib/log.ts';
import { KeyedLock } from '../lib/async.ts';
import { AppError, errorMessage, notFound } from '../lib/errors.ts';
import { relativeTo, resolveInside, sha256File, walk } from '../lib/files.ts';

const TYPES: Record<string, [ArtifactKind, string]> = {
  png: ['image', 'image/png'], jpg: ['image', 'image/jpeg'], jpeg: ['image', 'image/jpeg'], gif: ['image', 'image/gif'], webp: ['image', 'image/webp'], svg: ['image', 'image/svg+xml'], avif: ['image', 'image/avif'],
  md: ['document', 'text/markdown'], txt: ['document', 'text/plain'], pdf: ['document', 'application/pdf'], docx: ['document', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
  html: ['web', 'text/html'], htm: ['web', 'text/html'],
  csv: ['data', 'text/csv'], json: ['data', 'application/json'], xlsx: ['data', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'], xml: ['data', 'text/xml'], yaml: ['data', 'text/yaml'], yml: ['data', 'text/yaml'],
  mp3: ['audio', 'audio/mpeg'], wav: ['audio', 'audio/wav'], mp4: ['video', 'video/mp4'], webm: ['video', 'video/webm'],
};
const CODE = new Set('ts tsx js jsx mjs cjs py rb go rs java kt cs cpp cc c h hpp php swift sh bash ps1 sql css scss vue svelte toml ini lua r dart scala ex exs'.split(' '));

export function classify(file: string): { kind: ArtifactKind; mime: string } {
  const ext = path.extname(file).slice(1).toLowerCase();
  const t = TYPES[ext];
  if (t) return { kind: /report/i.test(file) && t[0] === 'document' ? 'report' : t[0], mime: t[1] };
  if (CODE.has(ext) || /^(dockerfile|makefile)$/i.test(baseName(file))) return { kind: 'code', mime: 'text/plain' };
  return { kind: 'file', mime: 'application/octet-stream' };
}

const SNAPSHOT_LIMIT = 25_000_000;
/** Found by looking at the folder after a turn, so only things a person would want to see. */
const FOUND_KINDS = new Set<ArtifactKind>(['image', 'document', 'report', 'web', 'audio', 'video']);

export interface CaptureInput {
  employeeId: string;
  sessionId: string | null;
  taskId: string | null;
  root: string;
  path: string;
  title?: string;
  summary?: string;
  submitted?: boolean;
}

/** Keeps a copy of every version of what employees produce, so results survive later edits. */
export class Artifacts {
  private readonly locks = new KeyedLock();
  private readonly store: Store;
  private readonly bus: Live;
  private readonly dir: string;
  private readonly log: Log;
  private readonly isDemo: (employeeId: string) => boolean;
  constructor(store: Store, bus: Live, dataDir: string, log: Log, isDemo: (employeeId: string) => boolean) {
    this.store = store;
    this.bus = bus;
    this.dir = path.join(dataDir, 'artifacts');
    this.log = log;
    this.isDemo = isDemo;
  }

  private blob(sha: string): string {
    return path.join(this.dir, sha.slice(0, 2), sha);
  }

  capture(a: CaptureInput): Promise<Artifact | null> {
    return this.locks.run(`${a.employeeId}|${a.root}|${a.path}`, async () => {
      const file = await resolveInside(a.root, a.path);
      const st = await fs.stat(file).catch(() => null);
      if (!st?.isFile()) {
        if (a.submitted) throw new AppError(404, `${a.path} does not exist.`);
        return null;
      }
      const root = await fs.realpath(a.root);
      const rel = relativeTo(root, file);
      const { kind, mime } = classify(rel);
      const sha = st.size <= SNAPSHOT_LIMIT ? await sha256File(file) : `large-${st.size}-${Math.round(st.mtimeMs)}`;
      const [old] = await this.store.artifacts.where('WHERE employee_id = $1 AND root = $2 AND path = $3', [a.employeeId, root, rel]);
      const last = old ? (await this.store.db.query<{ sha256: string }>('SELECT sha256 FROM artifact_versions WHERE artifact_id = $1 AND version = $2', [old.id, old.version]))[0]?.sha256 : undefined;
      const same = last === sha;
      if (same && !a.submitted) return old!;
      if (!same && st.size <= SNAPSHOT_LIMIT) {
        await fs.mkdir(path.dirname(this.blob(sha)), { recursive: true });
        await fs.copyFile(file, this.blob(sha));
      }
      const version = old ? old.version + (same ? 0 : 1) : 1;
      const now = new Date().toISOString();
      const common = { sessionId: a.sessionId, taskId: a.taskId ?? old?.taskId ?? null, kind, mime, size: st.size, version, updatedAt: now };
      const art = old
        ? (await this.store.artifacts.update(old.id, {
            ...common,
            ...(a.title ? { title: a.title } : {}),
            ...(a.summary ? { summary: a.summary } : {}),
            submitted: old.submitted || !!a.submitted,
            // A changed file needs a new look, whatever was decided before.
            ...(same ? {} : { reviewStatus: 'unreviewed' as const, reviewNote: null }),
          }))!
        : await this.store.artifacts.insert({ employeeId: a.employeeId, projectId: await this.projectOf(a.taskId, a.employeeId), title: a.title ?? baseName(rel), path: rel, root, summary: a.summary ?? null, submitted: !!a.submitted, ...common });
      if (!same) await this.store.db.query('INSERT INTO artifact_versions (artifact_id, version, sha256, size, task_id) VALUES ($1,$2,$3,$4,$5)', [art.id, version, sha, st.size, a.taskId]);
      this.bus.upsert('artifacts', art);
      void this.bus.record({ type: 'artifact.saved', artifactId: art.id, title: art.title, kind, path: rel, version, submitted: !!a.submitted }, { employeeId: a.employeeId, sessionId: a.sessionId, taskId: art.taskId, demo: this.isDemo(a.employeeId) });
      return art;
    });
  }

  private async projectOf(taskId: string | null, employeeId: string): Promise<string | null> {
    const [r] = await this.store.db.query<{ p: string | null }>('SELECT coalesce((SELECT project_id FROM tasks WHERE id = $1), (SELECT project_id FROM employees WHERE id = $2)) AS p', [taskId, employeeId]);
    return r?.p ?? null;
  }

  /** Picks up images, documents and pages that commands produced, which no write tool reported. */
  async scan(a: Omit<CaptureInput, 'path'>, since: number): Promise<void> {
    const files = await walk(a.root, { limit: 400, since: since - 1000 }).catch(() => []);
    for (const f of files.filter((x) => FOUND_KINDS.has(classify(x.path).kind)).slice(0, 40)) {
      await this.capture({ ...a, path: f.path }).catch((e) => this.log.warn({ err: errorMessage(e) }, 'could not keep a file'));
    }
  }

  async versions(id: string): Promise<ArtifactVersion[]> {
    return (await this.store.db.query('SELECT version, size, created_at, task_id FROM artifact_versions WHERE artifact_id = $1 ORDER BY version DESC', [id])).map((r) => ({ version: Number(r.version), size: Number(r.size), createdAt: r.created_at as string, taskId: r.task_id as string | null }));
  }

  async open(id: string, version?: number): Promise<{ artifact: Artifact; stream: ReadStream; size: number }> {
    const artifact = await this.store.artifacts.get(id);
    if (!artifact) throw notFound('That deliverable');
    const [v] = await this.store.db.query<{ sha256: string; size: number }>('SELECT sha256, size FROM artifact_versions WHERE artifact_id = $1 AND version = $2', [id, version ?? artifact.version]);
    if (!v) throw notFound('That version');
    if (v.sha256.startsWith('large-')) throw new AppError(413, 'This file is too large to preview. Open it in the project folder.', { hint: artifact.path });
    const file = this.blob(v.sha256);
    const st = await fs.stat(file).catch(() => null);
    if (!st) throw new AppError(410, 'The stored copy of this file is missing.');
    return { artifact, stream: createReadStream(file), size: st.size };
  }

  async review(id: string, status: ReviewStatus, note: string | null): Promise<Artifact> {
    const a = await this.store.artifacts.update(id, { reviewStatus: status, reviewNote: note });
    if (!a) throw notFound('That deliverable');
    this.bus.upsert('artifacts', a);
    await this.bus.record({ type: 'artifact.reviewed', artifactId: a.id, title: a.title, status, ...(note ? { note } : {}) }, { employeeId: a.employeeId, sessionId: a.sessionId, taskId: a.taskId, demo: this.isDemo(a.employeeId) });
    return a;
  }

  async find(employeeId: string, ref: string): Promise<Artifact | null> {
    const [a] = await this.store.artifacts.where(
      `WHERE employee_id = $1 AND (path = $2 OR lower(title) = lower($2)) OR id IN (SELECT artifact_id FROM artifact_shares WHERE employee_id = $1) AND (path = $2 OR lower(title) = lower($2)) ORDER BY updated_at DESC LIMIT 1`,
      [employeeId, ref.replace(/^\.\//, '')],
    );
    return a ?? null;
  }

  /** Makes a deliverable available to a colleague. Copies it when they work in another folder. */
  async share(a: Artifact, to: { id: string; name: string; cwd: string }): Promise<string> {
    const [r] = await this.store.db.query<{ root: string }>('SELECT root FROM artifacts WHERE id = $1', [a.id]);
    const theirs = await fs.realpath(to.cwd);
    let where = a.path;
    if (r?.root !== theirs) {
      where = `shared/${baseName(a.path)}`;
      const { stream } = await this.open(a.id);
      const target = await resolveInside(theirs, where);
      await fs.mkdir(path.dirname(target), { recursive: true });
      await fs.writeFile(target, stream);
    }
    await this.store.db.query('INSERT INTO artifact_shares (artifact_id, employee_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [a.id, to.id]);
    void this.bus.record({ type: 'artifact.shared', artifactId: a.id, title: a.title, toEmployeeId: to.id, toName: to.name }, { employeeId: a.employeeId, sessionId: a.sessionId, taskId: a.taskId, demo: this.isDemo(a.employeeId) });
    return where;
  }
}
