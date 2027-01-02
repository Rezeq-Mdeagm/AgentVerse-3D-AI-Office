import type { DeskStyle, FloorFinish, Room, RoomKind, Side } from './model.ts';

/* Plan geometry shared by the server (validation) and the game (building the world).
 * Units are metres. x grows east, z grows south. A yaw of 0 faces south (+z). */

export const WALL_HEIGHT = 2.9;
export const WALL_THICKNESS = 0.16;
export const DOOR_WIDTH = 1.5;
export const DOOR_HEIGHT = 2.25;
export const DESK_WIDTH = 2;
export const DESK_DEPTH = 0.85;
/** From one floor to the next. */
export const FLOOR_HEIGHT = 3.7;
/** How far behind the desk centre the chair sits. */
export const SEAT_OFFSET = 0.7;
const ROW_PITCH = 2.75;
const SIDE_GAP = 0.45;
const MATE_GAP = 0.3;
const AISLE = 1.35;
const APRON = 4;

export interface Rect {
  x: number;
  z: number;
  w: number;
  d: number;
}
export interface Placement {
  x: number;
  z: number;
  yaw: number;
}

export const ROOM_KINDS: Record<RoomKind, { label: string; minW: number; minD: number; w: number; d: number; desks: number; floor: FloorFinish; color: string; hint: string }> = {
  ceo: { label: 'CEO office', minW: 7, minD: 7, w: 10, d: 9, desks: 0, floor: 'walnut', color: '#24407a', hint: 'Your desk and the company screens' },
  team: { label: 'Team room', minW: 5, minD: 5, w: 12, d: 9, desks: 4, floor: 'carpet', color: '#2f7fb5', hint: 'Desks for a whole department' },
  project: { label: 'Folder room', minW: 5, minD: 5, w: 10, d: 9, desks: 6, floor: 'carpet', color: '#c9772e', hint: 'Desks for the sessions of one folder' },
  private: { label: 'Private office', minW: 4.5, minD: 4.5, w: 5, d: 9, desks: 1, floor: 'oak', color: '#7a5bb0', hint: 'A quiet office for one or two' },
  meeting: { label: 'Meeting room', minW: 5, minD: 5, w: 8, d: 9, desks: 0, floor: 'carpet', color: '#3f8f6b', hint: 'Where agents meet when they really talk' },
  kitchen: { label: 'Kitchen', minW: 5, minD: 5, w: 8, d: 9, desks: 0, floor: 'tile', color: '#d9a13b', hint: 'Coffee, fridge and a table' },
  recreation: { label: 'Recreation room', minW: 6, minD: 6, w: 10, d: 9, desks: 0, floor: 'oak', color: '#c9507a', hint: 'Ping-pong, arcade and sofas' },
  lounge: { label: 'Lounge', minW: 4, minD: 4, w: 7, d: 6, desks: 0, floor: 'oak', color: '#4f9a94', hint: 'Sofas and plants' },
  lobby: { label: 'Front desk', minW: 8, minD: 10, w: 12, d: 14, desks: 0, floor: 'oak', color: '#24407a', hint: 'Where your connected AIs wait for you' },
};

/** The lobby is a part of the hall and has no walls. */
export const isOpen = (r: Pick<Room, 'kind'>): boolean => r.kind === 'lobby';

export const DEFAULT_DESK_STYLE: DeskStyle = { top: 'oak', extra: 'plant', mat: '#33507a' };

export const roomRect = (r: Pick<Room, 'x' | 'z' | 'w' | 'd'>): Rect => ({ x: r.x, z: r.z, w: r.w, d: r.d });

export function overlaps(a: Rect, b: Rect, slack = 0.001): boolean {
  return a.x < b.x + b.w - slack && a.x + a.w > b.x + slack && a.z < b.z + b.d - slack && a.z + a.d > b.z + slack;
}

export const contains = (r: Rect, x: number, z: number, margin = 0): boolean => x >= r.x - margin && x <= r.x + r.w + margin && z >= r.z - margin && z <= r.z + r.d + margin;

/** Centre of the door and the direction that leads out of the room. */
export function doorOf(r: Pick<Room, 'x' | 'z' | 'w' | 'd' | 'doorSide' | 'doorAt'>): { x: number; z: number; nx: number; nz: number } {
  const span = r.doorSide === 'n' || r.doorSide === 's' ? r.w : r.d;
  const pad = DOOR_WIDTH / 2 + 0.3;
  const at = Math.min(span - pad, Math.max(pad, r.doorAt * span));
  switch (r.doorSide) {
    case 'n':
      return { x: r.x + at, z: r.z, nx: 0, nz: -1 };
    case 's':
      return { x: r.x + at, z: r.z + r.d, nx: 0, nz: 1 };
    case 'w':
      return { x: r.x, z: r.z + at, nx: -1, nz: 0 };
    case 'e':
      return { x: r.x + r.w, z: r.z + at, nx: 1, nz: 0 };
  }
}

/** Room-local frame: u runs along the door wall, v runs from the door wall to the far wall. */
export function roomFrame(r: Pick<Room, 'x' | 'z' | 'w' | 'd' | 'doorSide'>): { U: number; V: number; yawIn: number; at: (u: number, v: number) => { x: number; z: number } } {
  switch (r.doorSide) {
    case 's':
      return { U: r.w, V: r.d, yawIn: Math.PI, at: (u, v) => ({ x: r.x + u, z: r.z + r.d - v }) };
    case 'n':
      return { U: r.w, V: r.d, yawIn: 0, at: (u, v) => ({ x: r.x + r.w - u, z: r.z + v }) };
    case 'w':
      return { U: r.d, V: r.w, yawIn: Math.PI / 2, at: (u, v) => ({ x: r.x + v, z: r.z + u }) };
    case 'e':
      return { U: r.d, V: r.w, yawIn: -Math.PI / 2, at: (u, v) => ({ x: r.x + r.w - v, z: r.z + r.d - u }) };
  }
}

/** More counters than this do not fit at the front desk. */
export const COUNTERS = 18;
const COUNTER_PITCH = 2.75;
/** Counters in one column, counting both sides. Further ones go into a second and a third column, further out. */
const PER_COLUMN = 6;
/** Where a counter of the front desk stands: to the left or to the right of the way in, `side` says which. Null where the room ends. */
export function counterAt(r: Pick<Room, 'x' | 'z' | 'w' | 'd' | 'doorSide'>, index: number): { u: number; v: number; x: number; z: number; side: 1 | -1 } | null {
  const { U, V, at } = roomFrame(r), side = index % 2 ? -1 : 1;
  const u = U / 2 + side * (2.85 + Math.floor(index / PER_COLUMN) * 2.35), v = V - 4.7 - Math.floor((index % PER_COLUMN) / 2) * COUNTER_PITCH;
  return index >= COUNTERS || v < 1 || u < 1.2 || u > U - 1.2 ? null : { u, v, side, ...at(u, v) };
}

const neededWidth = (cols: number): number => cols * DESK_WIDTH + Math.max(0, cols - 2) * MATE_GAP + AISLE + SIDE_GAP * 2;

export function deskGrid(r: Pick<Room, 'x' | 'z' | 'w' | 'd' | 'doorSide'>): { cols: number; rows: number } {
  const { U, V } = roomFrame(r);
  let cols = 0;
  while (neededWidth(cols + 1) <= U) cols++;
  const rows = V < 3.6 ? 0 : Math.floor((V - 3.2) / ROW_PITCH) + 1;
  return { cols, rows };
}

const HAS_DESKS: ReadonlySet<RoomKind> = new Set(['team', 'project', 'private']);
export const roomHasDesks = (k: RoomKind): boolean => HAS_DESKS.has(k);

export function deskCapacity(r: Pick<Room, 'x' | 'z' | 'w' | 'd' | 'doorSide' | 'kind'>): number {
  if (!roomHasDesks(r.kind)) return 0;
  const g = deskGrid(r);
  return g.cols * g.rows;
}

/** Desk centres for a room. People face the far wall, so their screens face the door. */
export function deskSlots(r: Pick<Room, 'x' | 'z' | 'w' | 'd' | 'doorSide' | 'kind' | 'desks'>): Placement[] {
  if (!roomHasDesks(r.kind)) return [];
  const { U, V, yawIn, at } = roomFrame(r);
  const { cols, rows } = deskGrid(r);
  if (!cols || !rows) return [];
  const spare = U - neededWidth(cols);
  const side = SIDE_GAP + spare * 0.32;
  const aisle = AISLE + spare * 0.36;
  const left = Math.ceil(cols / 2);
  const out: Placement[] = [];
  for (let row = 0; row < rows; row++) {
    for (let c = 0; c < cols; c++) {
      if (out.length >= r.desks) return out;
      const gaps = c < left ? c * MATE_GAP : (c - 1) * MATE_GAP + aisle;
      const u = side + c * DESK_WIDTH + gaps + DESK_WIDTH / 2;
      const v = V - 0.72 - row * ROW_PITCH;
      out.push({ ...at(u, v), yaw: yawIn });
    }
  }
  return out;
}

export function seatOf(desk: Placement): Placement {
  return { x: desk.x - Math.sin(desk.yaw) * SEAT_OFFSET, z: desk.z - Math.cos(desk.yaw) * SEAT_OFFSET, yaw: desk.yaw };
}

/** The outline of the building: every room plus walking space in front of every door. */
export function footprint(rooms: Pick<Room, 'x' | 'z' | 'w' | 'd' | 'doorSide' | 'doorAt' | 'kind'>[]): Rect {
  if (rooms.length === 0) return { x: 0, z: 0, w: 14, d: 10 };
  let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
  const grow = (x: number, z: number) => {
    x0 = Math.min(x0, x);
    z0 = Math.min(z0, z);
    x1 = Math.max(x1, x);
    z1 = Math.max(z1, z);
  };
  for (const r of rooms) {
    grow(r.x, r.z);
    grow(r.x + r.w, r.z + r.d);
    if (isOpen(r)) continue;
    const d = doorOf(r);
    grow(d.x + d.nx * APRON, d.z + d.nz * APRON);
  }
  return { x: x0, z: z0, w: x1 - x0, d: z1 - z0 };
}

export interface PlanProblem {
  roomId: string;
  level: 'error' | 'warning';
  text: string;
}

/** Checks the plan of one floor. Errors must be fixed before saving; warnings are shown. */
export function checkPlan(rooms: Room[]): PlanProblem[] {
  const out: PlanProblem[] = [];
  for (const r of rooms) {
    const k = ROOM_KINDS[r.kind];
    const [mw, md] = r.doorSide === 'n' || r.doorSide === 's' ? [k.minW, k.minD] : [k.minD, k.minW];
    if (r.w < mw || r.d < md) out.push({ roomId: r.id, level: 'error', text: `${r.name} is too small. A ${k.label.toLowerCase()} needs at least ${k.minW} by ${k.minD} m.` });
    if (r.w > 40 || r.d > 40) out.push({ roomId: r.id, level: 'error', text: `${r.name} is larger than 40 m.` });
    const cap = deskCapacity(r);
    if (r.desks > cap) out.push({ roomId: r.id, level: 'error', text: `${r.name} has space for ${cap} desks, not ${r.desks}.` });
  }
  for (let i = 0; i < rooms.length; i++) {
    for (let j = i + 1; j < rooms.length; j++) {
      const a = rooms[i]!, b = rooms[j]!;
      if (overlaps(a, b)) out.push({ roomId: b.id, level: 'error', text: `${b.name} overlaps ${a.name}.` });
    }
  }
  for (const r of rooms) {
    if (isOpen(r)) continue;
    const d = doorOf(r);
    for (const depth of [0.4, 1.1]) {
      const px = d.x + d.nx * depth, pz = d.z + d.nz * depth;
      const hit = rooms.find((o) => o !== r && !isOpen(o) && contains(o, px, pz, -0.01));
      if (hit) {
        out.push({ roomId: r.id, level: 'warning', text: `The door of ${r.name} opens into ${hit.name}, so nobody can walk in from the hall.` });
        break;
      }
    }
  }
  const unreachable = findUnreachable(rooms);
  for (const r of unreachable) {
    if (!out.some((p) => p.roomId === r.id)) out.push({ roomId: r.id, level: 'warning', text: `${r.name} cannot be reached on foot from the rest of the office.` });
  }
  return out;
}

/** Flood fill through the shared space on a half-metre grid. */
export function findUnreachable(all: Room[]): Room[] {
  const rooms = all.filter((r) => !isOpen(r));
  if (rooms.length < 2) return [];
  const f = footprint(all);
  const step = 0.5;
  const nx = Math.ceil(f.w / step), nz = Math.ceil(f.d / step);
  const free = new Uint8Array(nx * nz);
  for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++) {
      const x = f.x + (i + 0.5) * step, z = f.z + (j + 0.5) * step;
      if (!rooms.some((r) => contains(r, x, z, -0.01))) free[j * nx + i] = 1;
    }
  }
  const cellOf = (r: Room): number => {
    const d = doorOf(r);
    const i = Math.floor((d.x + d.nx * 0.45 - f.x) / step), j = Math.floor((d.z + d.nz * 0.45 - f.z) / step);
    return i < 0 || j < 0 || i >= nx || j >= nz ? -1 : j * nx + i;
  };
  const starts = rooms.map(cellOf);
  let best = new Set<number>();
  const seen = new Uint8Array(nx * nz);
  for (const s of starts) {
    if (s < 0 || !free[s] || seen[s]) continue;
    const group = new Set<number>();
    const stack = [s];
    seen[s] = 1;
    while (stack.length) {
      const c = stack.pop()!;
      group.add(c);
      const i = c % nx, j = (c - i) / nx;
      for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        const a = i + di, b = j + dj;
        if (a < 0 || b < 0 || a >= nx || b >= nz) continue;
        const k = b * nx + a;
        if (free[k] && !seen[k]) {
          seen[k] = 1;
          stack.push(k);
        }
      }
    }
    const reach = (g: Set<number>) => starts.filter((x) => g.has(x)).length;
    if (reach(group) > reach(best)) best = group;
  }
  return rooms.filter((_, i) => !best.has(starts[i]!));
}

/** How deep the hall between two rows of rooms is. */
const HALL = 5.5;
/** A floor gets no longer than this by itself. After that, new rooms go to the next floor. */
export const FLOOR_LENGTH = 54;

function freeSpots(rooms: Room[], w: number, d: number): { x: number; z: number; doorSide: Side }[] {
  const f = footprint(rooms), walled = rooms.filter((r) => !isOpen(r));
  const fits = (rect: Rect) => !rooms.some((r) => overlaps(r, rect)) && !walled.some((r) => {
    const o = doorOf(r);
    return overlaps(rect, { x: o.x - 1 + Math.min(0, o.nx * 2.4), z: o.z - 1 + Math.min(0, o.nz * 2.4), w: 2 + Math.abs(o.nx) * 1.4, d: 2 + Math.abs(o.nz) * 1.4 });
  });
  const tops = walled.filter((r) => r.doorSide === 's'), bottoms = walled.filter((r) => r.doorSide === 'n');
  const out: { x: number; z: number; doorSide: Side }[] = [];
  const north = tops.length ? Math.max(...tops.map((r) => r.z + r.d)) : bottoms.length ? Math.min(...bottoms.map((r) => r.z)) - HALL : null;
  const south = bottoms.length ? Math.min(...bottoms.map((r) => r.z)) : tops.length ? Math.max(...tops.map((r) => r.z + r.d)) + HALL : null;
  for (let x = f.x; x <= f.x + f.w; x += 0.5) {
    if (north !== null) out.push({ x, z: north - d, doorSide: 's' });
    if (south !== null) out.push({ x, z: south, doorSide: 'n' });
  }
  if (!walled.length) out.push({ x: f.x + f.w, z: f.z, doorSide: 's' });
  return out.filter((c) => fits({ x: c.x, z: c.z, w, d }));
}

/** Finds a free spot for a new room that keeps the hallway open. */
export function suggestSpot(rooms: Room[], w: number, d: number): { x: number; z: number; doorSide: Side } {
  if (rooms.length === 0) return { x: 0, z: 0, doorSide: 's' };
  const f = footprint(rooms);
  return freeSpots(rooms, w, d)[0] ?? { x: f.x + f.w, z: f.z, doorSide: 's' };
}
/** The same, but null when the floor would get too long. */
export function spotOnFloor(rooms: Room[], w: number, d: number): { x: number; z: number; doorSide: Side } | null {
  if (rooms.length === 0) return { x: 0, z: 0, doorSide: 's' };
  const from = Math.min(...rooms.map((r) => r.x));
  return freeSpots(rooms, w, d).find((c) => c.x + w - from <= FLOOR_LENGTH) ?? null;
}

/** Where the CEO steps out of the elevator: in the lobby, or at the west end of the largest shared space. */
export function spawnPoint(rooms: Room[]): Placement {
  const lobby = rooms.find(isOpen);
  if (lobby) {
    const { U, V, yawIn, at } = roomFrame(lobby);
    return { ...at(U / 2, V - 1.9), yaw: yawIn + Math.PI };
  }
  const f = footprint(rooms);
  for (let x = f.x + 1.6; x < f.x + f.w; x += 0.5) {
    let from: number | null = null;
    for (let z = f.z + 0.5; z <= f.z + f.d; z += 0.25) {
      const free = z <= f.z + f.d - 0.5 && [-1, 0, 1].every((dx) => !rooms.some((r) => contains(r, x + dx, z, 0.3)));
      if (free) from ??= z;
      else {
        // The middle of the first gap that is wide enough to be a hall.
        if (from !== null && z - from > 1.8) return { x, z: (from + z - 0.25) / 2, yaw: Math.PI / 2 };
        from = null;
      }
    }
  }
  return { x: f.x + f.w / 2, z: f.z + f.d + 2, yaw: Math.PI };
}

type Seed = Omit<Room, 'id' | 'departmentId' | 'projectId' | 'floorId'>;
/** The ground floor of a new company. Folders with sessions get their rooms next to these, then on the floors above. */
export const STARTER_ROOMS: Seed[] = [
  { name: 'Front desk', kind: 'lobby', x: 0, z: 0, w: 12, d: 23.5, doorSide: 'e', doorAt: 0.5, color: ROOM_KINDS.lobby.color, floor: 'oak', desks: 0 },
  { name: 'CEO office', kind: 'ceo', x: 12, z: 0, w: 10, d: 9, doorSide: 's', doorAt: 0.5, color: ROOM_KINDS.ceo.color, floor: 'walnut', desks: 0 },
  { name: 'Boardroom', kind: 'meeting', x: 22, z: 0, w: 8, d: 9, doorSide: 's', doorAt: 0.5, color: ROOM_KINDS.meeting.color, floor: 'carpet', desks: 0 },
  { name: 'Kitchen', kind: 'kitchen', x: 12, z: 14.5, w: 8, d: 9, doorSide: 'n', doorAt: 0.5, color: ROOM_KINDS.kitchen.color, floor: 'tile', desks: 0 },
  { name: 'Recreation', kind: 'recreation', x: 20, z: 14.5, w: 12, d: 9, doorSide: 'n', doorAt: 0.5, color: ROOM_KINDS.recreation.color, floor: 'oak', desks: 0 },
];
/** Adds a lobby to a ground floor that has none, at its west end. */
export function lobbyFor(rooms: Room[]): Seed {
  const f = footprint(rooms), d = Math.min(40, Math.max(ROOM_KINDS.lobby.minD, f.d)), w = 12;
  return { ...STARTER_ROOMS[0]!, x: Math.round((f.x - w) * 2) / 2, z: Math.round((f.z + (f.d - d) / 2) * 2) / 2, w, d: Math.round(d * 2) / 2 };
}
