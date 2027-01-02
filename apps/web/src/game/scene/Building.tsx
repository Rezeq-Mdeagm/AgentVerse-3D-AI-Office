import { useFrame } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { DOOR_HEIGHT, DOOR_WIDTH, FREE_CREST, crestFor, isOpen, seededRandom, type Crest, type FloorFinish, type Rect } from '@agentverse/shared';
import { usePrefs } from '../../state/prefs.ts';
import { frameMaterial, glassMaterial, surfaceMaterial, wallMaterial } from '../kit/materials.ts';
import { crestPlate } from '../kit/crest.ts';
import { drawCrest } from '../kit/crest-canvas.ts';
import { box, cyl, join, lighter, mix } from '../kit/geo.ts';
import type { WallPiece, WorldPlan } from '../world/plan.ts';
import { usePhoto } from '../engine/photo.ts';
import { game, sound, useGame } from '../engine/state.ts';

const m4 = new THREE.Matrix4(), v = new THREE.Vector3(), q = new THREE.Quaternion(), sc = new THREE.Vector3(), UP = new THREE.Vector3(0, 1, 0);

/* ---------- floors ---------- */

const TILE_M = 4;
const textures = new Map<FloorFinish, THREE.CanvasTexture>();
function floorTexture(f: FloorFinish): THREE.CanvasTexture {
  const known = textures.get(f);
  if (known) return known;
  const S = 1024, c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d')!, r = seededRandom(f.length * 77), px = S / TILE_M;
  if (f === 'oak' || f === 'walnut') {
    const base = f === 'oak' ? ['#d9b283', '#cfa574', '#e0bc8f', '#c99c6a'] : ['#7d5538', '#6f4a30', '#8a6042', '#754e33'];
    const wide = 0.2 * px;
    for (let row = 0; row * wide < S; row++) {
      let x = -((row * 0.37) % 1) * 1.6 * px;
      while (x < S) {
        const len = 1.6 * px, col = base[Math.floor(r() * base.length)]!;
        g.fillStyle = col;
        g.fillRect(x, row * wide, len, wide);
        g.globalAlpha = 0.09;
        for (let i = 0; i < 7; i++) {
          g.fillStyle = r() < 0.5 ? '#3a2210' : '#fff1d8';
          g.fillRect(x + r() * len * 0.3, row * wide + r() * wide, len * (0.4 + r() * 0.6), 1);
        }
        g.globalAlpha = 0.42;
        g.fillStyle = f === 'oak' ? '#8a6238' : '#3a2414';
        g.fillRect(x, row * wide, 1.5, wide);
        g.fillRect(x, row * wide, len, 1.2);
        g.globalAlpha = 1;
        x += len;
      }
    }
  } else if (f === 'tile') {
    g.fillStyle = '#b9c2cb';
    g.fillRect(0, 0, S, S);
    const n = 8, s = S / n;
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
      const k = 236 + Math.floor(r() * 12);
      g.fillStyle = (i + j) % 2 ? `rgb(${k},${k + 1},${k + 2})` : `rgb(${k - 22},${k - 14},${k - 10})`;
      g.fillRect(i * s + 2, j * s + 2, s - 4, s - 4);
    }
  } else if (f === 'concrete') {
    // Terrazzo: pale stone with small chips.
    g.fillStyle = '#e3e6ea';
    g.fillRect(0, 0, S, S);
    for (let i = 0; i < 2600; i++) {
      g.fillStyle = ['#b9c4d1', '#cdb8a0', '#94a7bd', '#f5f6f8', '#d8a48a', '#a9b8a8'][Math.floor(r() * 6)]!;
      g.globalAlpha = 0.5 + r() * 0.4;
      g.beginPath();
      const x = r() * S, y = r() * S, k = 2 + r() * 5, a = r() * 6;
      for (let p = 0; p < 5; p++) g.lineTo(x + Math.cos(a + p * 1.25) * k * (0.6 + r() * 0.6), y + Math.sin(a + p * 1.25) * k * (0.6 + r() * 0.6));
      g.fill();
    }
    g.globalAlpha = 1;
  } else {
    // Carpet tiles. The room's colour is multiplied in.
    const n = 8, s = S / n;
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
      const k = 224 + ((i * 3 + j * 5) % 4) * 6;
      g.fillStyle = `rgb(${k},${k},${k})`;
      g.fillRect(i * s, j * s, s, s);
    }
    const d = g.getImageData(0, 0, S, S);
    for (let i = 0; i < d.data.length; i += 4) {
      const k = (r() - 0.5) * 34;
      d.data[i]! += k;
      d.data[i + 1]! += k;
      d.data[i + 2]! += k;
    }
    g.putImageData(d, 0, 0);
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  textures.set(f, t);
  return t;
}
const ROUGH: Record<FloorFinish, number> = { oak: 0.5, walnut: 0.42, carpet: 1, tile: 0.28, concrete: 0.42 };
const floorMaterials = new Map<FloorFinish, THREE.MeshStandardMaterial>();
const floorMaterial = (f: FloorFinish): THREE.MeshStandardMaterial => {
  let m = floorMaterials.get(f);
  if (!m) floorMaterials.set(f, (m = new THREE.MeshStandardMaterial({ map: floorTexture(f), vertexColors: true, roughness: ROUGH[f] })));
  return m;
};
function floorGeometry(r: Rect, y: number, tint: string): THREE.BufferGeometry {
  const g = new THREE.PlaneGeometry(r.w, r.d).rotateX(-Math.PI / 2).translate(r.x + r.w / 2, y, r.z + r.d / 2);
  const p = g.attributes.position!, uv = g.attributes.uv!, c = new THREE.Color(tint), col = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) {
    uv.setXY(i, p.getX(i) / TILE_M, -p.getZ(i) / TILE_M);
    col.set([c.r, c.g, c.b], i * 3);
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g;
}

function Floors({ plan }: { plan: WorldPlan }) {
  const floors = useMemo(() => [{ key: 'hall', finish: 'concrete' as FloorFinish, g: floorGeometry(plan.foot, 0, '#ffffff') }, ...plan.rooms.map((r) => ({ key: r.id, finish: r.floor, g: floorGeometry(r, 0.006, r.floor === 'carpet' ? mix(r.color, '#dfe6ee', 0.62) : r.floor === 'concrete' ? '#f2f4f7' : '#ffffff') }))], [plan]);
  useEffect(() => () => floors.forEach((f) => f.g.dispose()), [floors]);
  return floors.map((f) => <mesh key={f.key} geometry={f.g} material={floorMaterial(f.finish)} receiveShadow />);
}

/* ---------- walls ---------- */

const unit = new THREE.BoxGeometry(1, 1, 1);
const MATERIAL = { wall: wallMaterial, glass: glassMaterial, frame: frameMaterial };

/** How far each stretch of wall is lowered, 0..1. Shared with doors and signs. */
export const cuts: { now: Float32Array } = { now: new Float32Array(0) };

function crosses(cx: number, cz: number, px: number, pz: number, g: { ax: number; az: number; bx: number; bz: number }): boolean {
  const alongX = Math.abs(g.bz - g.az) < 0.01, M = 1.7;
  if (alongX) {
    if ((cz - g.az) * (pz - g.az) > 0) return false;
    const t = (g.az - cz) / (pz - cz || 1e-6), x = cx + (px - cx) * t;
    return x > g.ax - M && x < g.bx + M;
  }
  if ((cx - g.ax) * (px - g.ax) > 0) return false;
  const t = (g.ax - cx) / (px - cx || 1e-6), z = cz + (pz - cz) * t;
  return z > g.az - M && z < g.bz + M;
}

function Walls({ plan }: { plan: WorldPlan }) {
  const kinds = useMemo(() => (['wall', 'glass', 'frame'] as const).map((kind) => {
    const list = plan.walls.filter((w): w is WallPiece => w.kind === kind);
    const g = unit.clone();
    const cut = new THREE.InstancedBufferAttribute(new Float32Array(list.length), 1);
    cut.setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('aCut', cut);
    const mesh = new THREE.InstancedMesh(g, MATERIAL[kind], Math.max(1, list.length));
    mesh.count = list.length;
    const c = new THREE.Color();
    list.forEach((w, i) => {
      mesh.setMatrixAt(i, m4.compose(v.set(w.x, w.y, w.z), q.identity(), sc.set(w.w, w.h, w.d)));
      if (kind === 'wall') mesh.setColorAt(i, c.set(w.color));
    });
    mesh.castShadow = kind !== 'glass';
    mesh.receiveShadow = kind === 'wall';
    mesh.renderOrder = kind === 'glass' ? 2 : 0;
    mesh.frustumCulled = false;
    return { mesh, cut, list };
  }), [plan]);
  useEffect(() => () => kinds.forEach((k) => (k.mesh.geometry.dispose(), k.mesh.dispose())), [kinds]);
  useEffect(() => {
    cuts.now = new Float32Array(plan.groups.length);
  }, [plan]);

  useFrame((_, dt) => {
    const p = game.player, cam = game.camera, now = cuts.now;
    if (!p || !cam || now.length !== plan.groups.length) return;
    const mode = useGame.getState().mode, photo = usePhoto.getState().walls;
    // For a photo they stay the way they are, unless you ask for something else.
    if (mode === 'photo' && !photo) return;
    const setting = mode === 'photo' ? photo! : usePrefs.getState().walls, above = mode === 'third' || mode === 'photo';
    const k = 1 - Math.exp(-9 * Math.min(dt, 0.1));
    let changed = false;
    plan.groups.forEach((g, i) => {
      const want = mode === 'overview' || (setting === 'down' && above) ? 1 : !above || setting === 'up' ? 0 : crosses(cam.position.x, cam.position.z, p.pos.x, p.pos.z, g) ? 1 : 0;
      const d = want - now[i]!;
      if (Math.abs(d) < 0.002) {
        if (now[i] !== want) {
          now[i] = want;
          changed = true;
        }
        return;
      }
      now[i] = now[i]! + d * k;
      changed = true;
    });
    if (changed) for (const x of kinds) {
      x.list.forEach((w, i) => x.cut.setX(i, now[w.group]!));
      x.cut.needsUpdate = true;
    }
  });
  return kinds.map((k, i) => <primitive key={i} object={k.mesh} />);
}

/* ---------- doors ---------- */

const LEAF = DOOR_WIDTH / 2;
const leafFrame = join([
  ...[-1, 1].map((k) => box(0.05, DOOR_HEIGHT - 0.06, 0.04, { color: '#2a3346', rough: 0.4, metal: 0.4, at: [k * (LEAF / 2 - 0.025), (DOOR_HEIGHT - 0.06) / 2, 0] })),
  ...[0.05, DOOR_HEIGHT - 0.1].map((y) => box(LEAF - 0.08, 0.07, 0.04, { color: '#2a3346', rough: 0.4, metal: 0.4, at: [0, y, 0] })),
  box(0.03, 0.34, 0.07, { color: '#c3cad4', rough: 0.3, metal: 0.8, r: 0.01, at: [LEAF / 2 - 0.08, 1.05, 0] }),
]);
const leafGlass = new THREE.BoxGeometry(LEAF - 0.1, DOOR_HEIGHT - 0.2, 0.012).translate(0, DOOR_HEIGHT / 2, 0);
const doorGlass = new THREE.MeshStandardMaterial({ color: '#cfe6f2', roughness: 0.08, transparent: true, opacity: 0.24, depthWrite: false });

function Doors({ plan }: { plan: WorldPlan }) {
  const n = plan.doors.length * 2;
  const frames = useRef<THREE.InstancedMesh>(null), panes = useRef<THREE.InstancedMesh>(null);
  const open = useRef<Float32Array>(new Float32Array(plan.doors.length)), sunk = useRef<Float32Array>(new Float32Array(plan.doors.length));
  const wants = useRef<boolean[]>([]);
  useEffect(() => {
    open.current = new Float32Array(plan.doors.length).fill(-1);
    sunk.current = new Float32Array(plan.doors.length).fill(-1);
    wants.current = [];
  }, [plan]);
  useFrame((_, dt) => {
    if (!frames.current || !panes.current) return;
    let changed = false;
    plan.doors.forEach((d, i) => {
      const near = (x: number, z: number) => (x - d.x) ** 2 + (z - d.z) ** 2 < 2.6;
      let want = !!game.player && near(game.player.pos.x, game.player.pos.z);
      if (!want) for (const a of game.actors.values()) if (near(a.pos.x, a.pos.z)) {
        want = true;
        break;
      }
      if (wants.current[i] !== undefined && wants.current[i] !== want) sound(want ? 'door-open' : 'door-close', v.set(d.x, 1, d.z).clone());
      wants.current[i] = want;
      const o = open.current, was = o[i]!, cut = cuts.now[d.group] ?? 0, to = want ? 1 : 0;
      // Most doors rest most of the time. Only those that move are sent to the graphics card.
      if (was === to && sunk.current[i] === cut) return;
      const next = was < 0 || Math.abs(to - was) < 0.002 ? to : was + (to - was) * (1 - Math.exp(-7 * dt));
      o[i] = next;
      sunk.current[i] = cut;
      changed = true;
      const yaw = Math.atan2(d.nx, d.nz);
      const rx = Math.cos(yaw), rz = -Math.sin(yaw);
      for (const k of [-1, 1] as const) {
        const off = k * (LEAF / 2 + next * (LEAF - 0.08));
        m4.compose(v.set(d.x + rx * off + d.nx * 0.02 * k, 0, d.z + rz * off + d.nz * 0.02 * k), q.setFromAxisAngle(UP, k > 0 ? yaw + Math.PI : yaw), sc.set(1, Math.max(0.02, 1 - cut * 0.86), 1));
        frames.current!.setMatrixAt(i * 2 + (k > 0 ? 1 : 0), m4);
        panes.current!.setMatrixAt(i * 2 + (k > 0 ? 1 : 0), m4);
      }
    });
    if (changed) {
      frames.current.instanceMatrix.needsUpdate = true;
      panes.current.instanceMatrix.needsUpdate = true;
    }
  });
  if (!n) return null;
  return (
    <>
      <instancedMesh key={`f${n}`} ref={frames} args={[leafFrame, surfaceMaterial, n]} castShadow frustumCulled={false} />
      <instancedMesh key={`p${n}`} ref={panes} args={[leafGlass, doorGlass, n]} renderOrder={3} frustumCulled={false} />
    </>
  );
}

/* ---------- lettering ---------- */

function letters(s: string, o: { bg: string; fg: string; w: number; h: number; size: number; mat?: boolean; crest?: Crest }): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = o.w;
  c.height = o.h;
  const g = c.getContext('2d')!;
  g.fillStyle = o.bg;
  g.beginPath();
  g.roundRect(0, 0, o.w, o.h, o.mat ? 26 : 16);
  g.fill();
  if (o.mat) {
    g.strokeStyle = o.fg;
    g.globalAlpha = 0.5;
    g.lineWidth = 6;
    g.beginPath();
    g.roundRect(24, 24, o.w - 48, o.h - 48, 14);
    g.stroke();
    g.globalAlpha = 1;
  }
  let size = o.size;
  // A crest stands in front of the words, and both together are in the middle.
  const mark = o.crest ? o.h - 16 : 0, gap = mark ? 34 : 0;
  do g.font = `700 ${size}px "Gabarito Variable", system-ui, sans-serif`;
  while (g.measureText(s).width > o.w - mark - gap - (o.mat ? 120 : 48) && (size -= 4) > 14);
  const left = (o.w - mark - gap - g.measureText(s).width) / 2;
  if (o.crest) drawCrest(g, o.crest, left, 8, mark);
  g.fillStyle = o.fg;
  g.textAlign = 'left';
  g.textBaseline = 'middle';
  g.fillText(s, left + mark + gap, o.h / 2 + size * 0.04);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

/** A crest on a pole, lit, and the same from the front and from behind. */
function lollipop(c: Crest): THREE.BufferGeometry {
  const y = 2.5, unit = 0.0225, back = crestPlate(c, unit).map((g) => g.rotateY(Math.PI));
  return join([
    ...[...crestPlate(c, unit), ...back].map((g) => g.translate(0, y, 0)),
    cyl(0.016, 0.016, y - 1.34, { color: '#3a4356', rough: 0.35, metal: 0.6, at: [0, (y - 0.27 + 1.07) / 2, 0], sides: 10 }),
    cyl(0.05, 0.06, 0.02, { color: '#3a4356', rough: 0.35, metal: 0.6, at: [0, 1.072, 0], sides: 18 }),
  ]);
}

function Signs({ plan, company, fonts }: { plan: WorldPlan; company: string; fonts: boolean }) {
  const signs = useMemo(() => plan.signs.map((s) => ({ s, map: letters(s.text, { bg: s.color, fg: '#ffffff', w: 640, h: 128, size: 72 }) })), [plan, fonts]);
  /** Rooms without walls have no sign over a door, but a name when you look from above. */
  const open = useMemo(() => plan.rooms.filter(isOpen).map((r) => ({ r, map: letters(r.name, { bg: r.color, fg: '#ffffff', w: 640, h: 128, size: 72 }) })), [plan, fonts]);
  useEffect(() => () => open.forEach((x) => x.map.dispose()), [open]);
  const counters = useMemo(() => plan.counters.map((c) => {
    const crest = c.tool ? crestFor(c.tool) : FREE_CREST;
    return { c, map: letters(c.text, { bg: 'rgba(0,0,0,0)', fg: c.free ? '#24324d' : '#ffffff', w: 768, h: 190, size: c.free ? 74 : 104, crest }), sign: lollipop(crest) };
  }), [plan, fonts]);
  useEffect(() => () => counters.forEach((x) => { x.map.dispose(); x.sign.dispose(); }), [counters]);
  const mat = useMemo(() => letters(company, { bg: '#24407a', fg: '#ffe08a', w: 1024, h: 460, size: 170, mat: true }), [company, fonts]);
  useEffect(() => () => signs.forEach((x) => x.map.dispose()), [signs]);
  useEffect(() => () => mat.dispose(), [mat]);
  const group = useRef<THREE.Group>(null), above = useGame((s) => s.mode === 'overview');
  useFrame(() => {
    group.current?.children.forEach((m, i) => {
      const s = plan.signs[i];
      if (s) m.visible = (cuts.now[s.group] ?? 0) < 0.35;
    });
  });
  return (
    <>
      <group ref={group}>
        {signs.map(({ s, map }) => (
          <mesh key={s.roomId} position={[s.x, s.y, s.z]} rotation-y={s.yaw}>
            <planeGeometry args={[2.05, 0.41]} />
            <meshStandardMaterial map={map} transparent roughness={0.6} emissiveMap={map} emissive="#ffffff" emissiveIntensity={0.28} />
          </mesh>
        ))}
      </group>
      {/* From above the door signs cannot be read, so the names lie on the floor. */}
      {above && signs.map(({ s, map }) => {
        const r = plan.rooms.find((x) => x.id === s.roomId)!, w = Math.min(4.6, r.w - 0.8);
        return (
          <mesh key={`floor-${s.roomId}`} position={[r.x + r.w / 2, 0.05, r.doorSide === 'n' ? r.z + 1.5 : r.z + r.d - 1.5]} rotation-x={-Math.PI / 2} renderOrder={4}>
            <planeGeometry args={[w, w / 5]} />
            <meshBasicMaterial map={map} transparent opacity={0.94} depthTest={false} toneMapped={false} />
          </mesh>
        );
      })}
      {above && open.map(({ r, map }) => (
        <mesh key={r.id} position={[r.x + r.w / 2, 0.05, r.z + r.d - 2]} rotation-x={-Math.PI / 2} renderOrder={4}>
          <planeGeometry args={[Math.min(4.6, r.w - 1), Math.min(4.6, r.w - 1) / 5]} />
          <meshBasicMaterial map={map} transparent opacity={0.94} depthTest={false} toneMapped={false} />
        </mesh>
      ))}
      {counters.map(({ c, map }) => (
        <mesh key={c.index} position={[c.x + Math.sin(c.yaw) * 0.239, 0.6, c.z + Math.cos(c.yaw) * 0.239]} rotation-y={c.yaw}>
          <planeGeometry args={[1.66, 1.66 * (190 / 768)]} />
          <meshStandardMaterial map={map} transparent roughness={0.7} emissiveMap={map} emissive="#ffffff" emissiveIntensity={0.25} />
        </mesh>
      ))}
      {counters.map(({ c, sign }) => <mesh key={`sign-${c.index}`} geometry={sign} material={surfaceMaterial} position={[c.sign.x, 0, c.sign.z]} rotation-y={c.sign.yaw} castShadow />)}
      <mesh position={[plan.spawn.x + 0.9, 0.014, plan.spawn.z]} rotation={[-Math.PI / 2, 0, -Math.PI / 2]} receiveShadow>
        <planeGeometry args={[2.9, 1.3]} />
        <meshStandardMaterial map={mat} transparent roughness={0.95} />
      </mesh>
    </>
  );
}

/** Seen from below: through your own eyes, or through the camera in your hands. From above, the office has no roof so you can look in. */
function Ceiling({ plan }: { plan: WorldPlan }) {
  const ref = useRef<THREE.Group>(null), f = plan.foot;
  const lamps = useMemo(() => {
    const out: THREE.BufferGeometry[] = [];
    for (let x = f.x + 1.6; x < f.x + f.w; x += 3) for (let z = f.z + 1.6; z < f.z + f.d; z += 3) out.push(box(1.2, 0.03, 0.3, { color: '#fffaf0', glow: 1, at: [x, 2.885, z] }));
    return join(out);
  }, [f]);
  useEffect(() => () => lamps.dispose(), [lamps]);
  useFrame(() => {
    const { mode } = useGame.getState(), at = game.lens;
    if (ref.current) ref.current.visible = mode === 'first' || (!!at && at.y < 2.8 && at.x > f.x && at.x < f.x + f.w && at.z > f.z && at.z < f.z + f.d);
  });
  return (
    <group ref={ref} visible={false}>
      <mesh position={[f.x + f.w / 2, 2.91, f.z + f.d / 2]} rotation-x={Math.PI / 2}>
        <planeGeometry args={[f.w, f.d]} />
        <meshStandardMaterial color={lighter('#dfe4ea', 0.3)} roughness={1} emissive="#e8edf4" emissiveIntensity={0.42} />
      </mesh>
      <mesh geometry={lamps} material={surfaceMaterial} />
    </group>
  );
}

export function Building(p: { plan: WorldPlan; company: string; fonts: boolean }) {
  return (
    <>
      <Floors plan={p.plan} />
      <Walls plan={p.plan} />
      <Doors plan={p.plan} />
      <Signs {...p} />
      <Ceiling plan={p.plan} />
    </>
  );
}
