import { describe, expect, it } from 'vitest';
import { COUNTERS, STARTER_ROOMS, deskCapacity, isOpen, suggestSpot, type Room } from '@agentverse/shared';
import { planWorld, type CounterUse, type WorldPlan } from '../src/game/world/plan.ts';

const start: Room[] = STARTER_ROOMS.map((r, i) => ({ ...r, id: `r${i}`, floorId: 'ground', departmentId: null, projectId: null }));
/** Rooms for folders, where the office itself would put them. */
function withFolders(rooms: Room[], n: number, w = 10, d = 9): Room[] {
  const all = [...rooms];
  for (let i = 0; i < n; i++) {
    const r: Room = { ...STARTER_ROOMS[1]!, kind: 'project', id: `f${i}`, name: `folder ${i}`, floorId: 'ground', departmentId: null, projectId: null, w, d, ...suggestSpot(all, w, d)!, desks: 0 };
    r.desks = deskCapacity(r);
    all.push(r);
  }
  return all;
}
const leads: CounterUse[] = Array.from({ length: COUNTERS }, (_, index) => ({ index, text: `Tool ${index}`, color: '#7a5bb0', tool: null, ...(index === COUNTERS - 1 ? { free: true } : {}) }));

/** Everything in this office can be reached on foot, from where you step out of the elevator. */
function reachable(w: WorldPlan): void {
  expect(w.nav.isFree(w.spawn), 'the place where you arrive').toBe(true);
  for (const d of w.desks) expect(w.nav.path(w.spawn, d.seat), `desk ${d.key}`).not.toBeNull();
  for (const s of w.spots) expect(w.nav.path(w.spawn, s.from), `${s.use} in ${s.roomId}`).not.toBeNull();
  for (const c of w.counters) expect(w.nav.path(w.spawn, { x: c.x + Math.sin(c.yaw) * 0.95, z: c.z + Math.cos(c.yaw) * 0.95 }), `counter ${c.text}`).not.toBeNull();
}

describe('the generated office', () => {
  const rooms = withFolders(start, 3), w = planWorld(rooms, 'ground', leads);

  it('has a door and a sign for every closed room, and none for the open front desk', () => {
    const closed = rooms.filter((r) => !isOpen(r));
    expect(closed.length).toBe(rooms.length - 1);
    expect(w.doors.map((d) => d.roomId).sort()).toEqual(closed.map((r) => r.id).sort());
    expect(w.signs.map((s) => s.text).sort()).toEqual(closed.map((r) => r.name).sort());
  });
  it('gives every connected tool a counter, and shows where the next one goes', () => {
    expect(w.counters.map((c) => c.text)).toEqual(leads.map((l) => l.text));
    expect(w.usables.filter((u) => u.use === 'connect').map((u) => u.label)).toEqual([`Tool ${COUNTERS - 1}`]);
    for (const c of w.counters) expect(w.solids.some((s) => c.stand.x > s.x0 && c.stand.x < s.x1 && c.stand.z > s.z0 && c.stand.z < s.z1), 'somebody stands inside a wall').toBe(false);
  });
  it('lets everybody walk to every desk, every counter and every spot', () => reachable(w));
  it('never walks through anything solid', () => {
    const path = w.nav.path(w.spawn, w.desks.at(-1)!.seat)!;
    expect(path.length).toBeGreaterThan(2);
    for (let i = 0; i < path.length - 2; i++) {
      const a = path[i]!, b = path[i + 1]!;
      for (let t = 0; t <= 1; t += 0.05) {
        const x = a.x + (b.x - a.x) * t, z = a.z + (b.z - a.z) * t;
        expect(w.solids.some((s) => x > s.x0 && x < s.x1 && z > s.z0 && z < s.z1)).toBe(false);
      }
    }
  });
  it('gives a meeting room enough seats', () => {
    expect(w.spots.filter((s) => s.use === 'meeting').length).toBeGreaterThanOrEqual(8);
  });
  it('hangs the name of the company and the live board where you come in, and the board can be reached', () => {
    expect(w.murals).toHaveLength(1);
    const boards = w.screens.filter((s) => s.kind === 'lobby'), scores = w.usables.filter((u) => u.use === 'scores');
    expect(boards).toHaveLength(1);
    expect(scores).toHaveLength(1);
    expect(w.nav.path(w.spawn, scores[0]!)).not.toBeNull();
    // Both hang on walls that sink when they are in the way, and go with them.
    for (const x of [w.murals[0]!, boards[0]!]) expect(w.groups[x.group!], 'hangs on a wall').toBeDefined();
  });
  it('has a machine to play at in the recreation room', () => {
    const machine = w.usables.find((u) => u.use === 'arcade');
    expect(machine).toBeDefined();
    expect(w.nav.path(w.spawn, machine!)).not.toBeNull();
  });
  it('builds floors without a front desk, even empty ones, around an elevator', () => {
    for (const up of [withFolders([], 5).map((r) => ({ ...r, floorId: 'up' })), []]) {
      const f = planWorld(up, 'up');
      expect(f.usables.filter((u) => u.use === 'elevator')).toHaveLength(1);
      expect(f.counters).toEqual([]);
      reachable(f);
    }
  });
  it('still works when the office grows a lot', () => {
    const all = withFolders(start, 20, 12, 9);
    const t0 = performance.now();
    const big = planWorld(all, 'ground', leads);
    expect(performance.now() - t0).toBeLessThan(1500);
    expect(big.desks.length).toBeGreaterThan(200);
    reachable(big);
  });
});
