import { useFrame } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import type { Appearance } from '@agentverse/shared';
import { usePrefs } from '../../state/prefs.ts';
import { isBusyUi } from '../../state/ui.ts';
import { onLiveEvents, useOffice } from '../../state/office.ts';
import { buildPerson } from '../character/build.ts';
import { Poser, type Action, type Motion } from '../character/pose.ts';
import { cyl, join, ring } from '../kit/geo.ts';
import { surfaceMaterial } from '../kit/materials.ts';
import { updateActors } from '../engine/actors.ts';
import { rig } from '../engine/camera.ts';
import { balls, confetti, flecks, moveBalls, movePlanes, planes, sendPlane } from '../engine/fun.ts';
import { input } from '../engine/input.ts';
import { findTarget, sameTarget } from '../engine/interact.ts';
import { Player } from '../engine/player.ts';
import { game, sound, useGame } from '../engine/state.ts';
import type { WorldPlan } from '../world/plan.ts';
import type { QualitySettings } from './quality.ts';

const cupShape = join([cyl(0.034, 0.028, 0.08, { color: '#f4f6f8', rough: 0.35, sides: 14 }), cyl(0.03, 0.03, 0.004, { color: '#3d2314', at: [0, 0.037, 0], sides: 14 }), ring(0.022, 0.005, { color: '#f4f6f8', at: [0.038, 0, 0], seg: 10 })]);
function makeCup(): THREE.Mesh {
  const m = new THREE.Mesh(cupShape, surfaceMaterial);
  m.position.set(0, -0.055, 0.055);
  m.rotation.x = -0.35;
  return m;
}

/** Everything that moves, updated in one place and in a fixed order. */
export function Life({ plan, quality }: { plan: WorldPlan; quality: QualitySettings }) {
  const people = useRef<THREE.Group>(null), me = useRef<THREE.Group>(null);
  const look: Appearance = usePrefs((s) => s.me);
  const body = useMemo(() => {
    const b = buildPerson(look, false);
    const cup = makeCup();
    cup.visible = false;
    b.bones.handR.add(cup);
    return { b, poser: new Poser(b), cup };
  }, [look]);
  useEffect(() => () => body.b.dispose(), [body]);
  const cups = useMemo(() => new Map<string, THREE.Mesh>(), []);
  const motion = useRef<Motion>({ action: 'idle', seated: false, t: 0, clock: 0, speed: 0, stride: 0, lookYaw: 0, lookPitch: 0, speaking: false, seed: 0.4 });
  const actionAt = useRef(0), nextTarget = useRef(0), frames = useRef({ n: 0, at: 0 });

  useEffect(() => {
    game.player ??= new Player();
    if (game.player.pos.lengthSq() === 0) {
      game.player.placeAt({ ...plan.spawn });
      rig.yaw = plan.spawn.yaw;
    } else {
      // The office changed around you. Step out of anything that now stands here.
      const p = game.player.pos;
      if (!plan.nav.isFree(p)) game.player.placeAt({ ...plan.spawn });
    }
    return () => {
      for (const a of game.actors.values()) a.dispose();
      game.actors.clear();
    };
  }, [plan]);

  useEffect(() => onLiveEvents((items) => {
    for (const e of items) if (e.type === 'task.finished' && e.status === 'done' && e.employeeId) {
      const a = game.actors.get(e.employeeId);
      if (a) {
        const at = new THREE.Vector3(a.pos.x, a.headY + 0.3, a.pos.z);
        confetti(at);
        sound('cheer', at, e.employeeId);
      }
    } else if (e.employeeId && e.type === 'handoff') sendPlane(e.employeeId, e.toEmployeeId, 'work');
    else if (e.employeeId && e.type === 'artifact.shared') sendPlane(e.employeeId, e.toEmployeeId, 'file');
    else if (e.employeeId && e.type === 'colleague.asked') {
      if (e.answer === null) sendPlane(e.employeeId, e.toEmployeeId, 'question');
      else sendPlane(e.toEmployeeId, e.employeeId, 'answer');
    }
  }), []);

  useFrame(({ camera }, raw) => {
    const dt = Math.min(raw, 0.08), p = game.player;
    if (!p || !people.current || !me.current) return;
    game.time += dt;
    game.camera = camera as THREE.PerspectiveCamera;
    const { mode, focus } = useGame.getState();
    const f = frames.current;
    f.n++;
    if (game.time - f.at > 1) {
      useGame.setState({ fps: Math.round(f.n / (game.time - f.at)) });
      f.n = 0;
      f.at = game.time;
    }

    const still = mode === 'overview' || mode === 'focus' || isBusyUi();
    p.update(dt, still ? { x: 0, y: 0, run: false } : input.axis(), rig.yaw, plan);
    rig.update(camera as THREE.PerspectiveCamera, dt);
    updateActors(people.current, plan, dt, game.time, camera.position, quality.detail);
    moveBalls(dt);
    movePlanes();

    // The CEO
    const m = motion.current;
    let action: Action = !p.grounded && p.pos.y > 0.05 ? 'jump' : p.speed > 0.25 ? 'walk' : p.seat ? p.seat.action : 'idle';
    let t0 = actionAt.current;
    if (p.gesture) {
      if (game.time > p.gesture.until || p.speed > 0.6) p.gesture = null;
      else {
        action = p.gesture.action;
        t0 = p.gesture.at;
      }
    }
    if (m.action !== action) {
      m.action = action;
      if (!p.gesture) t0 = actionAt.current = game.time;
    }
    m.seated = !!p.seat;
    m.t = game.time - t0;
    m.clock = game.time;
    m.speed = p.speed;
    m.stride = p.stride;
    m.speaking = game.speaking.has('me');
    if (p.speed < 0.3 && !p.gesture) {
      let d = (rig.yaw - p.yaw) % (Math.PI * 2);
      if (d > Math.PI) d -= Math.PI * 2;
      if (d < -Math.PI) d += Math.PI * 2;
      m.lookYaw = Math.abs(d) < 1.5 ? d * 0.7 : 0;
      m.lookPitch = -Math.max(-0.4, Math.min(0.5, rig.pitch - 0.25)) * 0.6;
    } else m.lookYaw = m.lookPitch = 0;
    body.poser.update(m, dt);
    body.cup.visible = action === 'drink' || (action === 'coffee' && m.t > 1.2);
    me.current.position.copy(p.pos);
    me.current.rotation.y = p.yaw;
    const eye = camera.position;
    me.current.visible = mode !== 'first' && !(mode === 'focus' && p.seat) && !(mode === 'third' && Math.hypot(eye.x - p.pos.x, eye.z - p.pos.z) < 0.55 && eye.y < p.pos.y + 2.1);
    const { employees } = useOffice.getState();
    for (const a of game.actors.values()) {
      // Never look through the inside of somebody's head, and never past it at their screens.
      const e = employees[a.id], mine = mode === 'focus' && !!e && focus === `${e.roomId}:${e.desk}` && a.atDesk;
      a.body.mesh.visible = !mine && !(Math.hypot(eye.x - a.pos.x, eye.z - a.pos.z) < 0.62 && Math.abs(eye.y - a.headY) < 0.75);
      let cup = cups.get(a.id);
      if (a.cup && (!cup || cup.parent !== a.body.bones.handR)) {
        cup ??= makeCup();
        cups.set(a.id, cup);
        a.body.bones.handR.add(cup);
      }
      if (cup) cup.visible = a.cup;
    }
    if (game.time > nextTarget.current) {
      nextTarget.current = game.time + 0.1;
      const now = mode === 'third' || mode === 'first' ? findTarget() : null;
      if (!sameTarget(now, useGame.getState().target)) useGame.setState({ target: now });
    }
  }, -2);

  return (
    <>
      <group ref={people} />
      <group ref={me}>
        <primitive object={body.b.mesh} />
      </group>
      <Loose />
    </>
  );
}

const ballShape = (() => {
  const g = new THREE.IcosahedronGeometry(0.05, 1), p = g.attributes.position!;
  for (let i = 0; i < p.count; i++) {
    const k = 0.82 + 0.3 * Math.abs(Math.sin(p.getX(i) * 210 + p.getY(i) * 170 + p.getZ(i) * 130));
    p.setXYZ(i, p.getX(i) * k, p.getY(i) * k, p.getZ(i) * k);
  }
  g.computeVertexNormals();
  return g;
})();
/** A folded sheet: two wings and a keel, nose along +z. */
const planeShape = (() => {
  const g = new THREE.BufferGeometry(), nose = [0, 0, 0.2], tail = [0, 0.012, -0.16], l = [0.13, 0.045, -0.16], r = [-0.13, 0.045, -0.16], keel = [0, -0.055, -0.15];
  g.setAttribute('position', new THREE.Float32BufferAttribute([nose, tail, l, nose, r, tail, nose, keel, tail].flat(), 3));
  g.computeVertexNormals();
  return g;
})();
const FORWARD = new THREE.Vector3(0, 0, 1);
const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), one = new THREE.Vector3(1, 1, 1), v = new THREE.Vector3();

/** Paper balls and confetti. */
function Loose() {
  const paper = useRef<THREE.InstancedMesh>(null), party = useRef<THREE.InstancedMesh>(null), air = useRef<THREE.InstancedMesh>(null);
  useFrame((_, dt) => {
    const a = paper.current, b = party.current, c = air.current;
    if (!a || !b || !c) return;
    c.count = planes.length;
    planes.forEach((x, i) => {
      c.setMatrixAt(i, m4.compose(x.pos, q.setFromUnitVectors(FORWARD, x.dir), v.setScalar(1.35)));
      c.setColorAt(i, x.color);
    });
    c.instanceMatrix.needsUpdate = true;
    if (c.instanceColor) c.instanceColor.needsUpdate = true;
    a.count = balls.length;
    balls.forEach((x, i) => a.setMatrixAt(i, m4.compose(x.pos, q.setFromEuler(e.set(x.spin, x.spin * 0.7, 0)), one)));
    a.instanceMatrix.needsUpdate = true;
    for (let i = flecks.length - 1; i >= 0; i--) {
      const f = flecks[i]!;
      if (game.time - f.born > 4.5) {
        flecks.splice(i, 1);
        continue;
      }
      f.vel.y = Math.max(-1.1, f.vel.y - 6.5 * dt);
      f.vel.x *= 1 - 1.4 * dt;
      f.vel.z *= 1 - 1.4 * dt;
      f.pos.addScaledVector(f.vel, dt);
      if (f.pos.y < 0.02) f.pos.y = 0.02;
      else f.rot += dt * 9;
    }
    b.count = flecks.length;
    flecks.forEach((f, i) => {
      const k = Math.min(1, (4.5 - (game.time - f.born)) * 2);
      b.setMatrixAt(i, m4.compose(f.pos, q.setFromEuler(e.set(f.rot, f.rot * 0.6, f.rot * 0.3)), v.setScalar(k)));
      b.setColorAt(i, f.color);
    });
    b.instanceMatrix.needsUpdate = true;
    if (b.instanceColor) b.instanceColor.needsUpdate = true;
  });
  return (
    <>
      <instancedMesh ref={paper} args={[ballShape, undefined, 40]} castShadow frustumCulled={false}>
        <meshStandardMaterial color="#f7f6f1" roughness={0.95} flatShading />
      </instancedMesh>
      <instancedMesh ref={air} args={[planeShape, undefined, 32]} castShadow frustumCulled={false}>
        <meshStandardMaterial roughness={0.9} side={THREE.DoubleSide} flatShading />
      </instancedMesh>
      <instancedMesh ref={party} args={[undefined, undefined, 400]} frustumCulled={false}>
        <planeGeometry args={[0.05, 0.03]} />
        <meshBasicMaterial side={THREE.DoubleSide} />
      </instancedMesh>
    </>
  );
}
