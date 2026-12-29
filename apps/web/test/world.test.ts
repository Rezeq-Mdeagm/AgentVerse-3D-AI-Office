import { describe, expect, it } from 'vitest';
import { STARTER_ROOMS, deskCapacity, suggestSpot, type Room } from '@agentverse/shared';
import { planWorld } from '../src/game/world/plan.ts';

const rooms: Room[] = STARTER_ROOMS.map(({ department: _d, ...r }, i) => ({ ...r, id: `r${i}`, departmentId: null, projectId: null }));

describe('the generated office', () => {
  const w = planWorld(rooms);
  it('has a door, a sign and a way in for every room', () => {
    expect(w.doors).toHaveLength(rooms.length);
    expect(w.signs.map((s) => s.text).sort()).toEqual(rooms.map((r) => r.name).sort());
  });
  it('lets everybody walk from the entrance to every desk and every spot', () => {
    for (const d of w.desks) expect(w.nav.path(w.spawn, d.seat), `desk ${d.key}`).not.toBeNull();
    for (const s of w.spots) expect(w.nav.path(w.spawn, s.from), `${s.use} in ${s.roomId}`).not.toBeNull();
  });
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
  it('still works when the office grows a lot', () => {
    const all = [...rooms];
    for (let i = 0; i < 20; i++) {
      const r: Room = { ...rooms[2]!, id: `x${i}`, name: `Team ${i}`, w: 12, d: 9, ...suggestSpot(all, 12, 9), desks: 0 };
      r.desks = deskCapacity(r);
      all.push(r);
    }
    const t0 = performance.now();
    const big = planWorld(all);
    expect(performance.now() - t0).toBeLessThan(1500);
    expect(big.desks.length).toBeGreaterThan(200);
    for (const d of big.desks) expect(big.nav.path(big.spawn, d.seat), d.key).not.toBeNull();
  });
});
