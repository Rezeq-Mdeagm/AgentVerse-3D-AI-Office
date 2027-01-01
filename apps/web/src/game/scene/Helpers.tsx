import { useFrame } from '@react-three/fiber';
import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { useOffice } from '../../state/office.ts';
import { NOTE_COLORS } from '../../ui/kit.tsx';
import { game, sound, useGame } from '../engine/state.ts';
import { ball, box, cyl, finish, join, pipe, ring, type Vec3 } from '../kit/geo.ts';
import { surfaceMaterial } from '../kit/materials.ts';
import type { WorldPlan } from '../world/plan.ts';

/* A few subagents come in person, see teamwork.ts. When there is no room for more of them, the others
 * are sticky notes on legs that sit on the edge of the upper screens and scribble away. */

const INK = '#1d2740';
/** Origin: where it sits. It looks towards +z. */
const paper = (() => {
  const sheet = new THREE.BoxGeometry(0.15, 0.15, 0.004, 1, 10, 1), p = sheet.attributes.position!;
  for (let i = 0; i < p.count; i++) p.setZ(i, p.getZ(i) + 0.03 * Math.max(0, 0.5 - p.getY(i) / 0.15) ** 2.2);
  sheet.computeVertexNormals();
  const arm = (side: number, hand: Vec3) => [pipe([[side * 0.071, 0.07, 0.004], [side * 0.097, 0.042, 0.022], hand], 0.0045, { color: INK, seg: 8, sides: 6 }), ball(0.0085, { color: INK, at: hand, detail: 8 })];
  return join([
    finish(sheet, { tint: 1, rough: 0.92, at: [0, 0.075, 0] }),
    box(0.15, 0.03, 0.0046, { color: '#dadada', tint: 1, rough: 0.92, at: [0, 0.135, 0] }),
    ...[-0.028, 0.028].map((x) => ball(0.0088, { color: INK, rough: 0.3, at: [x, 0.092, 0.006], scale: [1, 1.45, 0.6], detail: 10 })),
    // The sheet bends forward here, so the mouth lies further out than the eyes.
    ring(0.015, 0.0024, { color: INK, arc: Math.PI, seg: 12, at: [0, 0.073, 0.0128], rot: [0, 0, Math.PI] }),
    ...arm(-1, [-0.036, 0.024, 0.055]),
    ...arm(1, [0.03, 0.036, 0.058]),
    // A pad on its lap, and a pencil.
    box(0.062, 0.004, 0.05, { color: '#ffffff', rough: 0.9, at: [-0.012, 0.022, 0.062], rot: [0.32, 0.1, 0] }),
    cyl(0.0032, 0.0032, 0.05, { color: '#c23a34', at: [0.031, 0.05, 0.056], rot: [0.5, 0, -0.35], sides: 6 }),
  ]);
})();
/** Origin: the hip. */
const leg = join([pipe([[0, 0, 0], [0, 0.003, 0.028], [0, -0.012, 0.041], [0, -0.052, 0.043]], 0.0048, { color: INK, seg: 10, sides: 6 }), ball(0.0125, { color: '#f4f6f8', rough: 0.5, at: [0, -0.057, 0.05], scale: [0.9, 0.7, 1.5], detail: 8 })]);

/** Along the edges of the screens, seen from the chair: x, height and distance from the middle of the desk. */
const top = (x: number): Vec3 => [x, 1.643, 0.187 - (Math.abs(x) - 0.335) * 0.13];
const DESK: Vec3[] = [...[0.14, -0.14, 0.36, -0.36, 0.55, -0.55].map(top), [0.72, 1.243, 0.09], [-0.72, 1.243, 0.09]];
/** On the front edge of a counter. */
const COUNTER: Vec3[] = [-0.3, 0.3, -0.48, 0.42, -0.62, 0.72].map((x): Vec3 => [x, 1.065, 0.262]);
const MOST = 48;

interface Note {
  owner: string;
  slot: number;
  at: THREE.Vector3;
  yaw: number;
  color: THREE.Color;
  born: number;
  gone: number | null;
  phase: number;
  /** The desk it sits at, as `room:desk`. */
  desk: string;
}

const m4 = new THREE.Matrix4(), part = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(0, 0, 0, 'YXZ'), pos = new THREE.Vector3(), size = new THREE.Vector3(), one = new THREE.Vector3(1, 1, 1);

export function Helpers({ plan }: { plan: WorldPlan }) {
  const papers = useRef<THREE.InstancedMesh>(null), legs = useRef<THREE.InstancedMesh>(null);
  const notes = useRef(new Map<string, Note>()), last = useRef<unknown>(null);
  useEffect(() => {
    notes.current.clear();
    last.current = null;
  }, [plan]);

  const sync = (people: ReturnType<typeof useOffice.getState>['employees']) => {
    const here = new Set<string>(), fresh = last.current === null;
    for (const p of Object.values(people)) {
      if (!p.helpers?.length) continue;
      const c = p.role === 'lead' ? plan.counters.find((x) => x.roomId === p.roomId && x.index === p.desk) : undefined;
      const d = c ? undefined : plan.desks.find((x) => x.roomId === p.roomId && x.index === p.desk)?.desk;
      const base = c ?? d;
      if (!base) continue;
      const slots = c ? COUNTER : DESK, sin = Math.sin(base.yaw), cos = Math.cos(base.yaw);
      for (const h of p.helpers) {
        const key = `${p.id}:${h.id}`;
        here.add(key);
        // The first ones stand next to the desk in person. Notes are for the crowd behind them.
        if (notes.current.has(key) || game.guests.has(key)) continue;
        const taken = new Set([...notes.current.values()].flatMap((n) => (n.owner === p.id && n.gone === null ? [n.slot] : [])));
        const slot = slots.findIndex((_, i) => !taken.has(i));
        if (slot < 0) continue;
        const [x, y, z] = slots[slot]!, at = new THREE.Vector3(base.x + x * cos + z * sin, y, base.z - x * sin + z * cos);
        notes.current.set(key, { owner: p.id, slot, at, yaw: base.yaw + (c ? 0 : Math.PI), color: new THREE.Color(NOTE_COLORS[h.n % NOTE_COLORS.length]), born: fresh ? game.time - 5 : game.time, gone: null, phase: slot * 1.7 + (h.id.charCodeAt(h.id.length - 1) % 7), desk: `${p.roomId}:${p.desk}` });
        if (!fresh) sound('pop', at, p.id);
      }
    }
    for (const [key, n] of notes.current) if (!here.has(key) && n.gone === null) n.gone = game.time;
  };

  useFrame(() => {
    const a = papers.current, b = legs.current;
    if (!a || !b) return;
    const people = useOffice.getState().employees;
    if (people !== last.current) {
      sync(people);
      last.current = people;
    }
    a.visible = b.visible = notes.current.size > 0;
    if (!a.visible) return;
    const { mode, focus } = useGame.getState(), t = game.time;
    let i = 0, k = 0;
    for (const [key, n] of notes.current) {
      const age = t - n.born, left = n.gone === null ? 0 : (t - n.gone) / 0.42;
      if (left >= 1) {
        notes.current.delete(key);
        continue;
      }
      if (i >= MOST) continue;
      // It lands with a little bounce, and leaves with a hop.
      const come = Math.min(1, age / 0.45), grow = come < 1 ? 1 + 2.4 * (come - 1) ** 3 + 1.4 * (come - 1) ** 2 : 1;
      const hop = come < 1 ? Math.sin(Math.PI * come) * 0.09 : Math.sin(Math.PI * Math.min(1, left)) * 0.16;
      // Writes for a while, then looks up and thinks.
      const mood = (t * 0.22 + n.phase * 0.31) % 1, writes = mood < 0.68;
      e.set(writes ? 0.13 + Math.sin(t * 13 + n.phase) * 0.018 : -0.1, n.yaw + (writes ? Math.sin(t * 5.1 + n.phase) * 0.05 : Math.sin(t * 1.3 + n.phase) * 0.35), Math.sin(t * 1.9 + n.phase) * 0.05);
      pos.copy(n.at).setY(n.at.y + hop);
      m4.compose(pos, q.setFromEuler(e), size.setScalar(Math.max(0.001, grow * (1 - left ** 2)) * 1.12));
      a.setMatrixAt(i, m4);
      a.setColorAt(i++, n.color);
      // While you read somebody's screens, no legs hang into them.
      if (mode === 'focus' && focus === n.desk) continue;
      for (const side of [-1, 1]) {
        part.compose(pos.set(side * 0.034, 0.002, 0.012), q.setFromEuler(e.set(Math.sin(t * 3.4 + n.phase + side * 0.9) * 0.24, 0, 0)), one).premultiply(m4);
        b.setMatrixAt(k++, part);
      }
    }
    a.count = i;
    b.count = k;
    a.instanceMatrix.needsUpdate = b.instanceMatrix.needsUpdate = true;
    if (a.instanceColor) a.instanceColor.needsUpdate = true;
  });
  return (
    <>
      <instancedMesh ref={papers} args={[paper, surfaceMaterial, MOST]} frustumCulled={false} castShadow />
      <instancedMesh ref={legs} args={[leg, surfaceMaterial, MOST * 2]} frustumCulled={false} />
    </>
  );
}
