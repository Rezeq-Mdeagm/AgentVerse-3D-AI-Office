import * as THREE from 'three';
import { usePrefs } from '../../state/prefs.ts';
import { input } from './input.ts';
import { game, useGame, type CameraMode } from './state.ts';

const up = new THREE.Vector3(0, 1, 0);
// Filled anew in every frame. Making new ones would leave the garbage for a pause later on.
const eye = new THREE.Vector3(), look = new THREE.Vector3(), dir = new THREE.Vector3(), right = new THREE.Vector3();
/** Somebody who asked their computer for less movement does not get a view that stretches when they run. */
const calm = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
const clamp = (v: number, a: number, b: number): number => Math.min(b, Math.max(a, v));

/** How far back the view can go before a wall, or a big piece of furniture, is in the way. Plants and lamps do not count: the view would jump at each of them. */
function free(from: THREE.Vector3, d: THREE.Vector3, far: number, walls: boolean): number {
  let best = far;
  for (const s of game.world!.solids) {
    if (walls !== s.h > 2.5 || (!walls && (s.h < 0.5 || s.h > 1.2 || (s.x1 - s.x0 < 0.7 && s.z1 - s.z0 < 0.7)))) continue;
    // Where the way back enters and leaves it. First its height, because most of the time the view passes above.
    const top = (walls ? 2.95 : s.h + 0.12) - from.y, rise = -d.y, gap = walls ? 0.14 : 0.08;
    let a = 0.4, b = best;
    if (Math.abs(rise) < 1e-5) {
      if (top < 0) continue;
    } else if (rise > 0) b = Math.min(b, top / rise);
    else a = Math.max(a, top / rise);
    for (const [at, step, lo, hi] of [[from.x, -d.x, s.x0 - gap, s.x1 + gap], [from.z, -d.z, s.z0 - gap, s.z1 + gap]] as const) {
      if (Math.abs(step) < 1e-5) {
        if (at < lo || at > hi) a = Infinity;
        continue;
      }
      const t0 = (lo - at) / step, t1 = (hi - at) / step;
      a = Math.max(a, Math.min(t0, t1));
      b = Math.min(b, Math.max(t0, t1));
    }
    if (a < b) best = Math.max(0.5, a - 0.16);
  }
  return best;
}

/** Follows the player, looks through their eyes, over the whole office, or at one desk. */
export class CameraRig {
  yaw = Math.PI / 2;
  pitch = 0.3;
  private dist = 3.9;
  /** Comes nearer for a moment when something happens between two people. */
  private near = 3.9;
  private closeUntil = 0;
  /** How far back the view may go before a wall is in the way. */
  private arm = Infinity;
  /** Movement of the mouse that the view has not made yet. It follows within a few frames, which takes the jitter out. */
  private readonly rest = { x: 0, y: 0 };
  /** When you last looked around by yourself. */
  private looked = -9;
  private swing = 0;
  private zoomed = -9;
  private readonly pan = new THREE.Vector3();
  private height = 27;
  private readonly eye = new THREE.Vector3();
  private readonly look = new THREE.Vector3();
  private readonly fromEye = new THREE.Vector3();
  private readonly fromLook = new THREE.Vector3();
  private blend = 1;
  private last: CameraMode | null = null;
  private lastFocus: string | null = null;
  private readonly smooth = new THREE.Vector3();
  /** Where the view turns by itself, until you move the mouse. */
  private goal: number | null = null;
  private tilt: number | null = null;
  private fov = 52;
  /** The camera in your hands: where it is, how fast it goes, and how far it is zoomed in. */
  private readonly lens = new THREE.Vector3();
  private readonly drift = new THREE.Vector3();
  private lensFov = 52;
  /** Where you looked before you took it out. */
  private was: { yaw: number; pitch: number } | null = null;

  /** True once the view has arrived after a change. */
  get arrived(): boolean {
    return this.blend >= 1;
  }

  update(cam: THREE.PerspectiveCamera, dt: number): void {
    const p = game.player, w = game.world;
    if (!p || !w) return;
    const { mode, focus } = useGame.getState();
    if (this.last !== null && (mode !== this.last || focus !== this.lastFocus)) {
      this.fromEye.copy(this.eye);
      this.fromLook.copy(this.look);
      this.blend = 0;
      if (mode === 'overview') {
        // High enough to see the whole building, whatever its shape and the shape of the window.
        const f = w.foot;
        this.pan.set(f.x + f.w / 2, 0, f.z + f.d / 2 + 0.6);
        this.height = clamp(Math.max((f.w + 7) / (0.957 * cam.aspect), (f.d + 6) / 1.02), 16, 120);
      }
      if (mode === 'photo') {
        // It starts right where you were looking from, so nothing jumps.
        dir.subVectors(this.look, this.eye).normalize();
        this.was = { yaw: this.yaw, pitch: this.pitch };
        this.yaw = Math.atan2(dir.x, dir.z);
        this.pitch = -Math.asin(clamp(dir.y, -1, 1));
        this.lens.copy(this.eye);
        this.drift.set(0, 0, 0);
        this.rest.x = this.rest.y = 0;
        this.lensFov = this.fov;
      } else if (this.last === 'photo' && this.was) {
        ({ yaw: this.yaw, pitch: this.pitch } = this.was);
        this.was = null;
      }
    } else if (this.last === null) this.smooth.copy(p.pos);
    this.last = mode;
    this.lastFocus = focus;

    const turn = input.takeLook(), zoom = input.takeZoom();
    let fov = 52;
    // The body bobs and steps; the view should not.
    this.smooth.x += (p.pos.x - this.smooth.x) * (1 - Math.exp(-22 * dt));
    this.smooth.z += (p.pos.z - this.smooth.z) * (1 - Math.exp(-22 * dt));
    this.smooth.y += (p.pos.y - this.smooth.y) * (1 - Math.exp(-11 * dt));

    if (mode === 'overview') {
      const a = input.axis(), k = this.height * 0.9 * dt;
      this.pan.x += a.x * k - turn.x * this.height * 0.45;
      this.pan.z += -a.y * k - turn.y * this.height * 0.45;
      const f = w.foot;
      this.pan.x = clamp(this.pan.x, f.x - 4, f.x + f.w + 4);
      this.pan.z = clamp(this.pan.z, f.z - 4, f.z + f.d + 4);
      this.height = clamp(this.height * (1 + zoom * 0.09), 9, 130);
      eye.set(this.pan.x, this.height, this.pan.z + this.height * 0.52);
      look.set(this.pan.x, 0, this.pan.z);
      fov = 46;
    } else if (mode === 'photo') {
      const a = input.axis(), k = 1 - Math.exp(-26 * dt), stepX = (this.rest.x += turn.x) * k, stepY = (this.rest.y += turn.y) * k;
      this.rest.x -= stepX;
      this.rest.y -= stepY;
      // Zoomed in, the same move of the hand turns less.
      this.yaw -= stepX * (this.lensFov / 52);
      this.pitch = clamp(this.pitch + stepY * (this.lensFov / 52), -1.45, 1.45);
      this.lensFov = clamp(this.lensFov * (1 + zoom * 0.07), 16, 84);
      const cp = Math.cos(this.pitch), fast = a.run ? 6.5 : 2.4;
      dir.set(Math.sin(this.yaw) * cp, -Math.sin(this.pitch), Math.cos(this.yaw) * cp);
      right.crossVectors(dir, up).normalize();
      look.copy(dir).multiplyScalar(a.y * fast).addScaledVector(right, a.x * fast);
      this.drift.lerp(look, 1 - Math.exp(-7 * dt));
      this.lens.addScaledVector(this.drift, dt);
      const f = w.foot;
      this.lens.set(clamp(this.lens.x, f.x - 22, f.x + f.w + 22), clamp(this.lens.y, 0.12, 34), clamp(this.lens.z, f.z - 22, f.z + f.d + 22));
      eye.copy(this.lens);
      look.copy(eye).add(dir);
      fov = this.lensFov;
    } else if (mode === 'focus' && focus?.endsWith(':ceo')) {
      // Your own three monitors, from your chair.
      const s = w.screens.find((x) => x.bare && x.kind === 'overview' && `${x.roomId}:ceo` === focus);
      if (s) {
        const t = Math.tan((50 * Math.PI) / 360), back = Math.max(1.24 / (cam.aspect * t), 0.42 / t);
        eye.set(s.x + Math.sin(s.yaw) * back, 1.27, s.z + Math.cos(s.yaw) * back);
        look.set(s.x, 1.02, s.z);
        fov = 50;
      }
    } else if (mode === 'focus' && focus) {
      const d = w.desks.find((x) => x.key === focus);
      if (d) {
        const aspect = cam.aspect, t = Math.tan((50 * Math.PI) / 360);
        const back = Math.max(1.22 / (aspect * t), 0.6 / t);
        const s = Math.sin(d.desk.yaw), c = Math.cos(d.desk.yaw);
        eye.set(d.desk.x + s * (0.2 - back), 1.33, d.desk.z + c * (0.2 - back));
        look.set(d.desk.x + s * 0.2, 1.215, d.desk.z + c * 0.2);
        fov = 50;
      }
    } else {
      const first = mode === 'first';
      if (turn.x || turn.y) {
        this.goal = this.tilt = null;
        this.looked = game.time;
      }
      this.rest.x += turn.x;
      this.rest.y += turn.y;
      const follow = 1 - Math.exp(-(first ? 48 : 26) * dt), stepX = this.rest.x * follow, stepY = this.rest.y * follow;
      this.rest.x -= stepX;
      this.rest.y -= stepY;
      this.yaw -= stepX;
      // Without the mouse, the view comes along when you walk to the side.
      const side = first || document.pointerLockElement || this.goal !== null || game.time - this.looked < 1.2 || !usePrefs.getState().follow ? 0 : input.axis().x * Math.min(1, p.speed / 2);
      this.swing += (side - this.swing) * (1 - Math.exp(-3.2 * dt));
      if (Math.abs(this.swing) > 0.002) this.yaw -= this.swing * 0.95 * dt;
      if (this.goal !== null) {
        const d = Math.atan2(Math.sin(this.goal - this.yaw), Math.cos(this.goal - this.yaw));
        this.yaw += d * (1 - Math.exp(-5 * dt));
        if (Math.abs(d) < 0.01) this.goal = null;
      }
      if (this.tilt !== null) {
        const d = this.tilt - this.pitch;
        this.pitch += d * (1 - Math.exp(-6 * dt));
        if (Math.abs(d) < 0.01) this.tilt = null;
      }
      this.pitch = clamp(this.pitch + stepY, first ? -1.35 : -0.35, 1.35);
      const cp = Math.cos(this.pitch), hurry = calm ? 0 : clamp((p.speed - 2.4) / 2.6, 0, 1);
      dir.set(Math.sin(this.yaw) * cp, -Math.sin(this.pitch), Math.cos(this.yaw) * cp);
      if (first) {
        eye.copy(this.smooth);
        eye.x += Math.sin(this.yaw) * 0.08;
        eye.y += p.seat ? 1.24 : 1.66;
        eye.z += Math.cos(this.yaw) * 0.08;
        look.copy(eye).add(dir);
        fov = 66 + hurry * 5;
      } else {
        this.dist = clamp(this.dist * (1 + zoom * 0.1), 1.7, 10);
        if (zoom) {
          this.closeUntil = 0;
          this.zoomed = game.time + 0.6;
        }
        const wish = game.time < this.closeUntil ? Math.min(this.dist, 2.55) : this.dist;
        this.near += (wish - this.near) * (1 - Math.exp(-(game.time < this.zoomed ? 12 : 5) * dt));
        right.crossVectors(dir, up).normalize();
        look.copy(this.smooth).addScaledVector(right, -0.42);
        look.y += p.seat ? 1.12 : 1.42;
        // In front of a wall at once, in front of furniture quickly, and back again without haste.
        const wall = usePrefs.getState().walls === 'up' ? free(look, dir, this.near, true) : this.near, room = free(look, dir, wall, false);
        if (wall < this.arm) this.arm = Math.min(wall, this.arm === Infinity ? room : wall);
        this.arm = Math.min(this.near, this.arm + (room - this.arm) * (1 - Math.exp(-(room < this.arm ? 15 : 4.5) * dt)));
        eye.copy(look).addScaledVector(dir, -this.arm);
        eye.y = Math.max(0.35, eye.y);
        fov = 52 + hurry * 4.5;
      }
    }

    this.blend = Math.min(1, this.blend + dt * 1.7);
    const b = this.blend * this.blend * (3 - 2 * this.blend);
    this.eye.copy(eye).lerp(this.fromEye, 1 - b);
    this.look.copy(look).lerp(this.fromLook, 1 - b);
    this.fov += (fov - this.fov) * (1 - Math.exp(-6 * dt));
    cam.position.copy(this.eye);
    game.lens = mode === 'photo' ? cam.position : null;
    cam.up.copy(up);
    cam.lookAt(this.look);
    if (Math.abs(cam.fov - this.fov) > 0.01) {
      cam.fov = this.fov;
      cam.updateProjectionMatrix();
    }
  }

  /** Swings to the side of you and somebody else, so both can be seen. `screens` is the way a desk faces, `y` the height where it happens. */
  watch(x: number, y: number, z: number, seconds = 0, screens: number | null = null): void {
    const mode = useGame.getState().mode, p = game.player!.pos, to = Math.atan2(x - p.x, z - p.z);
    if (seconds) this.closeUntil = game.time + seconds;
    if (mode === 'first') {
      this.goal = to;
      this.tilt = clamp(Math.atan2(p.y + 1.66 - y, Math.hypot(x - p.x, z - p.z)), -0.1, 0.6);
    }
    if (mode !== 'third') return;
    this.tilt = null;
    this.pitch = clamp(this.pitch, 0.08, 0.42);
    const off = (a: number) => Math.abs(Math.atan2(Math.sin(a - this.yaw), Math.cos(a - this.yaw)));
    const [l, r] = [to + 1.15, to - 1.15];
    // Screens would hide what happens. The view comes from the other side of the desk.
    const front = (a: number) => (screens === null ? 0 : Math.cos(a - screens));
    this.goal = Math.abs(front(l) - front(r)) > 0.5 ? (front(l) > front(r) ? l : r) : off(l) < off(r) ? l : r;
  }
  /**
   * Turns the view towards a point, for example when you jump to someone's desk. With `beside`
   * the point ends up to the left of you, where neither you nor an open window covers it.
   */
  face(x: number, z: number, beside = false): void {
    const p = game.player!.pos;
    this.goal = this.tilt = null;
    this.rest.x = this.rest.y = this.swing = 0;
    this.arm = Infinity;
    this.yaw = Math.atan2(x - p.x, z - p.z) - (beside ? 0.52 : 0);
    this.pitch = 0.3;
    if (beside) this.dist = Math.min(this.dist, 3.4);
    this.near = this.dist;
  }
}

export const rig = new CameraRig();
