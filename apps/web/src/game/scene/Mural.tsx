import { useFrame } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useShallow } from 'zustand/react/shallow';
import { PROVIDER_IDS, crestFor } from '@agentverse/shared';
import { useOffice } from '../../state/office.ts';
import { game } from '../engine/state.ts';
import { drawCrest } from '../kit/crest-canvas.ts';
import type { Mural, WorldPlan } from '../world/plan.ts';
import { cuts } from './Building.tsx';

const PX = 190;
const HEADING = '"Gabarito Variable", system-ui, sans-serif', SANS = '"Atkinson Hyperlegible Next Variable", system-ui, sans-serif';

/** The name of the company, and the badges of all AIs that work here. */
function paint(m: Mural, company: string, tools: string[]): THREE.CanvasTexture {
  const c = document.createElement('canvas'), W = (c.width = Math.round(m.w * PX)), H = (c.height = Math.round(m.h * PX));
  const g = c.getContext('2d')!;
  g.textBaseline = 'alphabetic';
  g.fillStyle = '#ffffff';
  let size = 150;
  do g.font = `700 ${size}px ${HEADING}`;
  while (g.measureText(company).width > W - 20 && (size -= 4) > 40);
  g.fillText(company, 6, 130);
  g.fillStyle = '#b9c9ec';
  g.font = `500 46px ${SANS}`;
  g.fillText(tools.length > 1 ? 'Every desk here is a different AI. Walk up and say hello.' : 'Every person here is a real AI. Walk up and say hello.', 8, 212, W - 16);
  // As many badges as fit into one row.
  const gap = 22, mark = Math.min(118, (W - 12) / Math.max(1, tools.length) - gap);
  tools.forEach((id, i) => drawCrest(g, crestFor(id), 8 + i * (mark + gap), 262 + (118 - mark) / 2, mark));
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

/** Lettering on the first wall you see. It is part of the wall: when the wall sinks, it goes too. */
export function Murals({ plan, company, fonts }: { plan: WorldPlan; company: string; fonts: boolean }) {
  const ready = useOffice(useShallow((s) => PROVIDER_IDS.filter((id) => s.providers[id]?.state === 'ready')));
  const maps = useMemo(() => plan.murals.map((m) => paint(m, company, ready)), [plan, company, ready, fonts]);
  useEffect(() => () => maps.forEach((m) => m.dispose()), [maps]);
  const group = useRef<THREE.Group>(null);
  useFrame(() => {
    const p = game.camera?.position;
    if (p) group.current?.children.forEach((o, i) => {
      const m = plan.murals[i];
      if (m) o.visible = (cuts.now[m.group] ?? 0) < 0.1 && (p.x - m.x) * Math.sin(m.yaw) + (p.z - m.z) * Math.cos(m.yaw) > 0;
    });
  });
  return (
    <group ref={group}>
      {plan.murals.map((m, i) => (
        <mesh key={i} position={[m.x, m.y, m.z]} rotation-y={m.yaw}>
          <planeGeometry args={[m.w, m.h]} />
          <meshStandardMaterial map={maps[i]!} transparent depthWrite={false} roughness={0.8} emissiveMap={maps[i]!} emissive="#ffffff" emissiveIntensity={0.3} />
        </mesh>
      ))}
    </group>
  );
}
