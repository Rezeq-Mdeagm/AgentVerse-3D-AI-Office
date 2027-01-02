import { useFrame } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import type { DeskStyle, Employee } from '@agentverse/shared';
import { useShallow } from 'zustand/react/shallow';
import { useOffice } from '../../state/office.ts';
import { box } from '../kit/geo.ts';
import { surfaceMaterial, wallPropMaterial } from '../kit/materials.ts';
import { PROPS, meetingTable, propGeometry, type PropDef, type PropType } from '../world/props.ts';
import type { DeskPlace, Placed, WorldPlan } from '../world/plan.ts';
import { game, useGame } from '../engine/state.ts';

const m4 = new THREE.Matrix4(), v = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3(), UP = new THREE.Vector3(0, 1, 0), col = new THREE.Color();
const TOPS: Record<DeskStyle['top'], string> = { oak: '#d2a673', walnut: '#855a3b', white: '#f1f2f0', black: '#2b303b' };

function instances(g: THREE.BufferGeometry, list: Placed[], shadow: boolean, wall = false): THREE.InstancedMesh {
  const mesh = new THREE.InstancedMesh(g, wall ? wallPropMaterial : surfaceMaterial, Math.max(1, list.length));
  mesh.count = list.length;
  list.forEach((p, i) => {
    const k = p.scale ?? 1;
    mesh.setMatrixAt(i, m4.compose(v.set(p.x, p.y, p.z), q.setFromAxisAngle(UP, p.yaw), s.set(k, k, k)));
    mesh.setColorAt(i, col.set(p.tint ?? '#ffffff'));
  });
  mesh.castShadow = shadow;
  mesh.receiveShadow = true;
  mesh.computeBoundingSphere();
  return mesh;
}

/** One draw call per kind of furniture, however many pieces there are. */
export function Furniture({ plan }: { plan: WorldPlan }) {
  const meshes = useMemo(() => {
    const by = new Map<PropType, Placed[]>();
    for (const p of plan.props) by.set(p.type, [...(by.get(p.type) ?? []), p]);
    let chair: THREE.InstancedMesh | null = null;
    const out = [...by].map(([t, list]) => {
      const def = PROPS[t] as PropDef, m = instances(propGeometry(t), list, def.shadow !== false, def.wall);
      if (t === 'ceoChair') chair = m;
      return m;
    });
    const tables = plan.meetingTables.map((t) => {
      const m = new THREE.Mesh(meetingTable(t.w, t.d), surfaceMaterial);
      m.position.set(t.x, 0, t.z);
      m.rotation.y = t.yaw;
      m.castShadow = m.receiveShadow = true;
      return m;
    });
    return { out, tables, chair: chair as THREE.InstancedMesh | null };
  }, [plan]);
  useFrame(() => {
    // The view from your own chair is not a view of its back.
    if (meshes.chair) meshes.chair.visible = !useGame.getState().focus?.endsWith(':ceo');
  });
  useEffect(() => () => {
    meshes.out.forEach((m) => m.dispose());
    meshes.tables.forEach((m) => m.geometry.dispose());
  }, [meshes]);
  return (
    <>
      {meshes.out.map((m, i) => <primitive key={i} object={m} />)}
      {meshes.tables.map((m, i) => <primitive key={`t${i}`} object={m} />)}
    </>
  );
}

const pad = box(0.98, 0.005, 0.4, { color: '#ffffff', tint: 1, rough: 0.95, r: 0.002, at: [0, 0.743, -0.24] });
const local = (d: DeskPlace, x: number, z: number): { x: number; z: number } => ({ x: d.desk.x + Math.cos(d.desk.yaw) * x + Math.sin(d.desk.yaw) * z, z: d.desk.z - Math.sin(d.desk.yaw) * x + Math.cos(d.desk.yaw) * z });

/** Stands for a chair that is out of the way. No chair turns this far. */
const GONE = 1000;

/** Closer than this, desks show every detail. */
const NEAR = 11;

export function Desks({ plan, detail }: { plan: WorldPlan; detail: number }) {
  const styles = useOffice(useShallow((st) => Object.fromEntries(Object.values(st.employees).filter((e: Employee) => e.roomId && e.desk !== null).map((e) => [`${e.roomId}:${e.desk}`, JSON.stringify([e.id, e.deskStyle])]))));
  const made = useMemo(() => {
    const at = plan.desks.map((d) => {
      const raw = styles[d.key];
      const [id, style] = raw ? (JSON.parse(raw) as [string, DeskStyle]) : [null, null];
      return { d, id, top: new THREE.Color(TOPS[style?.top ?? 'white']), mat: new THREE.Color(style?.mat ?? '#4a5264'), style, near: false };
    });
    // Two sets of meshes: detailed ones for the few desks near you, light ones for all the others.
    const set = (g: THREE.BufferGeometry, shadow: boolean) => {
      const m = instances(g, at.map(({ d }): Placed => ({ type: 'desk', x: d.desk.x, y: 0, z: d.desk.z, yaw: d.desk.yaw })), shadow);
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      return m;
    };
    const desks = [set(propGeometry('desk'), true), set(propGeometry('desk', true), true)] as const, chairs = [set(propGeometry('chair'), true), set(propGeometry('chair', true), true)] as const;
    const pads = instances(pad, at.map(({ d, style }): Placed => ({ type: 'desk', x: d.desk.x, y: 0, z: d.desk.z, yaw: d.desk.yaw, tint: style?.mat ?? '#5b6576' })), false);
    const extras = (['plant', 'lamp', 'books', 'figurine'] as const).flatMap((k) => {
      const list = at.filter((x) => x.style?.extra === k).map(({ d }): Placed => ({ type: 'desk', ...local(d, -0.8, -0.16), y: 0.74, yaw: d.desk.yaw }));
      return list.length ? [instances(propGeometry(({ plant: 'plantSmall', lamp: 'deskLamp', books: 'deskBooks', figurine: 'figurine' } as const)[k]), list, true)] : [];
    });
    return { at, desks, pads, chairs, extras, all: [...desks, ...chairs, pads, ...extras] };
  }, [plan, styles]);
  useEffect(() => () => made.all.forEach((m) => m.dispose()), [made]);

  const fresh = useRef(true), next = useRef(0), turned = useRef(new Float32Array(0));
  useEffect(() => void (fresh.current = true), [made]);
  useFrame(() => {
    const cam = game.camera?.position;
    if (!cam || !made.at.length) return;
    const { mode, focus } = useGame.getState();
    let sort = fresh.current;
    if (game.time > next.current || sort) {
      next.current = game.time + 0.3;
      for (const x of made.at) {
        const near = Math.hypot(x.d.desk.x - cam.x, cam.y - 1, x.d.desk.z - cam.z) < (x.near ? NEAR + 1 : NEAR) * detail;
        if (near !== x.near) {
          x.near = near;
          sort = true;
        }
      }
    }
    const put = (set: readonly [THREE.InstancedMesh, THREE.InstancedMesh], color: 'top' | 'mat', matrix: (x: (typeof made.at)[number]) => THREE.Matrix4) => {
      const n = [0, 0];
      for (const x of made.at) {
        const k = x.near ? 0 : 1, i = n[k]!++;
        set[k].setMatrixAt(i, matrix(x));
        if (sort) set[k].setColorAt(i, x[color]);
      }
      set.forEach((m, k) => {
        m.count = n[k]!;
        m.visible = n[k]! > 0;
        m.instanceMatrix.needsUpdate = true;
        if (sort && m.instanceColor) m.instanceColor.needsUpdate = true;
      });
    };
    if (sort) put(made.desks, 'top', ({ d }) => m4.compose(v.set(d.desk.x, 0, d.desk.z), q.setFromAxisAngle(UP, d.desk.yaw), s.set(1, 1, 1)));
    // Chairs turn with the people in them. As long as all of them stand still, nothing is sent to the graphics card.
    if (turned.current.length !== made.at.length) turned.current = new Float32Array(made.at.length).fill(NaN);
    let moved = sort;
    made.at.forEach(({ id, d }, i) => {
      const a = id ? game.actors.get(id) : undefined;
      const yaw = a?.chair && Math.hypot(a.chair.x - d.seat.x, a.chair.z - d.seat.z) < 0.1 ? a.chair.yaw : d.seat.yaw;
      // While you look at somebody's screens, their chair is not in the way.
      const now = mode === 'focus' && focus === d.key ? GONE : yaw;
      if (Math.abs(now - turned.current[i]!) < 0.0005) return;
      turned.current[i] = now;
      moved = true;
    });
    let n = 0;
    if (moved) put(made.chairs, 'mat', ({ d }) => {
      const yaw = turned.current[n++]!, k = yaw === GONE ? 0.0001 : 1;
      return m4.compose(v.set(d.seat.x, 0, d.seat.z), q.setFromAxisAngle(UP, k < 1 ? 0 : yaw), s.set(k, k, k));
    });
    fresh.current = false;
  });
  return made.all.map((m) => <primitive key={m.uuid} object={m} />);
}
