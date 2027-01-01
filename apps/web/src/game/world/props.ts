import * as THREE from 'three';
import { DESK_DEPTH, DESK_WIDTH, seededRandom } from '@agentverse/shared';
import { ball, box, capsule, cyl, darker, finish, join, lathe, lighter, mix, move, pipe, ring, withDetail, type Look, type Vec3 } from '../kit/geo.ts';

/* Furniture. Each piece stands on y = 0 at the origin; its front faces +z. */

const OAK = '#c89b6a', WALNUT = '#7b5236', DARK = '#262c39', STEEL = '#aeb7c4', WHITE = '#f2f3f1', PLASTIC = '#333b4b', LEAF = '#3f8f57';
const wood: Look = { color: OAK, rough: 0.55 };
const steel: Look = { color: STEEL, rough: 0.32, metal: 0.75 };
const dark: Look = { color: DARK, rough: 0.5 };

export interface PropDef {
  build: () => THREE.BufferGeometry;
  /** Width, depth and height that block the way. Leave out for things you can walk through. */
  solid?: [w: number, d: number, h: number];
  shadow?: boolean;
  /** Stands or hangs against a wall. Not drawn from behind, so it never blocks the view through a lowered wall. */
  wall?: boolean;
}

/* ---------- desks and screens ---------- */

export const SCREEN_W = 0.62;
export const SCREEN_H = 0.366;
/** Centre, yaw and pitch of the five screens. The person looks towards +z, so screens face -z. */
export const SCREENS: { at: Vec3; yaw: number; pitch: number }[] = [
  { at: [0.335, 1.445, 0.215], yaw: 0.13, pitch: 0.17 },
  { at: [0, 1.045, 0.23], yaw: 0, pitch: 0 },
  { at: [0.655, 1.045, 0.125], yaw: 0.36, pitch: 0 },
  { at: [-0.655, 1.045, 0.125], yaw: -0.36, pitch: 0 },
  { at: [-0.335, 1.445, 0.215], yaw: -0.13, pitch: 0.17 },
];

function monitor(s: (typeof SCREENS)[number]): THREE.BufferGeometry[] {
  const m = new THREE.Matrix4().compose(new THREE.Vector3(...s.at), new THREE.Quaternion().setFromEuler(new THREE.Euler(s.pitch, s.yaw + Math.PI, 0, 'YXZ')), new THREE.Vector3(1, 1, 1));
  return [box(SCREEN_W + 0.03, SCREEN_H + 0.03, 0.022, { color: '#1a1e28', rough: 0.35, r: 0.008, at: [0, 0, -0.0135] }), box(0.3, 0.2, 0.03, { color: '#232936', rough: 0.5, r: 0.012, at: [0, 0, -0.032] })].map((g) => g.applyMatrix4(m));
}

function desk(): THREE.BufferGeometry {
  const w = DESK_WIDTH - 0.08, d = DESK_DEPTH, keys: THREE.BufferGeometry[] = [];
  for (let r = 0; r < 4; r++) keys.push(box(0.4, 0.008, 0.023, { color: r === 3 ? '#5b6476' : '#4a5264', rough: 0.6, r: 0.003, at: [0, 0.761, -0.325 + r * 0.031] }));
  return join([
    box(w, 0.036, d, { color: '#ffffff', tint: 1, rough: 0.5, r: 0.012, seg: 2, at: [0, 0.722, 0] }),
    ...[1, -1].flatMap((k) => [
      box(0.05, 0.03, d - 0.1, { ...dark, r: 0.008, at: [k * (w / 2 - 0.12), 0.69, 0] }),
      box(0.05, 0.69, 0.05, { ...dark, r: 0.008, at: [k * (w / 2 - 0.12), 0.35, 0] }),
      box(0.06, 0.028, d - 0.06, { ...dark, r: 0.01, at: [k * (w / 2 - 0.12), 0.014, 0] }),
    ]),
    box(w - 0.3, 0.07, 0.12, { ...dark, r: 0.01, at: [0, 0.655, 0.28] }),
    box(w - 0.24, 0.3, 0.016, { color: '#d8dee7', rough: 0.8, at: [0, 0.53, 0.36] }),
    // The arm that carries the screens.
    box(0.34, 0.018, 0.2, { ...dark, r: 0.008, at: [0, 0.748, 0.285] }),
    cyl(0.022, 0.026, 0.72, { ...steel, at: [0, 1.1, 0.33], sides: 12 }),
    box(1.28, 0.026, 0.026, { ...dark, r: 0.006, at: [0, 1.045, 0.305] }),
    box(0.68, 0.026, 0.026, { ...dark, r: 0.006, at: [0, 1.42, 0.31] }),
    ...SCREENS.flatMap(monitor),
    box(0.44, 0.016, 0.155, { color: '#39414f', rough: 0.55, r: 0.007, at: [0, 0.75, -0.28] }),
    ...keys,
    box(0.26, 0.004, 0.22, { color: '#ffffff', tint: 0, rough: 0.9, r: 0.002, at: [-0.4, 0.742, -0.27] }),
    ball(0.032, { color: '#2c3341', rough: 0.35, at: [-0.38, 0.752, -0.27], scale: [0.95, 0.62, 1.6], detail: 14 }),
    // Computer under the desk, with a light that says it is on.
    box(0.2, 0.44, 0.44, { color: '#2a303d', rough: 0.45, r: 0.014, at: [0.7, 0.25, 0.08] }),
    box(0.012, 0.3, 0.012, { color: '#7fd4ff', glow: 1, at: [0.7, 0.27, -0.143] }),
    // Mug
    cyl(0.038, 0.034, 0.088, { color: '#e8ecf2', rough: 0.35, at: [0.42, 0.785, -0.26], sides: 14 }),
    cyl(0.033, 0.033, 0.004, { color: '#3d2314', rough: 0.2, at: [0.42, 0.826, -0.26], sides: 14 }),
    ring(0.024, 0.006, { color: '#e8ecf2', rough: 0.35, at: [0.463, 0.785, -0.26], seg: 12 }),
    box(0.2, 0.014, 0.27, { color: '#f3f4f1', rough: 0.9, at: [0.68, 0.748, -0.26], rot: [0, 0.18, 0] }),
    capsule(0.0045, 0.12, { color: '#2b59c3', at: [0.7, 0.759, -0.26], rot: [Math.PI / 2, 0, 0.6], sides: 6 }),
  ]);
}

function officeChair(): THREE.BufferGeometry {
  const c: Look = { color: '#ffffff', tint: 1, rough: 0.85 };
  return join([
    box(0.5, 0.085, 0.48, { ...c, r: 0.036, seg: 3, at: [0, 0.44, 0.02] }),
    box(0.46, 0.56, 0.07, { ...c, r: 0.032, seg: 3, at: [0, 0.83, -0.25], rot: [-0.12, 0, 0] }),
    box(0.36, 0.17, 0.06, { ...c, r: 0.028, seg: 3, at: [0, 1.19, -0.292], rot: [-0.08, 0, 0] }),
    box(0.07, 0.5, 0.035, { ...dark, r: 0.012, at: [0, 0.66, -0.29], rot: [-0.12, 0, 0] }),
    box(0.3, 0.04, 0.3, { ...dark, r: 0.012, at: [0, 0.385, 0] }),
    ...[1, -1].flatMap((k) => [box(0.055, 0.03, 0.26, { color: PLASTIC, rough: 0.6, r: 0.012, at: [k * 0.285, 0.65, -0.02] }), box(0.03, 0.24, 0.045, { ...dark, r: 0.01, at: [k * 0.285, 0.53, -0.06] }), box(0.12, 0.025, 0.045, { ...dark, r: 0.008, at: [k * 0.235, 0.415, -0.06] })]),
    cyl(0.026, 0.026, 0.24, { ...steel, at: [0, 0.26, 0], sides: 10 }),
    ...Array.from({ length: 5 }, (_, i) => {
      const a = (i / 5) * Math.PI * 2;
      return [box(0.045, 0.032, 0.29, { ...dark, r: 0.01, at: [Math.sin(a) * 0.15, 0.1, Math.cos(a) * 0.15], rot: [0.09, a, 0] }), ball(0.03, { color: '#14171f', rough: 0.4, at: [Math.sin(a) * 0.285, 0.03, Math.cos(a) * 0.285], detail: 8 })];
    }).flat(),
  ]);
}

function ceoDesk(): THREE.BufferGeometry {
  const t: Look = { color: WALNUT, rough: 0.38 };
  return join([
    box(2.9, 0.06, 1.15, { ...t, r: 0.016, seg: 2, at: [0, 0.75, 0] }),
    box(2.8, 0.02, 1.05, { color: '#d6a24a', rough: 0.35, metal: 0.55, at: [0, 0.712, 0] }),
    ...[1, -1].map((k) => box(0.62, 0.7, 0.92, { ...t, color: darker(WALNUT, 0.1), r: 0.014, at: [k * 1.02, 0.35, 0] })),
    ...[1, -1].flatMap((k) => [0.56, 0.33, 0.12].map((y) => box(0.54, 0.19, 0.012, { ...t, color: lighter(WALNUT, 0.05), r: 0.004, at: [k * 1.02, y, -0.466] }))),
    ...[1, -1].flatMap((k) => [0.56, 0.33, 0.12].map((y) => box(0.16, 0.014, 0.016, { color: '#d6a24a', rough: 0.3, metal: 0.7, at: [k * 1.02, y, -0.48] }))),
    box(1.44, 0.56, 0.03, { ...t, color: darker(WALNUT, 0.1), at: [0, 0.42, 0.4] }),
    box(0.95, 0.006, 0.46, { color: '#1f3b2f', rough: 0.85, r: 0.003, at: [0, 0.784, -0.24] }),
    box(0.44, 0.016, 0.155, { color: '#e7eaef', rough: 0.4, r: 0.007, at: [0, 0.794, -0.2] }),
    ball(0.032, { color: '#e7eaef', rough: 0.3, at: [-0.33, 0.796, -0.2], scale: [0.95, 0.62, 1.6], detail: 14 }),
    // Three wide screens
    ...[-1, 0, 1].flatMap((k) => {
      const g = [box(0.8, 0.47, 0.022, { color: '#161a23', rough: 0.3, r: 0.008, at: [0, 1.1, 0] }), box(0.06, 0.16, 0.03, { ...steel, at: [0, 0.85, 0.02] }), box(0.26, 0.012, 0.18, { ...steel, r: 0.005, at: [0, 0.786, 0.02] })];
      return g.map((x) => move(x, [k * 0.79, 0, 0.24 - Math.abs(k) * 0.12], k * 0.32));
    }),
    // Name plate and lamp
    box(0.4, 0.07, 0.05, { color: '#d6a24a', rough: 0.3, metal: 0.7, r: 0.006, at: [0.72, 0.815, 0.44] }),
    cyl(0.075, 0.085, 0.02, { color: '#d6a24a', rough: 0.3, metal: 0.7, at: [-1.2, 0.79, 0.1] }),
    cyl(0.01, 0.01, 0.36, { color: '#d6a24a', rough: 0.3, metal: 0.7, at: [-1.2, 0.97, 0.1], sides: 8 }),
    capsule(0.055, 0.2, { color: '#2f7a5a', rough: 0.25, glow: 0.35, at: [-1.2, 1.16, 0.06], rot: [0, 0, Math.PI / 2], sides: 12 }),
  ]);
}

function ceoChair(): THREE.BufferGeometry {
  const c: Look = { color: '#3a2418', rough: 0.45 };
  return join([
    box(0.6, 0.12, 0.56, { ...c, r: 0.05, seg: 3, at: [0, 0.46, 0.02] }),
    box(0.58, 0.86, 0.12, { ...c, r: 0.055, seg: 3, at: [0, 0.95, -0.28], rot: [-0.13, 0, 0] }),
    ...[-0.16, 0.02, 0.2].map((y) => box(0.5, 0.012, 0.13, { color: '#24150d', rough: 0.6, at: [0, 0.96 + y, -0.276 - y * 0.12], rot: [-0.13, 0, 0] })),
    ...[1, -1].flatMap((k) => [box(0.085, 0.055, 0.34, { ...c, r: 0.024, seg: 2, at: [k * 0.34, 0.69, -0.02] }), box(0.035, 0.22, 0.05, { color: '#d6a24a', metal: 0.7, rough: 0.3, r: 0.01, at: [k * 0.34, 0.56, -0.05] })]),
    cyl(0.03, 0.03, 0.26, { ...steel, at: [0, 0.27, 0], sides: 10 }),
    ...Array.from({ length: 5 }, (_, i) => {
      const a = (i / 5) * Math.PI * 2;
      return [box(0.05, 0.035, 0.31, { color: '#d6a24a', metal: 0.7, rough: 0.3, r: 0.01, at: [Math.sin(a) * 0.16, 0.1, Math.cos(a) * 0.16], rot: [0.09, a, 0] }), ball(0.032, { color: '#14171f', at: [Math.sin(a) * 0.305, 0.032, Math.cos(a) * 0.305], detail: 8 })];
    }).flat(),
  ]);
}

/* ---------- seating ---------- */

function sofa(seats: number): THREE.BufferGeometry {
  const w = seats * 0.72 + 0.36, c: Look = { color: '#ffffff', tint: 1, rough: 0.92 };
  return join([
    box(w, 0.24, 0.84, { ...c, r: 0.05, seg: 2, at: [0, 0.27, 0] }),
    box(w - 0.3, 0.5, 0.2, { ...c, r: 0.08, seg: 3, at: [0, 0.6, -0.33], rot: [-0.12, 0, 0] }),
    ...[1, -1].map((k) => box(0.18, 0.4, 0.86, { ...c, r: 0.07, seg: 3, at: [k * (w / 2 - 0.09), 0.44, 0] })),
    ...Array.from({ length: seats }, (_, i) => box(0.7, 0.15, 0.6, { ...c, r: 0.055, seg: 3, at: [(i - (seats - 1) / 2) * 0.72, 0.44, 0.07] })),
    ...[1, -1].flatMap((k) => [0.32, -0.32].map((z) => cyl(0.022, 0.016, 0.15, { color: WALNUT, at: [k * (w / 2 - 0.12), 0.075, z], sides: 8 }))),
    box(0.34, 0.34, 0.12, { color: '#ffd23f', rough: 0.95, r: 0.055, seg: 3, at: [w / 2 - 0.42, 0.62, -0.12], rot: [-0.35, -0.2, 0.12] }),
  ]);
}

const beanBag = (): THREE.BufferGeometry => {
  const g = ball(0.46, { color: '#ffffff', tint: 1, rough: 0.95, at: [0, 0.3, 0], scale: [1, 0.72, 1.05], detail: 22 });
  const p = g.attributes.position!;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    // A dent to sit in, a flat bottom and a raised back.
    const dent = Math.exp(-(x * x + (z - 0.08) ** 2) * 11) * 0.17;
    p.setXYZ(i, x, Math.max(0.01, y - (y > 0.3 ? dent : 0) + (z < -0.05 && y > 0.25 ? -z * 0.32 : 0)), z);
  }
  g.computeVertexNormals();
  return g;
};

const bench = (): THREE.BufferGeometry =>
  join([
    box(1.7, 0.09, 0.42, { color: '#ffffff', tint: 1, rough: 0.9, r: 0.035, at: [0, 0.425, 0] }),
    box(1.7, 0.035, 0.44, { ...wood, r: 0.01, at: [0, 0.362, 0] }),
    ...[-0.7, 0.7].map((x) => box(0.05, 0.34, 0.38, { ...dark, at: [x, 0.17, 0] })),
  ]);
const stool = (): THREE.BufferGeometry => join([cyl(0.19, 0.18, 0.05, { color: '#ffffff', tint: 1, rough: 0.6, at: [0, 0.645, 0], sides: 22 }), ...[0, 1, 2, 3].map((i) => { const a = (i / 4) * Math.PI * 2 + Math.PI / 4; return pipe([[Math.sin(a) * 0.12, 0.62, Math.cos(a) * 0.12], [Math.sin(a) * 0.2, 0, Math.cos(a) * 0.2]], 0.013, { ...dark, seg: 2, sides: 6 }); }), ring(0.165, 0.008, { ...steel, at: [0, 0.24, 0], rot: [Math.PI / 2, 0, 0] })]);

const meetingChair = (): THREE.BufferGeometry => join([
  box(0.48, 0.07, 0.46, { color: '#ffffff', tint: 1, rough: 0.8, r: 0.03, seg: 3, at: [0, 0.45, 0.01] }),
  box(0.46, 0.44, 0.055, { color: '#ffffff', tint: 1, rough: 0.8, r: 0.026, seg: 3, at: [0, 0.76, -0.22], rot: [-0.14, 0, 0] }),
  ...[1, -1].flatMap((k) => [pipe([[k * 0.2, 0.43, 0.17], [k * 0.24, 0.01, 0.22]], 0.013, { ...steel, seg: 2, sides: 6 }), pipe([[k * 0.2, 0.43, -0.17], [k * 0.24, 0.01, -0.23]], 0.013, { ...steel, seg: 2, sides: 6 })]),
]);

/* ---------- tables ---------- */

export function meetingTable(w: number, d: number): THREE.BufferGeometry {
  return join([
    box(w, 0.045, d, { ...wood, r: 0.02, seg: 2, at: [0, 0.735, 0] }),
    box(w - 0.5, 0.03, 0.16, { ...dark, r: 0.008, at: [0, 0.7, 0] }),
    ...[1, -1].flatMap((k) => [box(0.09, 0.7, d * 0.5, { ...dark, r: 0.02, at: [k * (w / 2 - 0.5), 0.36, 0] }), box(0.18, 0.03, d * 0.72, { ...dark, r: 0.012, at: [k * (w / 2 - 0.5), 0.015, 0] })]),
    box(0.42, 0.012, 0.14, { color: '#1b202b', rough: 0.4, r: 0.005, at: [0, 0.763, 0] }),
    cyl(0.07, 0.08, 0.035, { color: '#2a303d', rough: 0.5, at: [w * 0.22, 0.775, 0] }),
    ...[-0.3, 0.3].map((k) => box(0.21, 0.01, 0.29, { color: '#f5f5f2', rough: 0.95, at: [k * w, 0.763, d * 0.24 * Math.sign(k)], rot: [0, k, 0] })),
  ]);
}

const coffeeTable = (): THREE.BufferGeometry => join([
  cyl(0.44, 0.44, 0.035, { ...wood, at: [0, 0.38, 0], sides: 34 }),
  ...[0, 1, 2].map((i) => { const a = (i / 3) * Math.PI * 2; return pipe([[Math.sin(a) * 0.3, 0.37, Math.cos(a) * 0.3], [Math.sin(a) * 0.36, 0, Math.cos(a) * 0.36]], 0.016, { ...dark, seg: 2, sides: 6 }); }),
  box(0.22, 0.02, 0.29, { color: '#c94f4a', rough: 0.7, r: 0.003, at: [0.08, 0.408, 0.05], rot: [0, 0.4, 0] }),
  box(0.2, 0.018, 0.27, { color: '#2f5fc4', rough: 0.7, r: 0.003, at: [0.07, 0.427, 0.04], rot: [0, 0.15, 0] }),
  lathe([[0, 0], [0.05, 0], [0.06, 0.05], [0.035, 0.11], [0.045, 0.13], [0.038, 0.13], [0, 0.1]], { color: '#e9eef4', rough: 0.3, at: [-0.16, 0.398, -0.1] }),
]);

const roundTable = (): THREE.BufferGeometry => join([
  cyl(0.55, 0.55, 0.035, { color: WHITE, rough: 0.4, at: [0, 0.9, 0], sides: 36 }),
  cyl(0.035, 0.035, 0.88, { ...steel, at: [0, 0.45, 0] }),
  lathe([[0, 0], [0.3, 0], [0.3, 0.018], [0.05, 0.05], [0, 0.05]], { ...dark, sides: 28 }),
]);

function pingPong(): THREE.BufferGeometry {
  const w = 2.4, d = 1.34;
  return join([
    box(w, 0.035, d, { color: '#1f5a9e', rough: 0.45, r: 0.006, at: [0, 0.76, 0] }),
    ...[1, -1].map((k) => box(w, 0.003, 0.018, { color: '#f4f6f8', at: [0, 0.779, k * (d / 2 - 0.012)] })),
    ...[1, -1].map((k) => box(0.018, 0.003, d, { color: '#f4f6f8', at: [k * (w / 2 - 0.012), 0.779, 0] })),
    box(w, 0.003, 0.012, { color: '#f4f6f8', at: [0, 0.779, 0] }),
    box(0.012, 0.13, d + 0.2, { color: '#e8edf3', rough: 0.9, at: [0, 0.845, 0] }),
    box(0.016, 0.014, d + 0.2, { color: '#ffffff', at: [0, 0.915, 0] }),
    ...[1, -1].flatMap((k) => [1, -1].map((j) => box(0.05, 0.75, 0.05, { ...dark, r: 0.01, at: [k * (w / 2 - 0.35), 0.375, j * (d / 2 - 0.2)] }))),
    ...[[-0.75, -0.3, '#c94f4a'], [0.8, 0.32, '#24324d']].flatMap(([x, z, c]) => [cyl(0.078, 0.078, 0.012, { color: c as string, at: [x as number, 0.785, z as number], sides: 20 }), box(0.03, 0.014, 0.11, { ...wood, r: 0.005, at: [x as number, 0.785, (z as number) + 0.12] })]),
    ball(0.02, { color: '#ffffff', at: [-0.55, 0.798, -0.1], detail: 10 }),
  ]);
}

/* ---------- kitchen ---------- */

function kitchenRun(): THREE.BufferGeometry {
  const W = 3.6, front = '#3d6b63';
  return join([
    box(W, 0.86, 0.6, { color: front, rough: 0.6, r: 0.006, at: [0, 0.45, 0] }),
    box(W, 0.08, 0.52, { ...dark, at: [0, 0.04, -0.02] }),
    box(W + 0.04, 0.045, 0.66, { color: '#ece8df', rough: 0.3, r: 0.01, at: [0, 0.905, 0.01] }),
    ...Array.from({ length: 6 }, (_, i) => box(W / 6 - 0.02, 0.74, 0.016, { color: lighter(front, 0.07), rough: 0.55, r: 0.006, at: [-W / 2 + (i + 0.5) * (W / 6), 0.47, 0.303] })),
    ...Array.from({ length: 6 }, (_, i) => box(0.16, 0.014, 0.02, { color: '#d6a24a', metal: 0.7, rough: 0.3, at: [-W / 2 + (i + 0.5) * (W / 6), 0.79, 0.32] })),
    box(W, 0.52, 0.012, { color: '#dfe7e6', rough: 0.25, at: [0, 1.19, -0.294] }),
    ...Array.from({ length: 4 }, (_, i) => box(0.72, 0.6, 0.32, { color: WHITE, rough: 0.5, r: 0.008, at: [-1.44 + i * 0.74 + 0.02, 1.85, -0.14] })),
    // Sink
    box(0.56, 0.012, 0.4, { ...steel, at: [0.35, 0.93, 0.02] }),
    box(0.48, 0.01, 0.32, { color: '#7c8794', metal: 0.7, rough: 0.35, at: [0.35, 0.934, 0.02] }),
    pipe([[0.35, 0.93, -0.18], [0.35, 1.2, -0.18], [0.35, 1.23, -0.08], [0.35, 1.13, 0.0]], 0.013, { ...steel, seg: 16 }),
    // Microwave
    box(0.5, 0.29, 0.36, { color: '#d7dce3', rough: 0.35, metal: 0.3, r: 0.012, at: [1.4, 1.073, -0.05] }),
    box(0.33, 0.2, 0.01, { color: '#171b24', rough: 0.15, at: [1.35, 1.073, 0.133] }),
    box(0.05, 0.03, 0.008, { color: '#7fe0b0', glow: 1, at: [1.585, 1.14, 0.133] }),
    // Fruit
    lathe([[0, 0], [0.07, 0], [0.15, 0.08], [0.14, 0.085], [0.06, 0.015], [0, 0.015]], { color: '#e9eef4', rough: 0.3, at: [-0.35, 0.928, 0.05] }),
    ...[['#d9532f', -0.05, 0.02], ['#e2a33b', 0.04, 0.05], ['#8fae3a', 0.0, -0.05], ['#d9532f', 0.05, -0.02]].map(([c, x, z]) => ball(0.043, { color: c as string, rough: 0.45, at: [-0.35 + (x as number), 0.99, 0.05 + (z as number)], detail: 12 })),
  ]);
}
const coffeeMachine = (): THREE.BufferGeometry => join([
  box(0.4, 0.14, 0.42, { color: '#2a303d', rough: 0.35, r: 0.014, at: [0, 0.07, 0] }),
  box(0.4, 0.36, 0.2, { color: '#c0392f', rough: 0.3, r: 0.016, at: [0, 0.29, -0.11] }),
  box(0.4, 0.12, 0.4, { color: '#c0392f', rough: 0.3, r: 0.02, at: [0, 0.44, -0.01] }),
  box(0.34, 0.01, 0.3, { ...steel, at: [0, 0.505, -0.02] }),
  ...[-0.09, 0.09].flatMap((x) => [cyl(0.032, 0.026, 0.05, { ...steel, at: [x, 0.36, 0.08], sides: 12 }), capsule(0.011, 0.1, { color: '#20242e', at: [x, 0.355, 0.17], rot: [Math.PI / 2, 0, 0], sides: 8 })]),
  box(0.34, 0.012, 0.2, { ...steel, at: [0, 0.147, 0.08] }),
  cyl(0.03, 0.026, 0.06, { color: '#ffffff', rough: 0.3, at: [-0.09, 0.185, 0.08], sides: 12 }),
  cyl(0.055, 0.045, 0.14, { color: '#6b4a34', rough: 0.2, at: [0.09, 0.57, -0.08], sides: 14 }),
  ball(0.011, { color: '#7fe0b0', glow: 1, at: [-0.14, 0.45, 0.192], detail: 8 }),
  ball(0.011, { color: '#ffb03b', glow: 1, at: [-0.1, 0.45, 0.192], detail: 8 }),
]);
const fridge = (): THREE.BufferGeometry => join([
  box(0.78, 1.9, 0.68, { color: '#dfe5ea', rough: 0.3, metal: 0.25, r: 0.02, seg: 2, at: [0, 0.96, 0] }),
  box(0.76, 0.006, 0.02, { color: '#8a94a3', at: [0, 1.24, 0.341] }),
  ...[[1.52, 0.42], [0.9, 0.5]].map(([y, h]) => box(0.022, h as number, 0.03, { ...steel, r: 0.008, at: [-0.32, y as number, 0.36] })),
  box(0.12, 0.09, 0.004, { color: '#ffd23f', at: [0.12, 1.5, 0.343], rot: [0, 0, 0.08] }),
  box(0.1, 0.13, 0.004, { color: '#f4f6f8', at: [0.22, 1.42, 0.343], rot: [0, 0, -0.05] }),
  box(0.09, 0.09, 0.004, { color: '#8fd0b0', at: [0.05, 1.37, 0.343], rot: [0, 0, 0.12] }),
]);

/* ---------- things that make an office ---------- */

function bookshelf(): THREE.BufferGeometry {
  const r = seededRandom(11), W = 1.5, H = 2.1, D = 0.34, out: THREE.BufferGeometry[] = [];
  const c: Look = { color: OAK, rough: 0.6 };
  for (const k of [1, -1]) out.push(box(0.03, H, D, { ...c, at: [k * (W / 2 - 0.015), H / 2, 0] }));
  for (let i = 0; i <= 5; i++) out.push(box(W, 0.028, D, { ...c, at: [0, 0.05 + i * ((H - 0.08) / 5), 0] }));
  out.push(box(W, H, 0.012, { color: darker(OAK, 0.18), rough: 0.8, at: [0, H / 2, -D / 2 + 0.006] }));
  const cols = ['#2f5fc4', '#c94f4a', '#e2a33b', '#3f8f6b', '#7a5bb0', '#e9e6df', '#24324d', '#d77fa1'];
  for (let i = 0; i < 5; i++) {
    let x = -W / 2 + 0.05;
    const y = 0.066 + i * ((H - 0.08) / 5);
    while (x < W / 2 - 0.1) {
      if (r() < 0.12) {
        x += 0.12 + r() * 0.16;
        continue;
      }
      const w = 0.022 + r() * 0.03, h = 0.2 + r() * 0.12;
      out.push(box(w, h, 0.2 + r() * 0.05, { color: cols[Math.floor(r() * cols.length)]!, rough: 0.8, at: [x + w / 2, y + h / 2, 0.02], rot: [0, 0, r() < 0.1 ? 0.14 : 0] }));
      x += w + 0.003;
    }
  }
  out.push(ball(0.07, { color: '#5aa1c9', rough: 0.4, at: [0.5, H + 0.09, 0], detail: 16 }), cyl(0.05, 0.06, 0.02, { ...dark, at: [0.5, H + 0.01, 0] }));
  return join(out);
}

function leaf(len: number, wide: number, look: Look, bend = 0.5): THREE.BufferGeometry {
  const g = new THREE.PlaneGeometry(wide, len, 2, 5);
  const p = g.attributes.position!;
  for (let i = 0; i < p.count; i++) {
    const v = (p.getY(i) + len / 2) / len, taper = Math.sin(Math.min(1, v * 1.05 + 0.08) * Math.PI) ** 0.7;
    const x = p.getX(i) * taper;
    p.setXYZ(i, x, Math.sin(v * bend * 1.4) * len / (bend * 1.4), -(1 - Math.cos(v * bend * 1.4)) * len / (bend * 1.4) + Math.abs(x) * 0.35);
  }
  g.computeVertexNormals();
  const back = g.clone();
  back.setIndex([...back.index!.array].reverse());
  const bn = back.attributes.normal!;
  for (let i = 0; i < bn.count; i++) bn.setXYZ(i, -bn.getX(i), -bn.getY(i), -bn.getZ(i));
  return join([g, back].map((x) => {
    const { at, rot, scale, ...paint } = look;
    void at; void rot; void scale;
    return finishLeaf(x, paint);
  }));
}
function finishLeaf(g: THREE.BufferGeometry, l: Look): THREE.BufferGeometry {
  const n = g.attributes.position!.count, c = new THREE.Color(l.color), cols = new Float32Array(n * 3), s = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) {
    cols.set([c.r, c.g, c.b], i * 3);
    s.set([0.6, 0, 0, 0], i * 4);
  }
  g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  g.setAttribute('aSurface', new THREE.BufferAttribute(s, 4));
  g.deleteAttribute('uv');
  return g;
}

function plantTall(): THREE.BufferGeometry {
  const r = seededRandom(5), out: THREE.BufferGeometry[] = [
    lathe([[0, 0], [0.19, 0], [0.235, 0.4], [0.22, 0.4], [0.2, 0.36], [0, 0.36]], { color: '#e7e3da', rough: 0.7, sides: 24 }),
    cyl(0.2, 0.2, 0.01, { color: '#4a3527', rough: 1, at: [0, 0.362, 0] }),
  ];
  for (let s = 0; s < 3; s++) {
    const a0 = (s / 3) * 6.28, top: Vec3 = [Math.sin(a0) * 0.13, 1.15 + s * 0.24, Math.cos(a0) * 0.13];
    out.push(pipe([[Math.sin(a0) * 0.05, 0.36, Math.cos(a0) * 0.05], [Math.sin(a0) * 0.1, 0.8, Math.cos(a0) * 0.1], top], 0.014, { color: '#6b513a', seg: 6, sides: 6 }));
    for (let i = 0; i < 8; i++) {
      const y = 0.72 + (i / 8) * (top[1] - 0.62), a = a0 + i * 2.4, len = 0.3 + r() * 0.12;
      out.push(leaf(len, 0.2, { color: mix(LEAF, i % 3 ? '#2c6e42' : '#6fb163', r() * 0.6) }, 0.9).rotateX(0.75 + r() * 0.4).rotateY(a).translate(top[0] * ((y - 0.36) / (top[1] - 0.36)), y, top[2] * ((y - 0.36) / (top[1] - 0.36))));
    }
  }
  return join(out);
}
function plantSnake(): THREE.BufferGeometry {
  const r = seededRandom(9), out: THREE.BufferGeometry[] = [lathe([[0, 0], [0.15, 0], [0.17, 0.3], [0.155, 0.3], [0.145, 0.27], [0, 0.27]], { color: '#c9772e', rough: 0.75, sides: 22 }), cyl(0.145, 0.145, 0.01, { color: '#4a3527', rough: 1, at: [0, 0.272, 0] })];
  for (let i = 0; i < 12; i++) {
    const a = i * 2.4, d = 0.03 + (i / 12) * 0.08;
    out.push(leaf(0.5 + r() * 0.36, 0.075, { color: mix('#3a7d4e', '#b9c46a', r() * 0.4) }, 0.18).rotateX(0.05 + r() * 0.16).rotateY(a).translate(Math.sin(a) * d, 0.26, Math.cos(a) * d));
  }
  return join(out);
}
const plantSmall = (): THREE.BufferGeometry => {
  const r = seededRandom(3);
  return join([lathe([[0, 0], [0.045, 0], [0.056, 0.085], [0.048, 0.085], [0, 0.07]], { color: '#e9e6df', rough: 0.6, sides: 16 }), ...Array.from({ length: 11 }, (_, i) => leaf(0.13 + r() * 0.05, 0.05, { color: mix(LEAF, '#8cc27a', r() * 0.6) }, 0.8).rotateX(0.25 + r() * 0.7).rotateY(i * 2.4).translate(0, 0.075, 0))]);
};

const whiteboard = (): THREE.BufferGeometry => {
  const ink = (pts: Vec3[], c: string) => pipe(pts, 0.006, { color: c, seg: pts.length * 6, sides: 4 });
  const z = 0.018;
  return join([
    box(2.2, 1.2, 0.03, { color: '#c3cad4', rough: 0.4, r: 0.01, at: [0, 1.5, 0] }),
    box(2.12, 1.12, 0.012, { color: '#fcfdfd', rough: 0.2, at: [0, 1.5, 0.012] }),
    box(1.0, 0.02, 0.07, { color: '#c3cad4', at: [0, 0.9, 0.04] }),
    ...['#c94f4a', '#2b59c3', '#2f8f63'].map((c, i) => capsule(0.009, 0.1, { color: c, at: [-0.2 + i * 0.16, 0.918, 0.05], rot: [0, 0, Math.PI / 2], sides: 6 })),
    ...[[-0.72, 1.78], [-0.72, 1.38], [-0.1, 1.58]].map(([x, y]) => ink([[x! - 0.2, y! - 0.1, z], [x! + 0.2, y! - 0.1, z], [x! + 0.2, y! + 0.1, z], [x! - 0.2, y! + 0.1, z], [x! - 0.2, y! - 0.1, z]], '#2b59c3')),
    ink([[-0.5, 1.76, z], [-0.38, 1.68, z], [-0.31, 1.62, z]], '#24324d'),
    ink([[-0.5, 1.4, z], [-0.38, 1.48, z], [-0.31, 1.54, z]], '#24324d'),
    ink([[0.35, 1.2, z], [0.52, 1.36, z], [0.66, 1.3, z], [0.84, 1.62, z], [0.98, 1.74, z]], '#2f8f63'),
    ink([[0.32, 1.78, z], [0.32, 1.16, z], [1.0, 1.16, z]], '#24324d'),
    ...[1.28, 1.2, 1.12].map((y, i) => box(0.36 - i * 0.08, 0.012, 0.006, { color: '#8792a3', at: [-0.12 - i * 0.04, y, z] })),
  ]);
};

const waterCooler = (): THREE.BufferGeometry => join([box(0.32, 0.96, 0.32, { color: WHITE, rough: 0.4, r: 0.02, seg: 2, at: [0, 0.48, 0] }), cyl(0.135, 0.135, 0.32, { color: '#9fd3ee', rough: 0.1, at: [0, 1.18, 0], sides: 22 }), cyl(0.05, 0.135, 0.06, { color: '#9fd3ee', rough: 0.1, at: [0, 0.99, 0], sides: 22 }), box(0.2, 0.17, 0.03, { color: '#39414f', at: [0, 0.76, 0.155] }), ...[['#c94f4a', -0.05], ['#2b59c3', 0.05]].map(([c, x]) => box(0.03, 0.03, 0.05, { color: c as string, at: [x as number, 0.82, 0.18] }))]);
const printer = (): THREE.BufferGeometry => join([box(0.62, 0.62, 0.54, { color: '#e4e8ed', rough: 0.5, r: 0.018, at: [0, 0.32, 0] }), box(0.6, 0.3, 0.52, { color: '#39414f', rough: 0.45, r: 0.02, at: [0, 0.79, 0] }), box(0.42, 0.012, 0.24, { color: '#ffffff', at: [0, 0.71, 0.24], rot: [0.12, 0, 0] }), box(0.16, 0.012, 0.1, { color: '#7fd4ff', glow: 0.8, at: [0.18, 0.944, 0.17], rot: [0.2, 0, 0] }), ...[0.15, 0.34, 0.52].map((y) => box(0.5, 0.01, 0.01, { color: '#9aa4b2', at: [0, y, 0.272] }))]);
const bin = (): THREE.BufferGeometry => join([lathe([[0, 0], [0.12, 0], [0.15, 0.34], [0.14, 0.34], [0.115, 0.012], [0, 0.012]], { color: '#5b6576', rough: 0.6, sides: 18 }), ball(0.06, { color: '#f6f6f3', rough: 1, at: [0.02, 0.3, 0.02], detail: 6 }), ball(0.05, { color: '#eeeeea', rough: 1, at: [-0.05, 0.29, -0.03], detail: 5 })]);
const floorLamp = (): THREE.BufferGeometry => join([lathe([[0, 0], [0.16, 0], [0.16, 0.02], [0.02, 0.035], [0, 0.035]], { ...dark, sides: 22 }), cyl(0.012, 0.012, 1.5, { ...dark, at: [0, 0.78, 0], sides: 8 }), lathe([[0.12, 0], [0.2, 0.3], [0.19, 0.3], [0.11, 0.005]], { color: '#ffe2ad', glow: 0.85, rough: 0.9, at: [0, 1.4, 0], sides: 24 }), ball(0.06, { color: '#fff3d6', glow: 1, at: [0, 1.5, 0], detail: 10 })]);
const deskLamp = (): THREE.BufferGeometry => join([cyl(0.055, 0.06, 0.014, { ...dark, at: [0, 0.007, 0], sides: 18 }), pipe([[0, 0.01, 0], [0.02, 0.2, 0.03], [0, 0.34, -0.04]], 0.007, { ...dark, seg: 10 }), lathe([[0.02, 0.05], [0.06, 0], [0.056, 0], [0.016, 0.045]], { color: '#e2a33b', rough: 0.4, at: [0, 0.31, -0.08], rot: [-0.5, 0, 0], sides: 18 }), ball(0.024, { color: '#fff3d6', glow: 1, at: [0, 0.32, -0.085], detail: 8 })]);
const deskBooks = (): THREE.BufferGeometry => join([['#2f5fc4', 0.036, 0.24], ['#e2a33b', 0.03, 0.22], ['#3f8f6b', 0.026, 0.2]].reduce<{ y: number; g: THREE.BufferGeometry[] }>((s, [c, h, w], i) => { s.g.push(box(w as number, h as number, 0.17, { color: c as string, rough: 0.8, r: 0.004, at: [0, s.y + (h as number) / 2, 0], rot: [0, i * 0.2 - 0.1, 0] })); s.y += h as number; return s; }, { y: 0, g: [] }).g);
/** A small robot of our own design. */
const figurine = (): THREE.BufferGeometry => join([cyl(0.05, 0.055, 0.016, { ...dark, at: [0, 0.008, 0], sides: 18 }), box(0.07, 0.075, 0.05, { color: '#e9eef4', rough: 0.35, r: 0.016, seg: 2, at: [0, 0.075, 0] }), box(0.09, 0.062, 0.066, { color: '#e2603b', rough: 0.35, r: 0.02, seg: 2, at: [0, 0.148, 0] }), ...[1, -1].map((k) => ball(0.009, { color: '#bff0ff', glow: 1, at: [k * 0.02, 0.15, -0.033], detail: 8 })), ...[1, -1].map((k) => capsule(0.01, 0.035, { color: '#8a94a3', at: [k * 0.047, 0.078, 0], rot: [0, 0, k * 0.3], sides: 6 })), cyl(0.003, 0.003, 0.03, { ...steel, at: [0, 0.192, 0], sides: 5 }), ball(0.007, { color: '#ffd23f', glow: 0.9, at: [0, 0.21, 0], detail: 6 })]);

function arcade(): THREE.BufferGeometry {
  const c = '#5b3fa0';
  return join([
    box(0.72, 1.86, 0.62, { color: c, rough: 0.5, r: 0.02, at: [0, 0.93, -0.08] }),
    box(0.62, 0.52, 0.02, { color: '#0d1018', rough: 0.2, at: [0, 1.32, 0.235], rot: [-0.16, 0, 0] }),
    box(0.72, 0.05, 0.36, { color: darker(c, 0.3), rough: 0.5, r: 0.012, at: [0, 0.98, 0.32], rot: [0.12, 0, 0] }),
    box(0.68, 0.2, 0.05, { color: '#ffd23f', glow: 0.75, r: 0.01, at: [0, 1.76, 0.24] }),
    cyl(0.01, 0.01, 0.09, { ...steel, at: [-0.18, 1.05, 0.34], sides: 6 }), ball(0.028, { color: '#c94f4a', rough: 0.3, at: [-0.18, 1.1, 0.34], detail: 12 }),
    ...[['#ffd23f', 0.05, 0], ['#7fe0b0', 0.13, -0.03], ['#7fd4ff', 0.21, 0]].map(([k, x, z]) => cyl(0.022, 0.022, 0.016, { color: k as string, glow: 0.35, at: [x as number, 1.012, 0.35 + (z as number)], sides: 12 })),
    // Bouncing blocks on the screen
    ...[[-0.18, 1.42, '#7fe0b0'], [0.02, 1.36, '#ffd23f'], [0.16, 1.46, '#ff7a6b'], [-0.05, 1.2, '#7fd4ff']].map(([x, y, k]) => box(0.07, 0.05, 0.012, { color: k as string, glow: 1, at: [x as number, y as number, 0.247 - ((y as number) - 1.32) * 0.16], rot: [-0.16, 0, 0] })),
    box(0.3, 0.018, 0.012, { color: '#ffffff', glow: 1, at: [0.02, 1.12, 0.281], rot: [-0.16, 0, 0] }),
  ]);
}

const tvStand = (): THREE.BufferGeometry => join([box(1.9, 0.42, 0.42, { ...wood, r: 0.012, at: [0, 0.23, 0] }), ...[-0.47, 0.47].map((x) => box(0.9, 0.34, 0.012, { color: lighter(OAK, 0.12), at: [x, 0.23, 0.213] })), box(1.72, 0.98, 0.04, { color: '#12151d', rough: 0.25, r: 0.012, at: [0, 1.02, -0.06] }), box(0.5, 0.05, 0.2, { ...dark, at: [0, 0.465, -0.06] }), box(1.66, 0.92, 0.006, { color: '#1d3350', glow: 0.5, rough: 0.2, at: [0, 1.02, -0.038] })]);

/** A counter for one lead. The panel in front takes the colour of their tool; its sign is drawn elsewhere. */
const helpdesk = (): THREE.BufferGeometry => join([
  box(1.86, 0.045, 0.56, { ...wood, r: 0.014, seg: 2, at: [0, 1.04, 0] }),
  box(1.74, 0.94, 0.05, { color: '#ffffff', tint: 1, rough: 0.55, r: 0.016, seg: 2, at: [0, 0.55, 0.21] }),
  box(1.7, 0.08, 0.05, { ...dark, at: [0, 0.04, 0.195] }),
  box(1.74, 0.012, 0.012, { color: '#fff3d6', glow: 0.7, at: [0, 1.012, 0.238] }),
  ...[1, -1].map((k) => box(0.05, 1.0, 0.44, { color: WHITE, rough: 0.5, r: 0.01, at: [k * 0.845, 0.51, -0.015] })),
  box(1.64, 0.03, 0.38, { ...wood, at: [0, 0.62, -0.02] }),
  ...['#2f5fc4', '#e2a33b', '#e9e6df', '#c94f4a'].map((c, i) => box(0.035 + i * 0.006, 0.24, 0.2, { color: c, rough: 0.8, at: [-0.66 + i * 0.052, 0.755, -0.04] })),
  // A laptop that faces the lead.
  box(0.37, 0.014, 0.25, { color: '#aeb7c4', metal: 0.6, rough: 0.35, r: 0.006, at: [0, 1.07, -0.09] }),
  box(0.31, 0.003, 0.11, { color: '#2b303b', rough: 0.6, at: [0, 1.078, -0.12] }),
  box(0.37, 0.245, 0.01, { color: '#c3cad4', metal: 0.6, rough: 0.35, r: 0.005, at: [0, 1.187, 0.07], rot: [0.28, 0, 0] }),
  box(0.35, 0.222, 0.003, { color: '#9fd3ee', glow: 0.55, rough: 0.2, at: [0, 1.187, 0.063], rot: [0.28, 0, 0] }),
  // A bell for the impatient, and something green.
  lathe([[0, 0.052], [0.022, 0.049], [0.044, 0.03], [0.05, 0.008], [0.05, 0], [0, 0]], { color: '#d6a24a', metal: 0.8, rough: 0.22, at: [0.56, 1.07, 0.1], sides: 22 }),
  ball(0.008, { color: '#d6a24a', metal: 0.8, rough: 0.22, at: [0.56, 1.128, 0.1], detail: 8 }),
  lathe([[0, 0], [0.042, 0], [0.055, 0.085], [0.047, 0.085], [0.04, 0.02], [0, 0.02]], { color: '#e9e6df', rough: 0.5, at: [-0.7, 1.064, 0.06], sides: 18 }),
  ...[0, 1, 2, 3, 4].map((i) => ball(0.034, { color: ['#4f9a5a', '#6bb06a', '#3f8f57', '#7fb05e', '#4f9a5a'][i]!, rough: 0.9, at: [-0.7 + Math.sin(i * 1.3) * 0.032, 1.18 + (i % 2) * 0.022, 0.06 + Math.cos(i * 1.3) * 0.032], detail: 8 })),
]);

const elevator = (): THREE.BufferGeometry => join([
  box(2.3, 2.7, 0.12, { color: '#39445a', rough: 0.6, at: [0, 1.35, -0.06] }),
  box(1.62, 2.26, 0.05, { ...steel, rough: 0.4, at: [0, 1.13, 0.01] }),
  box(0.7, 2.14, 0.03, { color: '#c6ced8', metal: 0.8, rough: 0.28, at: [-0.355, 1.08, 0.03] }),
  box(0.7, 2.14, 0.03, { color: '#c6ced8', metal: 0.8, rough: 0.28, at: [0.355, 1.08, 0.03] }),
  box(0.12, 0.22, 0.03, { ...dark, r: 0.008, at: [0.98, 1.15, 0.015] }),
  ball(0.022, { color: '#ffd23f', glow: 1, at: [0.98, 1.19, 0.035], detail: 10 }),
  ball(0.022, { color: '#dfe5ea', at: [0.98, 1.11, 0.035], detail: 10 }),
  box(0.4, 0.11, 0.03, { color: '#11151e', at: [0, 2.42, 0.02] }),
  ...[-0.09, 0, 0.09].map((x, i) => box(0.05, 0.05, 0.012, { color: i === 1 ? '#ffd23f' : '#4a5264', glow: i === 1 ? 1 : 0, at: [x, 2.42, 0.04] })),
]);

const trophyShelf = (): THREE.BufferGeometry => join([
  ...[1.15, 1.6].map((y) => box(1.5, 0.035, 0.26, { color: WALNUT, rough: 0.45, r: 0.006, at: [0, y, 0.13] })),
  ...[-0.5, 0.05, 0.52].map((x, i) => lathe([[0, 0], [0.055, 0], [0.055, 0.03], [0.014, 0.05], [0.014, 0.1], [0.06, 0.15], [0.07, 0.24], [0.062, 0.24], [0.05, 0.16], [0, 0.13]], { color: i === 1 ? '#d6a24a' : i === 0 ? '#c3cad4' : '#b87a4a', metal: 0.85, rough: 0.25, at: [x, 1.17, 0.13], scale: 1 + (i === 1 ? 0.25 : 0), sides: 20 })),
  box(0.3, 0.38, 0.02, { ...dark, at: [-0.4, 1.815, 0.06], rot: [-0.1, 0, 0] }), box(0.24, 0.32, 0.006, { color: '#f4efe2', at: [-0.4, 1.815, 0.074], rot: [-0.1, 0, 0] }),
  ball(0.09, { color: '#4d8fb8', rough: 0.35, at: [0.3, 1.75, 0.13], detail: 20 }), ring(0.105, 0.006, { color: '#d6a24a', metal: 0.8, rough: 0.3, at: [0.3, 1.75, 0.13], rot: [0, 0.4, 0.3] }), cyl(0.045, 0.055, 0.03, { color: WALNUT, at: [0.3, 1.635, 0.13] }),
]);

/** Three abstract pictures made of plain shapes. */
const picture = (kind: number) => (): THREE.BufferGeometry => {
  const bg = ['#f0e6d2', '#22344f', '#e8eef2'][kind]!;
  const shapes: [string, number, number, number, number, number][] = [
    [['#c94f4a', -0.14, 0.06, 0.2, 0.2, 0.2], ['#2b59c3', 0.12, -0.12, 0.26, 0.16, -0.1], ['#e2a33b', 0.1, 0.18, 0.12, 0.12, 0.5]],
    [['#ffd23f', 0.1, 0.16, 0.16, 0.16, 0.78], ['#7fb7c9', -0.1, -0.1, 0.36, 0.05, 0.3], ['#e2603b', -0.02, -0.2, 0.42, 0.05, 0.12]],
    [['#3f8f6b', -0.12, -0.08, 0.14, 0.4, 0], ['#8fc7a5', 0.03, -0.13, 0.14, 0.3, 0], ['#24324d', 0.17, -0.04, 0.1, 0.48, 0]],
  ][kind] as never;
  return join([box(0.72, 0.9, 0.03, { ...dark, r: 0.006, at: [0, 1.62, 0] }), box(0.66, 0.84, 0.01, { color: bg, rough: 0.9, at: [0, 1.62, 0.014] }), ...shapes.map(([c, x, y, w, h, a]) => box(w, h, 0.006, { color: c, rough: 0.9, at: [x, 1.62 + y, 0.021], rot: [0, 0, a] }))]);
};

const kanban = (): THREE.BufferGeometry => {
  const r = seededRandom(21), cols = ['#ffd23f', '#8fd0b0', '#f2a0a0', '#9cc4ee'];
  return join([box(1.9, 1.1, 0.03, { color: '#d9c29a', rough: 0.95, r: 0.008, at: [0, 1.5, 0] }), ...[-0.32, 0.32].map((x) => box(0.01, 1.0, 0.006, { color: '#8a6a4f', at: [x, 1.5, 0.018] })), ...Array.from({ length: 13 }, (_, i) => box(0.13, 0.13, 0.004, { color: cols[Math.floor(r() * 4)]!, rough: 0.95, at: [-0.78 + (i % 9 < 4 ? (i % 2) * 0.2 : i % 9 < 7 ? 0.62 + (i % 2) * 0.2 : 1.24 + (i % 2) * 0.2) + r() * 0.04, 1.86 - Math.floor(i / 3) * 0.18 - r() * 0.04, 0.019], rot: [0, 0, (r() - 0.5) * 0.16] }))]);
};

const rug = (w: number, d: number) => (): THREE.BufferGeometry => join([box(w, 0.012, d, { color: '#ffffff', tint: 1, rough: 1, r: 0.006, at: [0, 0.008, 0] }), box(w - 0.24, 0.003, d - 0.24, { color: '#eef1f4', tint: 0.8, rough: 1, at: [0, 0.0155, 0] }), box(w - 0.32, 0.003, d - 0.32, { color: '#ffffff', tint: 1, rough: 1, at: [0, 0.0165, 0] })]);

/* ---------- outside ---------- */

const tree = (): THREE.BufferGeometry => join([cyl(0.09, 0.14, 1.7, { color: '#6b513a', rough: 0.95, at: [0, 0.85, 0], sides: 8 }), ...[[0, 2.6, 0, 1.05], [0.6, 2.2, 0.2, 0.72], [-0.5, 2.3, -0.35, 0.76], [0.1, 3.3, -0.1, 0.7]].map(([x, y, z, r], i) => ball(r!, { color: mix('#4f9a5a', '#86b85c', i * 0.22), tint: 1, rough: 0.95, at: [x!, y!, z!], detail: 10 }))]);
/** A tree of the other kind: three green skirts. */
const fir = (): THREE.BufferGeometry => join([cyl(0.08, 0.12, 0.9, { color: '#5f4733', rough: 0.95, at: [0, 0.45, 0], sides: 7 }), ...[[1.35, 1.5, 0.98, 0], [2.3, 1.35, 0.76, 0.35], [3.15, 1.15, 0.52, 0.7]].map(([y, h, r, t]) => cyl(0.02, r!, h!, { color: mix('#3c7f58', '#6fa86a', t!), tint: 1, rough: 0.95, at: [0, y!, 0], sides: 9 }))]);
const flowers = (): THREE.BufferGeometry => {
  const r = seededRandom(3);
  return join(Array.from({ length: 9 }, (_, i) => {
    const a = (i / 9) * 6.28, d = 0.12 + r() * 0.34, x = Math.cos(a) * d, z = Math.sin(a) * d, h = 0.16 + r() * 0.14;
    return [cyl(0.008, 0.01, h, { color: '#4f8f52', at: [x, h / 2, z], sides: 4 }), ball(0.05, { color: '#ffffff', tint: 1, rough: 0.9, at: [x, h + 0.02, z], scale: [1, 0.6, 1], detail: 6 }), ball(0.02, { color: '#ffd76a', at: [x, h + 0.046, z], detail: 5 })];
  }).flat());
};
const parkLamp = (): THREE.BufferGeometry => join([cyl(0.09, 0.12, 0.12, { color: '#2f3a50', rough: 0.5, metal: 0.4, at: [0, 0.06, 0], sides: 10 }), cyl(0.032, 0.045, 2.7, { color: '#2f3a50', rough: 0.5, metal: 0.4, at: [0, 1.4, 0], sides: 8 }), cyl(0.13, 0.05, 0.05, { color: '#2f3a50', rough: 0.5, metal: 0.4, at: [0, 2.76, 0], sides: 12 }), cyl(0.05, 0.19, 0.08, { color: '#2f3a50', rough: 0.5, metal: 0.4, at: [0, 3.1, 0], sides: 12 })]);
/** A car that looks along +z. Its windows are dark, its lamps always on. */
const car = (): THREE.BufferGeometry => join([
  box(1.62, 0.5, 3.7, { color: '#ffffff', tint: 1, rough: 0.35, metal: 0.15, r: 0.16, seg: 2, at: [0, 0.56, 0] }),
  box(1.42, 0.46, 1.95, { color: '#26344a', rough: 0.12, metal: 0.3, r: 0.14, seg: 2, at: [0, 0.98, -0.18] }),
  box(1.3, 0.06, 1.5, { color: '#ffffff', tint: 1, rough: 0.35, r: 0.03, at: [0, 1.215, -0.18] }),
  ...[1, -1].flatMap((k) => [...[1.14, -1.16].map((z) => cyl(0.31, 0.31, 0.2, { color: '#171b24', rough: 0.9, at: [k * 0.74, 0.31, z], rot: [0, 0, Math.PI / 2], sides: 12 })), box(0.3, 0.12, 0.04, { color: '#fff3cf', glow: 1, at: [k * 0.52, 0.62, 1.85] }), box(0.3, 0.1, 0.04, { color: '#e2382f', glow: 0.8, at: [k * 0.52, 0.64, -1.85] })]),
]);
const bush = (): THREE.BufferGeometry => join([[0, 0.3, 0, 0.42], [0.4, 0.25, 0.1, 0.34], [-0.38, 0.24, -0.06, 0.32]].map(([x, y, z, r], i) => ball(r!, { color: mix('#4a8a50', '#7fb05e', i * 0.3), rough: 0.95, at: [x!, y!, z!], detail: 8 })));
const tower = (): THREE.BufferGeometry => {
  const out = [box(1, 1, 1, { color: '#ffffff', tint: 1, rough: 0.8, at: [0, 0.5, 0] })];
  for (let y = 0; y < 9; y++) out.push(box(1.004, 0.045, 0.86, { color: '#8fb0c8', rough: 0.2, metal: 0.2, at: [0, 0.1 + y * 0.095, 0] }), box(0.86, 0.045, 1.004, { color: '#8fb0c8', rough: 0.2, metal: 0.2, at: [0, 0.1 + y * 0.095, 0] }));
  return join(out);
};
/** The same tower after sunset, when people are still working in some of its rooms. */
const towerLit = (): THREE.BufferGeometry => {
  const r = seededRandom(19), out = [tower()];
  for (let side = 0; side < 4; side++) for (let y = 0; y < 9; y++) for (let x = 0; x < 6; x++) {
    if (r() > 0.34) continue;
    const g = finish(new THREE.PlaneGeometry(0.1, 0.034), { color: r() < 0.75 ? '#ffd48a' : '#cfe4ff', glow: 0.75 + r() * 0.5, at: [-0.36 + x * 0.144, 0.1 + y * 0.095, 0.504] });
    out.push(g.rotateY((side * Math.PI) / 2));
  }
  return join(out);
};

export const PROPS = {
  desk: { build: desk, solid: [DESK_WIDTH - 0.08, DESK_DEPTH, 0.75] },
  chair: { build: officeChair },
  ceoDesk: { build: ceoDesk, solid: [2.9, 1.15, 0.78] },
  ceoChair: { build: ceoChair },
  sofa3: { build: () => sofa(3), solid: [2.5, 0.9, 0.52] },
  sofa2: { build: () => sofa(2), solid: [1.8, 0.9, 0.52] },
  armchair: { build: () => sofa(1), solid: [1.06, 0.88, 0.52] },
  beanBag: { build: beanBag, solid: [0.8, 0.8, 0.3] },
  bench: { build: bench, solid: [1.7, 0.44, 0.47] },
  stool: { build: stool, solid: [0.32, 0.32, 0.66] },
  meetingChair: { build: meetingChair },
  coffeeTable: { build: coffeeTable, solid: [0.84, 0.84, 0.4] },
  roundTable: { build: roundTable, solid: [0.95, 0.95, 0.92] },
  pingPong: { build: pingPong, solid: [2.4, 1.34, 0.78] },
  kitchenRun: { build: kitchenRun, solid: [3.6, 0.66, 0.93], wall: true },
  coffeeMachine: { build: coffeeMachine, wall: true },
  fridge: { build: fridge, solid: [0.8, 0.7, 1.9], wall: true },
  bookshelf: { build: bookshelf, solid: [1.5, 0.36, 2.1], wall: true },
  plantTall: { build: plantTall, solid: [0.45, 0.45, 1.6] },
  plantSnake: { build: plantSnake, solid: [0.34, 0.34, 1] },
  plantSmall: { build: plantSmall },
  whiteboard: { build: whiteboard, wall: true },
  kanban: { build: kanban, wall: true },
  waterCooler: { build: waterCooler, solid: [0.34, 0.34, 1.3], wall: true },
  printer: { build: printer, solid: [0.64, 0.56, 0.95], wall: true },
  bin: { build: bin, solid: [0.28, 0.28, 0.34] },
  floorLamp: { build: floorLamp, solid: [0.28, 0.28, 1.7] },
  deskLamp: { build: deskLamp },
  deskBooks: { build: deskBooks },
  figurine: { build: figurine },
  arcade: { build: arcade, solid: [0.74, 0.86, 1.86], wall: true },
  tvStand: { build: tvStand, solid: [1.9, 0.44, 0.48], wall: true },
  helpdesk: { build: helpdesk, solid: [1.86, 0.52, 1.06] },
  elevator: { build: elevator, wall: true },
  trophyShelf: { build: trophyShelf, wall: true },
  pictureA: { build: picture(0), wall: true },
  pictureB: { build: picture(1), wall: true },
  pictureC: { build: picture(2), wall: true },
  rug: { build: rug(3.2, 2.2), shadow: false },
  tree: { build: tree },
  bush: { build: bush },
  fir: { build: fir },
  flowers: { build: flowers },
  parkLamp: { build: parkLamp },
  car: { build: car },
  tower: { build: tower, shadow: false },
  towerLit: { build: towerLit, shadow: false },
} satisfies Record<string, PropDef>;
export type PropType = keyof typeof PROPS;

const made = new Map<string, THREE.BufferGeometry>();
const light = new Map<PropType, THREE.BufferGeometry>();
/** Built once and shared. `far` gives a version with about a quarter of the faces. */
export function propGeometry(t: PropType, far = false): THREE.BufferGeometry {
  const cache = far ? light : made;
  let g = cache.get(t);
  if (!g) cache.set(t, (g = far ? withDetail(0.45, () => PROPS[t].build()) : PROPS[t].build()));
  return g;
}
