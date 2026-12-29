import { useEffect, useMemo } from 'react';
import * as THREE from 'three';
import { FLOOR_HEIGHT, seededRandom } from '@agentverse/shared';
import { box, join } from '../kit/geo.ts';
import { surfaceMaterial } from '../kit/materials.ts';
import { propGeometry } from '../world/props.ts';
import type { WorldPlan } from '../world/plan.ts';
import type { Mood } from './Lights.tsx';

const m4 = new THREE.Matrix4(), v = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3(), UP = new THREE.Vector3(0, 1, 0);

/** A park with a city behind it. Fades into the sky, so its edge is never seen. */
export function Outside({ plan, amount, mood, level }: { plan: WorldPlan; amount: number; mood: Mood; level: number }) {
  const f = plan.foot, cx = f.x + f.w / 2, cz = f.z + f.d / 2, down = level * FLOOR_HEIGHT;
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
      const mesh = new THREE.InstancedMesh(g, surfaceMaterial, n);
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
    const ring = (near: number, far: number) => {
      for (;;) {
        const x = cx + (r() - 0.5) * (f.w + far * 2), z = cz + (r() - 0.5) * (f.d + far * 2);
        const dx = Math.max(f.x - x, 0, x - f.x - f.w), dz = Math.max(f.z - z, 0, z - f.z - f.d), d = Math.hypot(dx, dz);
        if (d > near && d < far) return { x, z };
      }
    };
    scatter(propGeometry('tree'), Math.round(70 * amount), () => { const k = 0.85 + r() * 0.8; return { ...ring(5, 34), sx: k, sy: k * (0.9 + r() * 0.3), sz: k }; }, true);
    scatter(propGeometry('bush'), Math.round(60 * amount), () => { const k = 0.7 + r() * 0.7; return { ...ring(1.8, 16), sx: k, sy: k, sz: k }; }, true);
    const tones = ['#c5d2e0', '#b3c3d6', '#d6dde6', '#a9bacf', '#cfc8c0'];
    scatter(propGeometry('tower'), Math.round(110 * amount) + 20, () => { const w = 7 + r() * 9; return { ...ring(58, 150), sx: w, sz: w * (0.7 + r() * 0.6), sy: 10 + r() ** 2 * 52, tint: tones[Math.floor(r() * tones.length)]! }; }, false);
    return out;
  }, [f, cx, cz, amount]);
  useEffect(() => () => things.forEach((t) => t.dispose()), [things]);
  const sky = useMemo(() => {
    const g = new THREE.SphereGeometry(420, 24, 16), p = g.attributes.position!, col = new Float32Array(p.count * 3);
    const top = new THREE.Color(mood.skyTop), low = new THREE.Color(mood.skyLow), c = new THREE.Color();
    for (let i = 0; i < p.count; i++) {
      const t = Math.max(0, p.getY(i) / 420) ** 0.6;
      c.copy(low).lerp(top, t);
      col.set([c.r, c.g, c.b], i * 3);
    }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    return g;
  }, [mood]);
  return (
    <>
      <mesh geometry={sky} position={[cx, -6, cz]}>
        <meshBasicMaterial vertexColors side={THREE.BackSide} fog={false} depthWrite={false} toneMapped={false} />
      </mesh>
      <group position-y={-down}>
        <mesh position={[cx, -0.06, cz]} rotation-x={-Math.PI / 2} receiveShadow>
          <circleGeometry args={[400, 48]} />
          <meshStandardMaterial color={mood.grass} roughness={1} />
        </mesh>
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
