import { useFrame } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { cat, hearts, updateCat, type CatMode } from '../engine/cat.ts';
import { game } from '../engine/state.ts';
import { ball, box, capsule, cyl, join, ring, slab } from '../kit/geo.ts';
import { surfaceMaterial } from '../kit/materials.ts';
import type { WorldPlan } from '../world/plan.ts';

/* The office cat, built and moved by hand: a body that turns around its hips, a head, four legs and a
 * tail of five links. It looks towards +z. */

const FUR = '#e38b3c', DARK = '#b8612a', WHITE = '#fff6e8', INK = '#1b2233', PINK = '#e79a92';
const fur = { color: FUR, rough: 0.95 }, white = { color: WHITE, rough: 0.95 };

/** Origin: the hips. */
const torso = (): THREE.BufferGeometry => join([
  capsule(0.082, 0.165, { ...fur, rot: [Math.PI / 2, 0, 0], at: [0, 0.01, 0.085], sides: 14 }),
  ball(0.083, { ...fur, at: [0, 0.008, -0.005], scale: [1.06, 1.02, 1.05], detail: 14 }),
  ball(0.064, { ...white, at: [0, -0.018, 0.168], scale: [0.95, 1.05, 0.72], detail: 12 }),
  // Stripes go over the back, from one side to the other.
  ...[-0.035, 0.022, 0.078, 0.132].map((z, i) => ring(0.0815 - (i === 0 ? -0.001 : 0), 0.0075, { color: DARK, rough: 0.95, arc: Math.PI * 0.86, at: [0, 0.011, z], rot: [0, 0, Math.PI * 0.07], seg: 14 })),
  ring(0.052, 0.009, { color: '#2b59c3', rough: 0.6, at: [0, 0.066, 0.186], rot: [1.05, 0, 0], seg: 20 }),
  ball(0.0125, { color: '#d6a24a', metal: 0.8, rough: 0.25, at: [0, 0.018, 0.222], detail: 8 }),
]);
/** Origin: the neck. */
const skull = (): THREE.BufferGeometry => join([
  ball(0.076, { ...fur, at: [0, 0.045, 0.03], scale: [1.1, 0.94, 0.98], detail: 18 }),
  ...[1, -1].map((k) => ball(0.027, { ...white, at: [k * 0.02, 0.018, 0.092], scale: [1, 0.8, 0.85], detail: 10 })),
  ball(0.02, { ...white, at: [0, 0.004, 0.084], detail: 8 }),
  box(0.016, 0.011, 0.01, { color: PINK, rough: 0.6, r: 0.004, at: [0, 0.033, 0.114] }),
  ...[1, -1].flatMap((k) => [
    cyl(0.002, 0.032, 0.062, { ...fur, sides: 4, at: [k * 0.046, 0.117, 0.018], rot: [-0.08, 0.78, -k * 0.24] }),
    cyl(0.002, 0.019, 0.044, { color: PINK, rough: 0.9, sides: 4, at: [k * 0.0445, 0.112, 0.029], rot: [-0.02, 0.78, -k * 0.24] }),
    ...[0.012, -0.004].map((y, i) => box(0.062, 0.0014, 0.0014, { color: '#ffffff', at: [k * 0.064, 0.02 + y, 0.094], rot: [0, k * 0.32, k * (0.1 - i * 0.22)] })),
    box(0.03, 0.006, 0.006, { color: DARK, rough: 0.95, at: [k * 0.068, 0.044, 0.058], rot: [0, k * 0.95, k * 0.3] }),
  ]),
  ...[-0.02, 0, 0.02].map((x) => box(0.008, 0.032, 0.006, { color: DARK, rough: 0.95, at: [x, 0.108, 0.064], rot: [-0.85, 0, -x * 6] })),
]);
/** Origin: between the eyes, so they can close. */
const look = (): THREE.BufferGeometry => join([1, -1].flatMap((k) => [
  ball(0.0165, { color: INK, rough: 0.12, at: [k * 0.033, 0, 0], scale: [0.86, 1.12, 0.5], detail: 12 }),
  ball(0.005, { color: '#ffffff', glow: 0.6, at: [k * 0.033 + 0.004, 0.006, 0.0075], detail: 6 }),
]));
/** Origin: the hip or the shoulder. */
const leg = (front: boolean) => (): THREE.BufferGeometry => join([
  capsule(front ? 0.022 : 0.026, 0.1, { ...fur, at: [0, -0.066, 0], sides: 8 }),
  ball(0.026, { ...white, at: [0, -0.132, 0.008], scale: [0.95, 0.72, 1.3], detail: 9 }),
]);
const LINK = 0.06;
const link = (i: number) => (): THREE.BufferGeometry => capsule(0.0175 - i * 0.0012, LINK * 0.9, { color: i === 4 ? WHITE : i % 2 ? DARK : FUR, rough: 0.95, rot: [Math.PI / 2, 0, 0], at: [0, 0, -LINK / 2], sides: 8 });
const heart = (): THREE.BufferGeometry => {
  const out: [number, number][] = [];
  for (let i = 0; i < 26; i++) {
    const t = (i / 26) * Math.PI * 2;
    out.push([0.0042 * 16 * Math.sin(t) ** 3, 0.0042 * (13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t))]);
  }
  return slab(out, 0.012, { color: '#ef5d78', rough: 0.5, glow: 0.35, bevel: 0.006 });
};

/** Everything that moves. Each of these glides to its goal, so one thing leads to the next. */
interface Pose {
  high: number;
  pitch: number;
  nod: number;
  tilt: number;
  turn: number;
  fl: number;
  fr: number;
  bl: number;
  br: number;
  /** How long the legs are: folded ones are short. */
  front: number;
  back: number;
  /** The first link of the tail, and how each of the others follows. */
  tail: number;
  curl: number;
  side: number;
  eyes: number;
}
function pose(mode: CatMode, t: number, age: number): Pose {
  const sway = Math.sin(t * 1.7) * 0.14;
  const stand: Pose = { high: 0.165, pitch: 0, nod: 0, tilt: 0, turn: 0, fl: 0, fr: 0, bl: 0, br: 0, front: 1, back: 1, tail: 0.95, curl: 0.16, side: sway, eyes: 1 };
  if (mode === 'walk') {
    const f = cat.stride * Math.PI * 2, k = Math.min(1, cat.speed / 0.9), run = cat.speed > 1.8 ? 1.35 : 1, s = Math.sin(f) * 0.58 * k * run, c = Math.sin(f + 2.2) * 0.58 * k * run;
    return { ...stand, high: 0.165 + Math.abs(Math.cos(f)) * 0.008, nod: 0.06 + Math.sin(f * 2) * 0.03, fl: s, fr: -s, bl: c, br: -c, tail: 1.15, curl: 0.2, side: Math.sin(f * 0.5) * 0.12 };
  }
  const sit: Pose = { ...stand, high: 0.078, pitch: -0.92, nod: 0.78, fl: 0.92, fr: 0.92, bl: -0.72, br: -0.72, front: 1.3, back: 0.72, tail: -0.86, curl: 0.02, side: 0.38 + Math.sin(t * 1.1) * 0.06 };
  if (mode === 'sit') return { ...sit, tilt: Math.sin(t * 0.43) > 0.86 ? 0.3 : 0 };
  // One paw goes to the mouth, again and again.
  if (mode === 'groom') return { ...sit, nod: 1.15 + Math.sin(t * 7) * 0.1, turn: -0.28, fr: -0.62 + Math.sin(t * 7 + 0.6) * 0.16, eyes: 0.15 };
  if (mode === 'sleep') return { ...stand, high: 0.072 + Math.sin(t * 1.5) * 0.003, nod: 0.42, turn: 0.62, tilt: 0.16, front: 0.34, back: 0.34, fl: -1.1, fr: -1.1, bl: 0.9, br: 0.9, tail: -0.42, curl: 0.1, side: 0.56, eyes: 0.06 };
  const k = Math.sin(Math.min(1, age / 1.9) * Math.PI);
  return { ...stand, pitch: 0.42 * k, nod: -0.4 * k, fl: -1.05 * k, fr: -1.05 * k, high: 0.165 + 0.01 * k, tail: 1.25, curl: 0.24, eyes: 1 - 0.9 * k };
}

const at = new THREE.Vector3(), q = new THREE.Quaternion(), size = new THREE.Vector3(), m4 = new THREE.Matrix4(), up = new THREE.Vector3(0, 1, 0);

export function Cat({ plan }: { plan: WorldPlan }) {
  const made = useMemo(() => {
    const mesh = (g: THREE.BufferGeometry) => {
      const m = new THREE.Mesh(g, surfaceMaterial);
      m.castShadow = true;
      m.receiveShadow = true;
      return m;
    };
    const root = new THREE.Group(), body = new THREE.Group(), head = new THREE.Group(), eyes = mesh(look());
    const torsoMesh = mesh(torso()), front = leg(true)(), back = leg(false)();
    head.position.set(0, 0.062, 0.196);
    eyes.position.set(0, 0.052, 0.099);
    eyes.castShadow = false;
    head.add(mesh(skull()), eyes);
    const legs = ([[1, 1], [-1, 1], [1, 0], [-1, 0]] as const).map(([x, f]) => {
      const l = mesh(f ? front : back);
      l.position.set(x * 0.047, -0.012, f ? 0.178 : 0.004);
      return l;
    });
    const tail: THREE.Group[] = [];
    for (let i = 0; i < 5; i++) {
      const g = new THREE.Group();
      g.add(mesh(link(i)()));
      if (i) g.position.z = -LINK;
      else g.position.set(0, 0.035, -0.07);
      (tail[i - 1] ?? body).add(g);
      tail.push(g);
    }
    body.add(torsoMesh, head, ...legs);
    body.position.z = -0.09;
    root.add(body);
    root.scale.setScalar(1.12);
    const all: THREE.Mesh[] = [];
    root.traverse((o) => o instanceof THREE.Mesh && all.push(o));
    return { root, body, head, eyes, torso: torsoMesh, legs, tail, dispose: () => all.forEach((m) => m.geometry.dispose()) };
  }, []);
  useEffect(() => () => made.dispose(), [made]);
  const love = useMemo(heart, []), shown = useRef<THREE.InstancedMesh>(null), now = useRef<Pose | null>(null), blink = useRef(3), turned = useRef(0);
  useEffect(() => () => love.dispose(), [love]);

  useFrame((_, raw) => {
    const dt = Math.min(raw, 0.08) * game.pace, t = game.time;
    updateCat(plan, dt);
    const { root, body, head, eyes, legs, tail } = made, here = cat.world === plan;
    root.visible = here;
    const h = shown.current;
    if (h) {
      h.visible = here && hearts.length > 0;
      if (h.visible) {
        h.count = Math.min(12, hearts.length);
        const eye = game.camera?.position;
        for (let i = 0; i < h.count; i++) {
          const x = hearts[i]!, k = (t - x.born) / 1.9, s = Math.min(1, k * 6) * Math.min(1, (1 - k) * 3);
          h.setMatrixAt(i, m4.compose(at.set(x.at.x + Math.sin(t * 3 + x.sway) * 0.03, x.at.y + k * 0.5, x.at.z), q.setFromAxisAngle(up, eye ? Math.atan2(eye.x - x.at.x, eye.z - x.at.z) : 0), size.setScalar(Math.max(0.001, s))));
        }
        h.instanceMatrix.needsUpdate = true;
      }
    }
    if (!here) return;
    const goal = pose(cat.mode, t, t - cat.since), p = (now.current ??= { ...goal }), k = 1 - Math.exp(-(cat.mode === 'walk' ? 16 : 7) * dt);
    // It keeps an eye on you while it sits there.
    const you = game.player;
    if (you && cat.mode === 'sit') {
      const d = Math.hypot(you.pos.x - cat.pos.x, you.pos.z - cat.pos.z), to = Math.atan2(you.pos.x - cat.pos.x, you.pos.z - cat.pos.z) - cat.yaw, a = Math.atan2(Math.sin(to), Math.cos(to));
      if (d < 6 && Math.abs(a) < 1.7) {
        goal.turn = Math.max(-1.05, Math.min(1.05, a));
        goal.nod -= Math.min(0.5, 0.75 / Math.max(0.8, d));
      }
    }
    // Being petted is best with closed eyes.
    if (t - cat.petted < 3) {
      goal.eyes = 0.1;
      goal.tilt = Math.sin(t * 2.4) * 0.16;
    }
    for (const key of Object.keys(p) as (keyof Pose)[]) p[key] += (goal[key] - p[key]) * k;
    blink.current -= dt;
    if (blink.current < -0.12) blink.current = 2 + Math.random() * 4;
    turned.current = cat.yaw;
    root.position.copy(cat.pos);
    root.rotation.y = turned.current;
    body.position.y = p.high;
    body.rotation.x = p.pitch;
    // In the air it is stretched out.
    if (cat.hop) body.rotation.x = -0.5 + Math.min(1, (t - cat.hop.at) / 0.42) * 0.9;
    made.torso.scale.y = cat.mode === 'sleep' ? 1 + Math.sin(t * 1.5) * 0.03 : 1;
    head.rotation.set(p.nod, p.turn, p.tilt, 'YXZ');
    eyes.scale.y = Math.max(0.08, blink.current < 0 ? 0.08 : p.eyes);
    legs.forEach((l, i) => {
      l.rotation.x = [p.fl, p.fr, p.bl, p.br][i]!;
      l.scale.y = i < 2 ? p.front : p.back;
    });
    tail.forEach((g, i) => g.rotation.set(i ? p.curl : p.tail, (i ? p.side : p.side * 0.6) + Math.sin(t * 2.1 - i * 0.7) * 0.05, 0, 'YXZ'));
  }, -1);
  return (
    <>
      <primitive object={made.root} />
      <instancedMesh ref={shown} args={[love, surfaceMaterial, 12]} frustumCulled={false} />
    </>
  );
}
