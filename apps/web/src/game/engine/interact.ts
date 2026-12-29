import * as THREE from 'three';
import { useOffice } from '../../state/office.ts';
import { go, openEmployee, toast, useUi } from '../../state/ui.ts';
import type { Usable } from '../world/plan.ts';
import { rig } from './camera.ts';
import { throwPaper } from './fun.ts';
import { input } from './input.ts';
import { game, sound, useGame, type Target } from './state.ts';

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
  return best;
}
export const sameTarget = (a: Target | null, b: Target | null): boolean => a === b || (!!a && !!b && a.kind === b.kind && (a.kind === 'employee' ? a.id === (b as typeof a).id : a.usable.id === (b as typeof a).usable.id));

export function interact(): void {
  const t = useGame.getState().target;
  if (game.player?.seat) {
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
      setTimeout(() => p.play('drink', 4.5), 3400);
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
        useUi.setState({ command: { open: true, text: '' } });
      }
      return;
    }
    case 'arcade':
      sound('arcade', at);
      p.play('type', 4);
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
    case 'meeting':
      input.release();
      useUi.setState({ dialog: { kind: 'meeting' } });
      return;
    case 'elevator':
      input.release();
      useUi.setState({ menu: true });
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
  const g = useGame.getState();
  if (g.mode === 'focus' && !id) return leaveScreens();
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
  if (g.mode === 'focus') useGame.setState({ mode: lastWalk, focus: null, hover: null });
}
let lastWalk: 'third' | 'first' = 'third';
export function setWalkCamera(m: 'third' | 'first'): void {
  lastWalk = m;
  useGame.setState({ mode: m, focus: null });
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

/** Jumps to someone, wherever they are. Used by lists, notifications and commands. */
export function visit(id: string, open = true): void {
  go('office');
  const run = () => {
    const a = game.actors.get(id), p = game.player, w = game.world;
    if (!a || !p || !w) return false;
    if (useGame.getState().mode !== 'first') setWalkCamera('third');
    // A step behind them and to the side, so both the person and the screens are in view.
    const s = Math.sin(a.yaw), c = Math.cos(a.yaw);
    for (const [back, side] of [[1.15, 0.75], [1.15, -0.75], [1.5, 0], [1.2, 1.3], [0.4, 1.2], [-1.2, 0]] as const) {
      const to = { x: a.pos.x - s * back - c * side, z: a.pos.z - c * back + s * side };
      if (!w.nav.isFree(to)) continue;
      p.placeAt({ ...to, yaw: 0 });
      rig.face(a.pos.x, a.pos.z, true);
      p.yaw = Math.atan2(a.pos.x - to.x, a.pos.z - to.z);
      break;
    }
    if (open) openEmployee(id);
    return true;
  };
  // The office may still be loading when this comes from the dashboard.
  if (!run()) {
    const t = setInterval(() => run() && clearInterval(t), 120);
    setTimeout(() => clearInterval(t), 15_000);
  }
}
export function visitRoom(id: string): void {
  go('office');
  const t = setInterval(() => {
    const w = game.world, p = game.player, d = w?.doors.find((x) => x.roomId === id), r = w?.rooms.find((x) => x.id === id);
    if (!w || !p || !d || !r) return;
    clearInterval(t);
    if (useGame.getState().mode !== 'first') setWalkCamera('third');
    p.placeAt({ x: d.x - d.nx * 1.1, z: d.z - d.nz * 1.1, yaw: 0 });
    rig.face(r.x + r.w / 2, r.z + r.d / 2);
    p.yaw = rig.yaw;
  }, 100);
  setTimeout(() => clearInterval(t), 15_000);
}
