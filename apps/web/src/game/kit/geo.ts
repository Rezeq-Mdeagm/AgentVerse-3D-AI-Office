import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';

/* A small modelling kit. Every shape carries its colour and surface per vertex, so
 * a whole piece of furniture is one mesh and one draw call, however many materials
 * it seems to have. */

export type Vec3 = [number, number, number];

export interface Look {
  color?: THREE.ColorRepresentation;
  rough?: number;
  metal?: number;
  /** 0..1, how much of its colour the surface gives off as light. */
  glow?: number;
  /** 1 lets the instance colour tint this part. */
  tint?: number;
  at?: Vec3;
  rot?: Vec3;
  scale?: Vec3 | number;
}

const color = new THREE.Color();
const m4 = new THREE.Matrix4();
const q = new THREE.Quaternion();
const e = new THREE.Euler();

let fine = 1;
/** Builds shapes with fewer faces, for things that are only seen from far away. */
export function withDetail<T>(k: number, make: () => T): T {
  const was = fine;
  fine = k;
  try {
    return make();
  } finally {
    fine = was;
  }
}
/** Number of segments at the current level of detail. */
export const segs = (n: number, min = 3): number => Math.max(min, Math.round(n * fine));

/** Paints a geometry and moves it into place. Changes it. */
export function finish(g: THREE.BufferGeometry, l: Look = {}): THREE.BufferGeometry {
  const n = g.attributes.position!.count;
  color.set(l.color ?? '#ffffff');
  const c = new Float32Array(n * 3);
  const s = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) {
    c[i * 3] = color.r;
    c[i * 3 + 1] = color.g;
    c[i * 3 + 2] = color.b;
    s[i * 4] = l.rough ?? 0.7;
    s[i * 4 + 1] = l.metal ?? 0;
    s[i * 4 + 2] = l.glow ?? 0;
    s[i * 4 + 3] = l.tint ?? 0;
  }
  g.setAttribute('color', new THREE.BufferAttribute(c, 3));
  g.setAttribute('aSurface', new THREE.BufferAttribute(s, 4));
  g.deleteAttribute('uv');
  if (l.at || l.rot || l.scale !== undefined) {
    const k = l.scale ?? 1;
    m4.compose(new THREE.Vector3(...(l.at ?? [0, 0, 0])), q.setFromEuler(e.set(...(l.rot ?? [0, 0, 0]))), typeof k === 'number' ? new THREE.Vector3(k, k, k) : new THREE.Vector3(...k));
    g.applyMatrix4(m4);
  }
  return g;
}

/** A box. `r` rounds its edges, which is what makes light catch on furniture. */
export function box(w: number, h: number, d: number, l: Look & { r?: number; seg?: number } = {}): THREE.BufferGeometry {
  const r = fine < 0.6 ? 0 : Math.min(l.r ?? 0, w / 2, h / 2, d / 2);
  const g = r > 0 ? new RoundedBoxGeometry(w, h, d, l.seg ?? 1, r) : new THREE.BoxGeometry(w, h, d);
  return finish(g.index ? g : withIndex(g), l);
}
function withIndex(g: THREE.BufferGeometry): THREE.BufferGeometry {
  const n = g.attributes.position!.count;
  g.setIndex([...Array(n).keys()]);
  return g;
}

/** A flat outline given some thickness, from z = 0 towards the front. `bevel` makes it puffy: it grows by that much on all sides. */
export function slab(outline: [number, number][], depth: number, l: Look & { bevel?: number } = {}): THREE.BufferGeometry {
  const shape = new THREE.Shape(outline.map(([x, y]) => new THREE.Vector2(x, y))), b = l.bevel ?? 0;
  const g = new THREE.ExtrudeGeometry(shape, b ? { depth, bevelEnabled: true, bevelSize: b, bevelThickness: b, bevelSegments: segs(4, 1) } : { depth, bevelEnabled: false });
  return finish(g.index ? g : withIndex(g), l);
}

export const cyl = (top: number, bottom: number, h: number, l: Look & { sides?: number; open?: boolean } = {}): THREE.BufferGeometry => finish(new THREE.CylinderGeometry(top, bottom, h, segs(l.sides ?? 16, 5), 1, l.open ?? false), l);
export const ball = (r: number, l: Look & { detail?: number } = {}): THREE.BufferGeometry => finish(new THREE.SphereGeometry(r, segs(l.detail ?? 16, 5), segs((l.detail ?? 16) * 0.7, fine < 0.6 ? 3 : 6)), l);
export const capsule = (r: number, len: number, l: Look & { sides?: number } = {}): THREE.BufferGeometry => finish(new THREE.CapsuleGeometry(r, len, segs(3, 1), segs(l.sides ?? 10, 4)), l);
export const ring = (r: number, tube: number, l: Look & { arc?: number; seg?: number } = {}): THREE.BufferGeometry => finish(new THREE.TorusGeometry(r, tube, segs(8, 4), segs(l.seg ?? 24, 6), l.arc ?? Math.PI * 2), l);
export const lathe = (profile: [number, number][], l: Look & { sides?: number } = {}): THREE.BufferGeometry => finish(new THREE.LatheGeometry(profile.map(([x, y]) => new THREE.Vector2(x, y)), segs(l.sides ?? 20, 6)), l);
export function pipe(points: Vec3[], r: number, l: Look & { seg?: number; sides?: number } = {}): THREE.BufferGeometry {
  const curve = new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p)));
  return finish(new THREE.TubeGeometry(curve, segs(l.seg ?? 12, 2), r, segs(l.sides ?? 8, 3)), l);
}

export function join(parts: (THREE.BufferGeometry | null | false | undefined)[]): THREE.BufferGeometry {
  const list = parts.filter((p): p is THREE.BufferGeometry => !!p);
  const g = mergeGeometries(list, false);
  if (!g) throw new Error('These shapes cannot be joined.');
  for (const p of list) p.dispose();
  g.computeBoundingSphere();
  return g;
}

/** Moves a finished shape. Changes it. */
export function move(g: THREE.BufferGeometry, at: Vec3, rotY = 0): THREE.BufferGeometry {
  if (rotY) g.rotateY(rotY);
  return g.translate(...at);
}

/** Mixes two colours, for shades of one material. */
export const mix = (a: THREE.ColorRepresentation, b: THREE.ColorRepresentation, t: number): string => `#${new THREE.Color(a).lerp(new THREE.Color(b), t).getHexString()}`;
export const darker = (c: THREE.ColorRepresentation, t = 0.25): string => mix(c, '#0b1020', t);
export const lighter = (c: THREE.ColorRepresentation, t = 0.25): string => mix(c, '#ffffff', t);
