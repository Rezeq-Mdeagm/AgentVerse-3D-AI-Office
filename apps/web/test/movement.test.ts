import { describe, expect, it } from 'vitest';
import { STARTER_ROOMS, type Room } from '@agentverse/shared';
import { Player } from '../src/game/engine/player.ts';
import { game, inParts, stepFor } from '../src/game/engine/state.ts';
import { planWorld } from '../src/game/world/plan.ts';

const rooms: Room[] = STARTER_ROOMS.map((r, i) => ({ ...r, id: `r${i}`, floorId: 'ground', departmentId: null, projectId: null }));
const world = planWorld(rooms, 'ground');

/** Two seconds on a computer that draws so many pictures per second. The player runs straight ahead and jumps once. */
function twoSeconds(pictures: number) {
  const p = new Player(), want = { x: 0, y: 1, run: false };
  p.placeAt(world.spawn);
  const from = p.pos.clone();
  let before = 0, high = 0, seconds = 0;
  for (let i = 0; i < pictures * 2; i++) {
    const took = 1 / pictures, dt = stepFor(took, before);
    before = took;
    seconds += dt;
    game.time += dt;
    if (i === pictures) p.jump();
    inParts(dt, (d) => {
      p.update(d, want, world.spawn.yaw, world);
      high = Math.max(high, p.pos.y);
    });
  }
  return { far: Math.hypot(p.pos.x - from.x, p.pos.z - from.z), high, seconds };
}

describe('moving on a slow computer', () => {
  const fast = twoSeconds(60);
  it.each([30, 12, 5])('goes as far and jumps as high with %i pictures per second', (pictures) => {
    const slow = twoSeconds(pictures);
    expect(fast.far).toBeGreaterThan(3.5);
    expect(fast.high).toBeGreaterThan(0.7);
    // The very first picture may still count as a hiccup.
    expect(slow.seconds).toBeGreaterThan(1.85);
    expect(Math.abs(slow.far - fast.far)).toBeLessThan(0.35);
    expect(Math.abs(slow.high - fast.high)).toBeLessThan(0.12);
  });
  it('waits for a single hiccup instead of leaping ahead', () => {
    expect(stepFor(1 / 60, 1 / 60)).toBe(1 / 60);
    expect(stepFor(0.4, 1 / 60)).toBe(0.08);
    // After a while in another tab.
    expect(stepFor(90, 1 / 60)).toBe(0.08);
    expect(stepFor(1 / 60, 90)).toBe(1 / 60);
  });
});
