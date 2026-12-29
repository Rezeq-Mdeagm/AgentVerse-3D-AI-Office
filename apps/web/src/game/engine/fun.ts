import * as THREE from 'three';
import type { Employee } from '@agentverse/shared';
import { useOffice } from '../../state/office.ts';
import type { Action } from '../character/pose.ts';
import { rig } from './camera.ts';
import { game, sound } from './state.ts';

/* Jokes between the CEO and the staff. They only exist in the game: nothing here
 * is ever sent to an agent, and no agent wrote these lines. */

export type Prank = 'slap' | 'highfive' | 'coffee' | 'paper' | 'wave' | 'dance' | 'praise';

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
const REACTION: Record<Prank, [Action, number]> = { slap: ['slapped', 1.7], highfive: ['highfive', 1.2], coffee: ['drink', 6], paper: ['shrug', 1.4], wave: ['wave', 2.3], dance: ['dance', 9], praise: ['cheer', 2.6] };
const MINE: Record<Prank, [Action, number]> = { slap: ['slap', 0.95], highfive: ['highfive', 1.2], coffee: ['coffee', 1.2], paper: ['throw', 1], wave: ['wave', 2.3], dance: ['dance', 9], praise: ['cheer', 1.6] };

export function prank(kind: Prank, id: string): void {
  const p = game.player, a = game.actors.get(id), e = useOffice.getState().employees[id];
  if (!p || !a || !e) return;
  if (kind === 'paper') {
    act(kind, id);
    return;
  }
  rig.watch(a.pos.x, a.pos.z);
  // Hands only meet when you stand close enough.
  const dx = p.pos.x - a.pos.x, dz = p.pos.z - a.pos.z, d = Math.hypot(dx, dz) || 1, reach = kind === 'dance' || kind === 'wave' || kind === 'praise' ? 1.3 : 0.92;
  const to = { x: a.pos.x + (dx / d) * reach, z: a.pos.z + (dz / d) * reach };
  if (!p.seat && Math.abs(d - reach) > 0.12 && game.world?.nav.isFree(to)) p.step(to, () => act(kind, id));
  else act(kind, id);
}
function act(kind: Prank, id: string): void {
  const p = game.player, a = game.actors.get(id);
  if (!p || !a) return;
  p.yaw = Math.atan2(a.pos.x - p.pos.x, a.pos.z - p.pos.z);
  p.play(...MINE[kind]);
  if (kind === 'paper') {
    setTimeout(() => throwPaper(new THREE.Vector3(a.pos.x, a.headY, a.pos.z)), 300);
    return;
  }
  setTimeout(() => {
    react(id, kind);
    const at = new THREE.Vector3(a.pos.x, a.headY, a.pos.z);
    if (kind === 'slap' || kind === 'highfive' || kind === 'coffee') sound(kind, at, id);
    if (kind === 'praise') confetti(at, 40);
  }, kind === 'slap' || kind === 'highfive' ? 290 : 150);
}
export function react(id: string, kind: Prank): void {
  const a = game.actors.get(id), e = useOffice.getState().employees[id];
  if (!a || !e) return;
  // Somebody asleep wakes up grumpy for a moment, whoever they are.
  a.react(...REACTION[kind], pick(LINES[kind][e.humor]));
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
export function confetti(at: THREE.Vector3, n = 90): void {
  for (let i = 0; i < n && flecks.length < 400; i++) {
    const a = Math.random() * Math.PI * 2, r = Math.random() * 2.2;
    flecks.push({ pos: at.clone(), vel: new THREE.Vector3(Math.cos(a) * r, 2.4 + Math.random() * 2.6, Math.sin(a) * r), rot: Math.random() * 6, color: pick(PARTY), born: game.time });
  }
}

/* ---------- paper planes ---------- */

/** Something that really went from one agent to another: work, a file or a question. */
export interface Plane {
  from: THREE.Vector3;
  to: string;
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
  if (!a || !b || planes.length > 30) return;
  const from = new THREE.Vector3(a.pos.x, a.headY + 0.15, a.pos.z), d = Math.hypot(b.pos.x - a.pos.x, b.pos.z - a.pos.z);
  // High enough to clear the walls when they sit in different rooms.
  planes.push({ from, to: toId, born: game.time, seconds: Math.min(4.5, Math.max(1.3, d / 6)), top: d > 5 ? 3.9 : 2.3, color: new THREE.Color(PLANE[what]), pos: from.clone(), dir: new THREE.Vector3(0, 0, 1), trail: 0 });
  sound('throw', from, fromId);
}
const goal = new THREE.Vector3(), was = new THREE.Vector3();
export function movePlanes(): void {
  for (let i = planes.length - 1; i >= 0; i--) {
    const p = planes[i]!, b = game.actors.get(p.to), t = (game.time - p.born) / p.seconds;
    if (!b || t >= 1) {
      if (b) {
        goal.set(b.pos.x, b.headY, b.pos.z);
        sound('paper', goal, p.to);
        for (let k = 0; k < 10 && flecks.length < 400; k++) flecks.push({ pos: goal.clone(), vel: new THREE.Vector3((Math.random() - 0.5) * 1.6, 1 + Math.random(), (Math.random() - 0.5) * 1.6), rot: Math.random() * 6, color: p.color, born: game.time - 2.6 });
      }
      planes.splice(i, 1);
      continue;
    }
    was.copy(p.pos);
    const k = t * t * (3 - 2 * t), up = Math.sin(Math.PI * t) ** 0.7;
    goal.set(b.pos.x, b.headY + 0.1, b.pos.z);
    p.pos.lerpVectors(p.from, goal, k);
    p.pos.y += up * Math.max(0, p.top - Math.max(p.from.y, goal.y));
    if (p.pos.distanceToSquared(was) > 1e-6) p.dir.lerp(was.subVectors(p.pos, was).normalize(), 0.35).normalize();
    if (game.time - p.trail > 0.07 && flecks.length < 400) {
      p.trail = game.time;
      flecks.push({ pos: p.pos.clone(), vel: new THREE.Vector3(0, 0.1, 0), rot: Math.random() * 6, color: p.color, born: game.time - 3.6 });
    }
  }
}
