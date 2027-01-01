import * as THREE from 'three';
import { useOffice } from '../../state/office.ts';
import { usePrefs } from '../../state/prefs.ts';
import { floorIdOf, placeText } from '../../state/where.ts';
import { connectAi, go, toast, useUi } from '../../state/ui.ts';
import type { Usable } from '../world/plan.ts';
import { rig } from './camera.ts';
import { cat, catUsable, petCat } from './cat.ts';
import { prank, throwPaper } from './fun.ts';
import { input } from './input.ts';
import { game, later, shownFloor, sound, useGame, type Target } from './state.ts';

const fwd = new THREE.Vector3();

/** What the player could use right now: the closest thing roughly in front of the view. */
export function findTarget(): Target | null {
  const p = game.player, w = game.world, cam = game.camera;
  if (!p || !w || !cam || p.seat) return null;
  cam.getWorldDirection(fwd);
  let best: Target | null = null, score = Infinity;
  const consider = (x: number, z: number, reach: number, t: Target, bonus: number) => {
    const dx = x - p.pos.x, dz = z - p.pos.z, d = Math.hypot(dx, dz);
    if (d > reach) return;
    const facing = d < 0.4 ? 1 : (dx * fwd.x + dz * fwd.z) / (d * (Math.hypot(fwd.x, fwd.z) || 1));
    if (facing < -0.35) return;
    const v = d * (1.7 - facing) - bonus;
    if (v < score) {
      score = v;
      best = t;
    }
  };
  for (const a of game.actors.values()) consider(a.pos.x, a.pos.z, 2.2, { kind: 'employee', id: a.id }, 0.9);
  for (const u of w.usables) consider(u.x, u.z, u.reach, { kind: 'usable', usable: u }, 0);
  // Next to somebody who waits for you, the cat is only there to show you who.
  if (cat.world && cat.mode !== 'walk') consider(cat.pos.x, cat.pos.z, catUsable.reach, { kind: 'usable', usable: catUsable }, cat.with ? -2 : 0.3);
  return best;
}
export const sameTarget = (a: Target | null, b: Target | null): boolean => a === b || (!!a && !!b && a.kind === b.kind && (a.kind === 'employee' ? a.id === (b as typeof a).id : a.usable.id === (b as typeof a).usable.id));

export function interact(): void {
  const t = useGame.getState().target;
  if (game.player?.seat) {
    leaveScreens();
    game.player.stand();
    return;
  }
  if (!t) return;
  if (t.kind === 'employee') {
    input.release();
    useUi.setState({ wheel: t.id });
  } else use(t.usable);
}

function use(u: Usable): void {
  const p = game.player!, at = new THREE.Vector3(u.x, 1, u.z);
  p.yaw = Math.atan2(u.x - p.pos.x, u.z - p.pos.z);
  switch (u.use) {
    case 'coffee':
      sound('coffee', at);
      p.play('coffee', 3.4);
      later(3.4, () => p.play('drink', 4.5));
      return;
    case 'cooler':
      sound('water', at);
      p.play('drink', 4.5);
      return;
    case 'fridge':
      sound('fridge', at);
      p.play('coffee', 1.4);
      return;
    case 'sit':
    case 'ceo-desk': {
      const s = game.world!.spots.find((x) => x.id === u.spotId);
      if (!s) return;
      p.sit({ at: s.at, from: s.from, lift: s.lift, action: s.action === 'type' ? 'sit' : s.action, id: s.id });
      if (u.use === 'ceo-desk') {
        rig.yaw = s.at.yaw;
        rig.pitch = 0.2;
        input.release();
        useGame.setState({ mode: 'focus', focus: `${u.roomId}:ceo`, target: null });
      }
      return;
    }
    case 'arcade':
      // You stand there and play as long as the game is open.
      sound('arcade', at);
      p.play('type', 3600);
      input.release();
      useUi.setState({ dialog: { kind: 'arcade' } });
      return;
    case 'pingpong':
      sound('pingpong', at);
      p.play('pingpong', 4);
      return;
    case 'whiteboard':
      input.release();
      go('desk', 'tasks');
      return;
    case 'ceo-screens':
      input.release();
      go('desk', 'floor');
      return;
    case 'cat':
      petCat();
      return;
    case 'scores':
      input.release();
      go('desk', 'meetings');
      return;
    case 'meeting':
      input.release();
      useUi.setState({ dialog: { kind: 'meeting' } });
      return;
    case 'elevator':
      input.release();
      useUi.setState({ elevator: true });
      return;
    case 'connect':
      input.release();
      connectAi();
      return;
    case 'printer':
      sound('paper', at);
      throwPaper();
      return;
    case 'books':
      toast({ tone: 'plain', title: '"How to Manage Without Hovering"', body: 'Every page is dog-eared.' }, 4000);
      return;
  }
}

const deskKey = (id: string): string | null => {
  const e = useOffice.getState().employees[id];
  return e?.roomId && e.desk !== null ? `${e.roomId}:${e.desk}` : null;
};

/** Moves the view to the screens of an employee, or back. */
export function lookAtScreens(id?: string): void {
  const g = useGame.getState(), seat = game.player?.seat?.id;
  if (g.mode === 'focus' && !id) return leaveScreens();
  if (!id && seat?.endsWith(':ceo')) return useGame.setState({ mode: 'focus', focus: seat, target: null });
  const t = g.target;
  if (!id && t?.kind === 'usable' && t.usable.key === 'F') return use(t.usable);
  const who = id ?? (t?.kind === 'employee' ? t.id : nearestDesk());
  const key = who ? deskKey(who) : null;
  if (!key || !game.world?.desks.some((d) => d.key === key)) return;
  input.release();
  useGame.setState({ mode: 'focus', focus: key, target: null });
}
export function leaveScreens(): void {
  const g = useGame.getState();
  if (g.mode !== 'focus') return;
  useGame.setState({ mode: lastWalk, focus: null, hover: null });
}
let lastWalk: 'third' | 'first' = 'third';
export function setWalkCamera(m: 'third' | 'first'): void {
  lastWalk = m;
  useGame.setState({ mode: m, focus: null });
}
/** First person on or off. While you look at screens or from above, it counts from when you walk again. */
export function switchView(m: 'third' | 'first'): void {
  const now = useGame.getState().mode;
  if (now === 'third' || now === 'first') setWalkCamera(m);
  else lastWalk = m;
}
/** Close enough to talk. Everybody else gets a message on the phone. */
export function isNear(id: string): boolean {
  const a = game.actors.get(id), p = game.player;
  return !!a && !!p && Math.hypot(a.pos.x - p.pos.x, a.pos.z - p.pos.z) < 4.5;
}
export function toggleOverview(): void {
  const g = useGame.getState();
  useGame.setState(g.mode === 'overview' ? { mode: lastWalk } : { mode: 'overview', focus: null, target: null });
}

/** Whose screens you mean when nobody is right in front of you: the empty chair you stand at. */
function nearestDesk(): string | null {
  const p = game.player!.pos;
  let best: string | null = null, min = 2.6;
  for (const e of Object.values(useOffice.getState().employees)) {
    const d = game.world!.desks.find((x) => x.key === `${e.roomId}:${e.desk}`);
    if (!d) continue;
    const m = Math.hypot(d.desk.x - p.x, d.desk.z - p.z);
    if (m < min) {
      min = m;
      best = e.id;
    }
  }
  return best;
}

/** The key for "that again": the last joke you made, with whoever is in front of you. */
export function gestureAgain(): void {
  const { target: t, gesture } = useGame.getState();
  if (t?.kind === 'employee') prank(gesture, t.id);
}

/** Shows another floor. You step out of its elevator. */
export function showFloor(id: string | null): void {
  if (id === null || id === shownFloor() || !useOffice.getState().floors[id]) return;
  leaveScreens();
  game.player?.stand(true);
  game.outOfElevator = true;
  useGame.setState({ floorId: id, target: null });
}
function arrived(title: string, note: string): void {
  const p = game.player!.pos;
  game.landing = { at: p.clone(), born: game.time };
  sound('arrive', p);
  useGame.setState({ arrival: { title, note, at: Date.now() } });
}
/** By elevator, chosen on its panel. */
export function rideTo(id: string): void {
  const { floors } = useOffice.getState(), f = floors[id];
  if (!f || !game.player) return;
  if (id !== shownFloor()) {
    showFloor(id);
    sound('elevator', game.player.pos);
  }
  if (useGame.getState().mode === 'overview') return;
  // Counted in frames of the new floor, so the name is not already gone when a slow computer has built it.
  later(0.1, () => useGame.setState({ arrival: { title: f.name, note: '', at: Date.now() } }));
}

/** Puts you next to someone on whatever floor they are, with their face and screens in view. */
export function goToPerson(id: string): boolean {
  const s = useOffice.getState(), e = s.employees[id], p = game.player, w = game.world;
  if (!e || !p || !w) return false;
  const floor = floorIdOf(e, s);
  if (floor && floor !== w.floorId) {
    showFloor(floor);
    return false;
  }
  const a = game.actors.get(id);
  if (!a) return false;
  a.settle();
  setWalkCamera(usePrefs.getState().camera);
  // In front of a counter; at a desk a step behind and to the side, so both the person and the screens are in view.
  const sin = Math.sin(a.yaw), cos = Math.cos(a.yaw);
  const spots: [number, number][] = e.role === 'lead' ? [[-1.5, 0.25], [-1.7, -0.3], [-1.35, 0]] : [[1.15, 0.75], [1.15, -0.75], [1.5, 0], [1.2, 1.3], [1.2, -1.3], [0.4, 1.2], [0.4, -1.2], [-1.2, 0]];
  // In a crowded corner, anywhere close by will do.
  for (let r = 1.2; r < 4; r += 0.4) for (let k = 0; k < 12; k++) spots.push([Math.cos((k / 12) * Math.PI * 2) * r, Math.sin((k / 12) * Math.PI * 2) * r]);
  for (const [back, side] of spots) {
    const to = { x: a.pos.x - sin * back - cos * side, z: a.pos.z - cos * back + sin * side };
    if (!w.nav.isFree(to)) continue;
    p.placeAt({ ...to, yaw: 0 });
    rig.face(a.pos.x, a.pos.z, true);
    p.yaw = Math.atan2(a.pos.x - to.x, a.pos.z - to.z);
    arrived(e.name, placeText(e, s));
    return true;
  }
  return true;
}
export function goToRoom(id: string): boolean {
  const s = useOffice.getState(), room = s.rooms[id], w = game.world, p = game.player;
  if (!room || !w || !p) return false;
  if (room.floorId !== w.floorId) {
    showFloor(room.floorId);
    return false;
  }
  const d = w.doors.find((x) => x.roomId === id), r = w.rooms.find((x) => x.id === id);
  if (!r) return false;
  setWalkCamera(usePrefs.getState().camera);
  // The front desk has no door: you step out of the elevator into it.
  p.placeAt(d ? { x: d.x - d.nx * 1.1, z: d.z - d.nz * 1.1, yaw: 0 } : { ...w.spawn });
  if (d) rig.face(r.x + r.w / 2, r.z + r.d / 2);
  else rig.yaw = w.spawn.yaw;
  p.yaw = rig.yaw;
  arrived(r.name, Object.keys(s.floors).length > 1 ? (s.floors[r.floorId]?.name ?? '') : '');
  return true;
}
