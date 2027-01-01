import { useFrame } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { FLOOR_HEIGHT, seededRandom } from '@agentverse/shared';
import { box, join } from '../kit/geo.ts';
import { outsideMaterial, snowfall, surfaceMaterial } from '../kit/materials.ts';
import { game } from '../engine/state.ts';
import { weather } from '../engine/weather.ts';
import { propGeometry } from '../world/props.ts';
import type { WorldPlan } from '../world/plan.ts';
import type { Mood } from './Lights.tsx';
import { Sky } from './Sky.tsx';

const m4 = new THREE.Matrix4(), v = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3(), UP = new THREE.Vector3(0, 1, 0);

const SNOW = new THREE.Color('#f4f8fc');

/** The way around a rectangle with round corners: where you are after `s` metres, and which way you look. */
function along(w: number, d: number, r: number, s: number): { x: number; z: number; yaw: number } {
  const [a, b, c] = [w - 2 * r, d - 2 * r, (Math.PI / 2) * r], all = 2 * (a + b) + 4 * c;
  let t = ((s % all) + all) % all;
  const X = w / 2, Z = d / 2;
  const legs: [number, (t: number) => [number, number, number]][] = [
    [a, (k) => [-X + r + k, -Z, Math.PI / 2]], [c, (k) => arc(X - r, -Z + r, r, Math.PI / 2, k)],
    [b, (k) => [X, -Z + r + k, 0]], [c, (k) => arc(X - r, Z - r, r, 0, k)],
    [a, (k) => [X - r - k, Z, -Math.PI / 2]], [c, (k) => arc(-X + r, Z - r, r, -Math.PI / 2, k)],
    [b, (k) => [-X, Z - r - k, Math.PI]], [c, (k) => arc(-X + r, -Z + r, r, Math.PI, k)],
  ];
  for (const [len, at] of legs) {
    if (t <= len) {
      const [x, z, yaw] = at(t);
      return { x, z, yaw };
    }
    t -= len;
  }
  return { x: 0, z: 0, yaw: 0 };
}
/** A quarter of a circle to the right. `yaw` is the way you look when it begins. */
function arc(cx: number, cz: number, r: number, yaw: number, s: number): [number, number, number] {
  const now = yaw - s / r;
  return [cx - Math.cos(now) * -r, cz + Math.sin(now) * -r, now];
}

const PAINTS = ['#e9edf2', '#c7433c', '#2f5fc4', '#ffd23f', '#3f8f6b', '#2a3142', '#e58a3a', '#8fa3ba'];
/** A street around the park, with cars that never stop. Seen through the windows, the city is awake. */
function Road({ plan, mood }: { plan: WorldPlan; mood: Mood }) {
  const f = plan.foot, cx = f.x + f.w / 2, cz = f.z + f.d / 2, w = f.w + 88, d = f.d + 88, R = 26, W = 7.4;
  const cars = useRef<THREE.InstancedMesh>(null);
  const made = useMemo(() => {
    const loop = (out: number): THREE.Vector2[] => {
      const r = R + out, all = 2 * (w - 2 * R + d - 2 * R) + 2 * Math.PI * r, n = 120;
      return Array.from({ length: n }, (_, i) => {
        const p = along(w + out * 2, d + out * 2, r, (i / n) * all);
        return new THREE.Vector2(p.x, p.z);
      });
    };
    const shape = new THREE.Shape(loop(W / 2));
    shape.holes.push(new THREE.Path(loop(-W / 2)));
    const all = 2 * (w - 2 * R + d - 2 * R) + 2 * Math.PI * R, n = Math.floor(all / 6.5);
    const dashes = new THREE.InstancedMesh(new THREE.PlaneGeometry(0.16, 2.4).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: '#eef1f4', roughness: 1 }), n);
    for (let i = 0; i < n; i++) {
      const p = along(w, d, R, (i / n) * all);
      dashes.setMatrixAt(i, m4.compose(v.set(p.x, 0.012, p.z), q.setFromAxisAngle(UP, p.yaw), s.set(1, 1, 1)));
    }
    dashes.computeBoundingSphere();
    return { road: new THREE.ShapeGeometry(shape).rotateX(Math.PI / 2), dashes, all };
  }, [w, d]);
  useEffect(() => () => {
    made.road.dispose();
    made.dashes.geometry.dispose();
    (made.dashes.material as THREE.Material).dispose();
    made.dashes.dispose();
  }, [made]);
  useEffect(() => PAINTS.forEach((c, i) => cars.current?.setColorAt(i, new THREE.Color(c))), [made]);
  useFrame(() => {
    const o = cars.current;
    if (!o) return;
    for (let i = 0; i < PAINTS.length; i++) {
      // Half of them drive the other way round, on the other lane.
      const back = i % 2 === 1, out = back ? 1.8 : -1.8, speed = 6.5 + (i % 4) * 0.5;
      const p = along(w + out * 2, d + out * 2, R + out, (i / PAINTS.length) * made.all + (back ? -1 : 1) * (game.time * speed + 40));
      o.setMatrixAt(i, m4.compose(v.set(p.x, 0, p.z), q.setFromAxisAngle(UP, p.yaw + (back ? Math.PI : 0)), s.set(1, 1, 1)));
    }
    o.instanceMatrix.needsUpdate = true;
  });
  return (
    <group position={[cx, -0.03, cz]}>
      <mesh geometry={made.road} receiveShadow><meshStandardMaterial color={mood.lamps > 0.9 ? '#2b3142' : '#6c7686'} roughness={1} side={THREE.DoubleSide} /></mesh>
      <primitive object={made.dashes} />
      <instancedMesh ref={cars} args={[propGeometry('car'), outsideMaterial, PAINTS.length]} frustumCulled={false} />
    </group>
  );
}

const globe = new THREE.SphereGeometry(0.15, 14, 10).translate(0, 2.93, 0);
/** Lamps along the way around the house. They come on when it gets dark. */
function ParkLamps({ plan, mood }: { plan: WorldPlan; mood: Mood }) {
  const f = plan.foot;
  const made = useMemo(() => {
    const at: [number, number][] = [], M = 3.1;
    for (const z of [f.z - M, f.z + f.d + M]) for (let i = 0, n = Math.max(2, Math.round(f.w / 9)); i <= n; i++) at.push([f.x + (i / n) * f.w, z]);
    for (const x of [f.x - M, f.x + f.w + M]) for (let i = 1, n = Math.max(2, Math.round(f.d / 9)); i < n; i++) at.push([x, f.z + (i / n) * f.d]);
    const poles = new THREE.InstancedMesh(propGeometry('parkLamp'), outsideMaterial, at.length), globes = new THREE.InstancedMesh(globe, new THREE.MeshStandardMaterial({ color: '#fff6e0', roughness: 0.4 }), at.length);
    at.forEach(([x, z], i) => [poles, globes].forEach((o) => o.setMatrixAt(i, m4.compose(v.set(x, 0, z), q.identity(), s.set(1, 1, 1)))));
    for (const o of [poles, globes]) o.computeBoundingSphere();
    poles.castShadow = true;
    return { poles, globes };
  }, [f]);
  useEffect(() => () => {
    made.poles.dispose();
    (made.globes.material as THREE.Material).dispose();
    made.globes.dispose();
  }, [made]);
  useEffect(() => {
    const m = made.globes.material as THREE.MeshStandardMaterial;
    m.emissive.set('#ffd9a0');
    m.emissiveIntensity = mood.lamps * 2.2;
  }, [made, mood]);
  return (
    <>
      <primitive object={made.poles} />
      <primitive object={made.globes} />
    </>
  );
}

/** A park with a city behind it. Fades into the sky, so its edge is never seen. */
export function Outside({ plan, amount, mood, level }: { plan: WorldPlan; amount: number; mood: Mood; level: number }) {
  const f = plan.foot, cx = f.x + f.w / 2, cz = f.z + f.d / 2, down = level * FLOOR_HEIGHT, lit = mood.lamps > 0;
  const grass = useRef<THREE.MeshStandardMaterial>(null);
  useFrame(() => {
    snowfall.value = weather.snow * (1 - mood.lamps * 0.5);
    grass.current?.color.set(mood.grass).lerp(SNOW, weather.snow * 0.82 * (1 - mood.lamps * 0.6));
  });
  /** The floors below, seen from outside: you only ever look at their walls. */
  const below = useMemo(() => {
    if (!level) return null;
    const out: THREE.BufferGeometry[] = [];
    for (let i = 0; i < level; i++) {
      const y = i * FLOOR_HEIGHT;
      out.push(
        box(f.w + 0.16, 0.95, f.d + 0.16, { color: '#dfe4ea', rough: 0.9, at: [cx, y + 0.475, cz] }),
        box(f.w + 0.06, 1.5, f.d + 0.06, { color: '#6f8ba6', rough: 0.15, metal: 0.3, at: [cx, y + 1.7, cz] }),
        box(f.w + 0.16, FLOOR_HEIGHT - 2.45, f.d + 0.16, { color: '#dfe4ea', rough: 0.9, at: [cx, y + 2.45 + (FLOOR_HEIGHT - 2.45) / 2, cz] }),
      );
      for (let x = 0; x <= Math.round(f.w / 3); x++) for (const k of [-1, 1]) out.push(box(0.08, 1.5, 0.06, { color: '#2a3346', at: [f.x + (x * f.w) / Math.round(f.w / 3), y + 1.7, cz + (k * (f.d + 0.1)) / 2] }));
      for (let z = 0; z <= Math.round(f.d / 3); z++) for (const k of [-1, 1]) out.push(box(0.06, 1.5, 0.08, { color: '#2a3346', at: [cx + (k * (f.w + 0.1)) / 2, y + 1.7, f.z + (z * f.d) / Math.round(f.d / 3)] }));
    }
    return join(out);
  }, [f, cx, cz, level]);
  useEffect(() => () => below?.dispose(), [below]);
  const things = useMemo(() => {
    const r = seededRandom(42), out: THREE.InstancedMesh[] = [];
    const scatter = (g: THREE.BufferGeometry, n: number, at: (i: number) => { x: number; z: number; sx: number; sy: number; sz: number; tint?: string }, shadow: boolean) => {
      const mesh = new THREE.InstancedMesh(g, outsideMaterial, n);
      for (let i = 0; i < n; i++) {
        const p = at(i);
        mesh.setMatrixAt(i, m4.compose(v.set(p.x, 0, p.z), q.setFromAxisAngle(UP, shadow ? r() * 6 : Math.floor(r() * 4) * (Math.PI / 2)), s.set(p.sx, p.sy, p.sz)));
        mesh.setColorAt(i, new THREE.Color(p.tint ?? '#ffffff'));
      }
      mesh.castShadow = shadow;
      mesh.receiveShadow = shadow;
      mesh.computeBoundingSphere();
      out.push(mesh);
    };
    const pick = <T,>(a: readonly T[]): T => a[Math.floor(r() * a.length)]!;
    const ring = (near: number, far: number) => {
      for (;;) {
        const x = cx + (r() - 0.5) * (f.w + far * 2), z = cz + (r() - 0.5) * (f.d + far * 2);
        const dx = Math.max(f.x - x, 0, x - f.x - f.w), dz = Math.max(f.z - z, 0, z - f.z - f.d), d = Math.hypot(dx, dz);
        if (d > near && d < far) return { x, z };
      }
    };
    // Most trees are green. A few stand in blossom or have turned already.
    scatter(propGeometry('tree'), Math.round(58 * amount), () => { const k = 0.85 + r() * 0.8, t = r(); return { ...ring(5, 34), sx: k, sy: k * (0.9 + r() * 0.3), sz: k, tint: t < 0.72 ? pick(['#ffffff', '#f0ffe0', '#dff5e6']) : t < 0.87 ? '#ffd9ec' : '#ffe2a8' }; }, true);
    scatter(propGeometry('fir'), Math.round(26 * amount), () => { const k = 1 + r() * 0.9; return { ...ring(8, 36), sx: k, sy: k * (0.95 + r() * 0.35), sz: k }; }, true);
    scatter(propGeometry('bush'), Math.round(60 * amount), () => { const k = 0.7 + r() * 0.7; return { ...ring(1.8, 16), sx: k, sy: k, sz: k }; }, true);
    scatter(propGeometry('flowers'), Math.round(90 * amount), () => { const k = 0.9 + r() * 0.8; return { ...ring(1.8, 12), sx: k, sy: k, sz: k, tint: pick(['#ff8fa3', '#ffffff', '#ffd23f', '#b48cf2', '#ff7a5c']) }; }, false);
    const tones = ['#c5d2e0', '#b3c3d6', '#d6dde6', '#a9bacf', '#cfc8c0'];
    scatter(propGeometry(lit ? 'towerLit' : 'tower'), Math.round(110 * amount) + 20, () => { const w = 7 + r() * 9; return { ...ring(58, 150), sx: w, sz: w * (0.7 + r() * 0.6), sy: 10 + r() ** 2 * 52, tint: tones[Math.floor(r() * tones.length)]! }; }, false);
    return out;
  }, [f, cx, cz, amount, lit]);
  useEffect(() => () => things.forEach((t) => t.dispose()), [things]);
  return (
    <>
      <Sky plan={plan} mood={mood} amount={amount} level={level} />
      <group position-y={-down}>
        <mesh position={[cx, -0.06, cz]} rotation-x={-Math.PI / 2} receiveShadow>
          <circleGeometry args={[400, 48]} />
          <meshStandardMaterial ref={grass} color={mood.grass} roughness={1} />
        </mesh>
        {amount > 0.5 && <Road plan={plan} mood={mood} />}
        <ParkLamps plan={plan} mood={mood} />
        <mesh position={[cx, -0.05, cz]} rotation-x={-Math.PI / 2} receiveShadow>
          <planeGeometry args={[f.w + 3.4, f.d + 3.4]} />
          <meshStandardMaterial color="#c4ccd6" roughness={0.95} />
        </mesh>
        {things.map((t, i) => <primitive key={i} object={t} />)}
      </group>
      {below && <mesh geometry={below} material={surfaceMaterial} position-y={-down - 0.03} />}
    </>
  );
}
