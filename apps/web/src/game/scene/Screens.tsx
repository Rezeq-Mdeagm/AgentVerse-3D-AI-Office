import { useFrame } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { useShallow } from 'zustand/react/shallow';
import { streamOf, useOffice } from '../../state/office.ts';
import { CELL_H, CELL_W, deskData, paintDesk, paintWall } from '../screens/draw.ts';
import { SCREENS, SCREEN_H, SCREEN_W } from '../world/props.ts';
import type { DeskPlace, WallScreen, WorldPlan } from '../world/plan.ts';
import { game, useGame } from '../engine/state.ts';
import { cuts } from './Building.tsx';
import type { QualitySettings } from './quality.ts';

const W = CELL_W * 2, H = CELL_H * 3;

/** The five panels of one desk as a single mesh, each showing its part of one picture. */
export const panels: THREE.BufferGeometry[] = SCREENS.map((s, i) => {
  const g = new THREE.PlaneGeometry(SCREEN_W, SCREEN_H);
  const u0 = ((i % 2) * CELL_W) / W, v1 = 1 - (Math.floor(i / 2) * CELL_H) / H, uw = CELL_W / W, vh = CELL_H / H;
  const uv = g.attributes.uv!;
  for (let k = 0; k < uv.count; k++) uv.setXY(k, u0 + uv.getX(k) * uw, v1 - vh + uv.getY(k) * vh);
  return g.translate(0, 0, 0.002).applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(...s.at), new THREE.Quaternion().setFromEuler(new THREE.Euler(s.pitch, s.yaw + Math.PI, 0, 'YXZ')), new THREE.Vector3(1, 1, 1)));
});
const five = mergeGeometries(panels)!;

const off = new THREE.MeshStandardMaterial({ color: '#0c111b', roughness: 0.18 });
/** Desks out of view range show a plain glow in the colour of what is going on. */
const far = { on: new THREE.MeshBasicMaterial({ color: '#26436e', toneMapped: false }), needs: new THREE.MeshBasicMaterial({ color: '#8a6d12', toneMapped: false }), trouble: new THREE.MeshBasicMaterial({ color: '#7a2f2b', toneMapped: false }) };

interface Slot {
  canvas: HTMLCanvasElement;
  texture: THREE.CanvasTexture;
  material: THREE.MeshBasicMaterial;
  desk: string | null;
  painted: number;
  seen: unknown[];
}
function makeSlot(scale: number): Slot {
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(W * scale);
  canvas.height = Math.round(H * scale);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  return { canvas, texture, material: new THREE.MeshBasicMaterial({ map: texture, toneMapped: false }), desk: null, painted: -1, seen: [] };
}

/**
 * Live screens for the desks near you. A fixed number of pictures is shared by all
 * desks, and at most one of them is repainted per frame, so a hundred employees
 * cost the same as ten.
 */
export function DeskScreens({ plan, quality }: { plan: WorldPlan; quality: QualitySettings }) {
  const owners = useOffice(useShallow((s) => Object.fromEntries(Object.values(s.employees).filter((e) => e.roomId && e.desk !== null).map((e) => [`${e.roomId}:${e.desk}`, e.id]))));
  const meshes = useRef(new Map<string, THREE.Mesh>());
  const slots = useMemo(() => Array.from({ length: quality.screens }, () => makeSlot(quality.screenScale)), [quality]);
  const sharp = useMemo(() => makeSlot(Math.max(1.75, quality.screenScale)), [quality]);
  const next = useRef(0);
  useEffect(() => () => {
    for (const s of [...slots, sharp]) {
      s.texture.dispose();
      s.material.dispose();
    }
  }, [slots, sharp]);

  useFrame(() => {
    const cam = game.camera;
    if (!cam) return;
    const now = game.time, st = useOffice.getState(), { mode, focus } = useGame.getState();
    if (now > next.current) {
      next.current = now + 0.3;
      const range = 22 * quality.detail;
      const near = plan.desks
        .filter((d) => owners[d.key])
        .map((d) => ({ d, m: (d.desk.x - cam.position.x) ** 2 + (d.desk.z - cam.position.z) ** 2 }))
        .filter((x) => x.m < range * range && mode !== 'overview')
        .sort((a, b) => a.m - b.m)
        .slice(0, slots.length);
      const keep = new Set(near.map((x) => x.d.key));
      for (const s of slots) if (s.desk && !keep.has(s.desk)) s.desk = null;
      for (const { d } of near) {
        if (slots.some((s) => s.desk === d.key)) continue;
        const free = slots.find((s) => s.desk === null);
        if (!free) break;
        free.desk = d.key;
        free.painted = -1;
      }
      for (const d of plan.desks) {
        const m = meshes.current.get(d.key), id = owners[d.key];
        if (!m) continue;
        const e = id ? st.employees[id] : undefined;
        const slot = id && d.key === focus ? sharp : slots.find((s) => s.desk === d.key);
        if (slot === sharp && sharp.desk !== d.key) {
          sharp.desk = d.key;
          sharp.painted = -1;
        }
        m.material = !e ? off : slot ? slot.material : e.status === 'offline' ? off : e.status.startsWith('waiting') ? far.needs : e.status === 'error' || e.status === 'blocked' ? far.trouble : far.on;
      }
      if (!focus) sharp.desk = null;
    }
    // Repaint the one that has waited longest compared to how close it is.
    let best: Slot | null = null, need = 1;
    for (const s of focus ? [sharp, ...slots] : slots) {
      if (!s.desk) continue;
      const id = owners[s.desk], d = plan.desks.find((x) => x.key === s.desk);
      if (!id || !d) continue;
      const dist = Math.hypot(d.desk.x - cam.position.x, d.desk.z - cam.position.z);
      const e = st.employees[id], stream = streamOf(id);
      const seen = [e, st.eventsOf[id], stream, st.artifacts, e?.currentTaskId ? st.tasks[e.currentTaskId] : null];
      const fresh = s.painted < 0 || seen.some((x, i) => x !== s.seen[i]);
      const every = s === sharp ? 0.09 : dist < 5 ? 0.16 : dist < 10 ? 0.4 : 1.2;
      const n = s.painted < 0 ? 100 / (1 + dist) : (now - s.painted) / (fresh ? every : Math.max(1, every));
      if (n > need) {
        need = n;
        best = s;
        s.seen = seen;
      }
    }
    if (best?.desk) {
      const id = owners[best.desk]!, slot = best;
      const data = deskData(id, () => (slot.painted = -1));
      if (data) {
        paintDesk(slot.canvas.getContext('2d')!, data, slot.canvas.width / W);
        slot.texture.needsUpdate = true;
      }
      slot.painted = now;
    }
  });

  return plan.desks.map((d) => <Panels key={d.key} d={d} meshes={meshes.current} />);
}

function Panels({ d, meshes }: { d: DeskPlace; meshes: Map<string, THREE.Mesh> }) {
  return (
    <mesh
      ref={(m) => {
        if (m) meshes.set(d.key, m);
        else meshes.delete(d.key);
      }}
      geometry={five}
      material={off}
      position={[d.desk.x, 0, d.desk.z]}
      rotation-y={d.desk.yaw}
    />
  );
}

/** Which of the five screens is under the mouse while you look at a desk. */
export function screenAt(plan: WorldPlan, deskKey: string, ray: THREE.Raycaster): number | null {
  const d = plan.desks.find((x) => x.key === deskKey);
  if (!d) return null;
  const m = new THREE.Matrix4().makeRotationY(d.desk.yaw).setPosition(d.desk.x, 0, d.desk.z).invert();
  const r = ray.ray.clone().applyMatrix4(m), hit = new THREE.Vector3();
  let best: number | null = null, min = Infinity;
  panels.forEach((g, i) => {
    const p = g.attributes.position!, ix = g.index!;
    for (let k = 0; k < ix.count; k += 3) {
      const [a, b, c] = [0, 1, 2].map((n) => new THREE.Vector3().fromBufferAttribute(p, ix.getX(k + n))) as [THREE.Vector3, THREE.Vector3, THREE.Vector3];
      if (r.intersectTriangle(a, b, c, false, hit) && hit.distanceTo(r.origin) < min) {
        min = hit.distanceTo(r.origin);
        best = i;
      }
    }
  });
  return best;
}

/** Which of your own monitors is under the mouse. */
export function ownScreenAt(plan: WorldPlan, focus: string, ray: THREE.Raycaster): WallScreen | null {
  const hit = new THREE.Vector3(), plane = new THREE.Plane(), n = new THREE.Vector3();
  return plan.screens.filter((s) => s.bare && `${s.roomId}:ceo` === focus).find((s) => {
    n.set(Math.sin(s.yaw), 0, Math.cos(s.yaw));
    plane.setFromNormalAndCoplanarPoint(n, hit.set(s.x, s.y, s.z));
    if (!ray.ray.intersectPlane(plane, hit)) return false;
    return Math.abs((hit.x - s.x) * Math.cos(s.yaw) - (hit.z - s.z) * Math.sin(s.yaw)) < s.w / 2 && Math.abs(hit.y - s.y) < s.h / 2;
  }) ?? null;
}

export function WallScreens({ plan }: { plan: WorldPlan }) {
  const items = useMemo(() => plan.screens.map((s) => {
    const canvas = document.createElement('canvas');
    canvas.width = 1024;
    canvas.height = Math.round((1024 * s.h) / s.w);
    const map = new THREE.CanvasTexture(canvas);
    map.colorSpace = THREE.SRGBColorSpace;
    map.anisotropy = 8;
    return { s, canvas, map, painted: -10 };
  }), [plan]);
  useEffect(() => () => items.forEach((i) => i.map.dispose()), [items]);
  useFrame(() => {
    const cam = game.camera;
    if (!cam) return;
    const reach = useGame.getState().mode === 'overview' ? 90 : 20;
    const due = items.filter((i) => Math.hypot(i.s.x - cam.position.x, i.s.z - cam.position.z) < reach).sort((a, b) => a.painted - b.painted)[0];
    if (!due || game.time - due.painted < 1.2) return;
    due.painted = game.time;
    paintWall(due.canvas.getContext('2d')!, due.s, due.canvas.width, due.canvas.height);
    due.map.needsUpdate = true;
  });
  const groups = useRef<(THREE.Group | null)[]>([]);
  useFrame(() => {
    // Seen from behind, through a lowered wall, a screen would only be a black board in the way.
    const p = game.camera?.position;
    if (p) items.forEach(({ s }, i) => {
      const g = groups.current[i];
      if (g) g.visible = (s.group === undefined || (cuts.now[s.group] ?? 0) < 0.1) && (p.y > 6 || (p.x - s.x) * Math.sin(s.yaw) + (p.z - s.z) * Math.cos(s.yaw) > 0);
    });
  });
  return items.map((i, k) => (
    <group key={k} ref={(g) => void (groups.current[k] = g)} position={[i.s.x, i.s.y, i.s.z]} rotation-y={i.s.yaw}>
      {!i.s.bare && (
        <mesh position-z={-0.012}>
          <boxGeometry args={[i.s.w + 0.07, i.s.h + 0.07, 0.03]} />
          <meshStandardMaterial color="#151a24" roughness={0.35} />
        </mesh>
      )}
      <mesh position-z={i.s.bare ? 0 : 0.006}>
        <planeGeometry args={[i.s.w, i.s.h]} />
        <meshBasicMaterial map={i.map} toneMapped={false} />
      </mesh>
    </group>
  ));
}
