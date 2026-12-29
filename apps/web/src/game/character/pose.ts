import * as THREE from 'three';
import { FOREARM, UPPER_ARM, type Body } from './build.ts';

/* Animation is computed, not recorded. Each action writes a target pose; the body
 * moves towards it smoothly, so any action can follow any other without a cut. */

/** Slots of a pose. Angles in radians, positions in metres. */
export const P = {
  drop: 0, back: 1, hipX: 2, hipY: 3, hipZ: 4,
  spineX: 5, spineY: 6, spineZ: 7, chestX: 8, chestY: 9, chestZ: 10,
  neckX: 11, headX: 12, headY: 13, headZ: 14,
  laX: 15, laY: 16, laZ: 17, leX: 18, lhX: 19, lhY: 20, lhZ: 21,
  raX: 22, raY: 23, raZ: 24, reX: 25, rhX: 26, rhY: 27, rhZ: 28,
  llX: 29, llZ: 30, lkX: 31, lfX: 32,
  rlX: 33, rlZ: 34, rkX: 35, rfX: 36,
  /** Hand targets relative to the feet, with a weight for how much they count. */
  lx: 37, ly: 38, lz: 39, lw: 40,
  rx: 41, ry: 42, rz: 43, rw: 44,
  brow: 45, frown: 46, smile: 47, mouth: 48, eyes: 49,
  lift: 50, turn: 51,
} as const;
const N = 52;
export type PoseArray = Float32Array;

export type Action =
  | 'idle' | 'walk' | 'jump'
  | 'sit' | 'sleep' | 'type' | 'think' | 'watch' | 'relax' | 'raise' | 'frustrated' | 'cheer' | 'read'
  | 'talk' | 'listen' | 'wave' | 'dance' | 'drink' | 'coffee' | 'slap' | 'slapped' | 'highfive' | 'throw' | 'facepalm' | 'shrug' | 'pingpong';

export interface Motion {
  action: Action;
  seated: boolean;
  /** Seconds since the action started. */
  t: number;
  /** Seconds since the start, never reset, offset per person. */
  clock: number;
  /** Walking: metres per second, and how far the stride has come. */
  speed: number;
  stride: number;
  lookYaw: number;
  lookPitch: number;
  speaking: boolean;
  /** 0..1, different per person. */
  seed: number;
}

const S = Math.sin, C = Math.cos;
const wob = (t: number, a: number, b = 1.7): number => S(t * a) * 0.6 + S(t * a * b + 1.3) * 0.4;
const pulse = (t: number, from: number, to: number): number => (t <= from || t >= to ? 0 : S(((t - from) / (to - from)) * Math.PI));
const step = (t: number, a: number, b: number): number => {
  const k = Math.min(1, Math.max(0, (t - a) / (b - a)));
  return k * k * (3 - 2 * k);
};

function stand(p: PoseArray, m: Motion): void {
  const t = m.clock;
  p[P.drop] = -0.004 + S(t * 1.6) * 0.003;
  p[P.chestX] = S(t * 1.6) * 0.012;
  p[P.hipZ] = S(t * 0.37) * 0.025;
  p[P.spineZ] = -S(t * 0.37) * 0.03;
  p[P.llZ] = 0.055;
  p[P.rlZ] = -0.055;
  p[P.laX] = 0.03 + S(t * 0.9) * 0.02;
  p[P.raX] = 0.03 + S(t * 0.8 + 1) * 0.02;
  p[P.laZ] = 0.1;
  p[P.raZ] = -0.1;
  p[P.leX] = -0.24;
  p[P.reX] = -0.24;
  p[P.headY] = wob(t, 0.23) * 0.12;
  p[P.headX] = wob(t, 0.31) * 0.04;
}

/** Hips on a chair whose seat is 0.47 m high. */
function seat(p: PoseArray, m: Motion): void {
  const t = m.clock;
  p[P.drop] = -0.345 + S(t * 1.5) * 0.002;
  p[P.chestX] = 0.02 + S(t * 1.5) * 0.012;
  p[P.llX] = -1.5;
  p[P.rlX] = -1.5;
  p[P.llZ] = 0.1;
  p[P.rlZ] = -0.1;
  p[P.lkX] = 1.46;
  p[P.rkX] = 1.46;
  // Hands in the lap unless the action says otherwise.
  hand(p, 'l', 0.09, 0.66, 0.24);
  hand(p, 'r', -0.09, 0.66, 0.24);
  p[P.lhY] = -0.9;
  p[P.rhY] = 0.9;
}

function hand(p: PoseArray, side: 'l' | 'r', x: number, y: number, z: number, w = 1): void {
  const o = side === 'l' ? P.lx : P.rx;
  p[o] = x;
  p[o + 1] = y;
  p[o + 2] = z;
  p[o + 3] = w;
}
const freeHand = (p: PoseArray, side: 'l' | 'r'): void => void (p[side === 'l' ? P.lw : P.rw] = 0);

function locomotion(p: PoseArray, m: Motion): void {
  const run = Math.min(1, Math.max(0, (m.speed - 2.2) / 2.4));
  const k = Math.min(1, m.speed / 1.3);
  const f = m.stride * Math.PI * 2;
  const s = S(f), c = C(f);
  const swing = (0.46 + run * 0.36) * k;
  const lift = (v: number) => (0.06 + (0.75 + run * 0.95) * Math.max(0, v) ** 1.25) * k;
  p[P.llX] = -swing * s - run * 0.16;
  p[P.rlX] = swing * s - run * 0.16;
  p[P.lkX] = lift(c) + run * 0.18;
  p[P.rkX] = lift(-c) + run * 0.18;
  p[P.lfX] = -0.22 * Math.max(0, s) * k + 0.3 * Math.max(0, -s) * k;
  p[P.rfX] = -0.22 * Math.max(0, -s) * k + 0.3 * Math.max(0, s) * k;
  p[P.llZ] = 0.02;
  p[P.rlZ] = -0.02;
  p[P.drop] = (-0.022 + C(f * 2) * (0.014 + run * 0.022)) * k;
  p[P.hipY] = s * -0.1 * k;
  p[P.hipZ] = c * 0.035 * k;
  p[P.spineX] = 0.03 + run * 0.13;
  p[P.chestY] = s * (0.13 + run * 0.12) * k;
  p[P.headY] = -s * 0.04 * k;
  p[P.headX] = -run * 0.09;
  p[P.laX] = (0.5 + run * 0.35) * s * k;
  p[P.raX] = -(0.5 + run * 0.35) * s * k;
  p[P.laZ] = 0.1 + run * 0.06;
  p[P.raZ] = -0.1 - run * 0.06;
  p[P.leX] = -0.28 - run * 1.15 - Math.max(0, -s) * 0.22 * k;
  p[P.reX] = -0.28 - run * 1.15 - Math.max(0, s) * 0.22 * k;
}

/** Fingers on the keyboard: each hand hops on its own beat, with short breaks. */
function typing(p: PoseArray, m: Motion, pace: number): void {
  const t = m.clock * pace;
  const burst = S(t * 0.55 + m.seed * 9) > -0.55 ? 1 : 0.12;
  const l = Math.abs(S(t * 13.1)) * 0.012 * burst, r = Math.abs(S(t * 11.7 + 0.8)) * 0.012 * burst;
  const mouse = S(m.clock * 0.21 + m.seed * 20) > 0.72;
  p[P.spineX] = 0.12;
  p[P.chestX] = 0.06;
  p[P.neckX] = -0.05;
  hand(p, 'l', 0.085 + S(t * 3.1) * 0.03 * burst, 0.795 + l, 0.4);
  hand(p, 'r', mouse ? -0.33 + S(t * 1.1) * 0.02 : -0.085 + S(t * 2.7) * 0.03 * burst, (mouse ? 0.785 : 0.795) + (mouse ? 0 : r), mouse ? 0.41 + C(t * 1.4) * 0.015 : 0.4);
  p[P.lhY] = -1.35;
  p[P.rhY] = 1.35;
  p[P.lhX] = -0.16 + l * 9;
  p[P.rhX] = -0.16 + r * 9;
  p[P.headX] = 0.02 + S(m.clock * 0.7) * 0.02;
  p[P.headY] = S(m.clock * 0.33 + m.seed * 5) * 0.16;
}

function act(p: PoseArray, m: Motion): void {
  const { t, clock, seated } = m;
  switch (m.action) {
    case 'idle':
    case 'sit':
      return;
    case 'walk':
      return;
    case 'jump':
      p[P.llX] = -0.7;
      p[P.rlX] = -0.25;
      p[P.lkX] = 1.1;
      p[P.rkX] = 0.7;
      p[P.laX] = -0.9;
      p[P.raX] = -0.7;
      p[P.laZ] = 0.7;
      p[P.raZ] = -0.7;
      p[P.leX] = -0.5;
      p[P.reX] = -0.5;
      return;
    case 'type':
      typing(p, m, 1);
      return;
    case 'think': {
      // Chin on one hand, eyes moving between the screens.
      p[P.spineX] = 0.16;
      p[P.chestX] = 0.08;
      p[P.chestZ] = -0.03;
      hand(p, 'r', -0.045, 0.985 + S(clock * 0.8) * 0.004, 0.235);
      p[P.rhX] = -0.5;
      p[P.rhY] = 0.5;
      hand(p, 'l', 0.12, 0.79, 0.38);
      p[P.lhY] = -1.35;
      p[P.headX] = -0.03 + wob(clock, 0.5) * 0.06;
      p[P.headY] = Math.round(S(clock * 0.42 + m.seed * 7) * 1.6) * 0.24;
      p[P.headZ] = -0.07;
      p[P.brow] = 0.5;
      p[P.smile] = 0;
      return;
    }
    case 'watch': {
      // Leaning in to follow what is running.
      p[P.spineX] = 0.24;
      p[P.chestX] = 0.1;
      p[P.neckX] = -0.12;
      hand(p, 'l', 0.17, 0.79, 0.36);
      hand(p, 'r', -0.17, 0.79, 0.36);
      p[P.lhY] = -1.3;
      p[P.rhY] = 1.3;
      p[P.headY] = S(clock * 0.5 + m.seed * 4) * 0.2;
      p[P.frown] = 0.25;
      p[P.smile] = 0.1;
      return;
    }
    case 'sleep':
      // Head on folded arms. Nobody is connected.
      p[P.spineX] = 0.6 + S(clock * 1.1) * 0.012;
      p[P.chestX] = 0.44 + S(clock * 1.1) * 0.012;
      p[P.headX] = 0.1;
      p[P.headY] = 0.5;
      p[P.headZ] = 0.42;
      hand(p, 'l', -0.12, 0.79, 0.42);
      hand(p, 'r', 0.14, 0.79, 0.38);
      p[P.lhY] = -1.3;
      p[P.rhY] = 1.3;
      p[P.eyes] = 0;
      p[P.smile] = 0.3;
      return;
    case 'read':
      p[P.headX] = 0.22;
      hand(p, 'l', 0.1, 0.86, 0.34);
      hand(p, 'r', -0.1, 0.86, 0.34);
      return;
    case 'relax': {
      if (seated) {
        // Leaning back with the hands behind the head.
        p[P.back] = 0.02;
        p[P.spineX] = -0.2 + S(clock * 0.7) * 0.012;
        p[P.chestX] = -0.06;
        p[P.headX] = 0.05 + wob(clock, 0.25) * 0.05;
        p[P.headY] = wob(clock, 0.17) * 0.32;
        freeHand(p, 'l');
        freeHand(p, 'r');
        p[P.laX] = -2.72;
        p[P.raX] = -2.72;
        p[P.laZ] = 0.72;
        p[P.raZ] = -0.72;
        p[P.leX] = -2.2;
        p[P.reX] = -2.2;
        p[P.llX] = -1.32;
        p[P.lkX] = 1.0;
        p[P.rlX] = -1.4;
        p[P.rkX] = 1.2;
      } else {
        p[P.laX] = 0.3;
        p[P.raX] = 0.3;
      }
      p[P.smile] = 0.9;
      p[P.eyes] = 0.8;
      return;
    }
    case 'raise': {
      // One hand up: something needs the CEO.
      freeHand(p, 'r');
      p[P.raX] = -2.95;
      p[P.raZ] = -0.16 + S(clock * 3.2) * 0.07;
      p[P.reX] = -0.18;
      p[P.rhY] = 1.2;
      p[P.chestZ] = 0.07;
      p[P.headX] = -0.1;
      p[P.headY] = m.lookYaw * 0.5 + S(clock * 0.6) * 0.14;
      p[P.brow] = 0.9;
      p[P.smile] = 0.4;
      return;
    }
    case 'frustrated': {
      const phase = (clock * 0.16 + m.seed) % 1;
      if (phase < 0.6) {
        p[P.spineX] = seated ? 0.32 : 0.16;
        p[P.chestX] = 0.12;
        p[P.headX] = 0.36;
        p[P.headY] = S(clock * 5) * 0.09;
        hand(p, 'l', 0.12, seated ? 1.05 : 1.52, seated ? 0.31 : 0.17);
        hand(p, 'r', -0.12, seated ? 1.05 : 1.52, seated ? 0.31 : 0.17);
        p[P.lhY] = 0.9;
        p[P.rhY] = -0.9;
      } else {
        // Hands thrown towards the screen.
        const k = 0.5 + 0.5 * S(clock * 4);
        hand(p, 'l', 0.33, 0.95 + k * 0.08 + (seated ? 0 : 0.2), 0.34);
        hand(p, 'r', -0.33, 0.95 + k * 0.08 + (seated ? 0 : 0.2), 0.34);
        p[P.lhY] = 1.3;
        p[P.rhY] = -1.3;
        p[P.headX] = -0.05;
        p[P.headZ] = S(clock * 2) * 0.1;
      }
      p[P.frown] = 1;
      p[P.smile] = -1;
      return;
    }
    case 'cheer': {
      const j = Math.abs(S(clock * 6.2));
      freeHand(p, 'l');
      freeHand(p, 'r');
      p[P.laX] = -2.75 + S(clock * 12) * 0.12;
      p[P.raX] = -2.75 - S(clock * 12) * 0.12;
      p[P.laZ] = 0.4;
      p[P.raZ] = -0.4;
      p[P.leX] = -0.5 + j * 0.35;
      p[P.reX] = -0.5 + j * 0.35;
      p[P.headX] = -0.2;
      if (!seated) {
        p[P.lift] = j * 0.13;
        p[P.lkX] = 0.35 * (1 - j);
        p[P.rkX] = 0.35 * (1 - j);
        p[P.llX] = -0.18 * (1 - j);
        p[P.rlX] = -0.18 * (1 - j);
        p[P.drop] = -0.05 * (1 - j);
      }
      p[P.smile] = 1;
      p[P.mouth] = 0.75;
      p[P.brow] = 1;
      return;
    }
    case 'talk': {
      const k = m.speaking ? 1 : 0.35;
      const a = wob(clock, 2.1), b = wob(clock + 4, 1.7);
      const y = seated ? 0.86 : 1.1;
      hand(p, 'l', 0.2 + a * 0.05 * k, y + b * 0.07 * k, 0.29 + a * 0.05 * k);
      hand(p, 'r', -0.2 + b * 0.05 * k, y + a * 0.08 * k, 0.29 + b * 0.05 * k);
      p[P.lhY] = 0.7;
      p[P.rhY] = -0.7;
      p[P.headX] = wob(clock, 2.6) * 0.06 * k;
      p[P.headZ] = wob(clock, 1.1) * 0.05;
      p[P.chestY] = wob(clock, 0.8) * 0.06;
      p[P.brow] = 0.3 + 0.4 * Math.max(0, a);
      p[P.smile] = 0.6;
      return;
    }
    case 'listen':
      p[P.headX] = 0.03 + Math.max(0, S(clock * 1.3)) ** 6 * 0.14;
      p[P.headZ] = 0.06;
      p[P.brow] = 0.3;
      if (!seated) {
        hand(p, 'l', 0.05, 1.1, 0.19);
        hand(p, 'r', -0.05, 1.12, 0.2);
      }
      return;
    case 'wave': {
      freeHand(p, 'r');
      const k = step(t, 0, 0.25) * (1 - step(t, 1.9, 2.3));
      p[P.raX] = -2.5 * k;
      p[P.raZ] = -0.13 - (0.45 + S(clock * 11) * 0.28) * k;
      p[P.reX] = -0.24 - 0.5 * k;
      p[P.rhY] = 1.3 * k;
      p[P.smile] = 1;
      p[P.brow] = 0.7;
      return;
    }
    case 'dance': {
      const b = clock * 7.4, s = S(b), which = Math.floor(t / 4) % 3;
      p[P.drop] = -0.05 - Math.abs(s) * 0.05;
      p[P.lkX] = 0.3 + Math.abs(s) * 0.25;
      p[P.rkX] = 0.3 + Math.abs(s) * 0.25;
      p[P.llX] = -0.2 - Math.abs(s) * 0.1;
      p[P.rlX] = -0.2 - Math.abs(s) * 0.1;
      p[P.hipZ] = S(b / 2) * 0.16;
      p[P.spineZ] = -S(b / 2) * 0.16;
      p[P.headX] = Math.abs(s) * 0.12;
      freeHand(p, 'l');
      freeHand(p, 'r');
      if (which === 0) {
        p[P.laX] = -1.2 + S(b / 2) * 0.6;
        p[P.raX] = -1.2 - S(b / 2) * 0.6;
        p[P.leX] = -1.5;
        p[P.reX] = -1.5;
        p[P.laZ] = 0.35;
        p[P.raZ] = -0.35;
      } else if (which === 1) {
        // One arm to the sky, the other on the hip.
        const up = S(b / 4) > 0;
        p[up ? P.raX : P.laX] = -2.7 + s * 0.2;
        p[up ? P.raZ : P.laZ] = up ? 0.25 : -0.25;
        p[up ? P.reX : P.leX] = -0.2;
        p[up ? P.laZ : P.raZ] = up ? 0.75 : -0.75;
        p[up ? P.leX : P.reX] = -1.7;
        p[P.chestY] = up ? -0.25 : 0.25;
      } else {
        p[P.laX] = -2.6;
        p[P.raX] = -2.6;
        p[P.laZ] = 0.5 + S(b / 2) * 0.3;
        p[P.raZ] = -0.5 + S(b / 2) * 0.3;
        p[P.leX] = -0.7;
        p[P.reX] = -0.7;
        p[P.turn] = S(b / 8) * 0.6;
      }
      p[P.smile] = 1;
      p[P.mouth] = 0.4;
      return;
    }
    case 'coffee':
    case 'drink': {
      const sip = m.action === 'drink' ? pulse(t % 5, 0.5, 2.4) : 0;
      const y0 = seated ? 0.83 : 1.12, y1 = seated ? 1.12 : 1.47;
      hand(p, 'r', -0.13 + sip * 0.08, y0 + (y1 - y0) * sip, 0.28 - sip * 0.09);
      p[P.rhY] = 0.1;
      p[P.headX] = -sip * 0.2;
      p[P.smile] = 0.8;
      p[P.eyes] = 1 - sip * 0.6;
      return;
    }
    case 'slap': {
      freeHand(p, 'r');
      const wind = step(t, 0, 0.22) * (1 - step(t, 0.22, 0.34)), hit = step(t, 0.24, 0.36) * (1 - step(t, 0.55, 0.9));
      p[P.raX] = -1.45 * Math.max(wind, hit);
      p[P.raZ] = -0.13 - wind * 1.15 + hit * 0.5;
      p[P.reX] = -0.24 - wind * 0.7;
      p[P.chestY] = -wind * 0.5 + hit * 0.7;
      p[P.hipY] = -wind * 0.2 + hit * 0.25;
      p[P.frown] = 0.5;
      return;
    }
    case 'slapped': {
      const k = 1 - step(t, 0.15, 1.5), first = pulse(t, 0, 0.4);
      p[P.headY] = 0.9 * first + 0.15 * k;
      p[P.headZ] = 0.4 * first;
      p[P.spineZ] = -0.16 * first;
      p[P.chestY] = 0.3 * first;
      hand(p, 'r', -0.12, seated ? 1.08 : 1.52, 0.17, step(t, 0.25, 0.5));
      p[P.rhY] = -0.4;
      p[P.brow] = 1;
      p[P.mouth] = 0.7 * k;
      p[P.smile] = -0.8;
      p[P.eyes] = 1.15;
      return;
    }
    case 'highfive': {
      freeHand(p, 'r');
      const k = step(t, 0, 0.28) * (1 - step(t, 0.75, 1.15));
      p[P.raX] = -(seated ? 2.5 : 2.25) * k - pulse(t, 0.3, 0.55) * 0.25;
      p[P.raZ] = -0.1;
      p[P.reX] = -0.24 - 0.35 * k;
      p[P.rhX] = 0.3 * k;
      p[P.rhY] = 1.4 * k;
      p[P.smile] = 1;
      p[P.brow] = 0.8;
      p[P.mouth] = 0.4 * k;
      return;
    }
    case 'throw': {
      freeHand(p, 'r');
      const wind = step(t, 0, 0.25) * (1 - step(t, 0.25, 0.36)), go = step(t, 0.27, 0.38) * (1 - step(t, 0.5, 0.95));
      p[P.raX] = 0.4 * wind - 2.6 * Math.max(wind, 0) - 1.5 * go;
      p[P.reX] = -0.24 - 1.4 * wind - 0.1 * go;
      p[P.chestY] = -0.45 * wind + 0.4 * go;
      p[P.spineX] = -0.1 * wind + 0.16 * go;
      return;
    }
    case 'facepalm':
      hand(p, 'r', -0.02, seated ? 1.1 : 1.53, 0.2);
      p[P.rhY] = -0.2;
      p[P.rhX] = -0.5;
      p[P.headX] = 0.3;
      p[P.headY] = S(clock * 4) * 0.12;
      p[P.eyes] = 0.1;
      p[P.smile] = -0.6;
      return;
    case 'shrug': {
      const k = pulse(t, 0, 1.3);
      hand(p, 'l', 0.36, (seated ? 0.92 : 1.12) + k * 0.05, 0.16, k);
      hand(p, 'r', -0.36, (seated ? 0.92 : 1.12) + k * 0.05, 0.16, k);
      p[P.lhY] = 1.5;
      p[P.rhY] = -1.5;
      p[P.headZ] = 0.2 * k;
      p[P.brow] = k;
      p[P.smile] = -0.3;
      return;
    }
    case 'pingpong': {
      const s = S(clock * 4.4 + m.seed * 6);
      p[P.spineX] = 0.2;
      p[P.lkX] = 0.35;
      p[P.rkX] = 0.35;
      p[P.llX] = -0.3;
      p[P.rlX] = -0.3;
      p[P.drop] = -0.06;
      p[P.hipY] = s * 0.18;
      hand(p, 'r', -0.28 + s * 0.24, 1.02 + Math.abs(s) * 0.09, 0.32);
      hand(p, 'l', 0.27, 1.0, 0.2);
      p[P.headY] = s * 0.22;
      p[P.smile] = 0.7;
      return;
    }
  }
}

/** How fast the body follows its target. Quick actions need quick limbs. */
const STIFF: Partial<Record<Action, number>> = { type: 22, walk: 24, slap: 34, slapped: 26, throw: 34, highfive: 22, dance: 17, cheer: 17, jump: 18, pingpong: 18 };

const v1 = new THREE.Vector3(), v2 = new THREE.Vector3(), v3 = new THREE.Vector3(), v4 = new THREE.Vector3();
const q1 = new THREE.Quaternion(), q2 = new THREE.Quaternion();
const inv = new THREE.Matrix4();
const DOWN = new THREE.Vector3(0, -1, 0);

export class Poser {
  private readonly now: PoseArray = new Float32Array(N);
  private readonly goal: PoseArray = new Float32Array(N);
  private readonly body: Body;
  private fresh = true;
  private nextBlink = 1;
  private blink = 0;

  constructor(body: Body) {
    this.body = body;
  }

  update(m: Motion, dt: number): void {
    const p = this.goal;
    p.fill(0);
    p[P.eyes] = 1;
    p[P.smile] = 0.75;
    if (m.seated) seat(p, m);
    else if (m.action === 'walk') locomotion(p, m);
    else stand(p, m);
    act(p, m);
    if (m.action !== 'think' && m.action !== 'sleep' && m.action !== 'slapped' && m.action !== 'frustrated' && m.action !== 'facepalm') {
      p[P.headY] = p[P.headY]! + m.lookYaw * 0.72;
      p[P.chestY] = p[P.chestY]! + m.lookYaw * 0.2;
      p[P.headX] = p[P.headX]! - m.lookPitch;
    }
    if (m.speaking) {
      const t = m.clock * 9;
      p[P.mouth] = Math.max(p[P.mouth]!, 0.18 + 0.5 * Math.abs(S(t) * S(t * 0.37 + 1)));
    }

    const k = this.fresh ? 1 : 1 - Math.exp(-(STIFF[m.action] ?? 9) * dt);
    // Faces change faster than limbs.
    const kf = this.fresh ? 1 : 1 - Math.exp(-16 * dt);
    this.fresh = false;
    const n = this.now;
    for (let i = 0; i < N; i++) n[i] = n[i]! + (p[i]! - n[i]!) * (i >= P.brow && i <= P.eyes ? kf : k);

    this.nextBlink -= dt;
    if (this.nextBlink < 0) {
      this.blink = 0.15;
      this.nextBlink = 1.8 + ((Math.sin(m.clock * 91.7 + m.seed * 40) + 1) / 2) * 3.6;
    }
    this.blink = Math.max(0, this.blink - dt);
    this.apply();
  }

  private apply(): void {
    const { bones: b } = this.body, n = this.now;
    b.root.position.set(0, n[P.lift]!, 0);
    b.root.rotation.y = n[P.turn]!;
    b.hips.position.set(0, 0.9 + n[P.drop]!, -n[P.back]!);
    b.hips.rotation.set(n[P.hipX]!, n[P.hipY]!, n[P.hipZ]!);
    b.spine.rotation.set(n[P.spineX]!, n[P.spineY]!, n[P.spineZ]!);
    b.chest.rotation.set(n[P.chestX]!, n[P.chestY]!, n[P.chestZ]!);
    b.neck.rotation.set(n[P.neckX]! + n[P.headX]! * 0.35, n[P.headY]! * 0.35, n[P.headZ]! * 0.35);
    b.head.scale.setScalar(1.08);
    b.head.rotation.set(n[P.headX]! * 0.65, n[P.headY]! * 0.65, n[P.headZ]! * 0.65);
    b.armL.rotation.set(n[P.laX]!, n[P.laY]!, n[P.laZ]!);
    b.foreL.rotation.set(n[P.leX]!, 0, 0);
    b.handL.rotation.set(n[P.lhX]!, n[P.lhY]!, n[P.lhZ]!);
    b.armR.rotation.set(n[P.raX]!, n[P.raY]!, n[P.raZ]!);
    b.foreR.rotation.set(n[P.reX]!, 0, 0);
    b.handR.rotation.set(n[P.rhX]!, n[P.rhY]!, n[P.rhZ]!);
    b.legL.rotation.set(n[P.llX]!, 0, n[P.llZ]!);
    b.shinL.rotation.x = n[P.lkX]!;
    b.footL.rotation.x = n[P.lfX]!;
    b.legR.rotation.set(n[P.rlX]!, 0, n[P.rlZ]!);
    b.shinR.rotation.x = n[P.rkX]!;
    b.footR.rotation.x = n[P.rfX]!;
    if (n[P.lw]! > 0.01) this.reach(b.armL, b.foreL, n[P.lx]!, n[P.ly]!, n[P.lz]!, n[P.lw]!, 1);
    if (n[P.rw]! > 0.01) this.reach(b.armR, b.foreR, n[P.rx]!, n[P.ry]!, n[P.rz]!, n[P.rw]!, -1);

    const shut = this.blink > 0 ? Math.abs(this.blink - 0.075) / 0.075 : 1;
    b.eyes.scale.set(1, Math.max(0.08, n[P.eyes]! * shut), 1);
    const up = n[P.brow]! * 0.011 - n[P.frown]! * 0.007;
    b.browL.position.y = 0.192 + up;
    b.browR.position.y = 0.192 + up;
    b.browL.rotation.z = -n[P.frown]! * 0.42 + n[P.brow]! * 0.07;
    b.browR.rotation.z = n[P.frown]! * 0.42 - n[P.brow]! * 0.07;
    const open = Math.max(0, n[P.mouth]!);
    const s = n[P.smile]!;
    const flat = Math.abs(s) < 0.12 ? Math.sign(s || 1) * 0.12 : s;
    b.smile.scale.set(open > 0.12 ? 0.001 : 0.9 + Math.abs(s) * 0.16, open > 0.12 ? 0.001 : flat, open > 0.12 ? 0.001 : 1);
    b.open.scale.setScalar(open > 0.12 ? 1 : 0.001);
    if (open > 0.12) b.open.scale.y = 0.35 + open * 1.1;
  }

  /** Bends shoulder and elbow so the wrist arrives at a point given relative to the feet. */
  private reach(arm: THREE.Bone, fore: THREE.Bone, x: number, y: number, z: number, w: number, side: 1 | -1): void {
    const root = this.body.bones.root;
    root.updateWorldMatrix(false, true);
    const chest = this.body.bones.chest;
    inv.copy(chest.matrixWorld).invert().multiply(root.matrixWorld);
    const target = v1.set(x, y, z).applyMatrix4(inv).sub(arm.position);
    const dist = Math.min(UPPER_ARM + FOREARM - 0.004, Math.max(0.08, target.length()));
    target.normalize();
    // Elbows point down and a little outwards.
    const pole = v2.set(0.55 * side, -1, -0.45).normalize();
    pole.addScaledVector(target, -pole.dot(target)).normalize();
    const cos = (UPPER_ARM ** 2 + dist ** 2 - FOREARM ** 2) / (2 * UPPER_ARM * dist);
    const ang = Math.acos(Math.min(1, Math.max(-1, cos)));
    const elbow = v3.copy(target).multiplyScalar(C(ang)).addScaledVector(pole, S(ang)).multiplyScalar(UPPER_ARM);
    const upper = q1.setFromUnitVectors(DOWN, v4.copy(elbow).normalize());
    const lower = v4.copy(target).multiplyScalar(dist).sub(elbow).normalize().applyQuaternion(q2.copy(upper).invert());
    const bend = q2.setFromUnitVectors(DOWN, lower);
    arm.quaternion.slerp(upper, w);
    fore.quaternion.slerp(bend, w);
  }
}
