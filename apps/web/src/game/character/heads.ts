import * as THREE from 'three';
import { darker, box, ball, capsule, cyl, finish, lathe, lighter, mix, pipe, ring, segs, type Look, type Vec3 } from '../kit/geo.ts';
import type { Head } from '@agentverse/shared';
import type { BoneName } from './build.ts';

/* The leads at the front desk are people with a thing for a head. The things are plain
 * office objects, drawn for this game. None of them is the sign or the figure of a real
 * product. Positions are measured from the middle of the head; the face looks along +z. */

type Put = (g: THREE.BufferGeometry, bone?: BoneName) => void;

interface FaceSpots {
  /** How far the face sticks out at the eyes, the brows and the mouth. */
  eyes: number;
  brows: number;
  mouth: number;
  ink: string;
  /** 0..1, for a face made of light. */
  glow?: number;
  /** Eyes with a white around the pupil. */
  whites?: boolean;
  gap?: number;
  turn?: number;
}

/** The same bones move these faces as those of everybody else, so they blink, frown and speak. */
function face(put: Put, f: FaceSpots): void {
  const ink: Look = { color: f.ink, rough: 0.35, glow: f.glow ?? 0 }, gap = f.gap ?? 0.05;
  for (const k of [1, -1]) {
    const yaw = (f.turn ?? 0) * k;
    if (f.whites) {
      put(ball(0.0265, { color: '#fdfcf8', rough: 0.25, at: [gap * k, 0.014, f.eyes], scale: [1, 1.2, 0.36], rot: [0, yaw, 0], detail: 16 }), 'eyes');
      put(ball(0.0145, { color: '#141823', rough: 0.15, at: [gap * k - 0.002 * k, 0.013, f.eyes + 0.0078], scale: [1, 1.18, 0.36], rot: [0, yaw, 0], detail: 12 }), 'eyes');
      put(ball(0.0042, { color: '#ffffff', glow: 0.7, at: [gap * k + 0.003, 0.021, f.eyes + 0.0122], detail: 6 }), 'eyes');
    } else {
      put(capsule(0.0135, 0.021, { ...ink, at: [gap * k, 0.014, f.eyes], scale: [1, 1, 0.45], sides: 14 }), 'eyes');
      if (f.glow) put(ball(0.0042, { color: '#ffffff', glow: 1, at: [gap * k + 0.004, 0.024, f.eyes + 0.0058], detail: 6 }), 'eyes');
    }
    put(box(0.042, 0.0088, 0.009, { ...ink, r: 0.004, seg: 2, at: [gap * k, 0.064, f.brows], rot: [0, yaw, -0.06 * k] }), k > 0 ? 'browL' : 'browR');
  }
  put(ring(0.029, 0.0046, { ...ink, arc: 2.3, seg: 14, at: [0, -0.05, f.mouth], rot: [0, 0, Math.PI + (Math.PI - 2.3) / 2] }), 'smile');
  put(ball(0.021, { ...ink, at: [0, -0.07, f.mouth], scale: [1.1, 0.85, 0.24], detail: 14 }), 'open');
}

const dark: Look = { color: '#2a3040', rough: 0.5 };
const brass: Look = { color: '#d6a24a', rough: 0.32, metal: 0.7 };

/** A desk monitor of the friendly kind: a deep, round shell around a dark screen. */
function screenHead(put: Put, tint: string): void {
  const shell = mix(tint, '#f3f0f8', 0.78);
  put(box(0.35, 0.326, 0.17, { color: shell, rough: 0.45, r: 0.045, seg: 4, at: [0, 0.0115, 0.01] }));
  put(box(0.25, 0.215, 0.12, { color: darker(shell, 0.12), rough: 0.55, r: 0.04, seg: 3, at: [0, 0.02, -0.1] }));
  for (const y of [-0.03, 0.0, 0.03, 0.06]) put(box(0.13, 0.008, 0.006, { color: darker(shell, 0.45), at: [0, y + 0.012, -0.161] }));
  put(box(0.298, 0.25, 0.02, { color: darker(shell, 0.22), rough: 0.5, r: 0.03, seg: 3, at: [0, 0.0215, 0.092] }));
  put(box(0.278, 0.23, 0.018, { color: '#18203a', rough: 0.14, r: 0.026, seg: 3, at: [0, 0.0215, 0.098] }));
  put(ball(0.0065, { color: '#ffd23f', glow: 1, at: [0.128, -0.1215, 0.0915], detail: 8 }));
  for (const x of [-0.128, -0.103]) put(cyl(0.0078, 0.0078, 0.012, { color: darker(shell, 0.4), at: [x, -0.1215, 0.09], rot: [Math.PI / 2, 0, 0], sides: 12 }));
  put(cyl(0.05, 0.072, 0.045, { ...dark, at: [0, -0.15, -0.004], sides: 20 }));
  face(put, { eyes: 0.109, brows: 0.109, mouth: 0.109, ink: '#a9efff', glow: 0.95, gap: 0.054 });
}

/** A thick old book with a ribbon and reading glasses. */
function bookHead(put: Put, tint: string): void {
  const cover: Look = { color: tint, rough: 0.6 }, w = 0.27, h = 0.335, y = 0.032;
  put(box(w, h, 0.02, { ...cover, r: 0.009, seg: 2, at: [0, y, 0.1] }));
  put(box(w, h, 0.02, { ...cover, r: 0.009, seg: 2, at: [0, y, -0.092] }));
  put(cyl(0.106, 0.106, h, { ...cover, at: [-w / 2 + 0.012, y, 0.004], scale: [0.34, 1, 1], sides: 22 }));
  for (const k of [0.36, 0.12, -0.12, -0.36]) put(ring(0.107, 0.006, { ...brass, at: [-w / 2 + 0.012, y + h * k, 0.004], rot: [Math.PI / 2, 0, 0], scale: [0.34, 1, 1], seg: 20 }));
  put(box(w - 0.03, h - 0.026, 0.176, { color: '#f3ead4', rough: 0.95, at: [0.002, y, 0.004] }));
  // The edges of the pages, on the side that opens and on top.
  for (let i = 0; i < 7; i++) put(box(0.003, h - 0.026, 0.003, { color: '#d9ccab', rough: 1, at: [w / 2 - 0.012, y, -0.066 + i * 0.0235] }));
  for (let i = 0; i < 7; i++) put(box(w - 0.04, 0.003, 0.003, { color: '#d9ccab', rough: 1, at: [0.002, y + h / 2 - 0.0125, -0.066 + i * 0.0235] }));
  for (const sx of [1, -1]) for (const sy of [1, -1]) put(box(0.036, 0.036, 0.024, { ...brass, r: 0.006, at: [sx * (w / 2 - 0.016), y + sy * (h / 2 - 0.016), 0.1] }));
  put(ring(0.118, 0.0024, { ...brass, at: [0, y + 0.002, 0.1105], scale: [0.94, 1.18, 1], seg: 34 }));
  // The ribbon comes out of the pages and hangs over the edge.
  put(pipe([[0.05, y + h / 2 - 0.03, 0.02], [0.055, y + h / 2 + 0.014, 0.05], [0.062, y + h / 2 + 0.008, 0.116], [0.07, y + h / 2 - 0.06, 0.122], [0.066, y + h / 2 - 0.085, 0.128]], 0.0085, { color: '#ffd23f', rough: 0.7, seg: 18, sides: 6 }));
  face(put, { eyes: 0.114, brows: 0.117, mouth: 0.114, ink: '#1b1f2b', whites: true, gap: 0.05 });
  const wire: Look = { ...brass };
  for (const k of [1, -1]) put(ring(0.039, 0.0034, { ...wire, at: [0.05 * k, 0.012, 0.126], seg: 24 }));
  put(pipe([[-0.012, 0.018, 0.127], [0, 0.0235, 0.129], [0.012, 0.018, 0.127]], 0.003, { ...wire, seg: 6, sides: 6 }));
}

/** A light bulb, screwed into the collar. */
function bulbHead(put: Put, tint: string): void {
  const glass: [number, number][] = [[0.057, -0.13], [0.066, -0.105], [0.09, -0.075], [0.119, -0.035], [0.138, 0.02], [0.142, 0.07], [0.13, 0.12], [0.1, 0.163], [0.052, 0.19], [0.001, 0.198]];
  put(lathe(glass, { color: '#ffe9a8', rough: 0.22, glow: 0.42, sides: 34 }));
  put(cyl(0.061, 0.053, 0.085, { color: '#b9c0ca', rough: 0.3, metal: 0.8, at: [0, -0.152, 0], sides: 22 }));
  for (const y of [-0.125, -0.145, -0.165, -0.185]) put(ring(0.06 - (-0.125 - y) * 0.09, 0.0058, { color: '#9aa3b0', rough: 0.3, metal: 0.8, at: [0, y, 0], rot: [Math.PI / 2 + 0.1, 0, 0], seg: 22 }));
  // Rays, like the ones people draw when somebody has an idea.
  for (let i = 0; i < 5; i++) {
    const a = (i - 2) * 0.62, r = 0.205;
    put(capsule(0.0062, 0.036, { color: tint, rough: 0.5, glow: 0.25, at: [Math.sin(a) * r, 0.055 + Math.cos(a) * r, -0.01], rot: [0, 0, -a], sides: 8 }));
  }
  face(put, { eyes: 0.128, brows: 0.133, mouth: 0.0965, ink: '#4a3512', gap: 0.047, turn: 0.33 });
}

/** A kitchen radio: two dials to look at you, and an antenna. */
function radioHead(put: Put, tint: string): void {
  put(box(0.375, 0.28, 0.17, { color: tint, rough: 0.45, r: 0.035, seg: 4, at: [0, 0.008, 0] }));
  put(box(0.335, 0.24, 0.014, { color: '#f4ecdb', rough: 0.55, r: 0.006, at: [0, 0.008, 0.084] }));
  for (const k of [1, -1]) {
    put(cyl(0.041, 0.043, 0.016, { ...brass, at: [0.062 * k, 0.014, 0.095], rot: [Math.PI / 2, 0, 0], sides: 26 }));
    for (let i = 0; i < 5; i++) put(box(0.052, 0.0058, 0.005, { color: '#54483a', rough: 0.8, r: 0.002, at: [0.118 * k, -0.042 - i * 0.0125, 0.091] }));
  }
  // The band with the stations.
  put(box(0.26, 0.017, 0.006, { color: '#2a2f3b', rough: 0.3, at: [0, 0.104, 0.091] }));
  for (let i = 0; i < 9; i++) put(box(0.0022, 0.008, 0.004, { color: '#f4ecdb', at: [-0.112 + i * 0.028, 0.104, 0.0945] }));
  put(box(0.004, 0.015, 0.005, { color: '#ff6a55', glow: 0.9, at: [0.046, 0.104, 0.0955] }));
  put(pipe([[-0.13, 0.14, 0], [-0.125, 0.185, 0], [0, 0.2, 0], [0.09, 0.185, 0], [0.095, 0.14, 0]], 0.0085, { ...dark, seg: 20 }));
  put(cyl(0.004, 0.006, 0.25, { color: '#c3cad4', rough: 0.25, metal: 0.85, at: [0.2, 0.24, -0.04], rot: [0.12, 0, -0.32], sides: 8 }));
  put(ball(0.0105, { color: '#ff6a55', rough: 0.4, glow: 0.3, at: [0.2395, 0.359, -0.025], detail: 10 }));
  for (const k of [1, -1]) put(cyl(0.028, 0.028, 0.026, { ...dark, at: [0.196 * k, 0.02, 0.005], rot: [0, 0, Math.PI / 2], sides: 18 }));
  put(cyl(0.05, 0.066, 0.04, { ...dark, at: [0, -0.148, -0.004], sides: 20 }));
  face(put, { eyes: 0.107, brows: 0.094, mouth: 0.093, ink: '#2b2118', whites: true, gap: 0.062 });
}

/** A wooden crate, for tools that arrive without a face of their own. */
function crateHead(put: Put, tint: string): void {
  const wood = mix(tint, '#e2b98a', 0.62), W = 0.31, H = 0.3, D = 0.25, y = 0.03;
  put(box(W - 0.022, H - 0.01, D - 0.022, { color: darker(wood, 0.35), rough: 0.9, at: [0, y, 0] }));
  for (let i = 0; i < 4; i++) {
    const c = mix(wood, i % 2 ? '#8a5f38' : '#fff0d8', 0.1), at = y - H / 2 + 0.0375 + i * 0.075;
    put(box(W - 0.01, 0.0685, D - 0.004, { color: c, rough: 0.82, r: 0.004, at: [0, at, 0] }));
  }
  const post: Look = { color: darker(wood, 0.16), rough: 0.8 };
  for (const k of [1, -1]) for (const z of [1, -1]) put(box(0.036, H + 0.012, 0.03, { ...post, r: 0.005, at: [k * (W / 2 - 0.012), y, z * (D / 2 - 0.006)] }));
  for (const sy of [1, -1]) put(box(W - 0.02, 0.03, 0.026, { ...post, r: 0.005, at: [0, y + sy * (H / 2 - 0.012), D / 2 - 0.004] }));
  for (const k of [1, -1]) for (const sy of [1, -1]) put(ball(0.0055, { color: '#c3cad4', rough: 0.3, metal: 0.8, at: [k * (W / 2 - 0.012), y + sy * (H / 2 - 0.022), D / 2 + 0.0105], detail: 8 }));
  // A sprout has found its way out of the lid.
  put(pipe([[0.05, 0.17, 0], [0.056, 0.215, 0.004], [0.048, 0.25, 0.01]], 0.0042, { color: '#4f9a5a', seg: 8, sides: 6 }));
  for (const k of [1, -1]) put(ball(0.027, { color: '#6bb06a', rough: 0.7, at: [0.048 + 0.024 * k, 0.262, 0.011], scale: [1, 0.3, 0.62], rot: [0, 0, 0.5 * k], detail: 10 }));
  face(put, { eyes: 0.13, brows: 0.134, mouth: 0.129, ink: '#33220f', whites: true, gap: 0.052 });
}

const MAKE: Record<Exclude<Head, 'person'>, (put: Put, tint: string) => void> = { screen: screenHead, book: bookHead, bulb: bulbHead, radio: radioHead, crate: crateHead };

export function thingHead(kind: Exclude<Head, 'person'>, tint: string, put: Put): void {
  MAKE[kind](put, tint);
}

/** A soft collar that hides where the thing sits on the neck. */
export const collar = (color: string): THREE.BufferGeometry => {
  const g = new THREE.TorusGeometry(0.058, 0.0155, segs(10, 5), segs(22, 8));
  return finish(g, { color: lighter(color, 0.12), rough: 0.8, at: [0, -0.166, -0.004] as Vec3, rot: [Math.PI / 2, 0, 0] });
};
