import * as THREE from 'three';
import { hashString, type Appearance, type Employee, type Meeting } from '@agentverse/shared';
import { useOffice } from '../../state/office.ts';
import { floorIdOf } from '../../state/where.ts';
import { useUi } from '../../state/ui.ts';
import { buildPerson } from '../character/build.ts';
import { CONTACT, Poser, type Action, type Motion } from '../character/pose.ts';
import type { Spot, WorldPlan } from '../world/plan.ts';
import type { Point } from '../world/nav.ts';
import { angleTo, turn } from './player.ts';
import { game, sound } from './state.ts';

/** Where a person is supposed to be, and what they do there. */
interface Place {
  key: string;
  at: { x: number; z: number; yaw: number };
  from: { x: number; z: number };
  seated: boolean;
  lift: number;
  action: Action;
  kind: 'desk' | 'counter' | 'meeting' | 'break' | 'stand' | 'visit';
}

const CHEER_S = 5;
const LEISURE = new Set<Spot['use']>(['sofa', 'bean', 'coffee', 'pingpong', 'arcade', 'cooler', 'stool', 'window']);
const taken = new Map<string, string>();
/** Who sits where, for somebody who is not an employee. */
export const seats = {
  free: (id: string): boolean => !taken.has(id),
  take: (id: string, who: string): void => void taken.set(id, who),
  leave: (id: string, who: string): void => void (taken.get(id) === who && taken.delete(id)),
};

/** What a person shows for a status. Only real states lead to working gestures. */
export function actionFor(e: Employee, age: number): Action {
  // Behind the front desk nobody sleeps or leans back: they wait for you.
  if (e.role === 'lead' && (e.status === 'offline' || e.status === 'idle' || e.status === 'paused' || (e.status === 'completed' && age >= CHEER_S))) return 'idle';
  switch (e.status) {
    case 'thinking':
      return 'think';
    case 'generating':
    case 'working':
      return 'type';
    case 'executing':
      return 'watch';
    case 'waiting_approval':
    case 'waiting_input':
      return 'raise';
    case 'blocked':
    case 'error':
      return age < 14 ? 'frustrated' : 'facepalm';
    case 'completed':
      return age < CHEER_S ? 'cheer' : 'relax';
    case 'idle':
      return 'relax';
    case 'paused':
      return 'sit';
    case 'meeting':
      return 'listen';
    case 'offline':
      return 'sleep';
  }
}

export class Actor {
  readonly id: string;
  readonly seed: number;
  readonly pos = new THREE.Vector3();
  yaw = 0;
  body: ReturnType<typeof buildPerson>;
  private poser: Poser;
  private lookKey: string;
  private place: Place | null = null;
  private path: Point[] | null = null;
  private phase: 'there' | 'leaving' | 'walking' | 'arriving' = 'there';
  private blend = 1;
  private stride: number;
  private speed = 0;
  /** A short reaction to something the CEO did. It never touches the agent. */
  reaction: { action: Action; at: number; until: number; touch: THREE.Vector3 | null; push: { x: number; z: number } | null; spin: number; yaw: number; face: string | null; toward: THREE.Vector3 | null; phone: boolean } | null = null;
  /** The colleague they walk over to, and the place next to them. */
  visiting: { id: string; at: Point } | null = null;
  /** On the phone with a colleague who is too far away. */
  phone: 'call' | null = null;
  private talkUntil = 0;
  private readonly aim = new THREE.Vector3();
  private nextPlan = 0;
  private breakUntil = 0;
  private motion: Motion;
  private actionAt = 0;
  chair: { x: number; z: number; yaw: number } | null = null;
  /** Shown above the head for a moment, for example after a high five. */
  quip: { text: string; until: number; real?: boolean } | null = null;
  cup = false;
  lod = 0;
  private lookYaw = 0;
  private lookPitch = 0;

  constructor(e: Employee) {
    this.id = e.id;
    this.seed = (hashString(e.id) % 1000) / 1000;
    this.stride = this.seed;
    this.body = buildPerson(e.appearance, true, e.provider);
    this.poser = new Poser(this.body);
    this.lookKey = JSON.stringify([e.appearance, e.provider]);
    this.motion = { action: 'idle', seated: false, t: 0, clock: 0, speed: 0, stride: 0, lookYaw: 0, lookPitch: 0, speaking: false, seed: this.seed };
  }

  setAppearance(a: Appearance, tool: string, parent: THREE.Object3D): void {
    const key = JSON.stringify([a, tool]);
    if (key === this.lookKey) return;
    this.lookKey = key;
    parent.remove(this.body.mesh);
    this.body.dispose();
    this.body = buildPerson(a, true, tool);
    this.poser = new Poser(this.body);
    this.body.mesh.userData.employee = this.id;
    parent.add(this.body.mesh);
  }
  dispose(): void {
    this.leave();
    this.body.mesh.removeFromParent();
    this.body.dispose();
  }
  private leave(): void {
    if (this.place && taken.get(this.place.key) === this.id) taken.delete(this.place.key);
  }

  get seated(): boolean {
    return this.phase === 'there' && !!this.place?.seated;
  }
  get atDesk(): boolean {
    return this.phase === 'there' && (this.place?.kind === 'desk' || this.place?.kind === 'counter');
  }
  get onChair(): boolean {
    return this.phase === 'there' && this.place?.kind === 'desk';
  }
  /** Has one of those large heads. */
  get thing(): boolean {
    return this.lookKey.includes('"head"') && !this.lookKey.includes('"head":"person"');
  }
  /** Where they are, or where they are on their way to. */
  get goal(): { x: number; z: number; yaw: number } {
    return this.phase === 'there' || !this.place ? { x: this.pos.x, z: this.pos.z, yaw: this.yaw } : this.place.at;
  }
  /** Skips the rest of the way. For when you jump to someone who is still walking. */
  settle(): void {
    if (this.phase === 'there' || !this.place) return;
    this.pos.set(this.place.at.x, this.place.lift, this.place.at.z);
    this.yaw = this.place.at.yaw;
    this.phase = 'there';
    this.path = null;
  }
  /** Height of the face, for tags, bubbles and looking at each other. */
  get headY(): number {
    return this.pos.y + (this.motion.seated ? 1.36 : 1.72) * this.body.mesh.scale.y;
  }

  private deskPlace(e: Employee, w: WorldPlan): Place | null {
    const c = e.role === 'lead' ? w.counters.find((x) => x.roomId === e.roomId && x.index === e.desk) : undefined;
    if (c) return { key: `counter:${c.index}`, at: c.stand, from: c.stand, seated: false, lift: 0, action: 'idle', kind: 'counter' };
    const d = e.roomId !== null && e.desk !== null ? w.desks.find((x) => x.roomId === e.roomId && x.index === e.desk) : undefined;
    if (!d) return null;
    const fx = Math.sin(d.seat.yaw), fz = Math.cos(d.seat.yaw);
    return { key: `desk:${d.key}`, at: d.seat, from: { x: d.seat.x - fx * 0.62, z: d.seat.z - fz * 0.62 }, seated: true, lift: 0, action: 'sit', kind: 'desk' };
  }

  private meetingPlace(e: Employee, w: WorldPlan, meetings: Meeting[]): Place | null {
    if (e.status !== 'meeting') return null;
    const m = meetings.find((x) => (x.status === 'active' || x.status === 'gathering') && x.participantIds.includes(e.id));
    if (!m?.roomId) return null;
    const seats = w.spots.filter((s) => s.use === 'meeting' && s.roomId === m.roomId);
    const s = seats[m.participantIds.indexOf(e.id) % Math.max(1, seats.length)];
    return s ? { key: s.id, at: s.at, from: s.from, seated: true, lift: s.lift, action: 'listen', kind: 'meeting' } : null;
  }

  private breakPlace(w: WorldPlan, now: number): Place | null {
    // Someone with nothing to do stays at the desk for a while, then takes a break somewhere.
    if (now < this.breakUntil && this.place?.kind === 'break') return this.place;
    const roll = Math.sin(now * 12.9898 + this.seed * 78.233) * 43758.5453;
    const r = roll - Math.floor(roll);
    if (now < this.breakUntil) return null;
    this.breakUntil = now + 35 + r * 55;
    if (r < 0.3) return null;
    const free = w.spots.filter((s) => LEISURE.has(s.use) && !taken.has(s.id) && Math.hypot(s.at.x - this.pos.x, s.at.z - this.pos.z) < 45);
    const s = free[Math.floor(((r * 7919) % 1) * free.length)];
    return s ? { key: s.id, at: s.at, from: s.from, seated: s.seated, lift: s.lift, action: s.action, kind: 'break' } : null;
  }

  private visitPlace(): Place | null {
    const v = this.visiting, b = v && game.actors.get(v.id);
    if (!v || !b) return null;
    return { key: `visit:${this.id}`, at: { ...v.at, yaw: Math.atan2(b.pos.x - v.at.x, b.pos.z - v.at.z) }, from: v.at, seated: false, lift: 0, action: 'listen', kind: 'visit' };
  }
  arrivedAt(id: string): boolean {
    return this.phase === 'there' && this.place?.kind === 'visit' && this.visiting?.id === id;
  }

  private plan(e: Employee, w: WorldPlan, meetings: Meeting[], now: number, age: number): void {
    const desk = this.deskPlace(e, w);
    const idle = e.role !== 'lead' && ((e.status === 'idle' && age > 12) || (e.status === 'completed' && age > 25));
    let want = this.visitPlace() ?? this.meetingPlace(e, w, meetings) ?? (idle && !this.talkingToCeo() ? this.breakPlace(w, now) : null) ?? desk;
    if (!idle) this.breakUntil = 0;
    if (!want) {
      // No desk yet: waits near the entrance.
      const k = hashString(this.id) % 12;
      const at = { x: w.spawn.x + 1.4 + (k % 4) * 0.8, z: w.spawn.z - 1.2 + Math.floor(k / 4) * 1.1, yaw: -Math.PI / 2 };
      want = { key: `stand:${this.id}`, at, from: at, seated: false, lift: 0, action: 'idle', kind: 'stand' };
    }
    if (this.place?.key === want.key) {
      // The room may have been moved under them.
      if (Math.hypot(this.place.at.x - want.at.x, this.place.at.z - want.at.z) > 0.01 && this.phase === 'there') this.blend = 0.4;
      this.place = want;
      return;
    }
    const first = this.place === null;
    this.leave();
    taken.set(want.key, this.id);
    const old = this.place;
    this.place = want;
    if (first && this.walksIn) {
      // New here: they come out of the elevator, like everybody else.
      const k = hashString(this.id) % 5;
      this.pos.set(w.spawn.x + 0.2, 0, w.spawn.z + (k - 2) * 0.42);
      this.yaw = w.spawn.yaw;
      this.setOff(w);
      return;
    }
    if (first) {
      this.pos.set(want.at.x, want.lift, want.at.z);
      this.yaw = want.at.yaw;
      this.phase = 'there';
      return;
    }
    if (old && this.phase === 'there' && old.seated) {
      this.phase = 'leaving';
      this.blend = 0;
      this.path = null;
      this.exit = old.from;
    } else this.setOff(w);
  }
  private exit: Point = { x: 0, z: 0 };
  /** Set when the person appears while you are watching the floor. */
  walksIn = false;

  private setOff(w: WorldPlan): void {
    const p = w.nav.path(this.pos, this.place!.from);
    if (p) {
      this.path = p.slice(1);
      this.phase = 'walking';
    } else {
      // Nowhere to walk, for example a room without a way in. Better there than lost.
      this.pos.set(this.place!.at.x, this.place!.lift, this.place!.at.z);
      this.phase = 'there';
    }
  }

  private talkingToCeo(): boolean {
    const p = game.player;
    if (!p || Math.hypot(p.pos.x - this.pos.x, p.pos.z - this.pos.z) > 3.2) return false;
    return useUi.getState().windows.some((x) => x.kind === 'employee' && x.ref === this.id) || useUi.getState().wheel === this.id;
  }

  update(e: Employee, w: WorldPlan, meetings: Meeting[], dt: number, now: number): void {
    const age = (Date.now() - Date.parse(e.statusSince)) / 1000;
    if (now >= this.nextPlan) {
      this.nextPlan = now + 0.25;
      this.plan(e, w, meetings, now, age);
    }
    const place = this.place!;
    const hurry = ['working', 'thinking', 'generating', 'executing', 'waiting_approval', 'waiting_input'].includes(e.status);
    let action: Action = 'walk';
    let seated = false;
    this.speed = 0;
    if (this.phase === 'leaving') {
      this.blend += dt * 2.2;
      const k = 1 - Math.exp(-7 * dt);
      this.pos.x += (this.exit.x - this.pos.x) * k;
      this.pos.z += (this.exit.z - this.pos.z) * k;
      this.pos.y += -this.pos.y * k;
      action = 'idle';
      if (this.blend >= 1) this.setOff(w);
    } else if (this.phase === 'walking') {
      const next = this.path?.[0];
      if (!next) {
        this.phase = 'arriving';
        this.blend = 0;
        action = 'idle';
      } else {
        const dx = next.x - this.pos.x, dz = next.z - this.pos.z, d = Math.hypot(dx, dz);
        this.speed = this.visiting ? 3.1 : hurry ? 2.5 : 1.25;
        const step = Math.min(d, this.speed * dt);
        if (d > 0.001) {
          this.pos.x += (dx / d) * step;
          this.pos.z += (dz / d) * step;
          this.yaw = turn(this.yaw, Math.atan2(dx, dz), 8 * dt);
        }
        if (d - step < 0.06) this.path!.shift();
        const before = Math.floor(this.stride * 2);
        this.stride += (this.speed * dt) / 1.3;
        if (Math.floor(this.stride * 2) !== before && this.lod < 2) sound('step', this.pos, this.id);
      }
    } else {
      if (this.phase === 'arriving') {
        this.blend += dt * 2;
        if (this.blend >= 1) this.phase = 'there';
      }
      const k = 1 - Math.exp(-8 * dt);
      // Nobody dances on a chair. They get up for it, and sit down again afterwards.
      const up = place.seated && this.reaction?.action === 'dance' && now < this.reaction.until;
      const spot = up ? place.from : place.at;
      this.pos.x += (spot.x - this.pos.x) * k;
      this.pos.z += (spot.z - this.pos.z) * k;
      this.pos.y += ((up ? 0 : place.lift) - this.pos.y) * k;
      seated = place.seated && !up;
      action = place.kind === 'desk' || place.kind === 'counter' ? actionFor(e, age) : place.action;
      let yaw = place.at.yaw;
      if (now < this.talkUntil) action = 'talk';
      const talking = this.talkingToCeo() && game.player && place.kind !== 'visit';
      const calm = !hurry && e.status !== 'offline';
      if (talking && calm) {
        const to = Math.atan2(game.player!.pos.x - this.pos.x, game.player!.pos.z - this.pos.z);
        if (place.kind !== 'meeting') yaw = to;
        action = game.speaking.has(this.id) ? 'talk' : 'listen';
      } else if (game.speaking.has(this.id) && place.kind !== 'desk') action = 'talk';
      const r = this.reaction && now < this.reaction.until ? this.reaction : null;
      if (r?.spin) {
        // Three times round, slower and slower.
        const k = Math.min(1, (now - r.at) / 2.6);
        this.yaw = k < 1 ? r.yaw + (1 - (1 - k) ** 2.2) * r.spin * Math.PI * 2 : turn(this.yaw, yaw, 3 * dt);
      } else {
        // Whoever gets a high five turns around for it, even in the middle of work.
        const other = r?.face ? (game.actors.get(r.face) ?? game.guests.get(r.face)) : undefined;
        if (other) yaw = Math.atan2(other.pos.x - this.pos.x, other.pos.z - this.pos.z);
        else if (r?.toward && place.kind !== 'meeting') yaw = Math.atan2(r.toward.x - this.pos.x, r.toward.z - this.pos.z);
        else if (r && !r.phone && r.action !== 'slapped' && r.action !== 'listen' && game.player && place.kind !== 'meeting') yaw = Math.atan2(game.player.pos.x - this.pos.x, game.player.pos.z - this.pos.z);
        this.yaw = turn(this.yaw, yaw, (r ? 11 : 6) * dt);
      }
      if (place.kind === 'desk') this.chair = { x: place.at.x, z: place.at.z, yaw: this.yaw };
    }
    if (this.reaction) {
      if (now > this.reaction.until) this.reaction = null;
      else if (!this.reaction.phone) action = this.reaction.action;
    }

    const m = this.motion;
    if (m.action !== action) {
      m.action = action;
      this.actionAt = now;
    }
    this.cup = action === 'drink' || action === 'coffee' || (action === 'take' && !!this.reaction && now - this.reaction.at > CONTACT.give);
    this.glance(e, dt);
    // Far away people move in fewer, larger steps. Nobody can see the difference.
    if (this.lod === 0 || Math.floor(now * (this.lod === 1 ? 24 : 9) + this.seed * 10) !== Math.floor((now - dt) * (this.lod === 1 ? 24 : 9) + this.seed * 10)) {
      m.seated = seated;
      m.t = this.reaction ? now - this.reaction.at : now - this.actionAt;
      m.clock = now + this.seed * 100;
      m.speed = this.speed;
      m.stride = this.stride;
      m.lookYaw = this.lookYaw;
      m.lookPitch = this.lookPitch;
      m.speaking = (game.speaking.get(this.id) ?? 0) > 0.02 || now < this.talkUntil;
      m.phone = this.phone ?? (this.reaction?.phone ? 'look' : null);
      m.tap = 0;
      m.wide = this.thing;
      m.aim = this.reaction?.touch ? toLocal(this.reaction.touch, this.pos, this.yaw, this.body.mesh.scale.y, this.aim) : null;
      m.push = this.reaction?.push ? { x: this.reaction.push.x * Math.cos(this.yaw) - this.reaction.push.z * Math.sin(this.yaw), z: this.reaction.push.x * Math.sin(this.yaw) + this.reaction.push.z * Math.cos(this.yaw) } : null;
      this.poser.update(m, this.lod === 0 ? dt : this.lod === 1 ? 1 / 24 : 1 / 9);
    }
    this.body.mesh.position.copy(this.pos);
    this.body.mesh.rotation.y = this.yaw;
  }

  /** People notice the CEO when they come close. */
  private glance(e: Employee, dt: number): void {
    const p = game.player, lens = game.lens;
    let yaw = 0, pitch = 0;
    if (p && (e.status !== 'offline' || e.role === 'lead')) {
      // Into the camera while you take photos, and otherwise at you.
      const at = lens ?? p.pos, dx = at.x - this.pos.x, dz = at.z - this.pos.z, d = Math.hypot(dx, dz);
      if (e.role === 'lead' && !lens) this.greet(e, d);
      const busy = e.status === 'working' || e.status === 'executing';
      if (d < (lens ? 8 : busy ? 1.9 : 3.6) && d > 0.2) {
        const a = angleTo(this.yaw, Math.atan2(dx, dz));
        if (Math.abs(a) < 1.9) {
          yaw = Math.max(-1.15, Math.min(1.15, a)) * (busy ? 0.55 : 1);
          pitch = Math.atan2((lens ? lens.y : p.pos.y + 1.6) - this.headY, d) * 0.8;
        }
      }
    }
    // A glance at a tool that has just come along.
    const tool = game.tools.get(this.id);
    if (tool && game.time - tool.at < 1.3) yaw = -0.85;
    const k = 1 - Math.exp(-5 * dt);
    this.lookYaw += (yaw - this.lookYaw) * k;
    this.lookPitch += (pitch - this.lookPitch) * k;
  }

  private met = -Infinity;
  private close = false;
  /** Whoever stands at the front desk waves when you walk up, but not every time you turn around. */
  private greet(e: Employee, d: number): void {
    const was = this.close;
    this.close = d < (was ? 6 : 4.4);
    if (!this.close || was) return;
    const free = ['offline', 'idle', 'completed'].includes(e.status) && !this.reaction && this.phase === 'there';
    if (free && game.time - this.met > 60) this.react('wave', 2);
    this.met = game.time;
  }

  /** Words that were really written, said to somebody here or into a phone. */
  say(text: string, seconds: number, to?: string): void {
    this.talkUntil = game.time + seconds;
    this.quip = { text, until: game.time + seconds, real: true };
    if (to) this.reaction = { action: 'talk', at: game.time, until: game.time + seconds, touch: null, push: null, spin: 0, yaw: this.yaw, face: to, toward: null, phone: false };
  }
  react(action: Action, seconds: number, quip?: string, o: { face?: string; /** A place that they turn to. */ toward?: THREE.Vector3; phone?: boolean; touch?: THREE.Vector3; push?: { x: number; z: number }; spin?: number } = {}): void {
    this.reaction = { action, at: game.time, until: game.time + seconds, touch: o.touch ?? null, push: o.push ?? null, spin: o.spin ?? 0, yaw: this.yaw, face: o.face ?? null, toward: o.toward ?? null, phone: !!o.phone };
    if (quip) this.quip = { text: quip, until: game.time + Math.max(2.6, seconds) };
  }
}

/** A point in the office, seen from somebody's feet. */
export function toLocal(at: THREE.Vector3, pos: THREE.Vector3, yaw: number, scale: number, out: THREE.Vector3): THREE.Vector3 {
  const dx = at.x - pos.x, dz = at.z - pos.z, s = Math.sin(yaw), c = Math.cos(yaw);
  return out.set((dx * c - dz * s) / scale, (at.y - pos.y) / scale, (dx * s + dz * c) / scale);
}

/** Keeps one actor for everybody on this floor and moves them all. */
export function updateActors(group: THREE.Group, w: WorldPlan, dt: number, now: number, eye: THREE.Vector3, detail: number): void {
  const s = useOffice.getState();
  const here = (e: Employee) => floorIdOf(e, s) === w.floorId;
  for (const [id, a] of game.actors) {
    if (s.employees[id] && here(s.employees[id])) continue;
    a.dispose();
    game.actors.delete(id);
  }
  const meetings = Object.values(s.meetings);
  for (const e of Object.values(s.employees)) {
    let a = game.actors.get(e.id);
    if (!a && !here(e)) continue;
    if (!a) {
      a = new Actor(e);
      a.walksIn = now - floorSince > 2.5;
      a.body.mesh.userData.employee = e.id;
      group.add(a.body.mesh);
      game.actors.set(e.id, a);
    } else a.setAppearance(e.appearance, e.provider, group);
    const d = Math.hypot(a.pos.x - eye.x, eye.y - 1.2, a.pos.z - eye.z);
    // A little slack, so nobody flips between two levels while you stand at the border.
    a.lod = d < (a.lod === 0 ? 9.8 : 9) * detail ? 0 : d < (a.lod === 1 ? 21 : 20) * detail ? 1 : 2;
    a.body.setFar(a.lod > 0);
    a.update(e, w, meetings, dt, now);
    a.body.mesh.castShadow = d < 26 * detail;
  }
}

let floorSince = 0;
/** The office was rebuilt: every place is new. */
export function forgetPlaces(): void {
  taken.clear();
  floorSince = game.time;
}
