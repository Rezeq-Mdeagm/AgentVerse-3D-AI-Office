import * as THREE from 'three';
import type { Placement } from '@agentverse/shared';
import type { Action } from '../character/pose.ts';
import type { Solid, WorldPlan } from '../world/plan.ts';
import { game, sound, useGame } from './state.ts';

const RADIUS = 0.3;
const WALK = 2.1, RUN = 5;
const GRAVITY = 12.5, JUMP = 4.6;

/** The CEO: walks, runs, jumps on things and bumps into walls. */
export class Player {
  readonly pos = new THREE.Vector3();
  private readonly vel = new THREE.Vector3();
  yaw = 0;
  speed = 0;
  stride = 0;
  grounded = true;
  /** A one-off gesture such as waving. `touch` is the point in the office where a hand meets something. */
  gesture: { action: Action; at: number; until: number; touch: THREE.Vector3 | null; yaw: number | null } | null = null;
  seat: { at: Placement; from: { x: number; z: number }; lift: number; action: Action; id: string } | null = null;
  private seatBlend = 0;
  /** Set to walk there without keys, for example after choosing a person in a list. */
  route: { x: number; z: number }[] | null = null;
  onArrive: (() => void) | null = null;
  private patience = Infinity;

  placeAt(p: Placement): void {
    this.pos.set(p.x, 0, p.z);
    this.vel.set(0, 0, 0);
    this.yaw = p.yaw;
    this.route = null;
    this.stand(true);
  }
  sit(s: NonNullable<Player['seat']>): void {
    this.seat = s;
    this.seatBlend = 0;
    this.route = null;
    sound('sit', this.pos);
    useGame.setState({ sitting: s.id });
  }
  stand(quiet = false): void {
    if (!this.seat) return;
    if (!quiet) this.pos.set(this.seat.from.x, 0, this.seat.from.z);
    this.seat = null;
    useGame.setState({ sitting: null });
  }
  play(action: Action, seconds: number, o: { touch?: THREE.Vector3 | null; yaw?: number } = {}): void {
    this.gesture = { action, at: game.time, until: game.time + seconds, touch: o.touch ?? null, yaw: o.yaw ?? null };
    // Hands need steady feet.
    this.vel.x = this.vel.z = 0;
    this.route = null;
  }
  walkTo(to: { x: number; z: number }, then?: () => void): boolean {
    const path = game.world?.nav.path(this.pos, to);
    if (!path) return false;
    this.stand();
    this.route = path.slice(1);
    this.onArrive = then ?? null;
    this.patience = game.time + 30;
    return true;
  }
  /** One or two steps in a straight line. Whatever stands in the way, `then` happens soon. */
  step(to: { x: number; z: number }, then: () => void): void {
    this.stand();
    this.route = [to];
    this.onArrive = then;
    this.patience = game.time + 0.9;
  }
  jump(): void {
    if (this.seat) return this.stand();
    if (!this.grounded) return;
    this.vel.y = JUMP;
    this.grounded = false;
    sound('jump', this.pos);
  }

  update(dt: number, want: { x: number; y: number; run: boolean }, viewYaw: number, world: WorldPlan): void {
    const moving = Math.hypot(want.x, want.y) > 0.05;
    const g = this.gesture;
    // Walking on ends a gesture. Standing still, or the last step towards somebody, does not.
    if (g && (game.time > g.until || (moving && game.time - g.at > 0.12))) this.gesture = null;
    if (this.seat) {
      if (moving) this.stand();
      else {
        const s = this.seat;
        this.seatBlend = Math.min(1, this.seatBlend + dt * 2.4);
        const k = 1 - Math.exp(-9 * dt);
        this.pos.x += (s.at.x - this.pos.x) * k;
        this.pos.z += (s.at.z - this.pos.z) * k;
        this.pos.y += (s.lift - this.pos.y) * k;
        this.yaw = turn(this.yaw, s.at.yaw, 9 * dt);
        this.speed = 0;
        return;
      }
    }
    let dx = 0, dz = 0, top = 0;
    if (moving) {
      this.route = null;
      const s = Math.sin(viewYaw), c = Math.cos(viewYaw);
      // The view looks along (sin yaw, cos yaw); its right side is (-cos yaw, sin yaw).
      dx = s * want.y - c * want.x;
      dz = c * want.y + s * want.x;
      top = (want.run ? RUN : WALK) * Math.min(1, Math.hypot(want.x, want.y));
    } else if (this.route) {
      const next = game.time > this.patience ? undefined : this.route[0];
      if (!next) {
        this.route = null;
        const then = this.onArrive;
        this.onArrive = null;
        then?.();
      } else {
        dx = next.x - this.pos.x;
        dz = next.z - this.pos.z;
        const d = Math.hypot(dx, dz);
        if (d < 0.18) this.route.shift();
        top = this.route.length > 1 || d > 1.5 ? 4.2 : 2;
      }
    }
    const l = Math.hypot(dx, dz) || 1;
    const k = 1 - Math.exp(-(this.grounded ? 11 : 3.5) * dt);
    this.vel.x += ((dx / l) * top - this.vel.x) * k;
    this.vel.z += ((dz / l) * top - this.vel.z) * k;
    if (top > 0) this.yaw = turn(this.yaw, Math.atan2(dx, dz), 11 * dt);
    else if (this.gesture?.yaw != null) this.yaw = turn(this.yaw, this.gesture.yaw, 16 * dt);

    // Short steps, so nothing thin is skipped at low frame rates.
    const n = Math.max(1, Math.ceil((Math.hypot(this.vel.x, this.vel.z) * dt) / 0.12));
    for (let i = 0; i < n; i++) {
      this.pos.x += (this.vel.x * dt) / n;
      this.pos.z += (this.vel.z * dt) / n;
      this.collide(world);
    }
    const floor = this.floorAt(world);
    this.vel.y -= GRAVITY * dt;
    this.pos.y += this.vel.y * dt;
    if (this.pos.y <= floor) {
      if (!this.grounded && this.vel.y < -2) sound('land', this.pos);
      this.pos.y = floor;
      this.vel.y = 0;
      this.grounded = true;
    } else if (this.pos.y > floor + 0.06) this.grounded = false;

    this.speed = Math.hypot(this.vel.x, this.vel.z);
    if (this.grounded && this.speed > 0.25) {
      const before = Math.floor(this.stride * 2);
      this.stride += (this.speed * dt) / (1.25 + Math.max(0, this.speed - 2) * 0.32);
      if (Math.floor(this.stride * 2) !== before) sound('step', this.pos);
    }
  }

  private collide(world: WorldPlan): void {
    const p = this.pos;
    for (const s of world.solids) if (p.y < s.h - 0.12) pushOut(p, s);
    for (const a of game.actors.values()) {
      if (p.y > 1.2) break;
      const dx = p.x - a.pos.x, dz = p.z - a.pos.z, d = Math.hypot(dx, dz), min = RADIUS + 0.24;
      if (d < min && d > 0.001) {
        p.x += (dx / d) * (min - d);
        p.z += (dz / d) * (min - d);
      }
    }
    const f = world.foot, m = RADIUS + 0.08;
    p.x = Math.min(f.x + f.w - m, Math.max(f.x + m, p.x));
    p.z = Math.min(f.z + f.d - m, Math.max(f.z + m, p.z));
  }

  private floorAt(world: WorldPlan): number {
    let y = 0;
    const p = this.pos;
    for (const s of world.solids) if (s.h > y && s.h <= p.y + 0.13 && p.x > s.x0 - 0.12 && p.x < s.x1 + 0.12 && p.z > s.z0 - 0.12 && p.z < s.z1 + 0.12) y = s.h;
    return y;
  }
}

function pushOut(p: THREE.Vector3, s: Solid): void {
  const cx = Math.min(s.x1, Math.max(s.x0, p.x)), cz = Math.min(s.z1, Math.max(s.z0, p.z));
  const dx = p.x - cx, dz = p.z - cz, d2 = dx * dx + dz * dz;
  if (d2 >= RADIUS * RADIUS) return;
  if (d2 > 1e-8) {
    const d = Math.sqrt(d2), k = (RADIUS - d) / d;
    p.x += dx * k;
    p.z += dz * k;
    return;
  }
  const l = p.x - s.x0, r = s.x1 - p.x, t = p.z - s.z0, b = s.z1 - p.z, m = Math.min(l, r, t, b);
  if (m === l) p.x = s.x0 - RADIUS;
  else if (m === r) p.x = s.x1 + RADIUS;
  else if (m === t) p.z = s.z0 - RADIUS;
  else p.z = s.z1 + RADIUS;
}

/** Turns one angle towards another, the short way round. */
export function turn(from: number, to: number, k: number): number {
  let d = (to - from) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return from + d * Math.min(1, k);
}
export const angleTo = (from: number, to: number): number => turn(0, to - from, 1);
