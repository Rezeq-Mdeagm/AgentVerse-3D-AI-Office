import * as THREE from 'three';
import { STATUS_TONE } from '@agentverse/shared';
import { earn } from '../../state/badges.ts';
import { useOffice } from '../../state/office.ts';
import { usePrefs } from '../../state/prefs.ts';
import type { Usable, WorldPlan } from '../world/plan.ts';
import { seats } from './actors.ts';
import { rig } from './camera.ts';
import type { Point } from '../world/nav.ts';
import { turn } from './player.ts';
import { game, later, sound } from './state.ts';
import { placeBeside } from './teamwork.ts';

/* The office cat. It does what cats do, with one exception: it goes and sits with whoever is waiting
 * for you. It only lives in the game, and no agent knows about it. */

export type CatMode = 'walk' | 'sit' | 'sleep' | 'groom' | 'stretch';

export const cat = {
  /** The office that it lives in right now. Null until it has found its first place. */
  world: null as WorldPlan | null,
  pos: new THREE.Vector3(),
  yaw: 0,
  speed: 0,
  stride: 0,
  mode: 'sit' as CatMode,
  since: 0,
  /** When it has had enough of this. */
  until: 0,
  path: [] as Point[],
  /** What it wants to do where it is going. */
  then: 'sit' as CatMode,
  /** Up on a sofa. */
  perch: null as { id: string; x: number; z: number; y: number; yaw: number } | null,
  /** A jump between the floor and a sofa. */
  hop: null as { from: THREE.Vector3; to: THREE.Vector3; at: number; then: () => void } | null,
  /** Whom it keeps company because they wait for you. */
  with: null as string | null,
  petted: -99,
  meowed: -99,
};
/** The cat as something you can walk up to. It has to be one and the same thing wherever the cat is. */
export const catUsable: Usable = { id: 'cat', label: 'Pet the cat', key: 'E', x: 0, z: 0, reach: 1.7, use: 'cat', roomId: null };

export interface Heart {
  at: THREE.Vector3;
  born: number;
  sway: number;
}
export const hearts: Heart[] = [];

const rnd = (a: number, b: number): number => a + Math.random() * (b - a);
const pick = <T,>(a: readonly T[]): T | undefined => a[Math.floor(Math.random() * a.length)];
const away = (x: number, z: number): number => Math.hypot(cat.pos.x - x, cat.pos.z - z);

function be(mode: CatMode, seconds: number): void {
  cat.mode = mode;
  cat.since = game.time;
  cat.until = game.time + seconds;
}
const stay = (mode: CatMode): void => be(mode, mode === 'sleep' ? rnd(35, 80) : mode === 'groom' ? rnd(5, 9) : rnd(7, 16));

function leavePerch(): void {
  if (cat.perch) seats.leave(cat.perch.id, 'cat');
  cat.perch = null;
}
function jump(to: THREE.Vector3, then: () => void): void {
  cat.hop = { from: cat.pos.clone(), to, at: game.time, then };
}

/** Walks there, down from the sofa first if it has to. */
function walk(w: WorldPlan, to: Point, then: CatMode, perch: typeof cat.perch = null): boolean {
  const path = w.nav.path(cat.pos, to);
  if (!path) return false;
  const go = () => {
    leavePerch();
    if (perch) {
      seats.take(perch.id, 'cat');
      cat.perch = perch;
    }
    cat.path = path.slice(1);
    cat.then = then;
    be('walk', 40);
  };
  if (cat.pos.y > 0.1) jump(new THREE.Vector3(path[0]!.x, 0, path[0]!.z), go);
  else go();
  return true;
}

/** Somebody on this floor who cannot go on without you. */
function waiting(): string | null {
  const { employees } = useOffice.getState();
  for (const a of game.actors.values()) {
    const e = employees[a.id];
    if (e && STATUS_TONE[e.status] === 'needs-you') return e.id;
  }
  return null;
}

function decide(w: WorldPlan): void {
  const p = game.player;
  const who = waiting(), a = who ? game.actors.get(who) : undefined;
  if (a && who) {
    if (cat.with === who && away(a.pos.x, a.pos.z) < 1.9) return stay('sit');
    const lead = useOffice.getState().employees[who]?.role === 'lead', at = placeBeside(a, lead, w);
    if (at && walk(w, at, 'sit')) {
      cat.with = who;
      return;
    }
  }
  cat.with = null;
  // Whoever was kind to it has company for a while.
  if (p && game.time - cat.petted < 45 && away(p.pos.x, p.pos.z) > 2 && p.speed < 0.5) {
    const back = { x: p.pos.x - Math.sin(p.yaw + 0.9) * 0.95, z: p.pos.z - Math.cos(p.yaw + 0.9) * 0.95 };
    if (w.nav.isFree(back) && walk(w, back, 'sit')) return;
  }
  if (cat.mode === 'sleep') return be('stretch', 1.9);
  if (cat.mode === 'sit' && Math.random() < 0.3) return stay('groom');
  const k = Math.random(), near = (q: { x: number; z: number }) => away(q.x, q.z) < 30;
  if (k < 0.34) {
    const s = pick(w.spots.filter((x) => x.use === 'sofa' && near(x.at) && seats.free(x.id)));
    if (s && walk(w, s.from, Math.random() < 0.7 ? 'sleep' : 'groom', { id: s.id, x: s.at.x, z: s.at.z, y: 0.46, yaw: s.at.yaw + rnd(-0.5, 0.5) })) return;
  } else if (k < 0.55) {
    // Work is best watched from the floor.
    const busy = pick([...game.actors.values()].filter((x) => x.atDesk && near(x.pos)));
    const at = busy && placeBeside(busy, false, w);
    if (at && walk(w, at, 'sit')) return;
  } else if (k < 0.68) {
    const fridge = w.usables.find((u) => u.use === 'fridge');
    if (fridge && near(fridge) && walk(w, fridge, 'sit')) return;
  } else {
    const rug = pick(w.props.filter((x) => x.type === 'rug' && near(x)));
    if (rug) {
      const to = { x: rug.x + rnd(-0.9, 0.9), z: rug.z + rnd(-0.6, 0.6) };
      if (w.nav.isFree(to) && walk(w, to, pick(['sit', 'sleep', 'groom'] as const)!)) return;
    }
  }
  stay('sit');
}

/** Finds a first place in an office. Nobody has seen it come. */
function settle(w: WorldPlan): void {
  cat.world = w;
  leavePerch();
  cat.hop = null;
  cat.path = [];
  cat.with = null;
  const rugs = w.props.filter((x) => x.type === 'rug' && w.nav.isFree({ x: x.x + 0.9, z: x.z + 0.5 })), at = pick(rugs);
  cat.pos.set(at ? at.x + 0.9 : w.spawn.x + 1, 0, at ? at.z + 0.5 : w.spawn.z + 1);
  cat.yaw = rnd(-3, 3);
  stay(Math.random() < 0.5 ? 'sleep' : 'sit');
  cat.until = game.time + rnd(4, 14);
}

export function updateCat(w: WorldPlan, dt: number): void {
  const t = game.time, p = game.player;
  if (!usePrefs.getState().cat) {
    leavePerch();
    cat.world = null;
    return;
  }
  if (cat.world !== w) settle(w);
  cat.speed *= Math.exp(-9 * dt);
  if (cat.hop) {
    const k = Math.min(1, (t - cat.hop.at) / 0.42), { from, to, then } = cat.hop;
    cat.pos.lerpVectors(from, to, k);
    cat.pos.y += Math.sin(k * Math.PI) * 0.22;
    if (Math.hypot(to.x - from.x, to.z - from.z) > 0.05) cat.yaw = turn(cat.yaw, Math.atan2(to.x - from.x, to.z - from.z), 14 * dt);
    cat.speed = 1.6;
    if (k >= 1) {
      cat.hop = null;
      then();
    }
  } else if (cat.mode === 'walk') {
    const next = cat.path[0];
    if (!next || t > cat.until) {
      const on = cat.perch;
      if (on && next === undefined) jump(new THREE.Vector3(on.x, on.y, on.z), () => ((cat.yaw = turn(cat.yaw, on.yaw, 1)), stay(cat.then)));
      else {
        leavePerch();
        stay(cat.then);
      }
    } else {
      const dx = next.x - cat.pos.x, dz = next.z - cat.pos.z, d = Math.hypot(dx, dz);
      // It hurries when somebody waits, or when it has far to go.
      const v = cat.with || cat.path.length > 4 ? 2.3 : 1.05;
      if (d < Math.max(0.06, v * dt)) cat.path.shift();
      else {
        cat.pos.x += (dx / d) * v * dt;
        cat.pos.z += (dz / d) * v * dt;
        cat.yaw = turn(cat.yaw, Math.atan2(dx, dz), 9 * dt);
      }
      cat.speed = v;
      cat.stride += v * dt * (v > 2 ? 2.1 : 3);
    }
  } else {
    const d = p ? away(p.pos.x, p.pos.z) : 99;
    // Out of the way of feet.
    if (p && p.speed > 0.6 && d < 0.5 && t - cat.petted > 3) decideSoon(w);
    else if (cat.perch && p?.seat?.id === cat.perch.id) decideSoon(w);
    else if (cat.mode === 'sit' && p && d < 4 && Math.abs(Math.atan2(Math.sin(Math.atan2(p.pos.x - cat.pos.x, p.pos.z - cat.pos.z) - cat.yaw), Math.cos(Math.atan2(p.pos.x - cat.pos.x, p.pos.z - cat.pos.z) - cat.yaw))) > 1.2) cat.yaw = turn(cat.yaw, Math.atan2(p.pos.x - cat.pos.x, p.pos.z - cat.pos.z), 2.5 * dt);
    if (cat.with && d < 9 && t - cat.meowed > 16) {
      cat.meowed = t;
      sound('meow', cat.pos);
    }
    // Somebody who waits for you is more important than a nap.
    if (t > cat.until || (cat.mode !== 'stretch' && !cat.with && Math.floor(t) !== Math.floor(t - dt) && waiting())) decide(w);
  }
  catUsable.x = cat.pos.x;
  catUsable.z = cat.pos.z;
  for (let i = hearts.length - 1; i >= 0; i--) if (t - hearts[i]!.born > 1.9) hearts.splice(i, 1);
}
/** Up and somewhere else, whatever it was doing. */
function decideSoon(w: WorldPlan): void {
  const rug = w.props.filter((x) => x.type === 'rug' && away(x.x, x.z) > 1.2).sort((a, b) => away(a.x, a.z) - away(b.x, b.z))[0];
  if (!rug || !walk(w, { x: rug.x + rnd(-0.8, 0.8), z: rug.z + rnd(-0.5, 0.5) }, 'sit')) be('sit', 2);
}

/** You kneel down next to it. */
export function petCat(): void {
  const p = game.player;
  if (!p || !cat.world || cat.hop) return;
  if (cat.mode === 'walk') {
    leavePerch();
    cat.path = [];
    be('sit', 5);
  }
  cat.until = Math.max(cat.until, game.time + 5);
  const dx = p.pos.x - cat.pos.x, dz = p.pos.z - cat.pos.z, d = Math.hypot(dx, dz) || 1, close = 0.62;
  const stroke = () => {
    const top = cat.pos.y + (cat.mode === 'sleep' ? 0.2 : 0.3), yaw = Math.atan2(cat.pos.x - p.pos.x, cat.pos.z - p.pos.z);
    rig.watch(cat.pos.x, cat.pos.y + 0.15, cat.pos.z, 3.2);
    p.play('stroke', 3, { touch: new THREE.Vector3(cat.pos.x, top, cat.pos.z), yaw });
    cat.petted = game.time;
    cat.until = Math.max(cat.until, game.time + 5);
    later(0.55, () => {
      sound('purr', cat.pos);
      earn('cat');
    });
    for (let i = 0; i < 5; i++) later(0.7 + i * 0.42, () => hearts.push({ at: new THREE.Vector3(cat.pos.x + rnd(-0.14, 0.14), cat.pos.y + 0.42, cat.pos.z + rnd(-0.14, 0.14)), born: game.time, sway: rnd(0, 6) }));
  };
  if (d > close + 0.15) p.step({ x: cat.pos.x + (dx / d) * close, z: cat.pos.z + (dz / d) * close }, stroke);
  else stroke();
}
