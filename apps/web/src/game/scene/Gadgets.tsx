import { useFrame } from '@react-three/fiber';
import { useRef } from 'react';
import * as THREE from 'three';
import type { ToolCategory } from '@agentverse/shared';
import { game, useGame } from '../engine/state.ts';
import { ball, box, cyl, join, pipe, ring } from '../kit/geo.ts';
import { surfaceMaterial } from '../kit/materials.ts';

/* Tools are small gadgets with eyes. Whoever uses one has it hovering at the shoulder, face to face,
 * for as long as the call lasts. */

const INK = '#1d2740', WHITE = '#fbfaf7';
/** Two eyes that look along +z. */
const eyes = (y: number, z: number, w = 0.03, r = 0.017) => [-w, w].flatMap((x) => [ball(r, { color: WHITE, rough: 0.3, at: [x, y, z], scale: [1, 1.15, 0.55], detail: 10 }), ball(r * 0.52, { color: INK, rough: 0.2, at: [x, y, z + r * 0.5], scale: [1, 1.15, 0.5], detail: 8 })]);

const SHAPE: Record<Exclude<ToolCategory, 'agent'>, THREE.BufferGeometry> = {
  // An open book
  read: join([box(0.13, 0.17, 0.016, { color: '#2b59c3', at: [-0.064, 0, 0], rot: [0, 0.3, 0], r: 0.004 }), box(0.13, 0.17, 0.016, { color: '#2b59c3', at: [0.064, 0, 0], rot: [0, -0.3, 0], r: 0.004 }), box(0.116, 0.152, 0.014, { color: '#fff9ea', at: [-0.06, 0, 0.012], rot: [0, 0.3, 0] }), box(0.116, 0.152, 0.014, { color: '#fff9ea', at: [0.06, 0, 0.012], rot: [0, -0.3, 0] }), ...eyes(0.03, 0.045, 0.045)]),
  // A pencil
  write: join([cyl(0.036, 0.036, 0.17, { color: '#ffd23f', at: [0, 0.03, 0], sides: 6 }), cyl(0.036, 0.008, 0.06, { color: '#f0d3a4', at: [0, -0.085, 0], sides: 6 }), cyl(0.011, 0.001, 0.02, { color: INK, at: [0, -0.112, 0], sides: 6 }), cyl(0.037, 0.037, 0.02, { color: '#aeb8c6', metal: 0.7, rough: 0.35, at: [0, 0.122, 0] }), cyl(0.034, 0.036, 0.034, { color: '#e98a94', at: [0, 0.148, 0] }), ...eyes(0.055, 0.032, 0.019, 0.015)]),
  // A terminal
  command: join([box(0.23, 0.17, 0.03, { color: '#28324a', r: 0.012, seg: 2 }), box(0.206, 0.122, 0.004, { color: '#0f1522', at: [0, -0.012, 0.015] }), ...[-0.092, -0.074, -0.056].map((x, i) => ball(0.006, { color: ['#ff7a70', '#ffd23f', '#5fd6a0'][i]!, glow: 0.7, at: [x, 0.067, 0.016], detail: 6 })), box(0.03, 0.006, 0.003, { color: '#5fd6a0', glow: 1, at: [-0.066, -0.052, 0.018] }), box(0.05, 0.006, 0.003, { color: '#5fd6a0', glow: 1, at: [0, -0.052, 0.018] }), ...eyes(0.008, 0.02, 0.036)]),
  // A flask
  test: join([cyl(0.028, 0.034, 0.07, { color: '#dff1ff', rough: 0.15, at: [0, 0.075, 0] }), cyl(0.034, 0.092, 0.11, { color: '#dff1ff', rough: 0.15, at: [0, -0.014, 0] }), cyl(0.064, 0.094, 0.062, { color: '#3fae7d', glow: 0.35, at: [0, -0.038, 0.001], scale: 1.012 }), ring(0.031, 0.007, { color: '#b9d6ea', at: [0, 0.11, 0], rot: [Math.PI / 2, 0, 0] }), ...eyes(0.01, 0.062, 0.026, 0.016)]),
  // A magnifying glass
  search: join([ring(0.072, 0.014, { color: '#c98a00', at: [0, 0.035, 0], metal: 0.4, rough: 0.35 }), cyl(0.066, 0.066, 0.006, { color: '#cfe8ff', rough: 0.1, glow: 0.15, at: [0, 0.035, 0], rot: [Math.PI / 2, 0, 0], sides: 24 }), cyl(0.013, 0.017, 0.1, { color: '#7a4a1e', at: [0.082, -0.066, 0], rot: [0, 0, 0.72] }), ...eyes(0.042, 0.01, 0.027)]),
  // A globe
  web: join([ball(0.088, { color: '#3d8fe0', rough: 0.45, detail: 20 }), ...([[-0.05, 0.05, 0.052, 1], [0.052, -0.03, 0.06, 1.2], [0.03, 0.072, 0.03, 0.8], [-0.03, -0.045, -0.066, 1.4], [0.06, 0.02, -0.058, 1]] as const).map(([x, y, z, k]) => ball(0.026 * k, { color: '#58b368', at: [x, y, z], scale: [1.2, 0.8, 1], detail: 8 })), ring(0.108, 0.006, { color: '#c9d2dd', metal: 0.6, rough: 0.3, rot: [0.4, 0.5, 0] }), ...eyes(0.012, 0.084, 0.028)]),
  // A clipboard
  plan: join([box(0.15, 0.2, 0.014, { color: '#a9713c', r: 0.005 }), box(0.13, 0.17, 0.006, { color: '#ffffff', at: [0, -0.006, 0.009] }), box(0.06, 0.024, 0.016, { color: '#aeb8c6', metal: 0.6, rough: 0.3, at: [0, 0.094, 0.006], r: 0.004 }), ...[-0.026, -0.05, -0.074].map((y) => box(0.09, 0.007, 0.003, { color: '#7b8bab', at: [0, y, 0.0125] })), ...eyes(0.035, 0.014, 0.03)]),
  // A telephone list
  team: join([box(0.14, 0.18, 0.04, { color: '#cf4a43', r: 0.008 }), box(0.13, 0.168, 0.03, { color: '#fff9ea', at: [0.008, 0, 0] }), ...[0.055, 0.015, -0.025, -0.065].map((y, i) => box(0.016, 0.028, 0.03, { color: ['#ffd23f', '#5fd6a0', '#6fb3ff', '#c4a5ff'][i]!, at: [0.078, y, 0] })), ...eyes(0.022, 0.022, 0.03)]),
  // A plug
  other: join([box(0.12, 0.1, 0.08, { color: '#7a5bd0', r: 0.022, seg: 2 }), ...[-0.028, 0.028].map((x) => box(0.014, 0.05, 0.014, { color: '#c9d2dd', metal: 0.7, rough: 0.3, at: [x, 0.07, 0] })), pipe([[0, -0.05, 0], [0, -0.1, 0], [0.04, -0.13, 0], [0.09, -0.11, 0]], 0.009, { color: INK }), ...eyes(0.005, 0.042, 0.028)]),
};
type Cat = keyof typeof SHAPE;
const CATS = Object.keys(SHAPE) as Cat[], MOST = 16;

const at = new THREE.Vector3(), size = new THREE.Vector3(), q = new THREE.Quaternion(), e = new THREE.Euler(0, 0, 0, 'YXZ'), m4 = new THREE.Matrix4();

export function Gadgets() {
  const refs = useRef<Partial<Record<Cat, THREE.InstancedMesh | null>>>({});
  useFrame(() => {
    const n: Partial<Record<Cat, number>> = {}, now = game.time, { mode } = useGame.getState();
    for (const [id, g] of game.tools) {
      const a = game.actors.get(id) ?? game.guests.get(id), cat = g.cat as Cat, mesh = refs.current[cat], i = n[cat] ?? 0;
      if (!a || !mesh || i >= MOST || !a.body.mesh.visible || mode === 'focus') continue;
      const t = now - g.at, come = Math.min(1, t / 0.3), go = Math.max(0, now - g.until) / 0.35, k = (1 + 2.2 * (come - 1) ** 3 + 1.2 * (come - 1) ** 2) * (1 - Math.min(1, go));
      const sin = Math.sin(a.yaw), cos = Math.cos(a.yaw), phase = id.charCodeAt(0);
      let side = 0.54, up = 0.2 + Math.sin(now * 2.6 + phase) * 0.022, ahead = 0.2, tilt = 0, nod = Math.max(0, Math.sin(now * 1.7 + phase)) ** 6 * 0.35, spin = 0;
      if (cat === 'write') {
        side += Math.sin(now * 9) * 0.03;
        up += Math.sin(now * 13) * 0.012;
        tilt = 0.42 + Math.sin(now * 9) * 0.12;
      } else if (cat === 'search') {
        side += Math.cos(now * 3.4) * 0.07;
        up += Math.sin(now * 3.4) * 0.06;
      } else if (cat === 'test') tilt = Math.sin(now * 14) * 0.16;
      else if (cat === 'web') spin = Math.sin(now * 1.4) * 0.7;
      else if (cat === 'command') ahead += Math.sin(now * 5) * 0.012;
      at.set(a.pos.x + sin * ahead - cos * side, a.headY + up, a.pos.z + cos * ahead + sin * side);
      // It looks at whoever uses it, but never quite turns its back on you.
      const to = Math.atan2(a.pos.x - at.x, a.pos.z - at.z), cam = game.camera, you = cam ? Math.atan2(cam.position.x - at.x, cam.position.z - at.z) : to;
      const d = Math.atan2(Math.sin(you - to), Math.cos(you - to));
      e.set(nod, to + d * 0.62 + spin, tilt);
      mesh.setMatrixAt(i, m4.compose(at, q.setFromEuler(e), size.setScalar(Math.max(0.001, k) * 1.2)));
      n[cat] = i + 1;
    }
    for (const c of CATS) {
      const mesh = refs.current[c];
      if (!mesh) continue;
      mesh.count = n[c] ?? 0;
      mesh.visible = mesh.count > 0;
      if (mesh.visible) mesh.instanceMatrix.needsUpdate = true;
    }
  });
  return <>{CATS.map((c) => <instancedMesh key={c} ref={(m) => void (refs.current[c] = m)} args={[SHAPE[c], surfaceMaterial, MOST]} frustumCulled={false} />)}</>;
}
