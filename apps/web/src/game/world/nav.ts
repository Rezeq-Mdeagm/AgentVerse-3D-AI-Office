import type { Rect } from '@agentverse/shared';
import type { Solid } from './plan.ts';

const CELL = 0.2;
const RADIUS = 0.27;

export interface Point {
  x: number;
  z: number;
}

/** Finds ways through the office on a fine grid. */
export class NavGrid {
  private readonly x0: number;
  private readonly z0: number;
  private readonly nx: number;
  private readonly nz: number;
  private readonly blocked: Uint8Array;
  private readonly cost: Float32Array;
  private readonly from: Int32Array;
  private readonly mark: Uint32Array;
  private run = 0;

  constructor(foot: Rect, solids: Solid[]) {
    this.x0 = foot.x - 0.4;
    this.z0 = foot.z - 0.4;
    this.nx = Math.ceil((foot.w + 0.8) / CELL);
    this.nz = Math.ceil((foot.d + 0.8) / CELL);
    const n = this.nx * this.nz;
    this.blocked = new Uint8Array(n);
    this.cost = new Float32Array(n);
    this.from = new Int32Array(n);
    this.mark = new Uint32Array(n);
    for (let j = 0; j < this.nz; j++) for (let i = 0; i < this.nx; i++) {
      const x = this.x0 + (i + 0.5) * CELL, z = this.z0 + (j + 0.5) * CELL;
      if (x < foot.x || z < foot.z || x > foot.x + foot.w || z > foot.z + foot.d) this.blocked[j * this.nx + i] = 1;
    }
    for (const s of solids) {
      if (s.h < 0.1) continue;
      const i0 = Math.max(0, Math.floor((s.x0 - RADIUS - this.x0) / CELL)), i1 = Math.min(this.nx - 1, Math.floor((s.x1 + RADIUS - this.x0) / CELL));
      const j0 = Math.max(0, Math.floor((s.z0 - RADIUS - this.z0) / CELL)), j1 = Math.min(this.nz - 1, Math.floor((s.z1 + RADIUS - this.z0) / CELL));
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
        const x = this.x0 + (i + 0.5) * CELL, z = this.z0 + (j + 0.5) * CELL;
        const dx = Math.max(s.x0 - x, 0, x - s.x1), dz = Math.max(s.z0 - z, 0, z - s.z1);
        if (dx * dx + dz * dz < RADIUS * RADIUS) this.blocked[j * this.nx + i] = 1;
      }
    }
  }

  private cell(p: Point): number {
    const i = Math.min(this.nx - 1, Math.max(0, Math.floor((p.x - this.x0) / CELL)));
    const j = Math.min(this.nz - 1, Math.max(0, Math.floor((p.z - this.z0) / CELL)));
    return j * this.nx + i;
  }
  isFree(p: Point): boolean {
    return !this.blocked[this.cell(p)];
  }

  /** The nearest free cell, for starting from a chair or ending beside a machine. */
  private near(p: Point): number {
    const c = this.cell(p);
    if (!this.blocked[c]) return c;
    const ci = c % this.nx, cj = (c - ci) / this.nx;
    let best = -1, bd = Infinity;
    for (let r = 1; r < 14 && best < 0; r++) for (let dj = -r; dj <= r; dj++) for (let di = -r; di <= r; di++) {
      if (Math.max(Math.abs(di), Math.abs(dj)) !== r) continue;
      const i = ci + di, j = cj + dj;
      if (i < 0 || j < 0 || i >= this.nx || j >= this.nz || this.blocked[j * this.nx + i]) continue;
      const d = di * di + dj * dj;
      if (d < bd) {
        bd = d;
        best = j * this.nx + i;
      }
    }
    return best;
  }

  private clear(a: Point, b: Point): boolean {
    const d = Math.hypot(b.x - a.x, b.z - a.z), n = Math.ceil(d / (CELL * 0.45));
    for (let i = 0; i <= n; i++) if (this.blocked[this.cell({ x: a.x + ((b.x - a.x) * i) / n, z: a.z + ((b.z - a.z) * i) / n })]) return false;
    return true;
  }

  /** Returns the corners of a walkable path, or null when there is none. */
  path(a: Point, b: Point): Point[] | null {
    const s = this.near(a), g = this.near(b);
    if (s < 0 || g < 0) return null;
    const { nx, nz, blocked, cost, from, mark } = this;
    const stamp = ++this.run;
    const gi = g % nx, gj = (g - gi) / nx;
    const h = (c: number) => {
      const i = c % nx, dx = Math.abs(i - gi), dz = Math.abs((c - i) / nx - gj);
      return Math.max(dx, dz) + 0.414 * Math.min(dx, dz);
    };
    const heap: [number, number][] = [[h(s), s]];
    const push = (f: number, c: number) => {
      let i = heap.push([f, c]) - 1;
      while (i > 0) {
        const p = (i - 1) >> 1;
        if (heap[p]![0] <= heap[i]![0]) break;
        [heap[p], heap[i]] = [heap[i]!, heap[p]!];
        i = p;
      }
    };
    const pop = (): [number, number] => {
      const top = heap[0]!, last = heap.pop()!;
      if (heap.length) {
        heap[0] = last;
        for (let i = 0; ; ) {
          const l = i * 2 + 1, r = l + 1;
          let m = i;
          if (l < heap.length && heap[l]![0] < heap[m]![0]) m = l;
          if (r < heap.length && heap[r]![0] < heap[m]![0]) m = r;
          if (m === i) break;
          [heap[m], heap[i]] = [heap[i]!, heap[m]!];
          i = m;
        }
      }
      return top;
    };
    cost[s] = 0;
    from[s] = -1;
    mark[s] = stamp;
    let found = false;
    while (heap.length) {
      const [f, c] = pop();
      if (c === g) {
        found = true;
        break;
      }
      const base = cost[c]!;
      if (f - h(c) > base + 0.001) continue;
      const i = c % nx, j = (c - i) / nx;
      for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
        if (!di && !dj) continue;
        const a2 = i + di, b2 = j + dj;
        if (a2 < 0 || b2 < 0 || a2 >= nx || b2 >= nz) continue;
        const k = b2 * nx + a2;
        // No cutting of corners.
        if (blocked[k] || (di && dj && (blocked[j * nx + a2] || blocked[b2 * nx + i]))) continue;
        const v = base + (di && dj ? 1.414 : 1);
        if (mark[k] !== stamp || v < cost[k]!) {
          mark[k] = stamp;
          cost[k] = v;
          from[k] = c;
          push(v + h(k), k);
        }
      }
    }
    if (!found) return null;
    const raw: Point[] = [];
    for (let c = g; c >= 0; c = from[c]!) raw.push({ x: this.x0 + ((c % nx) + 0.5) * CELL, z: this.z0 + (Math.floor(c / nx) + 0.5) * CELL });
    raw.reverse();
    const out: Point[] = [raw[0]!];
    for (let i = 0; i < raw.length - 1; ) {
      let k = raw.length - 1;
      while (k > i + 1 && !this.clear(raw[i]!, raw[k]!)) k--;
      out.push(raw[k]!);
      i = k;
    }
    if (this.isFree(b)) out[out.length - 1] = { x: b.x, z: b.z };
    return out;
  }
}
