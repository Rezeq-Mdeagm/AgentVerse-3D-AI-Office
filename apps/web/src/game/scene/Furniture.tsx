import { useFrame } from '@react-three/fiber';
import { useEffect, useMemo } from 'react';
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
    const out = [...by].map(([t, list]) => {
      const def = PROPS[t] as PropDef;
      return instances(propGeometry(t), list, def.shadow !== false, def.wall);
    });
    const tables = plan.meetingTables.map((t) => {
      const m = new THREE.Mesh(meetingTable(t.w, t.d), surfaceMaterial);
      m.position.set(t.x, 0, t.z);
      m.rotation.y = t.yaw;
      m.castShadow = m.receiveShadow = true;
      return m;
    });
    return { out, tables };
  }, [plan]);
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

export function Desks({ plan }: { plan: WorldPlan }) {
  const styles = useOffice(useShallow((st) => Object.fromEntries(Object.values(st.employees).filter((e: Employee) => e.roomId && e.desk !== null).map((e) => [`${e.roomId}:${e.desk}`, JSON.stringify([e.id, e.deskStyle])]))));
  const made = useMemo(() => {
    const at = plan.desks.map((d) => {
      const raw = styles[d.key];
      const [id, style] = raw ? (JSON.parse(raw) as [string, DeskStyle]) : [null, null];
      return { d, id, style };
    });
    const desks = instances(propGeometry('desk'), at.map(({ d, style }): Placed => ({ type: 'desk', x: d.desk.x, y: 0, z: d.desk.z, yaw: d.desk.yaw, tint: TOPS[style?.top ?? 'white'] })), true);
    const pads = instances(pad, at.map(({ d, style }): Placed => ({ type: 'desk', x: d.desk.x, y: 0, z: d.desk.z, yaw: d.desk.yaw, tint: style?.mat ?? '#5b6576' })), false);
    const chairs = instances(propGeometry('chair'), at.map(({ d, style }): Placed => ({ type: 'chair', x: d.seat.x, y: 0, z: d.seat.z, yaw: d.seat.yaw, tint: style?.mat ?? '#4a5264' })), true);
    chairs.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    const extras = (['plant', 'lamp', 'books', 'figurine'] as const).flatMap((k) => {
      const list = at.filter((x) => x.style?.extra === k).map(({ d }): Placed => ({ type: 'desk', ...local(d, -0.8, -0.16), y: 0.74, yaw: d.desk.yaw }));
      return list.length ? [instances(propGeometry(({ plant: 'plantSmall', lamp: 'deskLamp', books: 'deskBooks', figurine: 'figurine' } as const)[k]), list, true)] : [];
    });
    return { at, desks, pads, chairs, extras };
  }, [plan, styles]);
  useEffect(() => () => [made.desks, made.pads, made.chairs, ...made.extras].forEach((m) => m.dispose()), [made]);

  // Chairs turn with the people in them.
  useFrame(() => {
    let moved = false;
    const { mode, focus } = useGame.getState();
    made.at.forEach(({ id, d }, i) => {
      // While you look at somebody's screens, their chair is not in the way.
      const k = mode === 'focus' && focus === d.key ? 0.0001 : 1;
      const a = id ? game.actors.get(id) : undefined;
      const yaw = a?.chair && Math.hypot(a.chair.x - d.seat.x, a.chair.z - d.seat.z) < 0.1 ? a.chair.yaw : d.seat.yaw;
      made.chairs.setMatrixAt(i, m4.compose(v.set(d.seat.x, 0, d.seat.z), q.setFromAxisAngle(UP, yaw), s.set(k, k, k)));
      moved = true;
    });
    if (moved) made.chairs.instanceMatrix.needsUpdate = true;
  });
  return [made.desks, made.pads, made.chairs, ...made.extras].map((m, i) => <primitive key={`${m.uuid}${i}`} object={m} />);
}
