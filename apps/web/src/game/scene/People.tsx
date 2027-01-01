import { useFrame } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import type { Appearance } from '@agentverse/shared';
import { usePrefs } from '../../state/prefs.ts';
import { isBusyUi, useUi } from '../../state/ui.ts';
import { onLiveEvents, useOffice } from '../../state/office.ts';
import { buildPerson } from '../character/build.ts';
import { CONTACT, Poser, type Action, type Motion } from '../character/pose.ts';
import { ball, box, cyl, join, ring } from '../kit/geo.ts';
import { surfaceMaterial } from '../kit/materials.ts';
import { toLocal, updateActors } from '../engine/actors.ts';
import { rig } from '../engine/camera.ts';
import { balls, bursts, confetti, flecks, moveBalls, movePlanes, planes, react } from '../engine/fun.ts';
import { input } from '../engine/input.ts';
import { findTarget, sameTarget } from '../engine/interact.ts';
import { Player } from '../engine/player.ts';
import { clearGuests, play, signals, updateTeamwork } from '../engine/teamwork.ts';
import { game, runDue, sound, useGame } from '../engine/state.ts';
import type { WorldPlan } from '../world/plan.ts';
import type { QualitySettings } from './quality.ts';

const cupShape = join([cyl(0.034, 0.028, 0.08, { color: '#f4f6f8', rough: 0.35, sides: 14 }), cyl(0.03, 0.03, 0.004, { color: '#3d2314', at: [0, 0.037, 0], sides: 14 }), ring(0.022, 0.005, { color: '#f4f6f8', at: [0.038, 0, 0], seg: 10 })]);
function makeCup(): THREE.Mesh {
  const m = new THREE.Mesh(cupShape, surfaceMaterial);
  m.position.set(0, -0.055, 0.055);
  m.rotation.x = -0.35;
  return m;
}

const phoneShape = join([box(0.074, 0.15, 0.009, { color: '#10141d', rough: 0.3, r: 0.004 }), box(0.066, 0.138, 0.002, { color: '#9cc4ff', glow: 1, at: [0, 0, 0.0052] })]);
function makePhone(): THREE.Mesh {
  const m = new THREE.Mesh(phoneShape, surfaceMaterial);
  m.position.set(0.012, -0.095, 0.045);
  m.rotation.set(0.75, 0, 0);
  m.visible = false;
  return m;
}
/** Puts a phone into somebody's hand, or away. Bodies are sometimes built anew, so the hand is looked up every time. */
function hold(all: Map<string, THREE.Mesh>, id: string, body: { bones: { handR: THREE.Bone } }, size: number): void {
  let m = all.get(id);
  if (!size) return void (m && (m.visible = false));
  if (!m) all.set(id, (m = makePhone()));
  if (m.parent !== body.bones.handR) body.bones.handR.add(m);
  m.visible = true;
  m.scale.setScalar(size);
}

/** Everything that moves, updated in one place and in a fixed order. */
export function Life({ plan, quality }: { plan: WorldPlan; quality: QualitySettings }) {
  const people = useRef<THREE.Group>(null), me = useRef<THREE.Group>(null);
  const look: Appearance = usePrefs((s) => s.me);
  const body = useMemo(() => {
    const b = buildPerson(look, false);
    const cup = makeCup();
    cup.visible = false;
    const phone = makePhone();
    b.bones.handR.add(cup, phone);
    return { b, poser: new Poser(b), cup, phone };
  }, [look]);
  useEffect(() => () => body.b.dispose(), [body]);
  const cups = useMemo(() => new Map<string, THREE.Mesh>(), []), phones = useMemo(() => new Map<string, THREE.Mesh>(), []);
  const motion = useRef<Motion>({ action: 'idle', seated: false, t: 0, clock: 0, speed: 0, stride: 0, lookYaw: 0, lookPitch: 0, speaking: false, seed: 0.4 });
  const actionAt = useRef(0), nextTarget = useRef(0), frames = useRef({ n: 0, at: 0 }), aim = useMemo(() => new THREE.Vector3(), []);

  useEffect(() => {
    game.player ??= new Player();
    if (game.player.pos.lengthSq() === 0 || game.outOfElevator) {
      game.outOfElevator = false;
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
      clearGuests();
    };
  }, [plan]);

  useEffect(() => onLiveEvents((items) => {
    play(items);
    for (const e of items) if (e.type === 'task.finished' && e.status === 'done' && e.employeeId) {
      const a = game.actors.get(e.employeeId);
      if (a) {
        const at = new THREE.Vector3(a.pos.x, a.headY + 0.3, a.pos.z);
        confetti(at);
        sound('cheer', at, e.employeeId);
      }
    }
  }), []);

  // A badge is for you. A party is for somebody who did well, such as the one with the best answer of a council.
  useEffect(() => {
    const badge = () => game.player && confetti(new THREE.Vector3(game.player.pos.x, game.player.pos.y + 2, game.player.pos.z), 60, 0.8);
    const party = (ev: Event) => {
      const id = (ev as CustomEvent<string>).detail, a = game.actors.get(id);
      if (!a) return;
      const at = new THREE.Vector3(a.pos.x, a.headY + 0.3, a.pos.z);
      confetti(at, 140);
      sound('cheer', at, id);
      react(id, 'praise');
    };
    window.addEventListener('agentverse:badge', badge);
    window.addEventListener('agentverse:party', party);
    return () => {
      window.removeEventListener('agentverse:badge', badge);
      window.removeEventListener('agentverse:party', party);
    };
  }, []);

  useFrame(({ camera }, raw) => {
    const dt = Math.min(raw, 0.08) * game.pace, p = game.player;
    if (!p || !people.current || !me.current) return;
    game.time += dt;
    runDue();
    game.camera = camera as THREE.PerspectiveCamera;
    const { mode, focus } = useGame.getState();
    const f = frames.current;
    f.n++;
    if (game.time - f.at > 1) {
      useGame.setState({ fps: Math.round(f.n / (game.time - f.at)) });
      f.n = 0;
      f.at = game.time;
    }

    const still = mode === 'overview' || mode === 'focus' || mode === 'photo' || isBusyUi();
    p.update(dt, still ? { x: 0, y: 0, run: false } : input.axis(), rig.yaw, plan);
    rig.update(camera as THREE.PerspectiveCamera, dt);
    updateActors(people.current, plan, dt, game.time, camera.position, quality.detail);
    updateTeamwork(people.current, plan, dt);
    moveBalls(dt);
    movePlanes();

    // The CEO
    const m = motion.current;
    let action: Action = !p.grounded && p.pos.y > 0.05 ? 'jump' : p.speed > 0.25 ? 'walk' : p.seat ? p.seat.action : 'idle';
    let t0 = actionAt.current;
    if (p.gesture) {
      action = p.gesture.action;
      t0 = p.gesture.at;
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
    m.aim = p.gesture?.touch ? toLocal(p.gesture.touch, p.pos, p.yaw, body.b.mesh.scale.y, aim) : null;
    if (p.speed < 0.3 && !p.gesture) {
      let d = (rig.yaw - p.yaw) % (Math.PI * 2);
      if (d > Math.PI) d -= Math.PI * 2;
      if (d < -Math.PI) d += Math.PI * 2;
      m.lookYaw = Math.abs(d) < 1.5 ? d * 0.7 : 0;
      m.lookPitch = -Math.max(-0.4, Math.min(0.5, rig.pitch - 0.25)) * 0.6;
    } else m.lookYaw = m.lookPitch = 0;
    // Your phone is in your hand as long as you use it.
    m.phone = useUi.getState().phone.open && !p.gesture && mode !== 'focus' ? 'look' : null;
    m.tap = Math.max(0, 1 - Math.abs(game.time - game.tapped - 0.22) / 0.3);
    body.phone.visible = !!m.phone;
    body.poser.update(m, dt);
    body.cup.visible = action === 'drink' || (action === 'coffee' && m.t > 1.2) || (action === 'give' && m.t < CONTACT.give);
    me.current.position.copy(p.pos);
    me.current.rotation.y = p.yaw;
    const eye = camera.position;
    // Through your own eyes you see your arms when they do something, but never the inside of your head.
    const own = mode === 'first';
    if (own) body.b.bones.head.scale.setScalar(0.001);
    me.current.visible = !(own && !p.gesture) && !(mode === 'focus' && p.seat) && !(mode === 'third' && Math.hypot(eye.x - p.pos.x, eye.z - p.pos.z) < 0.55 && eye.y < p.pos.y + 2.1);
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
      hold(phones, a.id, a.body, a.phone || a.reaction?.phone ? 1 : 0);
    }
    // Subagents carry a tablet instead.
    for (const g of game.guests.values()) hold(phones, g.id, g.body, g.stage === 'here' ? 1.55 : 0);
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
      <Signals />
      <Touches />
    </>
  );
}

const drop = ball(0.05, { color: '#ffffff', glow: 1, tint: 1, detail: 10 }), SIGNALS = 12, TAIL = 7;
/** Messages on their way between phones: a light with a short tail. */
function Signals() {
  const ref = useRef<THREE.InstancedMesh>(null), tails = useRef(new Map<object, THREE.Vector3[]>());
  useFrame(() => {
    const o = ref.current;
    if (!o) return;
    o.visible = signals.length > 0;
    if (!o.visible) return void tails.current.clear();
    let n = 0;
    for (const s of signals.slice(0, SIGNALS)) {
      const tail = tails.current.get(s) ?? [];
      tail.unshift(s.pos.clone());
      tail.length = Math.min(tail.length, TAIL);
      tails.current.set(s, tail);
      tail.forEach((at, i) => {
        o.setMatrixAt(n, m4.compose(at, q.identity(), v.setScalar((1 - i / TAIL) * (i ? 0.7 : 1.5))));
        o.setColorAt(n++, s.color);
      });
    }
    for (const s of tails.current.keys()) if (!signals.includes(s as (typeof signals)[number])) tails.current.delete(s);
    o.count = n;
    o.instanceMatrix.needsUpdate = true;
    if (o.instanceColor) o.instanceColor.needsUpdate = true;
  });
  return <instancedMesh ref={ref} args={[drop, surfaceMaterial, SIGNALS * TAIL]} frustumCulled={false} />;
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
    c.visible = planes.length > 0;
    a.visible = balls.length > 0;
    b.visible = flecks.length > 0;
    if (c.visible) {
      c.count = planes.length;
      planes.forEach((x, i) => {
        c.setMatrixAt(i, m4.compose(x.pos, q.setFromUnitVectors(FORWARD, x.dir), v.setScalar(1.35)));
        c.setColorAt(i, x.color);
      });
      c.instanceMatrix.needsUpdate = true;
      if (c.instanceColor) c.instanceColor.needsUpdate = true;
    }
    if (a.visible) {
      a.count = balls.length;
      balls.forEach((x, i) => a.setMatrixAt(i, m4.compose(x.pos, q.setFromEuler(e.set(x.spin, x.spin * 0.7, 0)), one)));
      a.instanceMatrix.needsUpdate = true;
    }
    if (!b.visible) return;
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

const RAYS = 11, RAY_S = 0.32;
const ray = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0), axis = new THREE.Vector3(0, 0, 1), spin = new THREE.Quaternion(), size = new THREE.Vector3(), tint = new THREE.Color();

/** Flashes where two hands meet, and a ring on the floor where you have just appeared. */
function Touches() {
  const rays = useRef<THREE.InstancedMesh>(null), ring = useRef<THREE.Mesh>(null);
  useFrame(({ camera }) => {
    const r = rays.current, o = ring.current;
    if (!r || !o) return;
    let n = 0;
    for (const b of bursts) {
      const t = (game.time - b.born) / RAY_S;
      if (t < 0 || t > 1) continue;
      const far = 0.045 + 0.2 * (1 - (1 - t) ** 3), long = 0.13 * (1 - t) + 0.004;
      for (let i = 0; i < RAYS; i++) {
        const a = ((i + b.turn) / RAYS) * Math.PI * 2, k = i % 2 ? 0.72 : 1;
        // The flash always faces you.
        q.copy(camera.quaternion).multiply(spin.setFromAxisAngle(axis, a));
        v.set(0, far * k, 0).applyQuaternion(q).add(b.at);
        r.setMatrixAt(n, m4.compose(v, q, size.set(0.013 * (1 - t * 0.6), long * k, 0.004)));
        r.setColorAt(n++, tint.copy(b.color));
      }
    }
    r.count = n;
    r.visible = n > 0;
    if (n) {
      r.instanceMatrix.needsUpdate = true;
      if (r.instanceColor) r.instanceColor.needsUpdate = true;
    }
    const l = game.landing, t = l ? (game.time - l.born) / 0.75 : 2, g = game.gift ? game.actors.get(game.gift) : undefined;
    o.visible = !!g || t < 1;
    if (g) {
      o.position.set(g.pos.x, 0.035, g.pos.z);
      o.scale.setScalar(0.66 + Math.sin(performance.now() * 0.007) * 0.05);
      (o.material as THREE.MeshBasicMaterial).opacity = 0.95;
      return;
    }
    if (l && t < 1) {
      const k = 1 - (1 - t) ** 3;
      o.position.set(l.at.x, l.at.y + 0.03, l.at.z);
      o.scale.setScalar(0.35 + k * 1.15);
      (o.material as THREE.MeshBasicMaterial).opacity = 0.75 * (1 - t);
    }
  });
  return (
    <>
      <instancedMesh ref={rays} args={[ray, undefined, RAYS * 6]} frustumCulled={false} renderOrder={5}>
        <meshBasicMaterial toneMapped={false} depthTest={false} transparent />
      </instancedMesh>
      <mesh ref={ring} rotation-x={-Math.PI / 2} visible={false} frustumCulled={false}>
        <ringGeometry args={[0.8, 1, 48]} />
        <meshBasicMaterial color="#ffd23f" transparent depthWrite={false} toneMapped={false} />
      </mesh>
    </>
  );
}
