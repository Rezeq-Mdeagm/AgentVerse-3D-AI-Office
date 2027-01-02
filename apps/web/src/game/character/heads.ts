import * as THREE from 'three';
import { darker, box, ball, capsule, cyl, finish, lathe, lighter, mix, pipe, ring, segs, slab, type Look, type Vec3 } from '../kit/geo.ts';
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

/** A little desk globe on its stand, for models that can look around the whole web. */
function globeHead(put: Put, tint: string): void {
  const sea = lighter(tint, 0.5), R = 0.155, y = 0.03;
  put(ball(R, { color: sea, rough: 0.38, at: [0, y, 0], detail: 28 }));
  // Land, kept away from where the face is.
  for (const d of [[-0.7, 0.55, 0.45], [0.82, 0.42, 0.35], [-0.85, -0.3, 0.4], [0.68, -0.55, 0.48], [0.05, 0.98, 0.18], [0.3, 0.1, -0.95], [-0.8, 0.15, -0.55]] as const) {
    const dir = new THREE.Vector3(...d).normalize();
    const g = ball(0.052, { color: tint, rough: 0.75, detail: 12 });
    g.scale(1, 0.72, 0.28);
    g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), dir));
    g.translate(dir.x * (R - 0.006), y + dir.y * (R - 0.006), dir.z * (R - 0.006));
    put(g);
  }
  put(ring(R + 0.019, 0.007, { ...brass, at: [0, y, 0], rot: [0, 0, -Math.PI / 2 + 0.41], arc: Math.PI, seg: 30 }));
  for (const k of [1, -1]) put(ball(0.012, { ...brass, at: [-Math.sin(0.41) * (R + 0.019) * k, y + Math.cos(0.41) * (R + 0.019) * k, 0], detail: 8 }));
  put(cyl(0.014, 0.014, 0.05, { ...brass, at: [0, -0.142, 0], sides: 12 }));
  put(cyl(0.05, 0.07, 0.022, { ...brass, at: [0, -0.162, -0.004], sides: 22 }));
  face(put, { eyes: 0.147, brows: 0.147, mouth: 0.135, ink: '#10261c', whites: true, gap: 0.05 });
}

/** A pair of field glasses: two lenses to look closely with. */
function lensHead(put: Put, tint: string): void {
  const shell: Look = { color: tint, rough: 0.45 };
  for (const k of [1, -1]) {
    put(cyl(0.082, 0.082, 0.17, { ...shell, at: [0.086 * k, 0.02, 0], rot: [Math.PI / 2, 0, 0], sides: 30 }));
    put(cyl(0.066, 0.066, 0.008, { color: '#18203a', rough: 0.08, at: [0.086 * k, 0.02, 0.086], rot: [Math.PI / 2, 0, 0], sides: 30 }));
    put(ring(0.07, 0.009, { color: lighter(tint, 0.55), rough: 0.35, at: [0.086 * k, 0.02, 0.089], seg: 30 }));
    put(cyl(0.05, 0.058, 0.04, { color: darker(tint, 0.35), at: [0.086 * k, 0.02, -0.102], rot: [Math.PI / 2, 0, 0], sides: 20 }));
  }
  put(box(0.07, 0.05, 0.09, { color: darker(tint, 0.22), r: 0.012, at: [0, 0.02, -0.01] }));
  put(cyl(0.022, 0.022, 0.06, { ...brass, at: [0, 0.066, -0.02], rot: [0, 0, Math.PI / 2], sides: 18 }));
  put(box(0.14, 0.064, 0.05, { color: '#18203a', rough: 0.2, r: 0.022, at: [0, -0.072, 0.058] }));
  put(cyl(0.048, 0.066, 0.05, { ...dark, at: [0, -0.135, -0.004], sides: 20 }));
  face(put, { eyes: 0.096, brows: 0.099, mouth: 0.087, ink: '#c9ffd8', glow: 0.9, gap: 0.086 });
}

/** A flight helmet with its visor down, for the one who flies along. */
function visorHead(put: Put, tint: string): void {
  const shell = mix(tint, '#f4f6f8', 0.72);
  put(ball(0.168, { color: shell, rough: 0.35, at: [0, 0.03, -0.006], scale: [1, 0.98, 0.95], detail: 30 }));
  put(box(0.27, 0.14, 0.07, { color: '#141b2e', rough: 0.08, r: 0.034, seg: 4, at: [0, 0.028, 0.124] }));
  put(ring(0.166, 0.009, { color: tint, rough: 0.5, at: [0, 0.075, -0.006], rot: [Math.PI / 2, 0, 0], scale: [1, 0.95, 1], seg: 34 }));
  for (const k of [1, -1]) {
    put(cyl(0.05, 0.05, 0.035, { color: tint, rough: 0.5, at: [0.165 * k, 0.01, 0], rot: [0, 0, Math.PI / 2], sides: 22 }));
    put(ball(0.012, { color: '#8fe3ff', glow: 0.8, at: [0.186 * k, 0.01, 0], detail: 8 }));
  }
  put(box(0.15, 0.064, 0.06, { color: '#141b2e', rough: 0.2, r: 0.024, at: [0, -0.074, 0.11] }));
  put(cyl(0.05, 0.068, 0.04, { ...dark, at: [0, -0.146, -0.004], sides: 20 }));
  face(put, { eyes: 0.162, brows: 0.162, mouth: 0.142, ink: '#8fe3ff', glow: 0.95, gap: 0.056 });
}

/** A block of code between two curly braces. */
function bracesHead(put: Put, tint: string): void {
  put(box(0.24, 0.25, 0.17, { color: '#1c2233', rough: 0.35, r: 0.032, seg: 4, at: [0, 0.018, 0] }));
  for (const k of [1, -1]) {
    const path: Vec3[] = [[0.146, 0.178, 0], [0.176, 0.164, 0], [0.182, 0.076, 0], [0.214, 0.02, 0], [0.182, -0.036, 0], [0.176, -0.124, 0], [0.146, -0.138, 0]];
    put(pipe(path.map(([x, y, z]): Vec3 => [x * k, y, z]), 0.016, { color: tint, rough: 0.45, glow: 0.18, seg: 30, sides: 8 }));
  }
  put(cyl(0.05, 0.066, 0.05, { ...dark, at: [0, -0.133, -0.004], sides: 20 }));
  face(put, { eyes: 0.092, brows: 0.092, mouth: 0.092, ink: '#ffd9ad', glow: 0.9, gap: 0.052 });
}

/** A plug: it fits whatever you connect it to. */
function plugHead(put: Put, tint: string): void {
  put(box(0.29, 0.26, 0.19, { color: tint, rough: 0.45, r: 0.09, seg: 5, at: [0, 0.018, 0] }));
  put(box(0.222, 0.196, 0.04, { color: '#f4ecdb', rough: 0.5, r: 0.018, seg: 3, at: [0, 0.018, 0.084] }));
  for (const k of [1, -1]) put(box(0.034, 0.1, 0.02, { color: '#c3cad4', rough: 0.25, metal: 0.85, r: 0.006, at: [0.056 * k, 0.19, -0.004] }));
  put(pipe([[0, -0.04, -0.09], [0.02, -0.1, -0.16], [0.09, -0.17, -0.15], [0.12, -0.26, -0.12]], 0.014, { ...dark, seg: 20, sides: 7 }));
  put(cyl(0.05, 0.066, 0.05, { ...dark, at: [0, -0.135, -0.004], sides: 20 }));
  face(put, { eyes: 0.106, brows: 0.108, mouth: 0.106, ink: '#33220f', whites: true, gap: 0.05 });
}

/** The sun on a good morning, for Claude. */
function sunHead(put: Put, tint: string): void {
  const y = 0.022, warm = mix(tint, '#ffd9b0', 0.66), ray: Look = { color: mix(tint, '#ff8a4c', 0.35), rough: 0.5, glow: 0.22 };
  put(ball(0.14, { color: warm, rough: 0.45, glow: 0.2, at: [0, y, 0], scale: [1, 1, 0.62], detail: 30 }));
  put(ring(0.139, 0.0125, { ...ray, at: [0, y, 0], scale: [1, 1, 1.5], seg: 40 }));
  for (let i = 0; i < 12; i++) {
    const a = (i * Math.PI) / 6, long = i % 2 === 0;
    // None where the neck is.
    if (Math.cos(a) < -0.7) continue;
    const r = long ? 0.192 : 0.18;
    put(cyl(0.0035, long ? 0.03 : 0.021, long ? 0.082 : 0.056, { ...ray, at: [Math.sin(a) * r, y + Math.cos(a) * r, 0], rot: [0, 0, -a], scale: [1, 1, 0.62], sides: 14 }));
  }
  for (const k of [1, -1]) put(ball(0.019, { color: mix(tint, '#ff7d66', 0.45), rough: 0.7, at: [0.086 * k, -0.026, 0.063], scale: [1, 0.72, 0.3], rot: [0, 0.5 * k, 0], detail: 12 }));
  put(cyl(0.05, 0.066, 0.05, { ...dark, at: [0, -0.135, -0.004], sides: 20 }));
  face(put, { eyes: 0.0825, brows: 0.0805, mouth: 0.0765, ink: '#4a1d0c', gap: 0.05, turn: 0.15 });
}

/** A speech bubble, for the one who made chatting with a computer famous. */
function bubbleHead(put: Put, tint: string): void {
  const y = 0.036;
  put(box(0.36, 0.262, 0.16, { color: tint, rough: 0.42, r: 0.075, seg: 6, at: [0, y, 0] }));
  put(box(0.312, 0.214, 0.12, { color: '#f4fbf8', rough: 0.4, glow: 0.06, r: 0.058, seg: 6, at: [0, y, 0.032] }));
  // The tail that points at whoever is speaking.
  put(slab([[-0.14, -0.05], [-0.045, -0.062], [-0.148, -0.158]], 0.05, { color: tint, rough: 0.42, bevel: 0.012, at: [0, 0, -0.025] }));
  // Three dots on the back: still thinking.
  for (const x of [-0.065, 0, 0.065]) put(ball(0.021, { color: '#f4fbf8', rough: 0.4, glow: 0.15, at: [x, y, -0.078], scale: [1, 1, 0.45], detail: 14 }));
  put(cyl(0.05, 0.066, 0.05, { ...dark, at: [0, -0.125, -0.004], sides: 20 }));
  face(put, { eyes: 0.0945, brows: 0.0955, mouth: 0.0945, ink: '#0d3a2d', gap: 0.055 });
}

const twinkle = (up: number, side: number, down: number, waist: number): [number, number][] => [[0, up], [waist, waist], [side, 0], [waist, -waist], [0, -down], [-waist, -waist], [-side, 0], [-waist, waist]];
/** Two stars that belong together, for the one named after the twins. */
function starHead(put: Put, tint: string): void {
  const body = lighter(tint, 0.06), y = 0.02;
  put(slab(twinkle(0.222, 0.212, 0.15, 0.088), 0.05, { color: body, rough: 0.36, glow: 0.16, bevel: 0.03, at: [0, y, -0.03] }));
  put(slab(twinkle(0.19, 0.18, 0.12, 0.08), 0.012, { color: mix(tint, '#eef3ff', 0.74), rough: 0.36, glow: 0.1, bevel: 0.01, at: [0, y, 0.042] }));
  put(pipe([[0.085, 0.115, -0.01], [0.115, 0.17, -0.014], [0.15, 0.2, -0.012]], 0.0045, { ...brass, seg: 12, sides: 6 }));
  put(slab(twinkle(0.056, 0.05, 0.056, 0.02), 0.014, { color: mix(tint, '#eef3ff', 0.5), rough: 0.35, glow: 0.35, bevel: 0.008, at: [0.16, 0.222, -0.019], rot: [0, 0, -0.2] }));
  put(cyl(0.05, 0.066, 0.05, { ...dark, at: [0, -0.137, -0.004], sides: 20 }));
  face(put, { eyes: 0.068, brows: 0.069, mouth: 0.067, ink: '#121c44', whites: true, gap: 0.043 });
}

/** A planet with a ring and a moon. */
function planetHead(put: Put, tint: string): void {
  const y = 0.034, R = 0.148, stone = mix(tint, '#c3cbe0', 0.62);
  put(ball(R, { color: stone, rough: 0.5, at: [0, y, 0], detail: 32 }));
  // Bands of cloud, kept away from the face.
  for (const [lat, tube, c] of [[0.72, 0.01, 0.16], [0.95, 0.007, 0.3], [-0.72, 0.01, 0.2]] as const) put(ring(R * Math.cos(lat) - tube * 0.45, tube, { color: mix(stone, tint, c), rough: 0.6, at: [0, y + R * Math.sin(lat), 0], rot: [Math.PI / 2, 0, 0], seg: 34 }));
  const tilt: Vec3 = [Math.PI / 2 - 0.5, 0.2, 0];
  put(ring(0.213, 0.021, { color: '#d9e0f0', rough: 0.35, metal: 0.25, at: [0, y, 0], rot: tilt, scale: [1, 1, 0.16], seg: 48 }));
  put(ring(0.18, 0.007, { color: mix(tint, '#8f9cc0', 0.6), rough: 0.35, at: [0, y, 0], rot: tilt, scale: [1, 1, 0.3], seg: 48 }));
  put(ball(0.026, { color: '#eef1f8', rough: 0.6, at: [0.15, 0.2, 0.02], detail: 14 }));
  put(ball(0.0075, { color: '#cdd4e4', rough: 0.7, at: [0.158, 0.207, 0.042], scale: [1, 1, 0.4], detail: 8 }));
  put(cyl(0.05, 0.066, 0.05, { ...dark, color: '#4a5060', at: [0, -0.132, -0.004], sides: 20 }));
  face(put, { eyes: 0.139, brows: 0.141, mouth: 0.124, ink: '#15181f', whites: true, gap: 0.05 });
}

/** A rocket that looks out of its window. */
function rocketHead(put: Put, tint: string): void {
  const paint: Look = { color: '#f0f2f7', rough: 0.35 }, trim: Look = { color: mix(tint, '#3c4658', 0.35), rough: 0.4 };
  put(lathe([[0.082, -0.128], [0.108, -0.1], [0.131, -0.03], [0.136, 0.04], [0.124, 0.11], [0.098, 0.17]], { ...paint, sides: 32 }));
  put(lathe([[0.1, 0.166], [0.07, 0.216], [0.032, 0.26], [0.001, 0.28]], { ...trim, sides: 32 }));
  put(ring(0.101, 0.0055, { color: '#ff7a5c', rough: 0.4, glow: 0.2, at: [0, 0.167, 0], rot: [Math.PI / 2, 0, 0], seg: 32 }));
  put(cyl(0.101, 0.101, 0.06, { color: '#9aa6ba', rough: 0.3, metal: 0.6, at: [0, 0.006, 0.104], rot: [Math.PI / 2, 0, 0], sides: 34 }));
  put(ring(0.094, 0.0115, { color: '#cbd3e0', rough: 0.28, metal: 0.6, at: [0, 0.006, 0.136], seg: 36 }));
  put(cyl(0.088, 0.088, 0.01, { color: '#131b30', rough: 0.1, at: [0, 0.006, 0.134], rot: [Math.PI / 2, 0, 0], sides: 32 }));
  for (let i = 0; i < 8; i++) put(ball(0.0055, { color: '#8592a8', rough: 0.3, metal: 0.6, at: [Math.cos(i * 0.785 + 0.39) * 0.094, 0.006 + Math.sin(i * 0.785 + 0.39) * 0.094, 0.147], detail: 7 }));
  const fin: [number, number][] = [[0.1, 0.0], [0.176, -0.1], [0.186, -0.175], [0.1, -0.11]];
  for (const turn of [0, Math.PI, Math.PI / 2]) {
    const g = slab(fin, 0.016, { ...trim, bevel: 0.004, at: [0, 0, -0.008] });
    g.rotateY(turn);
    put(g);
  }
  put(cyl(0.062, 0.078, 0.045, { ...dark, at: [0, -0.146, -0.002], sides: 22 }));
  face(put, { eyes: 0.142, brows: 0.142, mouth: 0.142, ink: '#a9efff', glow: 0.95, gap: 0.04 });
}

/** The helmet of a deep sea diver. */
function diverHead(put: Put, tint: string): void {
  const y = 0.028, shell = mix(tint, '#bfe0ea', 0.42), metal: Look = { color: '#d79a5b', rough: 0.3, metal: 0.72 };
  put(ball(0.163, { color: shell, rough: 0.34, metal: 0.25, at: [0, y, -0.008], detail: 32 }));
  put(cyl(0.106, 0.112, 0.06, { ...metal, at: [0, 0.006, 0.122], rot: [Math.PI / 2, 0, 0], sides: 36 }));
  put(ring(0.1, 0.0135, { ...metal, at: [0, 0.006, 0.153], seg: 38 }));
  put(cyl(0.093, 0.093, 0.01, { color: '#0e2633', rough: 0.08, at: [0, 0.006, 0.15], rot: [Math.PI / 2, 0, 0], sides: 34 }));
  for (let i = 0; i < 10; i++) { const a = (i * Math.PI) / 5; put(ball(0.0068, { color: '#a86f36', rough: 0.35, metal: 0.7, at: [Math.cos(a) * 0.1, 0.006 + Math.sin(a) * 0.1, 0.166], detail: 8 })); }
  for (const k of [1, -1]) {
    put(cyl(0.05, 0.056, 0.03, { ...metal, at: [0.158 * k, 0.03, 0], rot: [0, 0, (-Math.PI / 2) * k], sides: 24 }));
    put(cyl(0.037, 0.037, 0.034, { color: '#0e2633', rough: 0.1, at: [0.159 * k, 0.03, 0], rot: [0, 0, Math.PI / 2], sides: 22 }));
  }
  put(cyl(0.03, 0.038, 0.032, { ...metal, at: [0, 0.196, -0.008], sides: 20 }));
  put(ball(0.017, { ...metal, at: [0, 0.221, -0.008], detail: 12 }));
  put(pipe([[0.06, 0.13, -0.11], [0.12, 0.13, -0.19], [0.15, -0.02, -0.19], [0.13, -0.17, -0.13]], 0.013, { color: '#39424f', rough: 0.7, seg: 22, sides: 8 }));
  put(cyl(0.098, 0.124, 0.03, { ...metal, at: [0, -0.134, -0.006], sides: 30 }));
  face(put, { eyes: 0.158, brows: 0.158, mouth: 0.158, ink: '#a8f0ff', glow: 0.95, gap: 0.044 });
}

/** A kite, which goes where the wind goes. */
function kiteHead(put: Put, tint: string): void {
  const c: [number, number] = [0, 0.045], tips: [number, number][] = [[0, 0.262], [0.196, 0.045], [0, -0.15], [-0.196, 0.045]];
  const cloth = [tint, mix(tint, '#ffe9dc', 0.78), tint, mix(tint, '#ffe9dc', 0.78)];
  tips.forEach((p, i) => put(slab([c, p, tips[(i + 1) % 4]!], 0.03, { color: cloth[i]!, rough: 0.7, bevel: 0.0085, at: [0, 0, 0.0] })));
  const stick: Look = { color: '#8a5f38', rough: 0.7 };
  put(cyl(0.0055, 0.0055, 0.44, { ...stick, at: [0, 0.055, -0.014], sides: 8 }));
  put(cyl(0.0055, 0.0055, 0.41, { ...stick, at: [0, 0.045, -0.016], rot: [0, 0, Math.PI / 2], sides: 8 }));
  for (const [x, yy] of tips) put(ball(0.0105, { ...brass, at: [x * 1.03, c[1] + (yy - c[1]) * 1.03, 0.012], detail: 8 }));
  // The tail with its bows hangs down the back.
  const tail: Vec3[] = [[0, -0.13, -0.02], [0.03, -0.2, -0.13], [-0.03, -0.3, -0.165], [0.04, -0.4, -0.165], [0.0, -0.5, -0.16]];
  put(pipe(tail, 0.0036, { color: '#f4ecdb', rough: 0.8, seg: 30, sides: 6 }));
  [[0.018, -0.225, -0.15], [-0.022, -0.315, -0.17], [0.034, -0.405, -0.17]].forEach(([x, yy, z], i) => {
    for (const k of [1, -1]) put(cyl(0.0035, 0.018, 0.034, { color: cloth[i % 2]!, rough: 0.7, at: [x! + 0.018 * k, yy!, z!], rot: [0, 0, (Math.PI / 2) * k], scale: [1, 1, 0.45], sides: 10 }));
  });
  put(cyl(0.05, 0.066, 0.05, { ...dark, at: [0, -0.137, -0.004], sides: 20 }));
  face(put, { eyes: 0.045, brows: 0.046, mouth: 0.0445, ink: '#3c0c18', whites: true, gap: 0.047 });
}

/** A paper lantern with its light on. */
function lanternHead(put: Put, tint: string): void {
  const y = 0.026, R = 0.17, H = 0.136, paper = mix(tint, '#f6ecff', 0.55), rib: Look = { color: mix(tint, '#f6ecff', 0.16), rough: 0.7 };
  put(ball(R, { color: paper, rough: 0.75, glow: 0.3, at: [0, y, 0], scale: [1, H / R, 1], detail: 32 }));
  for (const h of [-0.105, -0.078, 0.098, 0.118]) put(ring(R * Math.sqrt(1 - (h / H) ** 2), 0.0036, { ...rib, at: [0, y + h, 0], rot: [Math.PI / 2, 0, 0], seg: 40 }));
  // Between those the ribs only run around the back, so that the face stays clear.
  for (const h of [-0.045, -0.01, 0.028, 0.065]) put(ring(R * Math.sqrt(1 - (h / H) ** 2), 0.0036, { ...rib, at: [0, y + h, 0], rot: [Math.PI / 2, 0, Math.PI * 0.82], arc: Math.PI * 1.36, seg: 34 }));
  const cap: Look = { color: '#2b2140', rough: 0.45 };
  put(cyl(0.066, 0.082, 0.026, { ...cap, at: [0, y + H - 0.002, 0], sides: 28 }));
  put(ring(0.083, 0.0048, { ...brass, at: [0, y + H - 0.014, 0], rot: [Math.PI / 2, 0, 0], seg: 32 }));
  put(cyl(0.082, 0.066, 0.026, { ...cap, at: [0, y - H + 0.002, 0], sides: 28 }));
  put(ring(0.083, 0.0048, { ...brass, at: [0, y - H + 0.014, 0], rot: [Math.PI / 2, 0, 0], seg: 32 }));
  put(ring(0.027, 0.0046, { ...brass, at: [0, y + H + 0.034, 0], seg: 20 }));
  put(pipe([[0.078, y + H - 0.008, 0.01], [0.168, y + H - 0.03, 0.03], [0.186, y + H - 0.07, 0.03]], 0.0026, { ...brass, seg: 14, sides: 5 }));
  put(ball(0.0115, { ...brass, at: [0.187, y + H - 0.078, 0.03], detail: 10 }));
  put(cyl(0.0075, 0.0135, 0.07, { color: '#e06a5a', rough: 0.85, at: [0.187, y + H - 0.12, 0.03], sides: 12 }));
  put(cyl(0.05, 0.064, 0.04, { ...dark, at: [0, -0.142, -0.004], sides: 20 }));
  face(put, { eyes: 0.16, brows: 0.157, mouth: 0.145, ink: '#2b1650', whites: true, gap: 0.052 });
}

/** A signpost, which knows the way to every model. */
function signpostHead(put: Put, tint: string): void {
  const wood: Look = { color: '#8f6b4c', rough: 0.8 };
  put(cyl(0.021, 0.024, 0.46, { ...wood, at: [0, 0.065, -0.012], sides: 16 }));
  put(ball(0.03, { color: tint, rough: 0.4, at: [0, 0.3, -0.012], detail: 16 }));
  /** An arrow with a border, `way` to the right or to the left. */
  const board = (y: number, h: number, w: number, way: 1 | -1, color: string, tilt: number, z: number, turn = 0): void => {
    const outline = (g: number): [number, number][] => { const o: [number, number][] = [[-w / 2 - g, h / 2 + g], [w / 2 + g * 0.4, h / 2 + g], [w / 2 + h * 0.52 + g * 1.3, 0], [w / 2 + g * 0.4, -h / 2 - g], [-w / 2 - g, -h / 2 - g]]; return way > 0 ? o : o.map(([x, yy]): [number, number] => [-x, yy]).reverse(); };
    for (const [g, d, c, from] of [[0.009, 0.026, darker(tint, 0.08), 0], [0, 0.007, color, 0.026]] as const) {
      const s = slab(outline(g), d, { color: c, rough: 0.55, glow: 0.05, rot: [0, 0, tilt], at: [0, 0, from] });
      s.rotateY(turn);
      s.translate(0, y, z);
      put(s);
    }
  };
  board(0.038, 0.118, 0.292, 1, mix(tint, '#fff1f8', 0.78), 0, 0.012);
  board(-0.076, 0.078, 0.25, -1, mix(tint, '#fff1f8', 0.6), 0, 0.012);
  board(0.176, 0.05, 0.17, 1, '#f4ecdb', 0.05, -0.006, 0.42);
  put(cyl(0.05, 0.066, 0.045, { ...dark, at: [0, -0.142, -0.006], sides: 20 }));
  face(put, { eyes: 0.049, brows: 0.05, mouth: 0.048, ink: '#3d0f2b', whites: true, gap: 0.056 });
}

/** A little house: this one never leaves home. */
function houseHead(put: Put, tint: string): void {
  const wall = '#f6eedd', roof: Look = { color: tint, rough: 0.7 };
  put(box(0.292, 0.216, 0.2, { color: wall, rough: 0.8, r: 0.014, seg: 2, at: [0, -0.008, 0] }));
  put(slab([[-0.14, 0.09], [0.14, 0.09], [0, 0.206]], 0.18, { color: wall, rough: 0.8, at: [0, 0, -0.09] }));
  // Two roofs that lean on each other, with rows of tiles.
  for (const k of [1, -1]) {
    put(box(0.238, 0.024, 0.262, { ...roof, r: 0.007, seg: 2, at: [0.093 * k, 0.16, 0.004], rot: [0, 0, -0.69 * k] }));
    for (const i of [-1, 0, 1]) put(box(0.01, 0.009, 0.262, { color: darker(tint, 0.2), rough: 0.7, r: 0.003, at: [(0.1 + i * 0.056) * k, 0.1695 - i * 0.046, 0.004], rot: [0, 0, -0.69 * k] }));
  }
  put(cyl(0.013, 0.013, 0.27, { color: darker(tint, 0.15), rough: 0.7, at: [0, 0.232, 0.004], rot: [Math.PI / 2, 0, 0], sides: 12 }));
  put(box(0.05, 0.1, 0.05, { color: '#b5654c', rough: 0.85, r: 0.004, at: [0.098, 0.226, -0.03] }));
  put(box(0.062, 0.016, 0.062, { color: '#8e4a36', rough: 0.85, r: 0.004, at: [0.098, 0.28, -0.03] }));
  for (const [x, y, r] of [[0.1, 0.312, 0.016], [0.113, 0.338, 0.021], [0.101, 0.37, 0.026]] as const) put(ball(r, { color: '#ffffff', rough: 1, glow: 0.12, at: [x, y, -0.03], detail: 12 }));
  for (const k of [1, -1]) {
    put(box(0.08, 0.084, 0.01, { color: tint, rough: 0.55, r: 0.004, at: [0.062 * k, 0.013, 0.1] }));
    put(box(0.066, 0.07, 0.012, { color: '#bfe2f2', rough: 0.2, r: 0.003, at: [0.062 * k, 0.013, 0.1015] }));
    put(box(0.084, 0.018, 0.026, { color: darker(tint, 0.1), rough: 0.7, r: 0.004, at: [0.062 * k, -0.034, 0.11] }));
    for (let i = 0; i < 4; i++) put(ball(0.0105, { color: i % 2 ? '#e0604f' : '#5f9f58', rough: 0.8, at: [(0.036 + i * 0.0175) * k, -0.021, 0.113], detail: 8 }));
  }
  put(cyl(0.05, 0.066, 0.045, { ...dark, at: [0, -0.137, -0.004], sides: 20 }));
  face(put, { eyes: 0.11, brows: 0.106, mouth: 0.1035, ink: '#3a2413', whites: true, gap: 0.062 });
}

const MAKE: Record<Exclude<Head, 'person'>, (put: Put, tint: string) => void> = {
  screen: screenHead, book: bookHead, bulb: bulbHead, radio: radioHead, crate: crateHead, globe: globeHead, lens: lensHead, visor: visorHead, braces: bracesHead, plug: plugHead,
  sun: sunHead, bubble: bubbleHead, star: starHead, planet: planetHead, rocket: rocketHead, diver: diverHead, kite: kiteHead, lantern: lanternHead, signpost: signpostHead, house: houseHead,
};

export function thingHead(kind: Exclude<Head, 'person'>, tint: string, put: Put): void {
  MAKE[kind](put, tint);
}

/** A soft collar that hides where the thing sits on the neck. */
export const collar = (color: string): THREE.BufferGeometry => {
  const g = new THREE.TorusGeometry(0.058, 0.0155, segs(10, 5), segs(22, 8));
  return finish(g, { color: lighter(color, 0.12), rough: 0.8, at: [0, -0.166, -0.004] as Vec3, rot: [Math.PI / 2, 0, 0] });
};
