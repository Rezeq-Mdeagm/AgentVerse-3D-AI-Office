import * as THREE from 'three';
import type { Employee } from '@agentverse/shared';
import { earn } from '../../state/badges.ts';
import { useOffice } from '../../state/office.ts';
import { CONTACT, type Action } from '../character/pose.ts';
import type { Actor } from './actors.ts';
import { rig } from './camera.ts';
import { game, later, sound, useGame, type GameSound } from './state.ts';

/* Jokes between the CEO and the staff. They only exist in the game: nothing here
 * is ever sent to an agent, and no agent wrote these lines. */

export type Prank = 'slap' | 'highfive' | 'bump' | 'shake' | 'pat' | 'spin' | 'coffee' | 'paper' | 'wave' | 'dance' | 'praise';

const LINES: Record<Prank, Record<Employee['humor'], string[]>> = {
  slap: {
    cheerful: ['Ow! Is that a new ritual?', 'Ha! I felt that in my cache.', 'Okay, okay, I am awake!'],
    dry: ['Noted. Under protest.', 'I will add that to my review.', 'Reproducible, too.'],
    dramatic: ['Betrayed! At my own desk!', 'Tell my unit tests I loved them!', 'Witnesses! I need witnesses!'],
    shy: ['Oh. Um. Sorry?', 'I… did something wrong?', 'Eep.'],
    grumpy: ['Do that again and I am renaming your folders.', 'Great. Now my hat is crooked. I had no hat.', 'This is why we have headphones.'],
  },
  highfive: {
    cheerful: ['Yes! Best team!', 'That was a clean one!', 'Again! Again!'],
    dry: ['Contact confirmed.', 'Acceptable technique.', 'Our palms have synced.'],
    dramatic: ['They will write songs about this!', 'A legend was born here today!', 'My hand! It is made of thunder!'],
    shy: ['Hehe. Thanks.', 'Oh! We did it.', 'That was nice.'],
    grumpy: ['Fine. One.', 'My hand was busy, you know.', 'Do not tell the others I smiled.'],
  },
  bump: {
    cheerful: ['Boom! Nice one!', 'Pshhh!', 'Fist of the team!'],
    dry: ['Impact registered.', 'And now the obligatory explosion.', 'Protocol complete.'],
    dramatic: ['The mountains trembled!', 'Two fists, one destiny!', 'Kaboom! Nobody move!'],
    shy: ['Oh! Boom. Hehe.', 'Did I do it right?', '(tiny explosion)'],
    grumpy: ['Boom. Can I go back to work?', 'My knuckles are not a doorbell.', 'Yeah, yeah. Boom.'],
  },
  shake: {
    cheerful: ['A pleasure, as always!', 'Deal!', 'Great to work with you!'],
    dry: ['Agreed. To what, exactly?', 'Firm. Two pumps. Correct.', 'I will have this notarised.'],
    dramatic: ['A pact! Sealed for all time!', 'History will remember this hand!', 'We have an accord!'],
    shy: ['Sorry, my hands are cold.', 'Oh, hello. Formal today.', 'Nice to… yes.'],
    grumpy: ['You can let go now.', 'Whatever it is, I did not sign it.', 'Hm. At least it was dry.'],
  },
  pat: {
    cheerful: ['Aww, thanks!', 'Good to have you around!', 'That helps, you know!'],
    dry: ['Encouragement received.', 'There, there, indeed.', 'I have been patted.'],
    dramatic: ['Such warmth! Such leadership!', 'I shall carry on. For you!', 'Hold me, I may weep!'],
    shy: ['Oh. That is kind.', 'Thank you…', '(quiet smile)'],
    grumpy: ['Careful with the shirt.', 'I am not a dog, you know.', 'Mm. Fine. Thanks.'],
  },
  spin: {
    cheerful: ['Wheeee! Again!', 'Best chair ever!', 'I can see the whole office!'],
    dry: ['I now know every wall in detail.', 'My stack has overflowed.', 'Which way is the keyboard?'],
    dramatic: ['The world! It turns around me!', 'I have seen the edge of time!', 'Stop the building!'],
    shy: ['Oh no, oh no, oh no!', 'Is… is it over?', 'I closed my eyes.'],
    grumpy: ['I had a thought. It flew out of the window.', 'I am going to be sick on your shoes.', 'Very mature.'],
  },
  coffee: {
    cheerful: ['You are the best boss!', 'Bean juice! Thank you!', 'Exactly what I needed!'],
    dry: ['Fuel accepted.', 'I run on this and spite.', 'Finally, a useful meeting.'],
    dramatic: ['Life! Life returns to me!', 'I can see colours again!', 'To the bean! To glory!'],
    shy: ['For me? Really?', 'Thank you so much…', 'You remembered.'],
    grumpy: ['It is a bit cold. Thanks.', 'Hm. Good coffee. Do not make it weird.', 'About time.'],
  },
  paper: {
    cheerful: ['Incoming! Ha!', 'Two can play that game!', 'Nice aim!'],
    dry: ['I will file that under "ballistics".', 'You missed the bin by one colleague.', 'Paper beats me, apparently.'],
    dramatic: ['I am hit! Go on without me!', 'The sky is falling!', 'War has come to our floor!'],
    shy: ['Oh! Is this a letter?', 'Um, you dropped this.', 'Eep!'],
    grumpy: ['I am keeping this as evidence.', 'We have a printer budget, you know.', 'Really? Really.'],
  },
  wave: {
    cheerful: ['Hi, boss!', 'Hello, hello!', 'Good to see you!'],
    dry: ['Greetings, budget holder.', 'Hello. Nothing is on fire.', 'Boss.'],
    dramatic: ['Behold! The CEO walks among us!', 'You came! You actually came!', 'My liege!'],
    shy: ['Hi…', 'Oh, hello.', '(small wave)'],
    grumpy: ['Yeah, hi.', 'I saw you the first time.', 'Mm.'],
  },
  dance: {
    cheerful: ['Dance break!', 'This is my song!', 'Woo!'],
    dry: ['This is going in the minutes.', 'I did not consent to this. Fine.', 'Statistically, this is dancing.'],
    dramatic: ['Let the floor remember us!', 'I was born for this!', 'Watch and weep!'],
    shy: ['Is anyone looking?', 'Okay, just a little.', 'Hehe.'],
    grumpy: ['One song. One.', 'My knees will hear about this.', 'If anyone films this…'],
  },
  praise: {
    cheerful: ['Thank you! That made my day!', 'Team effort!', 'We did it!'],
    dry: ['I accept praise in cash as well.', 'Correct.', 'I will frame that sentence.'],
    dramatic: ['I would like to thank the compiler!', 'I shall never wash this keyboard!', 'At last! Recognition!'],
    shy: ['Oh, it was nothing.', 'Really? Thank you.', 'I am blushing.'],
    grumpy: ['Hmph. It works, does it not?', 'You are welcome, I suppose.', 'Put it in writing.'],
  },
};

const pick = <T,>(a: T[]): T => a[Math.floor(Math.random() * a.length)] as T;
interface Gesture {
  /** What you do and what they do, with the seconds each of it takes. */
  mine: [Action, number];
  theirs: [Action, number];
  /** How far apart the two stand. Left out for things that work from anywhere. */
  reach?: number;
  /** When hands meet. */
  hit?: number;
  sound?: GameSound;
  color?: string;
}
const GESTURES: Record<Prank, Gesture> = {
  slap: { mine: ['slap', 1.05], theirs: ['slapped', 2.2], reach: 0.74, hit: CONTACT.slap, sound: 'slap', color: '#ffffff' },
  highfive: { mine: ['highfive', 1.15], theirs: ['highfive', 1.15], reach: 0.88, hit: CONTACT.highfive, sound: 'highfive', color: '#ffd23f' },
  bump: { mine: ['bump', 1.55], theirs: ['bump', 1.55], reach: 0.94, hit: CONTACT.bump, sound: 'bump', color: '#ffb14a' },
  shake: { mine: ['shake', 2.15], theirs: ['shake', 2.15], reach: 0.92, hit: CONTACT.shake },
  pat: { mine: ['pat', 1.75], theirs: ['listen', 2.6], reach: 0.76, hit: CONTACT.pat },
  spin: { mine: ['push', 1.1], theirs: ['spun', 5], reach: 0.86, hit: CONTACT.push, sound: 'spin' },
  coffee: { mine: ['give', 1.25], theirs: ['take', 1.2], reach: 0.94, hit: CONTACT.give },
  paper: { mine: ['throw', 1], theirs: ['shrug', 1.4] },
  wave: { mine: ['wave', 2.3], theirs: ['wave', 2.3] },
  dance: { mine: ['dance', 9], theirs: ['dance', 9] },
  praise: { mine: ['clap', 2.4], theirs: ['cheer', 2.6] },
};

const head = new THREE.Vector3(), part = new THREE.Vector3();
const headOf = (a: Actor): THREE.Vector3 => a.body.bones.head.localToWorld(head.set(0, 0.13, 0));

/** Whether you fit there: not in a wall, a desk or somebody else. */
function fits(x: number, z: number, who: Actor): boolean {
  const w = game.world!, f = w.foot, R = 0.31;
  if (x < f.x + R || z < f.z + R || x > f.x + f.w - R || z > f.z + f.d - R) return false;
  for (const s of w.solids) if (s.h > 0.15 && Math.hypot(Math.max(s.x0 - x, 0, x - s.x1), Math.max(s.z0 - z, 0, z - s.z1)) < R) return false;
  for (const a of game.actors.values()) if (a !== who && Math.hypot(a.pos.x - x, a.pos.z - z) < 0.5) return false;
  return true;
}
/** A free place next to somebody: on the side you come from, or the nearest one to it. */
function beside(a: Actor, reach: number, side: number): { x: number; z: number } | null {
  for (const more of [0, 0.1, 0.22, 0.36]) for (let i = 0; i <= 24; i++) {
    const at = side + (i % 2 ? 1 : -1) * Math.ceil(i / 2) * 0.13, x = a.pos.x + Math.sin(at) * (reach + more), z = a.pos.z + Math.cos(at) * (reach + more);
    if (fits(x, z, a)) return { x, z };
  }
  return null;
}
const wrap = (a: number): number => Math.atan2(Math.sin(a), Math.cos(a));
/** Where to stand next to somebody at a desk: beside the chair for things they do not see coming, and never between them and the screens. */
function sideOf(kind: Prank, a: Actor, from: number): number {
  if (kind === 'spin') return a.yaw + Math.PI;
  if (!a.onChair) return from;
  const rel = wrap(from - a.yaw), way = rel < 0 ? -1 : 1, far = Math.abs(rel);
  return a.yaw + way * (kind === 'slap' || kind === 'pat' ? Math.min(2.1, Math.max(1.68, far)) : Math.max(1.75, far));
}

export function prank(kind: Prank, id: string): void {
  const p = game.player, a = game.actors.get(id), e = useOffice.getState().employees[id];
  if (!p || !a || !e || !game.world) return;
  useGame.setState({ gesture: kind });
  const g = GESTURES[kind];
  if (!g.reach) {
    if (kind === 'dance' || kind === 'paper') p.stand();
    return act(kind, id);
  }
  // Nobody can be turned on a chair they do not sit on.
  if (kind === 'spin' && !a.onChair) return prank('dance', id);
  p.stand();
  const dx = p.pos.x - a.pos.x, dz = p.pos.z - a.pos.z, d = Math.hypot(dx, dz) || 1;
  const to = beside(a, g.reach, sideOf(kind, a, Math.atan2(dx, dz)));
  const off = to ? Math.hypot(p.pos.x - to.x, p.pos.z - to.z) : 0;
  if (!to || (off < 0.08 && Math.abs(d - g.reach) < 0.12)) return act(kind, id);
  // The last step is a straight one, right up to the chair. Further away, there may be desks in between.
  const step = () => p.step(to, () => act(kind, id));
  if (off < 1.2 || !p.walkTo(to, step)) step();
}

/** Where the two touch, in the office. */
function touchOf(kind: Prank, a: Actor): THREE.Vector3 {
  // Through your own eyes the hands meet a little higher and further away, or they would be below the picture.
  const p = game.player!, low = a.seated, own = useGame.getState().mode === 'first', k = own ? 0.58 : 0.5;
  const dx = p.pos.x - a.pos.x, dz = p.pos.z - a.pos.z, d = Math.hypot(dx, dz) || 1, y = Math.max(p.pos.y, a.pos.y) * 0.5;
  const mid = new THREE.Vector3(p.pos.x - dx * k, 0, p.pos.z - dz * k), lift = own ? 0.13 : 0;
  switch (kind) {
    case 'slap': {
      const h = headOf(a), wide = a.thing ? 0.155 : 0.1;
      return new THREE.Vector3(h.x + (dx / d) * wide, h.y, h.z + (dz / d) * wide);
    }
    case 'pat': {
      // The shoulder that is closer.
      const [l, r] = [a.body.bones.armL, a.body.bones.armR].map((b) => b.getWorldPosition(new THREE.Vector3()));
      return (l!.distanceToSquared(p.pos) < r!.distanceToSquared(p.pos) ? l! : r!).add(part.set(0, 0.055, 0));
    }
    case 'spin':
      return new THREE.Vector3(a.pos.x - Math.sin(a.yaw) * 0.3, 0.96, a.pos.z - Math.cos(a.yaw) * 0.3);
    case 'highfive':
      return mid.setY(y + (low ? 1.34 : 1.6));
    case 'bump':
      return mid.setY(y + lift + (low ? 1.06 : 1.2));
    case 'coffee':
      return mid.setY(y + lift + (low ? 1.02 : 1.16));
    default:
      return mid.setY(y + lift + (low ? 0.96 : 1.06));
  }
}

function act(kind: Prank, id: string): void {
  const p = game.player, a = game.actors.get(id), g = GESTURES[kind];
  if (!p || !a) return;
  const yaw = Math.atan2(a.pos.x - p.pos.x, a.pos.z - p.pos.z);
  if (kind === 'paper') {
    p.play(...g.mine, { yaw });
    later(0.3, () => throwPaper(new THREE.Vector3(a.pos.x, a.headY, a.pos.z)));
    return;
  }
  const touch = g.reach ? touchOf(kind, a) : null;
  // Through your own eyes you look between their face and the hands.
  rig.watch(a.pos.x, touch ? (a.headY - 0.15 + touch.y) / 2 : a.headY - 0.15, a.pos.z, g.reach ? 0.6 + g.mine[1] : 0, a.onChair ? a.yaw : null);
  p.play(...g.mine, { touch, yaw });
  if (!touch || g.hit === undefined) {
    later(0.15, () => {
      react(id, kind);
      if (kind === 'praise') confetti(new THREE.Vector3(a.pos.x, a.headY, a.pos.z), 40);
    });
    return;
  }
  // For a slap or a push they learn about it when it happens. For the rest, two people move together.
  const surprise = kind === 'slap' || kind === 'spin' || kind === 'pat';
  if (!surprise) react(id, kind, { touch });
  later(g.hit, () => {
    if (surprise) react(id, kind, { touch, push: { x: Math.cos(yaw), z: -Math.sin(yaw) } });
    if (g.sound) sound(g.sound, touch, id);
    if (g.color) burst(touch, g.color);
    if (kind === 'bump') confetti(touch, 14, 0.55);
    if (kind === 'highfive' || kind === 'coffee') earn(kind);
    if (kind === 'coffee') later(g.theirs[1] - g.hit!, () => a.react('drink', 6));
  });
}
export function react(id: string, kind: Prank, o: { touch?: THREE.Vector3; push?: { x: number; z: number } } = {}): void {
  const a = game.actors.get(id), e = useOffice.getState().employees[id];
  if (!a || !e) return;
  // Somebody asleep wakes up grumpy for a moment, whoever they are.
  a.react(...GESTURES[kind].theirs, pick(LINES[kind][e.humor]), { ...o, ...(kind === 'spin' ? { spin: 3 } : {}) });
}

/* ---------- where hands meet ---------- */

/** A flash of short rays, so nobody has to guess whether the hands met. */
export interface Burst {
  at: THREE.Vector3;
  born: number;
  color: THREE.Color;
  turn: number;
}
export const bursts: Burst[] = [];
export function burst(at: THREE.Vector3, color: string): void {
  bursts.push({ at: at.clone(), born: game.time, color: new THREE.Color(color), turn: Math.random() });
  if (bursts.length > 6) bursts.shift();
}

/* ---------- paper balls ---------- */

export interface Ball {
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  spin: number;
  born: number;
  hit: boolean;
}
export const balls: Ball[] = [];
export function throwPaper(at?: THREE.Vector3): void {
  const p = game.player, cam = game.camera;
  if (!p || !cam) return;
  const from = new THREE.Vector3(p.pos.x - Math.cos(p.yaw) * 0.25, p.pos.y + 1.55, p.pos.z + Math.sin(p.yaw) * 0.25);
  const vel = new THREE.Vector3();
  if (at) {
    const d = at.clone().sub(from), t = Math.max(0.28, d.length() / 8.5);
    vel.copy(d).divideScalar(t);
    vel.y += 0.5 * 9.8 * t;
  } else {
    cam.getWorldDirection(vel);
    vel.multiplyScalar(8.5);
    vel.y += 2.4;
  }
  balls.push({ pos: from, vel, spin: Math.random() * 6, born: game.time, hit: false });
  if (balls.length > 40) balls.shift();
  sound('throw', from);
}
export function moveBalls(dt: number): void {
  const w = game.world;
  if (!w) return;
  for (let i = balls.length - 1; i >= 0; i--) {
    const b = balls[i]!;
    if (game.time - b.born > 25) {
      balls.splice(i, 1);
      continue;
    }
    if (b.vel.lengthSq() < 0.0004) continue;
    b.vel.y -= 9.8 * dt;
    b.pos.addScaledVector(b.vel, dt);
    b.spin += b.vel.length() * dt * 3;
    if (!b.hit) for (const a of game.actors.values()) {
      if (Math.hypot(b.pos.x - a.pos.x, b.pos.z - a.pos.z) < 0.3 && b.pos.y > a.pos.y && b.pos.y < a.headY + 0.2) {
        b.hit = true;
        b.vel.multiplyScalar(-0.25);
        b.vel.y = 1;
        sound('paper', b.pos, a.id);
        react(a.id, 'paper');
        earn('hoop');
        break;
      }
    }
    for (const s of w.solids) {
      if (b.pos.y > s.h || b.pos.x < s.x0 - 0.04 || b.pos.x > s.x1 + 0.04 || b.pos.z < s.z0 - 0.04 || b.pos.z > s.z1 + 0.04) continue;
      const side = [b.pos.x - s.x0, s.x1 - b.pos.x, b.pos.z - s.z0, s.z1 - b.pos.z, s.h - b.pos.y], m = side.indexOf(Math.min(...side.map(Math.abs)));
      if (m === 4 || m < 0) {
        b.pos.y = s.h + 0.001;
        b.vel.y = Math.abs(b.vel.y) * 0.35;
        b.vel.x *= 0.7;
        b.vel.z *= 0.7;
      } else if (m < 2) {
        b.pos.x = m === 0 ? s.x0 - 0.05 : s.x1 + 0.05;
        b.vel.x *= -0.4;
      } else {
        b.pos.z = m === 2 ? s.z0 - 0.05 : s.z1 + 0.05;
        b.vel.z *= -0.4;
      }
    }
    if (b.pos.y < 0.045) {
      b.pos.y = 0.045;
      if (Math.abs(b.vel.y) > 0.8) sound('paper', b.pos);
      b.vel.y = Math.abs(b.vel.y) * 0.32;
      b.vel.x *= 0.66;
      b.vel.z *= 0.66;
      if (b.vel.lengthSq() < 0.03) b.vel.set(0, 0, 0);
    }
  }
}

/* ---------- confetti ---------- */

export interface Fleck {
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  rot: number;
  color: THREE.Color;
  born: number;
}
export const flecks: Fleck[] = [];
const PARTY = ['#ffd23f', '#2b59c3', '#e2603b', '#3fae7d', '#d77fa1', '#ffffff'].map((c) => new THREE.Color(c));
export function confetti(at: THREE.Vector3, n = 90, force = 1): void {
  for (let i = 0; i < n && flecks.length < 400; i++) {
    const a = Math.random() * Math.PI * 2, r = Math.random() * 2.2 * force;
    flecks.push({ pos: at.clone(), vel: new THREE.Vector3(Math.cos(a) * r, (2.4 + Math.random() * 2.6) * force, Math.sin(a) * r), rot: Math.random() * 6, color: pick(PARTY), born: game.time });
  }
}

/* ---------- paper planes ---------- */

/** Something that really went from one agent to another: work, a file or a question. */
export interface Plane {
  from: THREE.Vector3;
  /** Somebody here, or null when it leaves for another floor. */
  to: string | null;
  exit: THREE.Vector3 | null;
  born: number;
  seconds: number;
  top: number;
  color: THREE.Color;
  pos: THREE.Vector3;
  dir: THREE.Vector3;
  trail: number;
}
export const planes: Plane[] = [];
const PLANE = { work: '#ffd23f', file: '#ffffff', question: '#8fb6ff', answer: '#a6e8c6' };
export function sendPlane(fromId: string, toId: string, what: keyof typeof PLANE): void {
  const a = game.actors.get(fromId), b = game.actors.get(toId);
  if ((!a && !b) || planes.length > 30) return;
  // From and to other floors, planes take the elevator like everybody else.
  const lift = game.world?.usables.find((u) => u.use === 'elevator'), door = lift ? new THREE.Vector3(lift.x, 1.75, lift.z) : null;
  const from = a ? new THREE.Vector3(a.pos.x, a.headY + 0.15, a.pos.z) : door, end = b?.pos ?? door;
  if (!from || !end) return;
  const d = Math.hypot(end.x - from.x, end.z - from.z);
  // High enough to clear the walls when they sit in different rooms.
  planes.push({ from, to: b ? toId : null, exit: door, born: game.time, seconds: Math.min(4.5, Math.max(1.3, d / 6)), top: d > 5 ? 3.9 : 2.3, color: new THREE.Color(PLANE[what]), pos: from.clone(), dir: new THREE.Vector3(0, 0, 1), trail: 0 });
  sound('throw', from, fromId);
}
const goal = new THREE.Vector3(), was = new THREE.Vector3();
export function movePlanes(): void {
  for (let i = planes.length - 1; i >= 0; i--) {
    const p = planes[i]!, b = p.to ? game.actors.get(p.to) : undefined, t = (game.time - p.born) / p.seconds;
    if ((p.to && !b) || t >= 1) {
      if (b) {
        goal.set(b.pos.x, b.headY, b.pos.z);
        sound('paper', goal, b.id);
        for (let k = 0; k < 10 && flecks.length < 400; k++) flecks.push({ pos: goal.clone(), vel: new THREE.Vector3((Math.random() - 0.5) * 1.6, 1 + Math.random(), (Math.random() - 0.5) * 1.6), rot: Math.random() * 6, color: p.color, born: game.time - 2.6 });
      }
      planes.splice(i, 1);
      continue;
    }
    was.copy(p.pos);
    const k = t * t * (3 - 2 * t), up = Math.sin(Math.PI * t) ** 0.7;
    if (b) goal.set(b.pos.x, b.headY + 0.1, b.pos.z);
    else goal.copy(p.exit!);
    p.pos.lerpVectors(p.from, goal, k);
    p.pos.y += up * Math.max(0, p.top - Math.max(p.from.y, goal.y));
    if (p.pos.distanceToSquared(was) > 1e-6) p.dir.lerp(was.subVectors(p.pos, was).normalize(), 0.35).normalize();
    if (game.time - p.trail > 0.07 && flecks.length < 400) {
      p.trail = game.time;
      flecks.push({ pos: p.pos.clone(), vel: new THREE.Vector3(0, 0.1, 0), rot: Math.random() * 6, color: p.color, born: game.time - 3.6 });
    }
  }
}
