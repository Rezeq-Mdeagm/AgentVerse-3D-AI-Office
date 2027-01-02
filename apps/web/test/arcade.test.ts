import { describe, expect, it } from 'vitest';
import { seededRandom } from '@agentverse/shared';
import { FIELD, netHalf, newRound, step, type Happening, type Round } from '../src/game/arcade.ts';

const DT = 1 / 60;
/** Plays until it is over or the time is up. `where` says what the player points at. */
function play(seed: number, seconds: number, where: (r: Round) => number | null): { round: Round; seen: Happening[]; kinds: Set<string> } {
  const round = newRound(), random = seededRandom(seed), seen: Happening[] = [], kinds = new Set<string>();
  for (let t = 0; t < seconds && !round.over; t += DT) {
    seen.push(...step(round, DT, 0, where(round), random));
    for (const f of round.falling) kinds.add(f.kind);
  }
  return { round, seen, kinds };
}
/** Goes to whatever arrives first, and steps aside for features. */
function careful(r: Round): number | null {
  const first = r.falling.filter((f) => f.kind !== 'feature' && f.y < FIELD.net + 8).sort((a, b) => (FIELD.net - a.y) / a.speed - (FIELD.net - b.y) / b.speed)[0];
  const x = first?.x ?? r.x, half = netHalf(r) + 12, feature = r.falling.find((f) => f.kind === 'feature' && f.y > FIELD.net - 90 && Math.abs(f.x - x) < half);
  return feature ? feature.x + (x >= feature.x ? half : -half) : x;
}

describe('Bug hunt', () => {
  it('can be played well: twenty bugs are within reach, on every run of luck', () => {
    for (let seed = 1; seed <= 12; seed++) {
      const { round } = play(seed, 60, careful);
      expect(round.caught, `luck number ${seed}`).toBeGreaterThanOrEqual(20);
    }
  });
  it('brings in moths, beetles, coffee and features one after the other', () => {
    const kinds = new Set<string>();
    for (let seed = 1; seed <= 4; seed++) for (const k of play(seed, 60, careful).kinds) kinds.add(k);
    expect([...kinds].sort()).toEqual(['beetle', 'bug', 'coffee', 'feature', 'moth']);
  });
  it('ends after three bugs got through, and nothing moves after that', () => {
    const { round, seen } = play(3, 60, () => null);
    expect(seen.filter((h) => h === 'escaped')).toHaveLength(3);
    expect(seen.at(-1)).toBe('over');
    expect(round).toMatchObject({ over: true, lives: 0 });
    const before = round.falling.map((f) => f.y);
    expect(step(round, DT, 1, null)).toEqual([]);
    expect(round.falling.map((f) => f.y)).toEqual(before);
  });
  it('takes a life for a feature in the net, and none for a feature that gets released', () => {
    const r = newRound(), feature = { kind: 'feature' as const, lane: 0, y: FIELD.net - 2, speed: 100, age: 0 };
    r.wait = 99;
    r.falling = [{ ...feature, x: r.x }];
    expect(step(r, 0.05, 0, null)).toEqual(['feature']);
    expect(r.lives).toBe(2);
    r.falling = [{ ...feature, x: r.x + 150, y: FIELD.line - 1 }];
    expect(step(r, 0.05, 0, null)).toEqual([]);
    expect(r).toMatchObject({ lives: 2, falling: [] });
  });
  it('makes the net wider after a coffee, for a while', () => {
    const r = newRound(), usual = netHalf(r);
    r.wait = 99;
    r.falling = [{ kind: 'coffee', x: r.x, lane: 0, y: FIELD.net - 2, speed: 100, age: 0 }];
    expect(step(r, 0.05, 0, null)).toEqual(['coffee']);
    expect(netHalf(r)).toBeGreaterThan(usual + 20);
    for (let t = 0; t < 8; t += DT) step(r, DT, 0, null);
    expect(netHalf(r)).toBe(usual);
  });
  it('keeps the net on the screen', () => {
    const r = newRound();
    r.wait = 99;
    for (let i = 0; i < 300; i++) step(r, DT, -1, null);
    expect(r.x).toBeGreaterThan(0);
    for (let i = 0; i < 300; i++) step(r, DT, 0, 5000);
    expect(r.x).toBeLessThan(FIELD.w);
  });
});
