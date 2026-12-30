import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { crestFor, seededRandom, type Appearance } from '@agentverse/shared';
import { ball, box, capsule, darker, finish, lighter, mix, pipe, ring, segs, slab, withDetail, type Look, type Vec3 } from '../kit/geo.ts';
import { personMaterial } from '../kit/materials.ts';
import { collar, thingHead } from './heads.ts';

/* People are generated: one skinned mesh per person, built from its appearance.
 * They face +z. Limbs hang along -y in the rest pose. */

export const BONES = [
  'root', 'hips', 'spine', 'chest', 'neck', 'head',
  'armL', 'foreL', 'handL', 'armR', 'foreR', 'handR',
  'legL', 'shinL', 'footL', 'legR', 'shinR', 'footR',
  'eyes', 'browL', 'browR', 'smile', 'open', 'curlL', 'curlR',
] as const;
export type BoneName = (typeof BONES)[number];
const B = Object.fromEntries(BONES.map((b, i) => [b, i])) as Record<BoneName, number>;

const HEAD = 1.6;
const SHOULDER_X = 0.172;
const LEG_X = 0.086;
const REST: Record<BoneName, [BoneName | null, Vec3]> = {
  root: [null, [0, 0, 0]],
  hips: ['root', [0, 0.9, 0]],
  spine: ['hips', [0, 1.02, 0]],
  chest: ['spine', [0, 1.17, 0]],
  neck: ['chest', [0, 1.4, 0]],
  head: ['neck', [0, 1.47, 0]],
  armL: ['chest', [SHOULDER_X, 1.34, 0]],
  foreL: ['armL', [SHOULDER_X, 1.07, 0]],
  handL: ['foreL', [SHOULDER_X, 0.83, 0]],
  armR: ['chest', [-SHOULDER_X, 1.34, 0]],
  foreR: ['armR', [-SHOULDER_X, 1.07, 0]],
  handR: ['foreR', [-SHOULDER_X, 0.83, 0]],
  legL: ['hips', [LEG_X, 0.87, 0]],
  shinL: ['legL', [LEG_X, 0.47, 0]],
  footL: ['shinL', [LEG_X, 0.075, 0]],
  legR: ['hips', [-LEG_X, 0.87, 0]],
  shinR: ['legR', [-LEG_X, 0.47, 0]],
  footR: ['shinR', [-LEG_X, 0.075, 0]],
  eyes: ['head', [0, HEAD + 0.012, 0.112]],
  browL: ['head', [0.047, HEAD + 0.062, 0.122]],
  browR: ['head', [-0.047, HEAD + 0.062, 0.122]],
  smile: ['head', [0, HEAD - 0.066, 0.12]],
  open: ['head', [0, HEAD - 0.07, 0.118]],
  curlL: ['handL', [SHOULDER_X, 0.777, 0]],
  curlR: ['handR', [-SHOULDER_X, 0.777, 0]],
};
export const UPPER_ARM = 0.27;
export const FOREARM = 0.24;

type Weights = [BoneName, number][];

function bindTo(g: THREE.BufferGeometry, w: Weights | ((x: number, y: number, z: number) => Weights)): THREE.BufferGeometry {
  const p = g.attributes.position!;
  const idx = new Uint16Array(p.count * 4), wt = new Float32Array(p.count * 4);
  for (let i = 0; i < p.count; i++) {
    const list = typeof w === 'function' ? w(p.getX(i), p.getY(i), p.getZ(i)) : w;
    list.slice(0, 4).forEach(([b, v], k) => {
      idx[i * 4 + k] = B[b];
      wt[i * 4 + k] = v;
    });
  }
  g.setAttribute('skinIndex', new THREE.BufferAttribute(idx, 4));
  g.setAttribute('skinWeight', new THREE.BufferAttribute(wt, 4));
  return g;
}

interface Ring {
  y: number;
  rx: number;
  rz?: number;
  x?: number;
  z?: number;
  w: Weights;
  c: string;
  rough?: number;
}

/** Skins a surface over a stack of rings. Used for torso, limbs, sleeves and skirts. */
function loft(rings: Ring[], o: { sides?: number; square?: number; capTop?: boolean; capBottom?: boolean } = {}): THREE.BufferGeometry {
  const n = segs(o.sides ?? 14, 6), sq = 2 / (o.square ?? 2);
  const pos: number[] = [], col: number[] = [], surf: number[] = [], si: number[] = [], sw: number[] = [], index: number[] = [];
  const c = new THREE.Color();
  const put = (x: number, y: number, z: number, r: Ring) => {
    c.set(r.c);
    pos.push(x, y, z);
    col.push(c.r, c.g, c.b);
    surf.push(r.rough ?? 0.82, 0, 0, 0);
    for (let k = 0; k < 4; k++) {
      si.push(r.w[k] ? B[r.w[k]![0]] : 0);
      sw.push(r.w[k]?.[1] ?? 0);
    }
  };
  const pw = (v: number) => Math.sign(v) * Math.abs(v) ** sq;
  for (const r of rings) {
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      put((r.x ?? 0) + pw(Math.cos(a)) * r.rx, r.y, (r.z ?? 0) + pw(Math.sin(a)) * (r.rz ?? r.rx), r);
    }
  }
  for (let j = 0; j < rings.length - 1; j++) {
    for (let i = 0; i < n; i++) {
      const a = j * n + i, b = j * n + ((i + 1) % n), d = a + n, e = b + n;
      // Rings run from top to bottom.
      index.push(a, b, d, b, e, d);
    }
  }
  const cap = (j: number, up: boolean) => {
    const r = rings[j]!;
    const centre = pos.length / 3;
    put(r.x ?? 0, r.y, r.z ?? 0, r);
    for (let i = 0; i < n; i++) {
      const a = j * n + i, b = j * n + ((i + 1) % n);
      if (up) index.push(centre, b, a);
      else index.push(centre, a, b);
    }
  };
  if (o.capTop !== false) cap(0, true);
  if (o.capBottom !== false) cap(rings.length - 1, false);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute('aSurface', new THREE.Float32BufferAttribute(surf, 4));
  g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(si, 4));
  g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(sw, 4));
  g.setIndex(index);
  g.computeVertexNormals();
  return g;
}

/* ---------- head ---------- */

/** The skull: an egg with a narrower jaw. `d` is a direction from the centre of the head. */
function skull(d: THREE.Vector3, grow = 0): THREE.Vector3 {
  const low = Math.max(0, -d.y);
  const x = d.x * 0.12 * (1 - 0.3 * low * low);
  const y = d.y * (d.y > 0 ? 0.142 : 0.148);
  let z = d.z * 0.132;
  if (d.z > 0) z = z * 0.96 + low * 0.01;
  else z *= 1 - 0.28 * low;
  return new THREE.Vector3(x, y, z).addScaledVector(d, grow);
}

function shell(look: Look, full: number, grow: (d: THREE.Vector3, az: number) => number): THREE.BufferGeometry {
  const detail = segs(full);
  const g = new THREE.SphereGeometry(1, detail, Math.round(detail * 0.75));
  const p = g.attributes.position!;
  const d = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    d.fromBufferAttribute(p, i).normalize();
    const v = skull(d, grow(d, Math.atan2(d.x, d.z)));
    p.setXYZ(i, v.x, v.y, v.z);
  }
  // The sphere repeats its first column of vertices. Averaging those normals hides the seam.
  g.computeVertexNormals();
  const nrm = g.attributes.normal!;
  const cols = detail + 1, rows = p.count / cols;
  for (let j = 0; j < rows; j++) {
    const a = j * cols, b = a + detail;
    const nx = nrm.getX(a) + nrm.getX(b), ny = nrm.getY(a) + nrm.getY(b), nz = nrm.getZ(a) + nrm.getZ(b), l = Math.hypot(nx, ny, nz) || 1;
    nrm.setXYZ(a, nx / l, ny / l, nz / l);
    nrm.setXYZ(b, nx / l, ny / l, nz / l);
  }
  return finish(g, look);
}

const smooth = (a: number, b: number, v: number): number => {
  const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

/** Height of the hairline around the head: front, above the ears, and at the neck. */
function hairline(az: number, front: number, side: number, back: number): number {
  const a = Math.abs(az) / Math.PI;
  return a < 0.42 ? lerp(front, side, smooth(0.16, 0.42, a)) : lerp(side, back, smooth(0.5, 0.85, a));
}

function hairParts(a: Appearance): THREE.BufferGeometry[] {
  const c = a.hairColor;
  const look: Look = { color: c, rough: 0.62 };
  const rnd = seededRandom(7);
  const cap = (front: number, side: number, back: number, thick: (d: THREE.Vector3, az: number) => number, detail = 34) =>
    shell(look, detail, (d, az) => {
      const m = smooth(-0.07, 0.07, d.y - hairline(az, front, side, back));
      return lerp(-0.02, thick(d, az), m);
    });
  const strands = (az: number, d: THREE.Vector3) => 0.0022 * Math.sin(az * 26 + d.y * 7);
  switch (a.hair) {
    case 'bald':
      return [];
    case 'buzz':
      return [cap(0.5, 0.02, -0.55, () => 0.006)];
    case 'short':
      return [
        cap(0.5, 0.0, -0.6, (d, az) => 0.013 + 0.017 * Math.max(0, d.y) + strands(az, d)),
        ball(0.05, { ...look, at: [0.012, 0.122, 0.072], scale: [1.5, 0.62, 0.95], rot: [0.5, 0.1, -0.12] }),
        ball(0.036, { ...look, at: [-0.042, 0.118, 0.074], scale: [1.2, 0.6, 0.9], rot: [0.5, 0, 0.3] }),
      ];
    case 'side-part':
      return [
        cap(0.46, 0.0, -0.6, (d, az) => 0.014 + 0.019 * Math.max(0, d.y) + 0.009 * smooth(-0.1, 0.4, d.x) * Math.max(0, d.y) + strands(az, d)),
        ...[0, 1, 2, 3].map((i) => pipe([[-0.052 + i * 0.008, 0.142, 0.048 - i * 0.012], [0.016 + i * 0.01, 0.158 - i * 0.002, 0.066 - i * 0.014], [0.092 + i * 0.003, 0.096 - i * 0.006, 0.062 - i * 0.018]], 0.0205, { ...look, seg: 10 })),
      ];
    case 'curly': {
      const out = [cap(0.44, 0.0, -0.55, () => 0.014)];
      for (let i = 0; i < 64; i++) {
        const y = 1 - (i / 63) * 1.35, r = Math.sqrt(Math.max(0, 1 - y * y)), az = i * 2.39996;
        const d = new THREE.Vector3(Math.sin(az) * r, y, Math.cos(az) * r);
        if (y < hairline(Math.atan2(d.x, d.z), 0.5, 0.05, -0.4)) continue;
        const v = skull(d, 0.02);
        out.push(ball(0.023 + rnd() * 0.009, { ...look, color: mix(c, '#ffffff', rnd() * 0.05), at: [v.x, v.y, v.z], detail: 8 }));
      }
      return out;
    }
    case 'afro':
      return [cap(0.4, -0.12, -0.5, (d, az) => 0.068 + 0.012 * Math.max(0, d.y) + 0.004 * Math.sin(az * 17) * Math.sin(d.y * 19), 44)];
    case 'bob':
      return [
        shell(look, 36, (d, az) => {
          const m = smooth(-0.07, 0.05, d.y - hairline(az, 0.42, -0.93, -0.9));
          return lerp(-0.02, 0.017 + 0.016 * smooth(0.2, -0.7, d.y) + strands(az, d), m);
        }),
        ball(0.05, { ...look, at: [0.034, 0.104, 0.082], scale: [1.35, 0.55, 0.6], rot: [0.75, 0.25, -0.35] }),
        ball(0.045, { ...look, at: [-0.046, 0.1, 0.084], scale: [1.2, 0.5, 0.6], rot: [0.75, -0.3, 0.4] }),
      ];
    case 'long':
      return [
        shell(look, 36, (d, az) => {
          const m = smooth(-0.07, 0.05, d.y - hairline(az, 0.44, -0.9, -0.95));
          return lerp(-0.02, 0.016 + 0.015 * smooth(0.2, -0.7, d.y) + strands(az, d), m);
        }),
        ball(0.05, { ...look, at: [0.04, 0.108, 0.078], scale: [1.3, 0.55, 0.6], rot: [0.7, 0.3, -0.4] }),
        ball(0.05, { ...look, at: [-0.04, 0.108, 0.078], scale: [1.3, 0.55, 0.6], rot: [0.7, -0.3, 0.4] }),
      ];
    case 'ponytail':
      return [
        cap(0.47, 0.02, -0.55, (d, az) => 0.011 + 0.008 * Math.max(0, d.y) + strands(az, d)),
        ring(0.022, 0.009, { color: a.accentColor, at: [0, 0.066, -0.138], rot: [0.9, 0, 0], seg: 14 }),
      ];
    case 'bun':
      return [
        cap(0.47, 0.02, -0.55, (d, az) => 0.011 + 0.007 * Math.max(0, d.y) + strands(az, d)),
        ball(0.056, { ...look, at: [0, 0.128, -0.096], scale: [1.05, 0.9, 1] }),
        ring(0.036, 0.009, { color: a.accentColor, at: [0, 0.103, -0.074], rot: [0.95, 0, 0], seg: 16 }),
      ];
    case 'hijab':
      return [
        shell({ color: c, rough: 0.85 }, 38, (d, az) => {
          const front = Math.abs(az) < 1.35;
          const oval = Math.hypot(az / 0.86, (d.y + 0.1) / 0.72);
          const m = front ? smooth(0.93, 1.06, oval) : 1;
          return lerp(-0.03, 0.019 + 0.006 * Math.sin(d.y * 14 + az * 2) * smooth(0.3, -0.5, d.y), m);
        }),
        shell({ color: lighter(c, 0.12), rough: 0.85 }, 30, (d, az) => {
          const oval = Math.hypot(az / 0.8, (d.y + 0.1) / 0.66);
          return Math.abs(az) < 1.35 && d.y > 0 ? lerp(-0.03, 0.009, smooth(0.95, 1.05, oval)) : -0.03;
        }),
      ];
  }
}

function headParts(a: Appearance): THREE.BufferGeometry[] {
  const skin = a.skin, shade = darker(skin, 0.1), blush = mix(skin, '#c4504a', 0.24);
  const on = (g: THREE.BufferGeometry, b: BoneName = 'head') => bindTo(g.translate(0, HEAD, 0), [[b, 1]]);
  if (a.head && a.head !== 'person') {
    const thing: THREE.BufferGeometry[] = [on(collar(a.outfitColor))];
    thingHead(a.head, a.outfitColor, (g, b) => void thing.push(on(g, b)));
    return thing;
  }
  const s: Look = { color: skin, rough: 0.6 };
  const face = shell(s, 34, () => 0);
  // Cheeks are coloured into the skin instead of being separate shapes.
  const fp = face.attributes.position!, fc = face.attributes.color!, tone = new THREE.Color(), rosy = new THREE.Color(blush);
  for (let i = 0; i < fp.count; i++) {
    const near = Math.min(...[1, -1].map((k) => Math.hypot(fp.getX(i) - 0.066 * k, (fp.getY(i) + 0.036) * 1.2, fp.getZ(i) - 0.094)));
    tone.fromBufferAttribute(fc, i).lerp(rosy, smooth(0.038, 0.008, near) * 0.9);
    fc.setXYZ(i, tone.r, tone.g, tone.b);
  }
  const parts = [on(face)];
  for (const k of [1, -1]) {
    if (a.hair !== 'hijab') parts.push(on(ball(0.02, { color: shade, rough: 0.6, at: [0.12 * k, -0.006, -0.008], scale: [0.62, 1.45, 1.05], detail: 12 })));
    // Eyes: white, iris, pupil and a small light, which is what makes them look alive.
    const yaw = 0.2 * k;
    const at = (depth: number, up = 0): Vec3 => [0.0465 * k + Math.sin(yaw) * depth, 0.012 + up, 0.1105 + Math.cos(yaw) * depth];
    parts.push(on(ball(0.021, { color: '#fbfaf7', rough: 0.25, at: at(0), scale: [1.04, 1.18, 0.64], rot: [0, yaw, 0], detail: 16 }), 'eyes'));
    parts.push(on(ball(0.0142, { color: mix(a.hairColor, '#3a5b6e', 0.5), rough: 0.2, at: at(0.0098), scale: [1, 1.1, 0.42], rot: [0, yaw, 0], detail: 12 }), 'eyes'));
    parts.push(on(ball(0.0084, { color: '#101218', rough: 0.15, at: at(0.0135), scale: [1, 1.1, 0.42], rot: [0, yaw, 0], detail: 10 }), 'eyes'));
    parts.push(on(ball(0.003, { color: '#ffffff', glow: 0.7, at: [at(0.0165)[0] + 0.0035, 0.018, at(0.0165)[2]], detail: 6 }), 'eyes'));
    parts.push(on(box(0.04, 0.0085, 0.011, { color: a.hair === 'bald' || a.hair === 'hijab' ? '#3a2a20' : darker(a.hairColor, 0.15), r: 0.004, seg: 2, rough: 0.8, at: [0.047 * k, 0.062, 0.1205], rot: [-0.12, 0.34 * k, -0.07 * k] }), k > 0 ? 'browL' : 'browR'));
// Upper lids keep the look relaxed instead of startled.
    const lid = new THREE.SphereGeometry(0.0225, segs(16, 6), segs(8, 2), 0, Math.PI * 2, 0, Math.PI * 0.36);
    parts.push(on(finish(lid, { color: darker(skin, 0.07), rough: 0.6, at: at(0.0006), scale: [1.1, 1.27, 0.75], rot: [0.16, yaw, 0] }), 'eyes'));
  }
  parts.push(on(ball(0.0165, { color: mix(skin, '#c4504a', 0.1), rough: 0.55, at: [0, -0.02, 0.1325], scale: [0.95, 1.08, 1.05], detail: 12 })));
  const lip = mix(darker(skin, 0.35), '#8c2f33', 0.45);
  parts.push(on(ring(0.027, 0.0036, { color: lip, arc: 2.2, seg: 12, rough: 0.5, at: [0, -0.052, 0.1225], rot: [0.12, 0, Math.PI + (Math.PI - 2.2) / 2] }), 'smile'));
  parts.push(on(ball(0.02, { color: '#5a1f24', rough: 0.5, at: [0, -0.07, 0.1175], scale: [1.05, 0.85, 0.4], detail: 12 }), 'open'));

  const hair = a.hairColor;
  if (a.facialHair === 'beard' || a.facialHair === 'stubble') {
    const full = a.facialHair === 'beard';
    parts.push(
      on(
        shell({ color: full ? darker(hair, 0.05) : mix(skin, hair, 0.42), rough: 0.85 }, 32, (d, az) => {
          const side = smooth(1.7, 1.45, Math.abs(az));
          const low = smooth(-0.24, -0.38, d.y - 0.36 * smooth(0.45, 1.3, Math.abs(az)));
          const mouth = smooth(0.3, 0.42, Math.hypot(az / 1.0, (d.y + 0.47) / 0.34));
          return lerp(-0.02, full ? 0.0135 : 0.0022, side * low * mouth);
        }),
      ),
    );
  }
  if (a.facialHair === 'moustache' || a.facialHair === 'beard') parts.push(on(pipe([[-0.034, -0.054, 0.118], [-0.012, -0.043, 0.1305], [0.012, -0.043, 0.1305], [0.034, -0.054, 0.118]], 0.0074, { color: darker(hair, 0.05), rough: 0.85, seg: 12 })));

  if (a.glasses !== 'none') {
    const g: Look = { color: '#20242e', rough: 0.35, metal: 0.3 };
    for (const k of [1, -1]) {
      if (a.glasses === 'round') parts.push(on(ring(0.033, 0.0034, { ...g, at: [0.0475 * k, 0.009, 0.1325], rot: [0, 0.2 * k, 0], seg: 22 })));
      else for (const [w, h, x, y] of [[0.066, 0.006, 0, 0.025], [0.066, 0.004, 0, -0.022], [0.0045, 0.05, 0.032, 0.0015], [0.0045, 0.05, -0.032, 0.0015]] as const) parts.push(on(box(w, h, 0.005, { ...g, at: [0.0485 * k + x, 0.009 + y, 0.1325 - Math.abs(x) * 0.12 + (x * k > 0 ? -0.004 : 0.002)], rot: [0, 0.2 * k, 0] })));
      parts.push(on(pipe([[0.081 * k, 0.014, 0.124], [0.119 * k, 0.014, 0.06], [0.128 * k, 0.006, -0.012]], 0.0026, { ...g, seg: 6, sides: 5 })));
    }
    parts.push(on(pipe([[-0.015, 0.013, 0.137], [0, 0.0175, 0.1405], [0.015, 0.013, 0.137]], 0.0028, { ...g, seg: 6, sides: 5 })));
  }
  for (const h of hairParts(a)) parts.push(on(h));
  if (a.hair === 'ponytail') {
    const tail: Ring[] = [[0.07, 0.024, -0.148], [0.03, 0.034, -0.176], [-0.05, 0.036, -0.19], [-0.14, 0.03, -0.182], [-0.2, 0.017, -0.17], [-0.226, 0.004, -0.164]].map(([y, r, z], i) => ({ y: HEAD + y!, rx: r!, z: z!, c: hair, rough: 0.62, w: [['head', 1 - i * 0.12], ['chest', i * 0.12]] as Weights }));
    parts.push(loft(tail, { sides: 10 }));
  }
  if (a.hair === 'long') {
    const back: Ring[] = [[-0.02, 0.118, 0.062, -0.072], [-0.1, 0.132, 0.058, -0.075], [-0.2, 0.138, 0.044, -0.088], [-0.29, 0.124, 0.032, -0.1], [-0.34, 0.09, 0.018, -0.1]].map(([y, rx, rz, z], i) => ({ y: HEAD + y!, rx: rx!, rz: rz!, z: z!, c: hair, rough: 0.62, w: [['head', [1, 0.85, 0.45, 0.15, 0][i]!], ['chest', [0, 0.15, 0.55, 0.85, 1][i]!]] as Weights }));
    parts.push(loft(back, { sides: 18 }));
  }
  if (a.hair === 'hijab') {
    const c = a.hairColor;
    const drape: Ring[] = [[-0.09, 0.104, 0.1, 0.004], [-0.15, 0.098, 0.094, 0.004], [-0.2, 0.122, 0.106, 0.008], [-0.25, 0.165, 0.128, 0.01], [-0.3, 0.182, 0.14, 0.012], [-0.35, 0.17, 0.142, 0.014]].map(([y, rx, rz, z], i) => ({ y: HEAD + y!, rx: rx!, rz: rz!, z: z!, c: i % 2 ? c : lighter(c, 0.04), rough: 0.85, w: [['head', [0.8, 0.4, 0.1, 0, 0, 0][i]!], ['neck', [0.2, 0.4, 0.2, 0, 0, 0][i]!], ['chest', [0, 0.2, 0.7, 1, 1, 1][i]!]] as Weights }));
    parts.push(loft(drape, { sides: 18, capTop: false, capBottom: false }));
  }
  if (a.headphones) {
    const g: Look = { color: '#2a2f3b', rough: 0.4 };
    const r = a.hair === 'afro' ? 0.205 : ['curly', 'bob', 'long'].includes(a.hair) ? 0.168 : 0.156;
    parts.push(on(ring(r, 0.0095, { ...g, arc: Math.PI, seg: 22, at: [0, 0.002, -0.004], scale: [0.95, 1.03, 1.5] })));
    for (const k of [1, -1]) {
      parts.push(on(box(0.03, 0.072, 0.062, { ...g, r: 0.014, seg: 2, at: [(r * 0.95 - 0.004) * k, -0.008, -0.004] })));
      parts.push(on(box(0.006, 0.04, 0.034, { color: a.accentColor, r: 0.003, at: [(r * 0.95 + 0.013) * k, -0.008, -0.004] })));
    }
  }
  return parts;
}

/* ---------- body ---------- */

/** The crest of the tool, as a pin about 8 cm high: a white rim, the outline in its colour and the sign on it. */
export function crestPin(tool: string): THREE.BufferGeometry[] {
  const c = crestFor(tool), unit = 0.0034;
  const at = ([x, y]: [number, number], k = 1): [number, number] => [(x - 12) * unit * k, (12 - y) * unit * k];
  const parts = [
    slab(c.shape.map((p) => at(p, 1.14)), 0.004, { color: '#ffffff', rough: 0.35, glow: 0.12 }),
    slab(c.shape.map((p) => at(p)), 0.007, { color: c.color, rough: 0.4, glow: 0.16 }),
  ];
  const pen = 2 * unit;
  for (const line of c.mark) {
    for (let i = 1; i < line.length; i++) {
      const [ax, ay] = at(line[i - 1]!), [bx, by] = at(line[i]!);
      parts.push(box(Math.hypot(bx - ax, by - ay) + pen, pen, 0.002, { color: '#ffffff', rough: 0.35, glow: 0.3, at: [(ax + bx) / 2, (ay + by) / 2, 0.008], rot: [0, 0, Math.atan2(by - ay, bx - ax)] }));
    }
  }
  return parts;
}

function bodyParts(a: Appearance, badge: boolean, tool: string | null): THREE.BufferGeometry[] {
  const b = a.build, top = a.outfitColor, inner = a.accentColor, skin = a.skin, legs = a.outfit === 'suit' ? top : a.trousers;
  const jacket = a.outfit === 'suit' || a.outfit === 'blazer';
  const bulk = a.outfit === 'hoodie' ? 1.09 : a.outfit === 'sweater' ? 1.06 : jacket ? 1.05 : 1;
  const parts: THREE.BufferGeometry[] = [];
  const T = (y: number, rx: number, rz: number, w: Weights, c = top): Ring => ({ y, rx: rx * b * bulk, rz: rz * b * bulk, w, c });

  const hem = a.outfit === 'hoodie' || a.outfit === 'sweater' ? darker(top, 0.12) : top;
  const torso = [
    T(1.432, 0.055, 0.053, [['neck', 0.7], ['chest', 0.3]]),
    T(1.417, 0.086, 0.064, [['chest', 0.85], ['neck', 0.15]]),
    T(1.401, 0.126, 0.077, [['chest', 1]]),
    T(1.38, 0.16, 0.091, [['chest', 1]]),
    T(1.348, 0.1795, 0.103, [['chest', 1]]),
    T(1.3, 0.184, 0.113, [['chest', 1]]),
    T(1.24, 0.1725, 0.118, [['chest', 1]]),
    T(1.17, 0.159, 0.115, [['chest', 0.6], ['spine', 0.4]]),
    T(1.1, 0.149, 0.108, [['spine', 1]]),
    T(1.02, 0.145, 0.105, [['spine', 0.5], ['hips', 0.5]]),
    T(0.94, 0.152, 0.11, [['hips', 1]]),
    T(0.905, 0.155, 0.112, [['hips', 1]]),
    T(0.905, 0.155, 0.112, [['hips', 1]], hem),
    T(0.865, 0.153, 0.111, [['hips', 1]], hem),
  ];
  parts.push(loft(torso, { sides: 24, square: 2.35 }));
  /** Depth of the chest at a point, so details lie on the cloth and not in it. */
  const girth = (y: number, grow = 0): { rx: number; rz: number } => {
    let i = torso.findIndex((r) => r.y <= y);
    if (i <= 0) i = i < 0 ? torso.length - 1 : 1;
    const hi = torso[i - 1]!, lo = torso[i]!;
    const t = hi.y === lo.y ? 0 : (hi.y - y) / (hi.y - lo.y);
    return { rx: lerp(hi.rx, lo.rx, t) + grow, rz: lerp(hi.rz!, lo.rz!, t) + grow };
  };
  const front = (x: number, y: number): number => {
    const { rx, rz } = girth(y);
    return rz * Math.max(0, 1 - Math.min(1, Math.abs(x) / rx) ** 2.35) ** (1 / 2.35);
  };

  if (a.outfit === 'dress') {
    const S = (y: number, rx: number, rz: number, k: number): Ring => ({ y, rx: rx * b, rz: rz * b, c: top, w: [['hips', 1]], x: 0, z: k });
    const skirt = loft([S(0.95, 0.15, 0.108, 0), S(0.86, 0.17, 0.13, 0), S(0.74, 0.19, 0.155, 0.004), S(0.6, 0.208, 0.176, 0.008), S(0.55, 0.212, 0.18, 0.008)], { sides: 24, capTop: false });
    // The skirt follows the legs, more so towards the hem.
    parts.push(bindTo(skirt, (x, y) => {
      const k = smooth(0.88, 0.62, y) * 0.82, side = smooth(-0.12, 0.12, x);
      return [['hips', 1 - k], ['legL', k * side], ['legR', k * (1 - side)]];
    }));
  } else {
    const V = (y: number, rx: number, rz: number): Ring => ({ y, rx: rx * b, rz: rz * b, c: legs, w: [['hips', 1]] });
    parts.push(loft([V(0.92, 0.147, 0.103), V(0.865, 0.149, 0.0955), V(0.83, 0.126, 0.074), V(0.808, 0.07, 0.05), V(0.798, 0.02, 0.022)], { sides: 20, square: 2.3 }));
  }

  const shoe = a.outfit === 'suit' || a.outfit === 'blazer' ? '#2a1c15' : a.outfit === 'dress' ? darker(top, 0.35) : mix(a.accentColor, '#f4f4f2', 0.45);
  for (const k of [1, -1] as const) {
    const L = k > 0;
    const leg = L ? 'legL' : 'legR', shin = L ? 'shinL' : 'shinR', foot = L ? 'footL' : 'footR';
    const x = LEG_X * k;
    const bare = a.outfit === 'dress' ? mix(skin, '#1e2026', 0.55) : legs;
    const R = (y: number, r: number, w: Weights, z = 0): Ring => ({ y, rx: r * (0.55 + 0.45 * b), rz: r * (0.55 + 0.45 * b) * (y > 0.6 ? 1.13 : 1.05), x, z, w, c: bare });
    parts.push(loft([R(0.9, 0.074, [['hips', 0.6], [leg, 0.4]]), R(0.85, 0.0855, [[leg, 0.8], ['hips', 0.2]]), R(0.77, 0.084, [[leg, 1]]), R(0.68, 0.077, [[leg, 1]]), R(0.57, 0.069, [[leg, 1]]), R(0.515, 0.066, [[leg, 0.8], [shin, 0.2]], 0.002), R(0.47, 0.065, [[leg, 0.5], [shin, 0.5]], 0.003), R(0.425, 0.063, [[leg, 0.2], [shin, 0.8]]), R(0.3, 0.058, [[shin, 1]]), R(0.14, 0.053, [[shin, 1]]), R(0.085, 0.054, [[shin, 1]])], { sides: 14 }));
    parts.push(bindTo(box(0.094, 0.075, 0.245, { color: shoe, r: 0.034, seg: 3, rough: 0.55, at: [x, 0.052, 0.045] }), [[foot, 1]]));
    parts.push(bindTo(box(0.1, 0.026, 0.258, { color: jacket ? '#17110d' : '#f2f1ec', r: 0.012, seg: 2, rough: 0.7, at: [x, 0.015, 0.045] }), [[foot, 1]]));

    const arm = L ? 'armL' : 'armR', fore = L ? 'foreL' : 'foreR', hand = L ? 'handL' : 'handR';
    const sx = SHOULDER_X * k * (0.6 + 0.4 * b);
    const short = a.outfit === 'tee' || a.outfit === 'dress';
    const puff = (short ? 1.05 : 1) * (0.7 + 0.3 * b) * (bulk > 1 ? 1.08 : 1);
    const A = (y: number, r: number, w: Weights, c: string): Ring => ({ y, rx: r * puff, x: sx, w, c });
    const s: Ring[] = [A(1.3855, 0.012, [[arm, 1]], top), A(1.38, 0.028, [[arm, 1]], top), A(1.365, 0.041, [[arm, 1]], top), A(1.335, 0.0505, [[arm, 1]], top), A(1.28, 0.053, [[arm, 1]], top), A(1.2, 0.0515, [[arm, 1]], top)];
    if (short) {
      s.push(A(1.185, 0.054, [[arm, 1]], darker(top, 0.1)));
      parts.push(loft(s, { sides: 14 }));
      parts.push(loft([A(1.22, 0.043, [[arm, 1]], skin), A(1.12, 0.041, [[arm, 0.9], [fore, 0.1]], skin), A(1.075, 0.04, [[arm, 0.5], [fore, 0.5]], skin), A(1.03, 0.0405, [[arm, 0.1], [fore, 0.9]], skin), A(0.93, 0.034, [[fore, 1]], skin), A(0.845, 0.028, [[fore, 1]], skin)], { sides: 12 }));
    } else {
      const cuff = a.outfit === 'suit' ? '#eef0f3' : jacket ? inner : darker(top, 0.14);
      s.push(A(1.12, 0.051, [[arm, 0.9], [fore, 0.1]], top), A(1.075, 0.05, [[arm, 0.5], [fore, 0.5]], top), A(1.03, 0.049, [[arm, 0.1], [fore, 0.9]], top), A(0.95, 0.044, [[fore, 1]], top), A(0.885, 0.039, [[fore, 1]], top), A(0.885, 0.0385, [[fore, 1]], cuff), A(0.858, 0.037, [[fore, 1]], cuff));
      parts.push(loft(s, { sides: 14 }));
      parts.push(loft([A(0.88, 0.028, [[fore, 1]], skin), A(0.83, 0.026, [[fore, 0.5], [hand, 0.5]], skin)], { sides: 10 }));
    }
    const H = (g: THREE.BufferGeometry) => parts.push(bindTo(g, [[hand, 1]]));
    const hs: Look = { color: skin, rough: 0.62 };
    H(ball(0.036, { ...hs, at: [sx, 0.798, 0.001], scale: [0.55, 1.12, 0.98], detail: 14 }));
    const curl = L ? 'curlL' : 'curlR';
    for (let f = 0; f < 4; f++) parts.push(bindTo(capsule(0.0098, 0.044 - Math.abs(f - 1.4) * 0.006, { ...hs, sides: 7, at: [sx - 0.003 * k, 0.752 + Math.abs(f - 1.4) * 0.003, 0.0265 - f * 0.0178], rot: [(1.5 - f) * -0.05, 0, 0.12 * -k] }), (_x, y) => (y > 0.77 ? [[hand, 0.6], [curl, 0.4]] : [[curl, 1]])));
    H(capsule(0.0108, 0.036, { ...hs, sides: 7, at: [sx - 0.006 * k, 0.796, 0.0395], rot: [-0.55, 0, 0.14 * -k] }));
  }
  parts.push(loft([{ y: 1.5, rx: 0.047, rz: 0.05, z: -0.006, c: skin, rough: 0.6, w: [['head', 1]] }, { y: 1.46, rx: 0.048, rz: 0.05, z: -0.003, c: skin, rough: 0.6, w: [['head', 0.4], ['neck', 0.6]] }, { y: 1.41, rx: 0.052, rz: 0.053, c: skin, rough: 0.6, w: [['neck', 0.6], ['chest', 0.4]] }, { y: 1.37, rx: 0.066, rz: 0.06, c: skin, rough: 0.6, w: [['chest', 1]] }], { sides: 14 }));

  /* Details that say what the clothes are. */
  const chest = (g: THREE.BufferGeometry) => parts.push(bindTo(g, (_x, y) => (y > 1.16 ? [['chest', 1]] : y > 1.04 ? [['chest', (y - 1.04) / 0.12], ['spine', 1 - (y - 1.04) / 0.12]] : [['spine', 0.5], ['hips', 0.5]])));
  const fz = (y: number) => front(0, y);
  if (a.outfit === 'shirt') {
    for (const k of [1, -1]) chest(box(0.056, 0.03, 0.014, { color: lighter(top, 0.18), r: 0.005, at: [0.03 * k, 1.408, 0.064 * b], rot: [0.75, 0.25 * k, -0.62 * k] }));
    chest(pipe([1.4, 1.34, 1.24, 1.14, 1.04, 0.94, 0.88].map((y): Vec3 => [0, y, fz(y) - 0.0035]), 0.0085, { color: lighter(top, 0.1), seg: 18, sides: 6 }));
    for (const y of [1.32, 1.24, 1.16, 1.08, 1.0]) chest(ball(0.0055, { color: lighter(top, 0.5), at: [0, y, fz(y) + 0.006], detail: 6 }));
  }
  if (a.outfit === 'hoodie') {
    chest(ring(0.082, 0.027, { color: darker(top, 0.08), rough: 0.9, at: [0, 1.412, -0.022], rot: [1.25, 0, 0], scale: [1.08, 0.95, 1.1], seg: 20 }));
    for (const k of [1, -1]) chest(pipe([1.385, 1.34, 1.29, 1.24].map((y): Vec3 => [0.029 * k, y, front(0.029, y) + 0.004]), 0.0038, { color: lighter(inner, 0.3), seg: 8, sides: 6 }));
    chest(box(0.19 * b, 0.095, 0.02, { color: darker(top, 0.07), rough: 0.9, r: 0.01, seg: 2, at: [0, 0.99, fz(0.99) - 0.002] }));
  }
  if (a.outfit === 'sweater') {
    chest(ring(0.06, 0.013, { color: darker(top, 0.14), rough: 0.9, at: [0, 1.424, 0], rot: [Math.PI / 2 - 0.12, 0, 0], seg: 18 }));
    chest(loft([1.27, 1.24, 1.21].map((y): Ring => ({ y, ...girth(y, 0.0022), c: inner, w: [['chest', 1]] })), { sides: 24, square: 2.35, capTop: false, capBottom: false }));
  }
  if (jacket) {
    // Shirt front, lapels, and a tie with the suit.
    const v = new THREE.BoxGeometry(0.115 * b, 0.34, 0.016, 6, 22, 1);
    const vp = v.attributes.position!;
    for (let i = 0; i < vp.count; i++) {
      // Narrower towards the button, and lying on the chest.
      const y = vp.getY(i) + 1.235, x = vp.getX(i) * lerp(0.22, 1, (y - 1.065) / 0.34);
      vp.setXYZ(i, x, y, front(x, y) + (vp.getZ(i) > 0 ? 0.0055 : -0.01));
    }
    v.computeVertexNormals();
    chest(finish(v, { color: a.outfit === 'suit' ? '#eef0f3' : inner }));
    for (const k of [1, -1]) {
      chest(pipe([1.4, 1.35, 1.29, 1.22, 1.15, 1.085].map((y): Vec3 => { const x = lerp(0.016, 0.062, ((y - 1.085) / 0.315) ** 0.8) * k * b; return [x, y, front(x, y) + 0.001]; }), 0.0125, { color: darker(top, 0.16), seg: 14, sides: 6 }));
      chest(box(0.05, 0.026, 0.014, { color: a.outfit === 'suit' ? '#f3f4f6' : inner, r: 0.005, at: [0.029 * k, 1.41, 0.064 * b], rot: [0.75, 0.25 * k, -0.62 * k] }));
    }
    if (a.outfit === 'suit') {
      chest(box(0.03, 0.03, 0.02, { color: inner, r: 0.007, at: [0, 1.386, 0.09 * b] }));
      chest(box(0.036, 0.3, 0.012, { color: inner, r: 0.005, at: [0, 1.222, fz(1.22) + 0.01], rot: [-0.02, 0, 0] }));
      chest(box(0.036, 0.018, 0.006, { color: '#f3f4f6', at: [0.098 * b, 1.29, front(0.098 * b, 1.29) + 0.002], rot: [0, 0.5, 0.04] }));
    }
    for (const y of [1.07, 1.0]) chest(ball(0.0085, { color: darker(top, 0.45), rough: 0.35, at: [0.012, y, fz(y) + 0.004], detail: 8 }));
  }
  if (a.outfit === 'tee') chest(ring(0.0605, 0.0065, { color: darker(top, 0.12), at: [0, 1.426, 0.001], rot: [Math.PI / 2 - 0.14, 0, 0], seg: 18 }));
  const tag = tool ? crestFor(tool).color : '#2b59c3';
  if (badge && tool) {
    // High on the left side of the chest, turned the way the cloth turns there.
    const x = 0.088 * b, y = 1.282, turn = Math.atan((front(x - 0.02, y) - front(x + 0.02, y)) / 0.04);
    for (const g of crestPin(tool)) {
      g.rotateY(turn);
      g.translate(x, y, front(x, y) + 0.01);
      chest(g);
    }
  }
  if (badge && a.outfit !== 'suit') {
    for (const k of [1, -1]) chest(pipe([1.405, 1.375, 1.33, 1.28, 1.23, 1.18].map((y): Vec3 => { const x = lerp(0.006, 0.058, (y - 1.18) / 0.225) * k; return [x, y, front(x, y) + 0.0035]; }), 0.004, { color: tag, seg: 14, sides: 5 }));
    chest(box(0.056, 0.078, 0.006, { color: '#ffffff', r: 0.003, rough: 0.35, at: [0, 1.122, fz(1.12) + 0.011] }));
    chest(box(0.024, 0.026, 0.004, { color: skin, at: [-0.01, 1.13, fz(1.12) + 0.0135] }));
    chest(box(0.024, 0.01, 0.004, { color: a.hairColor, at: [-0.01, 1.146, fz(1.12) + 0.0138] }));
    chest(box(0.04, 0.007, 0.004, { color: tag, at: [0, 1.103, fz(1.12) + 0.0135] }));
  }
  return parts;
}

export interface Body {
  mesh: THREE.SkinnedMesh;
  bones: Record<BoneName, THREE.Bone>;
}

/** Faces of a person seen from across the room: about a fifth of the full number. */
const FAR_DETAIL = 0.42;
const cache = new Map<string, { near: THREE.BufferGeometry; far: THREE.BufferGeometry; users: number }>();

function assemble(a: Appearance, badge: boolean, tool: string | null): THREE.BufferGeometry {
  const parts = [...bodyParts(a, badge, tool), ...headParts(a)];
  const g = mergeGeometries(parts, false);
  if (!g) throw new Error('A person could not be built.');
  for (const p of parts) p.dispose();
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.95, 0), 1.25);
  return g;
}

/** Makes one person, with the crest of their tool when they have one. Call dispose() when they leave. */
export function buildPerson(a: Appearance, badge: boolean, tool: string | null = null): Body & { setFar(far: boolean): void; dispose(): void } {
  const key = JSON.stringify([a, badge, tool]);
  let hit = cache.get(key);
  if (!hit) cache.set(key, (hit = { near: assemble(a, badge, tool), far: withDetail(FAR_DETAIL, () => assemble(a, false, tool)), users: 0 }));
  hit.users++;
  const { near, far } = hit;
  const bones = {} as Record<BoneName, THREE.Bone>;
  for (const n of BONES) {
    const b = new THREE.Bone();
    b.name = n;
    const [parent, at] = REST[n];
    const from: Vec3 = parent ? REST[parent][1] : [0, 0, 0];
    b.position.set(at[0] - from[0], at[1] - from[1], at[2] - from[2]);
    bones[n] = b;
    if (parent) bones[parent].add(b);
  }
  const mesh = new THREE.SkinnedMesh(near, personMaterial);
  mesh.add(bones.root);
  mesh.updateMatrixWorld(true);
  mesh.bind(new THREE.Skeleton(BONES.map((n) => bones[n])));
  mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.95, 0), 1.5);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.scale.setScalar(a.height);
  return {
    mesh,
    bones,
    setFar(v) {
      mesh.geometry = v ? far : near;
    },
    dispose() {
      mesh.skeleton.dispose();
      const h = cache.get(key);
      if (h && --h.users <= 0) {
        h.near.dispose();
        h.far.dispose();
        cache.delete(key);
      }
    },
  };
}
