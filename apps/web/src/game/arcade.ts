/* Bug hunt, the game on the arcade machine: bugs fall out of the code, and you catch them before they
 * are released. Only the rules are here, without a screen, so they can be tested. */

export const FIELD = { w: 360, h: 440, net: 372, line: 418 } as const;
export type Kind = 'bug' | 'moth' | 'beetle' | 'feature' | 'coffee';
export interface Falling {
  kind: Kind;
  x: number;
  y: number;
  speed: number;
  /** A moth sways around this. */
  lane: number;
  age: number;
}
export interface Round {
  time: number;
  /** The middle of the net. */
  x: number;
  caught: number;
  lives: number;
  /** Seconds that the net stays wide. */
  coffee: number;
  falling: Falling[];
  /** Words that float up for a moment. */
  notes: { text: string; x: number; y: number; age: number; good: boolean }[];
  /** Seconds until the next one falls, and where the last one fell. */
  wait: number;
  last: number;
  over: boolean;
}
export type Happening = 'caught' | 'coffee' | 'escaped' | 'feature' | 'over';

const clamp = (v: number, a: number, b: number): number => Math.min(b, Math.max(a, v));
export const newRound = (): Round => ({ time: 0, x: FIELD.w / 2, caught: 0, lives: 3, coffee: 0, falling: [], notes: [], wait: 0.5, last: FIELD.w / 2, over: false });
export const netHalf = (r: Round): number => 40 + 30 * clamp(r.coffee * 3, 0, 1);

/** What comes next. It starts with plain bugs, and the others join in one after the other. */
function next(r: Round, random: () => number): Kind {
  const k = random(), calm = !r.falling.some((f) => f.kind === 'coffee' || f.kind === 'feature');
  if (r.caught >= 8 && calm && r.coffee <= 0 && k < 0.07) return 'coffee';
  if (r.caught >= 6 && calm && k < 0.21) return 'feature';
  if (r.caught >= 12 && k < 0.42) return 'beetle';
  if (r.caught >= 4 && k < 0.68) return 'moth';
  return 'bug';
}

/** Moves everything on by `dt` seconds. `steer` is -1 to 1 from the keys, `aim` the place the mouse or a finger points at. */
export function step(r: Round, dt: number, steer: number, aim: number | null, random: () => number = Math.random): Happening[] {
  const out: Happening[] = [];
  for (const n of r.notes) n.age += dt;
  r.notes = r.notes.filter((n) => n.age < 1.1);
  if (r.over) return out;
  r.time += dt;
  r.coffee = Math.max(0, r.coffee - dt);
  const half = netHalf(r);
  r.x = clamp(steer ? r.x + steer * 430 * dt : aim === null ? r.x : r.x + clamp(aim - r.x, -900 * dt, 900 * dt), half * 0.7, FIELD.w - half * 0.7);

  const level = r.caught / 8;
  if ((r.wait -= dt) <= 0) {
    const pause = Math.max(0.46, 1.2 * 0.87 ** level) * (0.85 + random() * 0.3), kind = next(r, random);
    // Never further away than the net can go in the meantime. A feature keeps its distance from the bug before it.
    let x = clamp(r.last + (random() * 2 - 1) * 320 * pause, 26, FIELD.w - 26);
    if (kind === 'feature' && Math.abs(x - r.last) < 110) x = r.last > FIELD.w / 2 ? r.last - 120 : r.last + 120;
    r.falling.push({ kind, x, lane: clamp(x, 60, FIELD.w - 60), y: -14, speed: Math.min(270, 96 * 1.1 ** level) * (kind === 'beetle' ? 1.45 : kind === 'coffee' ? 0.9 : 1), age: 0 });
    if (kind !== 'feature') r.last = x;
    r.wait = pause;
  }

  r.falling = r.falling.filter((f) => {
    f.age += dt;
    f.y += f.speed * dt;
    if (f.kind === 'moth') f.x = f.lane + Math.sin(f.age * 2.6) * 34;
    const inNet = f.y > FIELD.net - 6 && f.y < FIELD.net + 20 && Math.abs(f.x - r.x) < half + 5;
    const say = (text: string, good: boolean) => void r.notes.push({ text, good, x: clamp(f.x, 70, FIELD.w - 70), y: FIELD.net - 16, age: 0 });
    if (inNet) {
      if (f.kind === 'coffee') {
        r.coffee = 7;
        say('Coffee! Wider net', true);
        out.push('coffee');
      } else if (f.kind === 'feature') {
        r.lives--;
        say('That was a feature!', false);
        out.push('feature');
      } else {
        r.caught++;
        say('+1', true);
        out.push('caught');
      }
      return false;
    }
    if (f.y < FIELD.line) return true;
    if (f.kind !== 'coffee' && f.kind !== 'feature') {
      r.lives--;
      say('Released!', false);
      out.push('escaped');
    }
    return false;
  });
  if (r.lives <= 0) {
    r.lives = 0;
    r.over = true;
    out.push('over');
  }
  return out;
}
