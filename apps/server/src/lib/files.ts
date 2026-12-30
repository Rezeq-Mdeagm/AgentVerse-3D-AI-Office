import { createReadStream, promises as fs } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { structuredPatch } from 'diff';
import { AppError } from './errors.ts';

export const isInside = (root: string, p: string): boolean => {
  const rel = path.relative(root, p);
  return rel === '' || (!rel.startsWith('..' + path.sep) && rel !== '..' && !path.isAbsolute(rel));
};

/**
 * Resolves a path an agent asked for and refuses anything outside the workspace,
 * including escapes through symbolic links.
 */
export async function resolveInside(root: string, requested: string): Promise<string> {
  const realRoot = await fs.realpath(root);
  const target = path.resolve(realRoot, requested);
  let probe = target;
  let rest = '';
  for (;;) {
    try {
      const real = path.join(await fs.realpath(probe), rest);
      if (!isInside(realRoot, real)) break;
      return real;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
      const parent = path.dirname(probe);
      if (parent === probe) break;
      rest = path.join(path.basename(probe), rest);
      probe = parent;
    }
  }
  throw new AppError(400, `${requested} is outside the project folder.`);
}

/** Windows does not tell capital letters apart, and takes both kinds of slashes. */
export function pathKey(p: string): string {
  const full = path.resolve(p);
  return process.platform === 'win32' ? full.toLowerCase() : full;
}
export const samePath = (a: string, b: string): boolean => pathKey(a) === pathKey(b);

export const toPosix = (p: string): string => p.split(path.sep).join('/');
export const relativeTo = (root: string, p: string): string => {
  const rel = path.relative(root, path.resolve(root, p));
  return toPosix(rel && isInside(root, path.resolve(root, p)) ? rel : p);
};

export interface FileDiff {
  diff: string;
  added: number;
  removed: number;
}

/** A unified diff without file headers. Very large changes are summarised instead. */
export function diffText(before: string, after: string): FileDiff {
  if (before.length + after.length > 1_500_000) return { diff: '', added: after.split('\n').length, removed: before ? before.split('\n').length : 0 };
  const p = structuredPatch('a', 'b', before, after, '', '', { context: 3, timeout: 1500 });
  if (!p) return { diff: '', added: after.split('\n').length, removed: before ? before.split('\n').length : 0 };
  return patchToDiff(p.hunks);
}

export function patchToDiff(hunks: { oldStart: number; oldLines: number; newStart: number; newLines: number; lines: string[] }[]): FileDiff {
  let added = 0, removed = 0;
  const out: string[] = [];
  for (const h of hunks) {
    out.push(`@@ -${h.oldStart},${h.oldLines} +${h.newStart},${h.newLines} @@`);
    for (const l of h.lines) {
      if (l.startsWith('+')) added++;
      else if (l.startsWith('-')) removed++;
      out.push(l);
    }
  }
  return { diff: out.join('\n'), added, removed };
}

export function sha256File(file: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const h = createHash('sha256');
    createReadStream(file).on('data', (d) => h.update(d)).on('error', reject).on('end', () => resolve(h.digest('hex')));
  });
}

export const SKIP_DIRS = new Set(['node_modules', '.git', '.hg', '.svn', 'dist', 'build', 'out', '.next', '.nuxt', '.cache', '.venv', 'venv', '__pycache__', 'target', 'coverage', '.turbo', '.idea', '.vscode', '.claude']);

/** Lists files below a folder, skipping dependency and build folders. */
export async function walk(root: string, opts: { limit: number; since?: number }): Promise<{ path: string; size: number; mtimeMs: number }[]> {
  const out: { path: string; size: number; mtimeMs: number }[] = [];
  const stack = [root];
  let visited = 0;
  while (stack.length && out.length < opts.limit && visited < 40_000) {
    const dir = stack.pop()!;
    const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const e of entries) {
      visited++;
      const full = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (!SKIP_DIRS.has(e.name)) stack.push(full);
      } else if (e.isFile()) {
        const st = await fs.stat(full).catch(() => null);
        if (!st || (opts.since !== undefined && st.mtimeMs < opts.since)) continue;
        out.push({ path: full, size: st.size, mtimeMs: st.mtimeMs });
        if (out.length >= opts.limit) break;
      }
    }
  }
  return out;
}

/** The files whose name fits what was typed, best first: a name that starts with it, then a part of the path, then its letters in order. */
export function matchPaths(paths: string[], query: string, limit: number): string[] {
  const q = query.toLowerCase();
  const inOrder = (s: string): boolean => {
    let at = 0;
    for (const c of q) if ((at = s.indexOf(c, at) + 1) === 0) return false;
    return true;
  };
  return paths
    .flatMap((p) => {
      const low = p.toLowerCase(), name = low.slice(low.lastIndexOf('/') + 1);
      const rank = !q || name.startsWith(q) ? 0 : low.includes(q) ? 1 : inOrder(low) ? 2 : null;
      return rank === null ? [] : [{ p, rank }];
    })
    .sort((a, b) => a.rank - b.rank || a.p.split('/').length - b.p.split('/').length || a.p.length - b.p.length || a.p.localeCompare(b.p))
    .slice(0, limit)
    .map((x) => x.p);
}

export function looksBinary(b: Buffer): boolean {
  const n = Math.min(b.length, 8000);
  for (let i = 0; i < n; i++) if (b[i] === 0) return true;
  return false;
}
