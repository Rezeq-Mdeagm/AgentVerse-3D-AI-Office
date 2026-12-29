import * as THREE from 'three';
import { hashString, oneLine, randomAppearance, type AgentEvent, type Employee, type Helper, type ToolCategory } from '@agentverse/shared';
import { useOffice } from '../../state/office.ts';
import { NOTE_COLORS } from '../../ui/kit.tsx';
import { buildPerson } from '../character/build.ts';
import { Poser, type Action, type Motion } from '../character/pose.ts';
import type { WorldPlan } from '../world/plan.ts';
import type { Point } from '../world/nav.ts';
import type { Actor } from './actors.ts';
import { sendPlane } from './fun.ts';
import { turn } from './player.ts';
import { game, sound, type Gadget } from './state.ts';

/* What agents do with each other and with their tools, played out in the office. Every scene here
 * starts with something that really happened, and people say the words that were really written. */

const far = (path: Point[], from: Point): number => path.reduce((n, p, i) => n + Math.hypot(p.x - (path[i - 1] ?? from).x, p.z - (path[i - 1] ?? from).z), 0);

/** Free places next to somebody at a desk or a counter, best ones first. */
export function placeBeside(a: { pos: THREE.Vector3; yaw: number }, lead: boolean, w: WorldPlan): Point | null {
  const sin = Math.sin(a.yaw), cos = Math.cos(a.yaw);
  const spots: [number, number][] = lead ? [[-1.35, 0], [-1.45, 0.75], [-1.45, -0.75], [-1.7, 0.3]] : [[0.35, 1.05], [0.35, -1.05], [0.95, 0.7], [0.95, -0.7], [1.3, 0], [1.1, 1.3], [1.1, -1.3], [-1.2, 0]];
  for (let r = 1; r < 3; r += 0.4) for (let k = 0; k < 10; k++) spots.push([Math.cos((k / 10) * Math.PI * 2) * r, Math.sin((k / 10) * Math.PI * 2) * r]);
  const all = [...game.actors.values(), ...game.guests.values()];
  for (const [back, side] of spots) {
    const to = { x: a.pos.x - sin * back - cos * side, z: a.pos.z - cos * back + sin * side };
    // Whoever is on the way to a place has it already.
    if (w.nav.isFree(to) && all.every((b) => Math.hypot(b.goal.x - to.x, b.goal.z - to.z) > 0.62)) return to;
  }
  return null;
}

/* ---------- visits ---------- */

interface Visit {
  from: string;
  to: string;
  /** Next door they walk over. Everybody else is called. */
  walks: boolean;
  text: string;
  wantsAnswer: boolean;
  answer: string | null;
  stage: 'going' | 'asking' | 'waiting' | 'answering';
  until: number;
  born: number;
  /** In real time, which goes faster than the game on a slow computer. */
  since: number;
}
const PATIENCE_MS = 15_000;
const visits: Visit[] = [];
const secondsFor = (text: string): number => Math.min(7, 2.6 + text.length * 0.035);

function visit(from: string, to: string, text: string, wantsAnswer: boolean): void {
  if (from === to || visits.filter((v) => v.from === from).length > 3) return;
  visits.push({ from, to, walks: false, text, wantsAnswer, answer: null, stage: 'going', until: Infinity, born: -1, since: 0 });
}
function begin(v: Visit, w: WorldPlan): boolean {
  const a = game.actors.get(v.from), b = game.actors.get(v.to);
  if (!a && !b) return false;
  v.born = game.time;
  v.since = performance.now();
  const spot = a && b ? placeBeside(b, useOffice.getState().employees[v.to]?.role === 'lead', w) : null, path = spot && a ? w.nav.path(a.pos, spot) : null;
  v.walks = !!path && far(path, a!.pos) < 42;
  if (v.walks) a!.visiting = { id: v.to, at: spot! };
  else {
    if (a) a.phone = 'call';
    if (b) b.phone = 'call';
    v.until = game.time + 0.9;
    sound('buzz', (b ?? a)!.pos, v.to);
  }
  return true;
}
function endVisit(v: Visit): void {
  const a = game.actors.get(v.from), b = game.actors.get(v.to);
  if (a) a.visiting = a.phone = null;
  if (b) b.phone = null;
  visits.splice(visits.indexOf(v), 1);
}
function moveVisits(w: WorldPlan): void {
  const busy = new Set<string>(), now = game.time;
  for (const v of [...visits]) {
    // One conversation at a time, in the order in which they began.
    if (busy.has(v.from)) continue;
    busy.add(v.from);
    if (v.born < 0 && !begin(v, w)) {
      visits.splice(visits.indexOf(v), 1);
      continue;
    }
    const a = game.actors.get(v.from), b = game.actors.get(v.to), age = now - v.born;
    if ((!a && !b) || (v.walks && (!a || !b)) || age > 150) {
      endVisit(v);
      continue;
    }
    if (v.stage === 'going') {
      if (v.walks && performance.now() - v.since > PATIENCE_MS) a!.settle();
      if (v.walks ? !a!.arrivedAt(v.to) && age < 30 : now < v.until) continue;
      v.stage = 'asking';
      v.until = now + secondsFor(v.text);
      a?.say(v.text, secondsFor(v.text), v.walks ? v.to : undefined);
      if (v.walks) b!.react('listen', secondsFor(v.text) + 0.4, undefined, { face: v.from });
    } else if (now > v.until || (v.stage === 'waiting' && v.answer !== null)) {
      if (v.stage === 'answering' || !v.wantsAnswer) endVisit(v);
      else if (v.answer !== null) {
        v.stage = 'answering';
        v.until = now + secondsFor(v.answer);
        b?.say(v.answer, secondsFor(v.answer), v.walks ? v.from : undefined);
      } else {
        // Whoever was asked thinks about it. The other one stays until there is an answer.
        v.stage = 'waiting';
        v.until = now + 3;
        if (v.walks) b!.react('think', 3.2, undefined, { face: v.from });
      }
    }
  }
}

/* ---------- subagents ---------- */

const PER_PERSON = 3, IN_ALL = 9;
const FLASH = new THREE.Vector3();

/** A subagent: somebody who comes in for one job, stands with whoever called, and leaves when it is done. */
export class Guest {
  readonly id: string;
  readonly owner: string;
  readonly name: string;
  readonly pos = new THREE.Vector3();
  yaw = 0;
  goal: Point;
  readonly body: ReturnType<typeof buildPerson>;
  private readonly poser: Poser;
  private readonly motion: Motion;
  private path: Point[] | null = null;
  private stride = 0;
  private readonly door: Point;
  private readonly born: number;
  stage: 'coming' | 'here' | 'leaving' = 'coming';
  private since: number;
  quip: null = null;
  constructor(owner: Actor, h: Helper, at: Point, w: WorldPlan, fresh: boolean) {
    this.id = `${owner.id}:${h.id}`;
    this.owner = owner.id;
    this.name = h.name;
    this.goal = at;
    this.door = { x: w.spawn.x, z: w.spawn.z };
    this.born = this.since = game.time;
    const look = randomAppearance(this.id);
    this.body = buildPerson({ ...look, outfitColor: NOTE_COLORS[h.n % NOTE_COLORS.length]! }, false);
    this.poser = new Poser(this.body);
    this.motion = { action: 'walk', seated: false, t: 0, clock: hashString(this.id) % 60, speed: 0, stride: 0, lookYaw: 0, lookPitch: 0, speaking: false, seed: (hashString(this.id) % 1000) / 1000 };
    const path = w.nav.path(this.door, at);
    if (fresh || !path) {
      this.pos.set(at.x, 0, at.z);
      this.stage = 'here';
    } else {
      // From the elevator when it is near. Otherwise they come round the corner.
      const near = [...path];
      while (far(near, near[0]!) > 9 && near.length > 2) near.shift();
      this.pos.set(near[0]!.x, 0, near[0]!.z);
      this.path = near.slice(1);
    }
  }
  get headY(): number {
    return this.pos.y + 1.72 * this.body.mesh.scale.y;
  }
  get atDesk(): boolean {
    return false;
  }
  leave(w: WorldPlan): void {
    if (this.stage === 'leaving') return;
    this.stage = 'leaving';
    this.since = game.time;
    this.path = w.nav.path(this.pos, this.door)?.slice(1) ?? [];
  }
  /** Returns false when they are gone. */
  update(dt: number): boolean {
    const m = this.motion, now = game.time, owner = game.actors.get(this.owner), age = now - this.since;
    let action: Action = 'idle', speed = 0, size = 0.88 * Math.min(1, (now - this.born) / 0.35);
    const waits = this.stage === 'leaving' && age < 1.5, next = waits ? undefined : this.path?.[0];
    if (next) {
      const dx = next.x - this.pos.x, dz = next.z - this.pos.z, d = Math.hypot(dx, dz), step = Math.min(d, 3.1 * dt);
      speed = 3.1;
      if (d > 0.001) {
        this.pos.x += (dx / d) * step;
        this.pos.z += (dz / d) * step;
        this.yaw = turn(this.yaw, Math.atan2(dx, dz), 9 * dt);
      }
      if (d - step < 0.08) this.path!.shift();
      this.stride += (speed * dt) / 1.5;
      action = 'walk';
    } else {
      if (this.stage === 'coming') {
        this.stage = 'here';
        this.since = now;
        // The first thing is to hear what the job is.
        owner?.say(this.name, 3, this.id);
      }
      if (owner) this.yaw = turn(this.yaw, Math.atan2(owner.pos.x - this.pos.x, owner.pos.z - this.pos.z), 7 * dt);
      action = waits ? 'wave' : 'idle';
    }
    if (this.stage === 'leaving' && !waits) {
      const k = Math.min((5 - age) / 0.5, this.path?.length ? 1 : 0);
      if (k <= 0) return false;
      size *= Math.min(1, k);
    }
    if (m.action !== action) {
      m.action = action;
      m.t = 0;
    } else m.t += dt;
    m.clock += dt;
    m.speed = speed;
    m.stride = this.stride;
    // At work they write on their tablet, and look up now and then.
    m.phone = this.stage === 'here' && age > 2.8 ? 'look' : null;
    m.tap = m.phone ? 0.5 + 0.5 * Math.sin(m.clock * 9) : 0;
    this.poser.update(m, dt);
    this.body.mesh.position.copy(this.pos);
    this.body.mesh.rotation.y = this.yaw;
    this.body.mesh.scale.setScalar(Math.max(0.001, size));
    return true;
  }
}

let known: unknown = null, builtFor: WorldPlan | null = null;
function syncGuests(group: THREE.Group, w: WorldPlan): void {
  const people = useOffice.getState().employees;
  if (builtFor !== w) clearGuests();
  const fresh = builtFor !== w;
  builtFor = w;
  if (people === known) return;
  known = people;
  const here = new Set<string>();
  for (const e of Object.values(people)) {
    const a = e.helpers?.length ? game.actors.get(e.id) : undefined;
    if (!a) continue;
    for (const h of e.helpers!) {
      const key = `${e.id}:${h.id}`;
      here.add(key);
      if (game.guests.has(key) || game.guests.size >= IN_ALL || [...game.guests.values()].filter((g) => g.owner === e.id && g.stage !== 'leaving').length >= PER_PERSON) continue;
      const at = placeBeside({ pos: FLASH.set(a.goal.x, 0, a.goal.z), yaw: a.goal.yaw }, e.role === 'lead', w);
      if (!at) continue;
      const g = new Guest(a, h, at, w, fresh);
      game.guests.set(key, g);
      group.add(g.body.mesh);
    }
  }
  for (const [key, g] of game.guests) if (!here.has(key)) g.leave(w);
}
export function clearGuests(): void {
  for (const g of game.guests.values()) {
    g.body.mesh.removeFromParent();
    g.body.dispose();
  }
  game.guests.clear();
  known = null;
}

/* ---------- tools ---------- */

/** Who holds a tool: the person, or the subagent of that name who stands next to them. */
function holder(e: Employee | undefined, id: string, sub: string | undefined): string {
  const h = sub ? e?.helpers?.findLast((x) => x.name === sub) : undefined;
  return h && game.guests.has(`${id}:${h.id}`) ? `${id}:${h.id}` : id;
}
const WITHOUT: ReadonlySet<ToolCategory> = new Set<ToolCategory>(['agent']);

/* ---------- signals of a phone ---------- */

export interface Signal {
  from: THREE.Vector3;
  /** Null is you. Somebody on another floor is reached through the ceiling. */
  to: string | null;
  up: boolean;
  born: number;
  seconds: number;
  color: THREE.Color;
  pos: THREE.Vector3;
}
export const signals: Signal[] = [];
const SIGNAL = { message: '#6fb3ff', yes: '#5fd6a0', no: '#ff7a70', ask: '#ffd23f' };
const YOU = 4.5;
const mine = new THREE.Vector3();
const myPhone = (): THREE.Vector3 => mine.copy(game.player!.pos).setY(game.player!.pos.y + 1.3);

function toThem(id: string, what: keyof typeof SIGNAL): void {
  const p = game.player, a = game.actors.get(id);
  if (!p || (a && Math.hypot(a.pos.x - p.pos.x, a.pos.z - p.pos.z) < YOU)) return;
  game.tapped = game.time;
  const from = myPhone().clone();
  signals.push({ from, to: a ? id : null, up: !a, born: game.time, seconds: a ? Math.min(1.6, 0.6 + a.pos.distanceTo(p.pos) / 14) : 1, color: new THREE.Color(SIGNAL[what]), pos: from.clone() });
  sound('sent', from);
}
function toMe(id: string, what: keyof typeof SIGNAL): void {
  const p = game.player, a = game.actors.get(id);
  if (!p || !a || Math.hypot(a.pos.x - p.pos.x, a.pos.z - p.pos.z) < YOU) return;
  const from = new THREE.Vector3(a.pos.x, a.headY, a.pos.z);
  signals.push({ from, to: null, up: false, born: game.time, seconds: Math.min(1.6, 0.6 + a.pos.distanceTo(p.pos) / 14), color: new THREE.Color(SIGNAL[what]), pos: from.clone() });
}
const end = new THREE.Vector3();
function moveSignals(): void {
  for (let i = signals.length - 1; i >= 0; i--) {
    const s = signals[i]!, a = s.to ? game.actors.get(s.to) : undefined, t = (game.time - s.born) / s.seconds;
    if (t >= 1 || (s.to && !a)) {
      if (a && !a.reaction) a.react('idle', 2.2, undefined, { phone: true });
      signals.splice(i, 1);
      continue;
    }
    if (a) end.set(a.pos.x, a.headY - 0.2, a.pos.z);
    else if (s.up) end.copy(s.from).setY(7);
    else end.copy(myPhone());
    const k = t * t * (3 - 2 * t);
    s.pos.lerpVectors(s.from, end, k);
    if (!s.up) s.pos.y += Math.sin(Math.PI * t) * 1.9;
  }
}

/* ---------- everything together ---------- */

const plain = (text: string): string => oneLine(text.replace(/^.{0,160}? asks you: /s, '').replace(/[*_`#>]+/g, ''), 150);

/** Turns what just happened into scenes. */
export function play(items: AgentEvent[]): void {
  const { employees } = useOffice.getState();
  for (const e of items) {
    const id = e.employeeId;
    if (!id || e.past) continue;
    switch (e.type) {
      case 'message.sent':
        if (e.from.kind === 'ceo') toThem(id, 'message');
        // Work that is handed over has its own message below.
        else if (e.from.kind === 'employee' && e.mode === 'question') visit(e.from.id, id, plain(e.text), true);
        break;
      case 'colleague.asked': {
        const v = visits.findLast((x) => x.from === id && x.to === e.toEmployeeId && x.answer === null && x.wantsAnswer);
        if (v) v.answer = plain(e.answer ?? 'I will think about it.');
        break;
      }
      case 'handoff':
        visit(id, e.toEmployeeId, plain(e.title), false);
        if (!game.actors.has(id) || !game.actors.has(e.toEmployeeId)) sendPlane(id, e.toEmployeeId, 'work');
        break;
      case 'artifact.shared':
        sendPlane(id, e.toEmployeeId, 'file');
        break;
      case 'approval.requested':
        toMe(id, 'ask');
        break;
      case 'approval.decided':
        if (e.decision !== 'expired') toThem(id, e.decision === 'denied' ? 'no' : 'yes');
        break;
      case 'tool.started':
        if (!WITHOUT.has(e.category)) game.tools.set(holder(employees[id], id, e.subagent), { cat: e.category, call: e.callId, text: e.summary, at: game.time, until: Infinity });
        break;
      case 'tool.ended':
        for (const g of game.tools.values()) if (g.call === e.callId) g.until = Math.max(g.at + 2, game.time + 0.6);
        break;
      case 'turn.ended':
        for (const [k, g] of game.tools) if (k === id || k.startsWith(`${id}:`)) g.until = Math.min(g.until, game.time + 0.8);
    }
  }
}

export function updateTeamwork(group: THREE.Group, w: WorldPlan, dt: number): void {
  moveVisits(w);
  syncGuests(group, w);
  for (const [key, g] of game.guests) if (!g.update(dt)) {
    g.body.mesh.removeFromParent();
    g.body.dispose();
    game.guests.delete(key);
    game.tools.delete(key);
  }
  for (const [key, g] of game.tools) if (game.time > g.until + 0.35) game.tools.delete(key);
  moveSignals();
}
export type { Gadget };
