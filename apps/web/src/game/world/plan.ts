import {
  DOOR_HEIGHT, DOOR_WIDTH, WALL_HEIGHT, WALL_THICKNESS, deskSlots, doorOf, footprint, hashString, isOpen, roomFrame, seatOf, seededRandom, spawnPoint,
  type Placement, type Rect, type Room,
} from '@agentverse/shared';
import type { Action } from '../character/pose.ts';
import { mix } from '../kit/geo.ts';
import { PROPS, type PropType } from './props.ts';
import { NavGrid } from './nav.ts';

export interface WallPiece {
  kind: 'wall' | 'glass' | 'frame';
  x: number;
  y: number;
  z: number;
  w: number;
  h: number;
  d: number;
  color: string;
  group: number;
}
/** A stretch of wall that sinks as one when it is in the way. */
export interface WallGroup {
  ax: number;
  az: number;
  bx: number;
  bz: number;
}
export interface DoorPlan {
  roomId: string;
  x: number;
  z: number;
  nx: number;
  nz: number;
  group: number;
}
export interface Placed {
  type: PropType;
  x: number;
  y: number;
  z: number;
  yaw: number;
  tint?: string;
  scale?: number;
}
export interface Solid {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
  h: number;
}
/** Somewhere a person can be: a seat, a machine, a place to stand. */
export interface Spot {
  id: string;
  roomId: string | null;
  use: 'sofa' | 'bean' | 'coffee' | 'pingpong' | 'arcade' | 'cooler' | 'meeting' | 'stool' | 'window' | 'ceo';
  at: Placement;
  /** Where to walk to before taking the seat. */
  from: { x: number; z: number };
  seated: boolean;
  /** Height added for low or high seats. */
  lift: number;
  action: Action;
}
export interface Usable {
  id: string;
  label: string;
  key: 'E' | 'F';
  x: number;
  z: number;
  reach: number;
  use: 'coffee' | 'sit' | 'arcade' | 'pingpong' | 'cooler' | 'fridge' | 'whiteboard' | 'ceo-desk' | 'ceo-screens' | 'meeting' | 'elevator' | 'printer' | 'books' | 'connect' | 'scores' | 'cat';
  roomId: string | null;
  spotId?: string;
}
export interface Sign {
  roomId: string;
  text: string;
  color: string;
  x: number;
  y: number;
  z: number;
  yaw: number;
  group: number;
}
export interface DeskPlace {
  key: string;
  roomId: string;
  index: number;
  desk: Placement;
  seat: Placement;
}
/** Who stands at which counter of the front desk. */
export interface CounterUse {
  /** The desk number of the lead. */
  index: number;
  text: string;
  color: string;
  /** Whose crest is on the sign. */
  tool: string | null;
  /** Nobody is here yet: this is where you connect another tool. */
  free?: boolean;
}
export interface Counter extends CounterUse {
  roomId: string;
  /** The middle of the counter. Its front looks along `yaw`. */
  x: number;
  z: number;
  yaw: number;
  stand: Placement;
  /** The lit sign at its near end, which can be read from both ways in. */
  sign: Placement;
}
/** Big screens on the walls of the CEO office, the meeting rooms and the front desk. */
export interface WallScreen {
  kind: 'overview' | 'projects' | 'activity' | 'meeting' | 'lobby';
  roomId: string;
  x: number;
  y: number;
  z: number;
  yaw: number;
  w: number;
  h: number;
  /** Monitors on a desk have their own case already. */
  bare?: boolean;
  /** The wall that it hangs on, if you can be on both sides of it. The screen goes when the wall sinks. */
  group?: number;
}
/** Lettering on a wall: the name of the company and the AIs that work here. */
export interface Mural {
  x: number;
  y: number;
  z: number;
  yaw: number;
  w: number;
  h: number;
  group: number;
}

export interface WorldPlan {
  floorId: string | null;
  foot: Rect;
  rooms: Room[];
  walls: WallPiece[];
  groups: WallGroup[];
  doors: DoorPlan[];
  signs: Sign[];
  props: Placed[];
  solids: Solid[];
  spots: Spot[];
  usables: Usable[];
  desks: DeskPlace[];
  screens: WallScreen[];
  murals: Mural[];
  counters: Counter[];
  meetingTables: { roomId: string; x: number; z: number; yaw: number; w: number; d: number }[];
  spawn: Placement;
  nav: NavGrid;
}

const T = WALL_THICKNESS;
const SILL = 0.86, HEAD = 2.34;
const PAINT = '#f3f0ea', SKIRT = '#fdfcf9', FRAME = '#2a3346';
/** The walls that you see first. */
const NAVY = '#26396b';

interface Edge {
  axis: 'x' | 'z';
  at: number;
  a: number;
  b: number;
  room: Room | null;
  door: boolean;
}

function edgesOf(rooms: Room[], f: Rect): Edge[] {
  const out: Edge[] = [];
  const side = (r: Rect, room: Room | null) => {
    out.push({ axis: 'x', at: r.z, a: r.x, b: r.x + r.w, room, door: room?.doorSide === 'n' });
    out.push({ axis: 'x', at: r.z + r.d, a: r.x, b: r.x + r.w, room, door: room?.doorSide === 's' });
    out.push({ axis: 'z', at: r.x, a: r.z, b: r.z + r.d, room, door: room?.doorSide === 'w' });
    out.push({ axis: 'z', at: r.x + r.w, a: r.z, b: r.z + r.d, room, door: room?.doorSide === 'e' });
  };
  for (const r of rooms) side(r, r);
  side(f, null);
  return out;
}

function buildWalls(rooms: Room[], f: Rect, plan: Pick<WorldPlan, 'walls' | 'groups' | 'doors' | 'signs' | 'solids'>): void {
  const lines = new Map<string, Edge[]>();
  for (const e of edgesOf(rooms, f)) {
    const k = `${e.axis}${e.at.toFixed(2)}`;
    lines.set(k, [...(lines.get(k) ?? []), e]);
  }
  const doors = rooms.map((r) => ({ room: r, ...doorOf(r) }));
  for (const edges of lines.values()) {
    const { axis, at } = edges[0]!;
    const cuts = [...new Set(edges.flatMap((e) => [e.a, e.b]).map((v) => +v.toFixed(3)))].sort((p, q) => p - q);
    // Join neighbouring stretches that look the same.
    const runs: { a: number; b: number; outer: boolean; front: Room | null }[] = [];
    for (let i = 0; i < cuts.length - 1; i++) {
      const a = cuts[i]!, b = cuts[i + 1]!, m = (a + b) / 2;
      const here = edges.filter((e) => e.a < m && e.b > m);
      if (!here.length) continue;
      const outer = here.some((e) => e.room === null);
      const front = here.find((e) => e.door)?.room ?? null;
      const last = runs[runs.length - 1];
      if (last && Math.abs(last.b - a) < 0.01 && last.outer === outer && last.front === front && (outer || front)) last.b = b;
      else runs.push({ a, b, outer, front });
    }
    runs.forEach((run, i) => wallRun(run, axis, at, doors, plan, Math.abs((runs[i - 1]?.b ?? NaN) - run.a) < 0.01, Math.abs((runs[i + 1]?.a ?? NaN) - run.b) < 0.01));
  }
}

function wallRun(run: { a: number; b: number; outer: boolean; front: Room | null }, axis: 'x' | 'z', at: number, doors: (ReturnType<typeof doorOf> & { room: Room })[], plan: Pick<WorldPlan, 'walls' | 'groups' | 'doors' | 'signs' | 'solids'>, before: boolean, after: boolean): void {
  const alongX = axis === 'x';
  const group = plan.groups.push(alongX ? { ax: run.a, az: at, bx: run.b, bz: at } : { ax: at, az: run.a, bx: at, bz: run.b }) - 1;
  const put = (kind: WallPiece['kind'], s0: number, s1: number, y0: number, y1: number, color: string, thick = T) => {
    if (s1 - s0 < 0.005 || y1 - y0 < 0.005) return;
    const c = (s0 + s1) / 2, len = s1 - s0;
    plan.walls.push({ kind, x: alongX ? c : at, y: (y0 + y1) / 2, z: alongX ? at : c, w: alongX ? len : thick, h: y1 - y0, d: alongX ? thick : len, color, group });
  };
  const holes = doors.filter((d) => (d.nz !== 0) === alongX && Math.abs((alongX ? d.z : d.x) - at) < 0.02 && (alongX ? d.x : d.z) > run.a && (alongX ? d.x : d.z) < run.b).sort((p, q) => (alongX ? p.x - q.x : p.z - q.z));
  const solid = (s0: number, s1: number) => {
    if (s1 - s0 > 0.02) plan.solids.push(alongX ? { x0: s0, x1: s1, z0: at - T / 2, z1: at + T / 2, h: WALL_HEIGHT } : { x0: at - T / 2, x1: at + T / 2, z0: s0, z1: s1, h: WALL_HEIGHT });
  };
  // Walls close the corners, but two faces never lie in the same plane: that would flicker.
  const e = T / 2 - (alongX ? 0 : 0.004);
  const stretch = (s0: number, s1: number, first: boolean, last: boolean) => {
    const a = first && !before ? s0 - e : s0, b = last && !after ? s1 + e : s1;
    solid(a, b);
    if (run.outer || run.front) {
      const post = run.outer ? 0.55 : 0.12;
      const low = run.front && !run.outer ? run.front.color : PAINT;
      put('wall', a, b, 0, run.outer ? SILL : 0.95, low);
      put('wall', a, b, run.outer ? HEAD : DOOR_HEIGHT, WALL_HEIGHT, PAINT);
      const y0 = run.outer ? SILL : 0.95, y1 = run.outer ? HEAD : DOOR_HEIGHT;
      const ga = first ? s0 + post : a, gb = last ? s1 - post : b;
      if (gb - ga < 0.5) {
        put('wall', a, b, y0, y1, PAINT);
        return;
      }
      if (first) put('wall', a, ga, y0, y1, PAINT);
      if (last) put('wall', gb, b, y0, y1, PAINT);
      put('glass', ga, gb, y0, y1, '#cfe6f2', 0.03);
      const n = Math.max(1, Math.round((gb - ga) / 1.7));
      for (let i = 0; i <= n; i++) {
        const c = ga + ((gb - ga) * i) / n;
        put('frame', Math.max(ga, c - 0.025), Math.min(gb, c + 0.025), y0, y1, FRAME, 0.07);
      }
      put('frame', ga, gb, y0, y0 + 0.045, FRAME, 0.1);
      put('frame', ga, gb, y1 - 0.045, y1, FRAME, 0.1);
    } else put('wall', a, b, 0, WALL_HEIGHT, PAINT);
    put('wall', a, b, 0, 0.09, SKIRT, T + 0.036);
  };
  let s = run.a;
  holes.forEach((d, i) => {
    const c = alongX ? d.x : d.z;
    stretch(s, c - DOOR_WIDTH / 2, i === 0, false);
    put('wall', c - DOOR_WIDTH / 2, c + DOOR_WIDTH / 2, DOOR_HEIGHT, WALL_HEIGHT, PAINT);
    for (const k of [-1, 1]) put('frame', c + (k * DOOR_WIDTH) / 2 - 0.035, c + (k * DOOR_WIDTH) / 2 + 0.035, 0, DOOR_HEIGHT, FRAME, T + 0.05);
    put('frame', c - DOOR_WIDTH / 2, c + DOOR_WIDTH / 2, DOOR_HEIGHT - 0.06, DOOR_HEIGHT, FRAME, T + 0.05);
    plan.doors.push({ roomId: d.room.id, x: d.x, z: d.z, nx: d.nx, nz: d.nz, group });
    plan.signs.push({ roomId: d.room.id, text: d.room.name, color: d.room.color, x: d.x + d.nx * (T / 2 + 0.012), y: (DOOR_HEIGHT + WALL_HEIGHT) / 2 + 0.01, z: d.z + d.nz * (T / 2 + 0.012), yaw: Math.atan2(d.nx, d.nz), group });
    s = c + DOOR_WIDTH / 2;
  });
  stretch(s, run.b, holes.length === 0, true);
}

/** Lays out one floor. */
export function planWorld(rooms: Room[], floorId: string | null = rooms[0]?.floorId ?? null, desk: CounterUse[] = []): WorldPlan {
  const foot = footprint(rooms);
  const plan: WorldPlan = { floorId, foot, rooms, walls: [], groups: [], doors: [], signs: [], props: [], solids: [], spots: [], usables: [], desks: [], screens: [], murals: [], counters: [], meetingTables: [], spawn: spawnPoint(rooms), nav: null as never };
  const closed = rooms.filter((r) => !isOpen(r));
  buildWalls(closed, foot, plan);
  // One wall of every room wears its colour: the one on the right when you come in, or the one with your screens.
  for (const r of closed) {
    const { U, V, at } = roomFrame(r), u = r.kind === 'ceo' ? 0 : U;
    for (const s of sidesOf(plan, at(u, 0), at(u, V))) paint(plan, s, at(U / 2, V / 2), mix(PAINT, r.color, r.kind === 'ceo' ? 0.92 : 0.86));
  }
  for (const r of rooms) furnish(r, plan, desk);
  furnishHall(rooms, plan);
  piers(plan);
  plan.nav = new NavGrid(foot, plan.solids);
  return plan;
}

/** A stretch of wall along the line from one point to another. */
interface Side {
  group: number;
  alongX: boolean;
  at: number;
  a: number;
  b: number;
  windows: boolean;
}
/** The walls on a line that can be painted: all but those with a door. */
function sidesOf(plan: WorldPlan, p: { x: number; z: number }, q: { x: number; z: number }): Side[] {
  const alongX = Math.abs(p.z - q.z) < 0.01, at = alongX ? p.z : p.x;
  const a = (alongX ? Math.min(p.x, q.x) : Math.min(p.z, q.z)) + T / 2, b = (alongX ? Math.max(p.x, q.x) : Math.max(p.z, q.z)) - T / 2;
  return plan.groups.flatMap((g, group): Side[] => {
    if (Math.abs(g.az - g.bz) < 0.01 !== alongX || Math.abs((alongX ? g.az : g.ax) - at) > 0.02 || plan.doors.some((d) => d.group === group)) return [];
    const s0 = Math.max(a, alongX ? g.ax : g.az), s1 = Math.min(b, alongX ? g.bx : g.bz);
    return s1 - s0 > 0.3 ? [{ group, alongX, at, a: s0, b: s1, windows: plan.walls.some((w) => w.group === group && w.kind === 'glass') }] : [];
  });
}
/** A coat of paint on the side that faces `from`. Where there are windows, only below them. */
function paint(plan: WorldPlan, s: Side, from: { x: number; z: number }, color: string): void {
  const side = Math.sign((s.alongX ? from.z : from.x) - s.at), off = s.at + side * (T / 2 + 0.003), c = (s.a + s.b) / 2, h = s.windows ? SILL : WALL_HEIGHT;
  plan.walls.push({ kind: 'wall', x: s.alongX ? c : off, y: h / 2, z: s.alongX ? off : c, w: s.alongX ? s.b - s.a : 0.006, h, d: s.alongX ? 0.006 : s.b - s.a, color, group: s.group });
}

/** How much wall each of these needs behind it, so nothing hangs on a window. */
const NEEDS_WALL: Partial<Record<PropType, number>> = { bookshelf: 1.8, trophyShelf: 1.7, pictureA: 1.05, pictureB: 1.05, pictureC: 1.05, whiteboard: 2.1, kanban: 1.9, fridge: 1.0, arcade: 0.95 };

/** Closes the window band behind things that hang on an outer wall. */
function piers(plan: WorldPlan): void {
  const f = plan.foot;
  plan.groups.forEach((g, group) => {
    const alongX = g.az === g.bz, at = alongX ? g.az : g.ax, a = alongX ? g.ax : g.az, b = alongX ? g.bx : g.bz;
    if (!(alongX ? [f.z, f.z + f.d] : [f.x, f.x + f.w]).some((v) => Math.abs(v - at) < 0.02)) return;
    const spans: [number, number][] = [];
    for (const p of plan.props) {
      const w = (NEEDS_WALL[p.type] ?? 0) * (p.scale ?? 1), c = alongX ? p.x : p.z;
      const across = alongX ? Math.abs(Math.sin(p.yaw)) < 0.1 : Math.abs(Math.cos(p.yaw)) < 0.1;
      if (w && across && Math.abs((alongX ? p.z : p.x) - at) < 0.65 && c > a && c < b) spans.push([Math.max(a + 0.1, c - w / 2), Math.min(b - 0.1, c + w / 2)]);
    }
    spans.sort((p, q) => p[0] - q[0]);
    for (let i = 0; i < spans.length; i++) {
      let [s0, s1] = spans[i]!;
      // A sliver of glass between two of them would look like a mistake.
      while (spans[i + 1] && spans[i + 1]![0] - s1 < 0.45) s1 = Math.max(s1, spans[++i]![1]);
      const put = (kind: WallPiece['kind'], from: number, to: number, thick: number, color: string) => plan.walls.push({ kind, x: alongX ? (from + to) / 2 : at, y: (SILL + HEAD) / 2, z: alongX ? at : (from + to) / 2, w: alongX ? to - from : thick, h: HEAD - SILL, d: alongX ? thick : to - from, color, group });
      put('wall', s0, s1, T, PAINT);
      put('frame', s0 - 0.03, s0, 0.07, FRAME);
      put('frame', s1, s1 + 0.03, 0.07, FRAME);
    }
  });
}

/* ---------- furniture ---------- */

function place(plan: WorldPlan, type: PropType, x: number, z: number, yaw: number, o: { y?: number; tint?: string; scale?: number } = {}): void {
  plan.props.push({ type, x, z, yaw, y: o.y ?? 0, ...(o.tint ? { tint: o.tint } : {}), ...(o.scale ? { scale: o.scale } : {}) });
  const solid = (PROPS[type] as { solid?: [number, number, number] }).solid;
  if (solid && !o.y) plan.solids.push(boxAt(x, z, yaw, solid[0], solid[1], solid[2]));
}
function boxAt(x: number, z: number, yaw: number, w: number, d: number, h: number): Solid {
  const c = Math.abs(Math.cos(yaw)), s = Math.abs(Math.sin(yaw));
  const hw = (w * c + d * s) / 2, hd = (w * s + d * c) / 2;
  return { x0: x - hw, x1: x + hw, z0: z - hd, z1: z + hd, h };
}

/** Placing things in the frame of a room, however the room is turned. */
function tools(r: Room, plan: WorldPlan) {
  const { U, V, yawIn, at } = roomFrame(r);
  const toFar = yawIn, toDoor = yawIn + Math.PI, toRight = yawIn - Math.PI / 2, toLeft = yawIn + Math.PI / 2;
  const doorU = (() => {
    const d = doorOf(r), a = at(0, 0), b = at(1, 0);
    return (d.x - a.x) * (b.x - a.x) + (d.z - a.z) * (b.z - a.z);
  })();
  const put = (t: PropType, u: number, v: number, yaw: number, o: { y?: number; tint?: string; scale?: number } = {}) => {
    const p = at(u, v);
    place(plan, t, p.x, p.z, yaw, o);
  };
  const spot = (use: Spot['use'], u: number, v: number, yaw: number, o: Partial<Spot> & { fromU?: number; fromV?: number } = {}): Spot => {
    const p = at(u, v), q = at(o.fromU ?? u, o.fromV ?? v);
    const s: Spot = { id: `${r.id}:${plan.spots.length}`, roomId: r.id, use, at: { ...p, yaw }, from: q, seated: o.seated ?? false, lift: o.lift ?? 0, action: o.action ?? 'idle' };
    plan.spots.push(s);
    return s;
  };
  const usable = (use: Usable['use'], label: string, u: number, v: number, reach = 1.5, spotId?: string) => {
    const p = at(u, v);
    plan.usables.push({ id: `${r.id}:${use}:${plan.usables.length}`, label, key: use === 'ceo-screens' ? 'F' : 'E', x: p.x, z: p.z, reach, use, roomId: r.id, ...(spotId ? { spotId } : {}) });
  };
  return { U, V, at, toFar, toDoor, toRight, toLeft, doorU, put, spot, usable };
}

function furnish(r: Room, plan: WorldPlan, desk: CounterUse[]): void {
  const t = tools(r, plan), { U, V, at, toFar, toDoor, toRight, toLeft, doorU, put, spot, usable } = t;
  const rnd = seededRandom(hashString(r.id + r.kind));
  const clearOfDoor = (u: number, w: number) => Math.abs(u - doorU) > w / 2 + DOOR_WIDTH / 2 + 0.25;
  const tint = r.color;

  switch (r.kind) {
    case 'lobby':
      return furnishLobby(r, plan, t, desk);
    case 'team':
    case 'project':
    case 'private': {
      const slots = deskSlots(r);
      slots.forEach((d, i) => {
        plan.desks.push({ key: `${r.id}:${i}`, roomId: r.id, index: i, desk: d, seat: seatOf(d) });
        plan.solids.push(boxAt(d.x, d.z, d.yaw, 1.92, 0.85, 0.75));
      });
      // Boards go where no desk hides them.
      const usedRows = slots.length ? Math.max(...slots.map((d) => { const a = at(0, 0), b = at(0, 1); return V - ((d.x - a.x) * (b.x - a.x) + (d.z - a.z) * (b.z - a.z)); })) + 1.4 : 0;
      const free = V - usedRows;
      if (free > 1.2) {
        put(r.kind === 'project' ? 'kanban' : 'whiteboard', 0.1, V - usedRows - free / 2 + 0.2, toRight);
        usable('whiteboard', 'Look at the board', 0.7, V - usedRows - free / 2 + 0.2, 1.3);
        if (free > 2.4 && U > 7) {
          put('sofa2', U - 0.62, V - usedRows - free / 2, toLeft, { tint });
          const a = spot('sofa', U - 0.66, V - usedRows - free / 2 + 0.36, toLeft, { seated: true, action: 'relax', fromU: U - 1.4 });
          spot('sofa', U - 0.66, V - usedRows - free / 2 - 0.36, toLeft, { seated: true, action: 'sit', fromU: U - 1.4 });
          usable('sit', 'Sit down', U - 0.9, V - usedRows - free / 2, 1.2, a.id);
          put('coffeeTable', U - 1.85, V - usedRows - free / 2, 0);
        }
      }
      if (clearOfDoor(0.5, 0.5)) put('plantTall', 0.5, 0.5, rnd() * 6);
      if (clearOfDoor(U - 0.5, 0.5)) put(U > 7 ? 'printer' : 'plantSnake', U - 0.5, 0.5, U > 7 ? toFar : 0);
      if (clearOfDoor(U - 1.25, 0.3) && U > 6) put('bin', U - 1.15, 0.35, 0);
      put((['pictureA', 'pictureB', 'pictureC'] as const)[Math.floor(rnd() * 3)]!, U - 0.1, Math.max(1.1, V * 0.72), toLeft);
      return;
    }
    case 'meeting': {
      const long = Math.min(4.6, Math.max(2.2, V - 4)), wide = 1.35;
      const cu = U / 2, cv = V / 2 + 0.15;
      const c = at(cu, cv);
      plan.meetingTables.push({ roomId: r.id, ...c, yaw: toRight + Math.PI / 2, w: long, d: wide });
      plan.solids.push(boxAt(c.x, c.z, toFar + Math.PI / 2, long, wide, 0.76));
      const seats = Math.max(2, Math.floor(long / 0.85));
      const order: Spot[] = [];
      for (let i = 0; i < seats; i++) {
        const v = cv + (i - (seats - 1) / 2) * (long / seats);
        for (const k of [-1, 1] as const) {
          const u = cu + k * (wide / 2 + 0.32), yaw = k < 0 ? toRight : toLeft;
          put('meetingChair', u, v, yaw, { tint });
          order.push(spot('meeting', u, v, yaw, { seated: true, action: 'listen', fromU: cu + k * (wide / 2 + 0.95) }));
        }
      }
      put('meetingChair', cu, cv - long / 2 - 0.45, toFar, { tint });
      put('rug', cu, cv, toFar + Math.PI / 2, { tint: '#93a4b8', scale: Math.min(1.75, long / 2.35) });
      const tv = at(cu, V - T / 2 - 0.03);
      plan.screens.push({ kind: 'meeting', roomId: r.id, x: tv.x, y: 1.6, z: tv.z, yaw: toDoor, w: 2.6, h: 1.46 });
      put('whiteboard', 0.1, cv, toRight);
      usable('meeting', 'Start a meeting', cu, cv - long / 2 - 0.3, 1.8);
      if (clearOfDoor(0.5, 0.5)) put('plantTall', 0.5, 0.5, 1);
      if (clearOfDoor(U - 0.5, 0.5)) put('plantSnake', U - 0.5, 0.5, 2);
      put('pictureB', U - 0.1, cv, toLeft);
      return;
    }
    case 'ceo': {
      const cu = U / 2, dv = V - 2.5;
      put('ceoDesk', cu, dv, toFar + 0);
      const seat = at(cu, dv + 0.86);
      // The CEO sits between the desk and the far wall, facing the door.
      plan.props.pop();
      plan.solids.pop();
      const d = at(cu, dv);
      place(plan, 'ceoDesk', d.x, d.z, toDoor);
      place(plan, 'ceoChair', seat.x, seat.z, toDoor);
      // The three monitors on the desk face the chair. Seen from there, the first one is on the left.
      (['projects', 'overview', 'activity'] as const).forEach((kind, i) => {
        const k = 1 - i, turn = toDoor + k * 0.32, lx = k * 0.79 - Math.sin(k * 0.32) * 0.0135, lz = 0.24 - Math.abs(k) * 0.12 - Math.cos(k * 0.32) * 0.0135;
        plan.screens.push({ kind, roomId: r.id, bare: true, x: d.x + Math.cos(toDoor) * lx + Math.sin(toDoor) * lz, y: 1.1, z: d.z - Math.sin(toDoor) * lx + Math.cos(toDoor) * lz, yaw: turn + Math.PI, w: 0.76, h: 0.43 });
      });
      const s: Spot = { id: `${r.id}:ceo`, roomId: r.id, use: 'ceo', at: { ...seat, yaw: toDoor }, from: at(cu + 1.9, dv + 0.86), seated: true, lift: 0.02, action: 'type' };
      plan.spots.push(s);
      usable('ceo-desk', 'Sit at your desk', cu, dv + 1.0, 1.7, s.id);
      put('rug', cu, dv - 1.6, toFar + Math.PI / 2 - Math.PI / 2, { tint: '#8a3f3a', scale: Math.min(1.5, U / 6.4) });
      const screenV = V / 2 - 0.1, gap = Math.min(2.35, (V - 1.6) / 3);
      (['overview', 'projects', 'activity'] as const).forEach((kind, i) => {
        const p = at(T / 2 + 0.03, screenV + (1 - i) * gap);
        plan.screens.push({ kind, roomId: r.id, x: p.x, y: 1.62, z: p.z, yaw: toRight, w: gap - 0.18, h: (gap - 0.18) * 0.6 });
      });
      usable('ceo-screens', 'Open the dashboard', 1.1, screenV, 1.9);
      put('bookshelf', cu - 2.6, V - 0.26, toDoor);
      put('trophyShelf', cu + 2.5, V - 0.1, toDoor);
      put('pictureA', cu, V - 0.1, toDoor, { scale: 1.05 });
      usable('books', 'Browse the shelf', cu - 2.6, V - 0.7, 1.1);
      if (U > 7.5) {
        put('armchair', cu - 1.05, dv - 1.75, toFar + 0.32, { tint: '#6b4a34' });
        put('armchair', cu + 1.05, dv - 1.75, toFar - 0.32, { tint: '#6b4a34' });
      }
      put('sofa3', U - 0.62, V * 0.36, toLeft, { tint: '#3a4a63' });
      const so = spot('sofa', U - 0.66, V * 0.36, toLeft, { seated: true, action: 'relax', fromU: U - 1.45 });
      usable('sit', 'Sit down', U - 0.95, V * 0.36, 1.2, so.id);
      if (clearOfDoor(0.55, 0.5)) put('plantTall', 0.55, 0.55, 0.7);
      put('plantTall', U - 0.55, V - 0.55, 2.2);
      put('floorLamp', U - 0.45, V * 0.36 + 1.55, 0);
      return;
    }
    case 'kitchen': {
      put('kitchenRun', Math.min(U / 2, 2.3), V - 0.42, toDoor);
      const cm = Math.min(U / 2, 2.3);
      put('coffeeMachine', cm - 0.95 * (Math.cos(toDoor - toDoor)), V - 0.46, toDoor, { y: 0.93 });
      const c = spot('coffee', cm - 0.95, V - 1.25, toFar, { action: 'coffee' });
      usable('coffee', 'Make a coffee', cm - 0.95, V - 0.9, 1.4, c.id);
      put('fridge', cm + 2.32, V - 0.44, toDoor);
      usable('fridge', 'Open the fridge', cm + 2.32, V - 1.0, 1.1);
      const tu = U * 0.5, tv = V * 0.4;
      put('roundTable', tu, tv, 0);
      for (let i = 0; i < 4; i++) {
        const a = (i / 4) * Math.PI * 2 + 0.6, p = at(tu, tv);
        const x = p.x + Math.sin(a) * 0.86, z = p.z + Math.cos(a) * 0.86;
        place(plan, 'stool', x, z, 0, { tint });
        plan.spots.push({ id: `${r.id}:st${i}`, roomId: r.id, use: 'stool', at: { x, z, yaw: a + Math.PI }, from: { x: p.x + Math.sin(a) * 1.4, z: p.z + Math.cos(a) * 1.4 }, seated: true, lift: 0.2, action: 'drink' });
      }
      put('waterCooler', 0.35, V * 0.5, toRight);
      const w = spot('cooler', 1.0, V * 0.5, toLeft, { action: 'drink' });
      usable('cooler', 'Get some water', 0.7, V * 0.5, 1.1, w.id);
      if (clearOfDoor(U - 0.5, 0.5)) put('plantTall', U - 0.5, 0.5, 1.6);
      if (clearOfDoor(0.45, 0.4)) put('bin', 0.45, 0.45, 0);
      put('pictureC', U - 0.1, V * 0.45, toLeft);
      return;
    }
    case 'recreation': {
      const pu = U * 0.36, pv = V * 0.6;
      put('pingPong', pu, pv, toRight - Math.PI / 2);
      spot('pingpong', pu - 1.65, pv, toRight, { action: 'pingpong' });
      spot('pingpong', pu + 1.65, pv, toLeft, { action: 'pingpong' });
      usable('pingpong', 'Hit a ball', pu, pv - 0.9, 1.5);
      const wall = V - 0.5;
      put('arcade', U - 0.8, wall, toDoor);
      put('arcade', U - 1.75, wall, toDoor);
      const a1 = spot('arcade', U - 0.8, wall - 0.75, toFar, { action: 'type' });
      spot('arcade', U - 1.75, wall - 0.75, toFar, { action: 'type' });
      usable('arcade', 'Play a round', U - 1.25, wall - 0.6, 1.3, a1.id);
      const sv = V * 0.36;
      put('tvStand', U - 0.35, sv, toLeft);
      put('sofa3', U - 3.0, sv, toRight, { tint });
      const s1 = spot('sofa', U - 2.96, sv - 0.72, toRight, { seated: true, action: 'relax', fromU: U - 2.2 });
      spot('sofa', U - 2.96, sv, toRight, { seated: true, action: 'sit', fromU: U - 2.2 });
      spot('sofa', U - 2.96, sv + 0.72, toRight, { seated: true, action: 'relax', fromU: U - 2.2 });
      usable('sit', 'Sit down', U - 2.75, sv, 1.2, s1.id);
      put('rug', U - 1.75, sv, toRight, { tint: '#d9a13b', scale: 0.9 });
      put('beanBag', U - 1.5, sv + 1.05, toRight + 0.5, { tint: '#3f8f6b' });
      spot('bean', U - 1.5, sv + 1.05, toRight + 0.5, { seated: true, lift: -0.2, action: 'relax', fromU: U - 2.0 });
      put('beanBag', 0.75, 1.5, toFar, { tint: '#2f5fc4' });
      if (clearOfDoor(0.5, 0.4)) put('plantSnake', 0.45, 0.45, 0);
      put('plantTall', 0.5, V - 0.5, 0.4);
      put('pictureB', 0.1, V * 0.6, toRight);
      return;
    }
    case 'lounge': {
      const cu = U / 2, cv = V * 0.6;
      put('sofa3', cu, V - 0.65, toDoor, { tint });
      put('rug', cu, cv, toRight + Math.PI / 2, { tint: '#93a4b8' });
      put('coffeeTable', cu, V - 1.9, 0);
      put('armchair', cu - 1.9, V - 1.9, toRight, { tint });
      put('armchair', cu + 1.9, V - 1.9, toLeft, { tint });
      const s = spot('sofa', cu, V - 0.7, toDoor, { seated: true, action: 'relax', fromV: V - 1.35 });
      spot('sofa', cu - 0.72, V - 0.7, toDoor, { seated: true, action: 'sit', fromV: V - 1.35 });
      usable('sit', 'Sit down', cu, V - 1.0, 1.2, s.id);
      put('floorLamp', 0.45, V - 0.45, 0);
      put('plantTall', U - 0.5, V - 0.5, 1);
      put('bookshelf', 0.26, V * 0.35, toRight);
      return;
    }
  }
}

/** How many tools can have a lead at the front desk, and how far apart they stand. */
export const COUNTERS = 18;
const COUNTER_PITCH = 2.75;
/** Counters in one column, counting both sides. Further ones go into a second and a third column, further out. */
const PER_COLUMN = 6;

/** The front desk: counters on both sides of the way in, and places to sit in the corners behind them. */
function furnishLobby(r: Room, plan: WorldPlan, t: ReturnType<typeof tools>, desk: CounterUse[]): void {
  const { U, V, at, put, spot, usable, toRight, toLeft, toFar, toDoor } = t;
  const cu = U / 2, first = V - 4.7;
  for (const c of desk) {
    const column = Math.floor(c.index / PER_COLUMN), row = Math.floor((c.index % PER_COLUMN) / 2);
    const side = c.index % 2 ? -1 : 1, v = first - row * COUNTER_PITCH, u = cu + side * (2.85 + column * 2.35), yaw = side > 0 ? toLeft : toRight;
    if (v < 1 || c.index >= COUNTERS || u < 1.2 || u > U - 1.2) continue;
    plan.counters.push({ ...c, roomId: r.id, ...at(u, v), yaw, stand: { ...at(u + side * 0.52, v), yaw }, sign: { ...at(u + side * 0.06, v + 0.8), yaw: toFar } });
    put('helpdesk', u, v, yaw, { tint: c.color });
    if (c.free) usable('connect', c.text, u - side * 0.35, v, 1.5);
  }
  put('rug', cu, V - 5.4, toFar + Math.PI / 2, { tint: '#8fa6c6', scale: 1.15 });
  // The corners are for sitting down, unless there are so many tools that their counters stand there too.
  const crowded = desk.some((c) => c.index >= PER_COLUMN * 2);
  for (const side of crowded ? [] : ([1, -1] as const)) {
    const u = cu + side * 7.6, inner = side > 0 ? toLeft : toRight, along = V * 0.42;
    if (u < 1.6 || u > U - 1.6) continue;
    put('rug', u, along, toFar, { tint: side > 0 ? '#c98f6a' : '#7fae9a' });
    put('sofa3', u + side * 1.35, along, inner, { tint: side > 0 ? '#4b6ea8' : '#3f8f6b' });
    const s = spot('sofa', u + side * 1.3, along + 0.72, inner, { seated: true, action: 'relax', fromU: u + side * 0.55 });
    spot('sofa', u + side * 1.3, along - 0.72, inner, { seated: true, action: 'sit', fromU: u + side * 0.55 });
    usable('sit', 'Sit down', u + side * 1.0, along, 1.3, s.id);
    put('coffeeTable', u - side * 0.25, along, 0);
    put('armchair', u - side * 0.2, along + 1.95, toFar + Math.PI, { tint: '#e2a33b' });
    put('floorLamp', u + side * 1.5, along - 1.75, 0);
    put('bookshelf', u + side * 0.4, V - 0.28, toDoor);
    usable('books', 'Browse the shelf', u + side * 0.4, V - 0.8, 1.1);
    put('plantTall', u - side * 1.2, V - 0.6, 1.2 * side);
  }
  for (const side of [1, -1] as const) {
    put('plantTall', cu + side * 1.75, V - 0.55, side);
    put('plantSnake', cu + side * 4.9, V - 0.5, side);
  }
  // The walls next to the way into the hall are the first thing you see: one says where you are, the other one what is going on.
  const walls = sidesOf(plan, at(0, 0), at(U, 0)).filter((s) => !s.windows && s.b - s.a > 3.4), inside = at(cu, V / 2);
  walls.forEach((s, i) => {
    paint(plan, s, inside, NAVY);
    const c = (s.a + s.b) / 2, off = s.at + Math.sign((s.alongX ? inside.z : inside.x) - s.at) * (T / 2 + 0.03), pos = s.alongX ? { x: c, z: off } : { x: off, z: c };
    // With only one such wall, what is going on matters more.
    if (i === 0 && walls.length > 1) plan.murals.push({ ...pos, y: 1.66, yaw: toFar, w: Math.min(8, s.b - s.a - 0.5), h: 2.1, group: s.group });
    else if (i < 2) {
      const wide = Math.min(4.3, s.b - s.a - 0.8);
      plan.screens.push({ kind: 'lobby', roomId: r.id, ...pos, y: 1.72, yaw: toFar, w: wide, h: wide * 0.46, group: s.group });
      plan.usables.push({ id: `${r.id}:scores`, label: 'Look at the scoreboard', key: 'E', x: pos.x + Math.sin(toFar) * 0.7, z: pos.z + Math.cos(toFar) * 0.7, reach: 1.6, use: 'scores', roomId: r.id });
    }
  });
  put('waterCooler', cu + 2.6, V - 0.28, toDoor);
  const w = spot('cooler', cu + 2.6, V - 1.0, toFar, { action: 'drink' });
  usable('cooler', 'Get some water', cu + 2.6, V - 0.7, 1.1, w.id);
}

/** The shared space gets seating, plants and an elevator, wherever there is room for them. */
function furnishHall(rooms: Room[], plan: WorldPlan): void {
  const { foot, spawn } = plan;
  const walled = rooms.filter((r) => !isOpen(r));
  const inHall = (x: number, z: number, m: number) => x - m > foot.x && x + m < foot.x + foot.w && z - m > foot.z && z + m < foot.z + foot.d && !rooms.some((r) => x + m > r.x && x - m < r.x + r.w && z + m > r.z && z - m < r.z + r.d);
  const nearDoor = (x: number, z: number, m: number) => plan.doors.some((d) => Math.abs(d.x + d.nx - x) < m && Math.abs(d.z + d.nz - z) < m);
  const W = foot.x + T / 2;
  if (Math.abs(spawn.x - foot.x) < 4) {
    place(plan, 'elevator', W + 0.03, spawn.z, Math.PI / 2);
    plan.usables.push({ id: 'elevator', label: 'Take the elevator', key: 'E', x: W + 0.6, z: spawn.z, reach: 1.1, use: 'elevator', roomId: null });
  }
  // Seating islands along the middle of the hall, plants along the walls.
  const midZ = spawn.z;
  let next = foot.x + 7.5, n = 0;
  for (let x = foot.x + 5; x < foot.x + foot.w - 2.6; x += 0.5) {
    if (x < next) continue;
    if (!inHall(x, midZ, 1.7) || nearDoor(x, midZ, 1.0)) continue;
    if (n % 3 === 0) {
      place(plan, 'rug', x, midZ, 0, { tint: '#7f9bbd' });
      place(plan, 'sofa2', x - 1.25, midZ, Math.PI / 2, { tint: '#4b6ea8' });
      place(plan, 'sofa2', x + 1.25, midZ, -Math.PI / 2, { tint: '#4b6ea8' });
      place(plan, 'coffeeTable', x, midZ, 0);
      const s: Spot = { id: `hall:${n}a`, roomId: null, use: 'sofa', at: { x: x - 1.2, z: midZ + 0.36, yaw: Math.PI / 2 }, from: { x: x - 1.2, z: midZ + 1.35 }, seated: true, lift: 0, action: 'relax' };
      plan.spots.push(s, { ...s, id: `hall:${n}b`, at: { x: x + 1.2, z: midZ - 0.36, yaw: -Math.PI / 2 }, from: { x: x + 1.2, z: midZ - 1.35 }, action: 'sit' });
      plan.usables.push({ id: `hall:sit${n}`, label: 'Sit down', key: 'E', x: x - 1.05, z: midZ, reach: 1.1, use: 'sit', roomId: null, spotId: s.id });
    } else if (n % 3 === 1) {
      place(plan, 'plantTall', x - 0.6, midZ, 0.6);
      place(plan, 'plantSnake', x + 0.1, midZ + 0.2, 0);
      place(plan, 'plantTall', x + 0.7, midZ - 0.1, 2, { scale: 0.85 });
    } else {
      place(plan, 'roundTable', x, midZ, 0);
      for (const k of [1, -1]) {
        place(plan, 'stool', x + k * 0.85, midZ, 0, { tint: '#e2a33b' });
        plan.spots.push({ id: `hall:${n}${k}`, roomId: null, use: 'stool', at: { x: x + k * 0.85, z: midZ, yaw: k > 0 ? -Math.PI / 2 : Math.PI / 2 }, from: { x: x + k * 1.45, z: midZ }, seated: true, lift: 0.2, action: 'drink' });
      }
    }
    n++;
    next = x + 5.6;
  }
  // Along the hall: a plant where two rooms meet, and a bench under a window, always clear of the doors.
  const sides = walled.filter((r) => r.doorSide === 's' || r.doorSide === 'n');
  for (const r of sides) {
    const out = r.doorSide === 's' ? 1 : -1, wallZ = r.doorSide === 's' ? r.z + r.d : r.z;
    const free = (x: number, w: number) => plan.doors.every((d) => Math.abs(d.x - x) > w / 2 + DOOR_WIDTH / 2 + 0.35 || Math.abs(d.z - wallZ) > 1.5) && inHall(x, wallZ + out * 0.6, 0.45);
    if (Math.abs(midZ - wallZ) < 1.9) continue;
    const seam = r.x + r.w;
    if (seam < foot.x + foot.w - 1 && free(seam, 0.6)) place(plan, hashString(r.id) % 2 ? 'plantTall' : 'plantSnake', seam, wallZ + out * 0.42, seam, { scale: 0.9 });
    const door = plan.doors.find((d) => d.roomId === r.id)!;
    const gaps = [[r.x + 0.5, door.x - DOOR_WIDTH / 2 - 0.4], [door.x + DOOR_WIDTH / 2 + 0.4, r.x + r.w - 0.5]] as const;
    const [a, b] = gaps[0][1] - gaps[0][0] > gaps[1][1] - gaps[1][0] ? gaps[0] : gaps[1];
    if (b - a > 2.6 && r.kind !== 'ceo' && hashString(r.id + r.kind) % 3 !== 0) {
      const x = (a + b) / 2;
      if (inHall(x, wallZ + out * 0.55, 0.4)) {
        place(plan, 'bench', x, wallZ + out * 0.42, out > 0 ? 0 : Math.PI, { tint: r.color });
        const s: Spot = { id: `bench:${r.id}`, roomId: null, use: 'sofa', at: { x: x - 0.4, z: wallZ + out * 0.44, yaw: out > 0 ? 0 : Math.PI }, from: { x: x - 0.4, z: wallZ + out * 1.15 }, seated: true, lift: 0, action: 'sit' };
        plan.spots.push(s);
        plan.usables.push({ id: `bench:${r.id}`, label: 'Sit down', key: 'E', x: x - 0.4, z: wallZ + out * 0.7, reach: 1, use: 'sit', roomId: null, spotId: s.id });
      }
    }
  }
  const E = foot.x + foot.w;
  for (let z = foot.z + 1; z < foot.z + foot.d - 1; z += 1.4) if (inHall(E - 0.6, z, 0.4) && !nearDoor(E - 0.6, z, 0.9)) {
    place(plan, z % 2.8 < 1.4 ? 'plantTall' : 'plantSnake', E - 0.55, z, z);
    plan.spots.push({ id: `win:${z.toFixed(1)}`, roomId: null, use: 'window', at: { x: E - 1.25, z: z + 0.6, yaw: Math.PI / 2 }, from: { x: E - 1.3, z: z + 0.6 }, seated: false, lift: 0, action: 'drink' });
  }
}
