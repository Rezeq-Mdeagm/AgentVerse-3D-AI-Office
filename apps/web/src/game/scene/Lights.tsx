import { useFrame, useThree } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import type { Prefs } from '../../state/prefs.ts';
import { game } from '../engine/state.ts';
import { weather } from '../engine/weather.ts';
import type { WorldPlan } from '../world/plan.ts';
import type { QualitySettings } from './quality.ts';

export interface Mood {
  sun: string;
  sunPower: number;
  sunAt: [number, number, number];
  fill: string;
  ground: string;
  fillPower: number;
  env: number;
  skyTop: string;
  skyLow: string;
  /** The sky and the distance when it is overcast. */
  grey: string;
  fog: string;
  grass: string;
  lamps: number;
  exposure: number;
}

export const MOODS: Record<'day' | 'evening' | 'night', Mood> = {
  day: { sun: '#fff1da', sunPower: 2.7, sunAt: [-9, 17, 10], fill: '#dbe9ff', ground: '#c8b8a4', fillPower: 0.85, env: 0.42, skyTop: '#4a9cf0', skyLow: '#cfe6f8', grey: '#a9b7c5', fog: '#d6e7f4', grass: '#93b87a', lamps: 0, exposure: 0.92 },
  evening: { sun: '#ffb070', sunPower: 2.3, sunAt: [-17, 8, 7], fill: '#c9c6ef', ground: '#b98a72', fillPower: 0.7, env: 0.34, skyTop: '#5b6cb4', skyLow: '#ffc9a0', grey: '#9a93a6', fog: '#f0c3a6', grass: '#8a9d6e', lamps: 0.55, exposure: 0.95 },
  night: { sun: '#8fa9e8', sunPower: 0.5, sunAt: [8, 18, -9], fill: '#5a6ea6', ground: '#3a3f57', fillPower: 0.55, env: 0.2, skyTop: '#0b1330', skyLow: '#2b3a68', grey: '#232c42', fog: '#1d2949', grass: '#31473f', lamps: 1, exposure: 1.05 },
};

/** How bright things outside are, for what has no light of its own. */
export const lightAt = (m: Mood): number => 1 - m.lamps * 0.62;

export function moodFor(p: Prefs['daylight']): keyof typeof MOODS {
  if (p !== 'clock') return p;
  const h = new Date().getHours() + new Date().getMinutes() / 60;
  return h >= 7.5 && h < 17 ? 'day' : (h >= 6 && h < 7.5) || (h >= 17 && h < 19.5) ? 'evening' : 'night';
}

export function Lights({ mood, quality, plan }: { mood: Mood; quality: QualitySettings; plan: WorldPlan }) {
  const { gl, scene } = useThree();
  const sun = useRef<THREE.DirectionalLight>(null), sky = useRef<THREE.HemisphereLight>(null);
  const lamps = useRef<(THREE.PointLight | null)[]>([]), next = useRef(0), near = useRef<WorldPlan['rooms']>([]);
  const env = useMemo(() => {
    const p = new THREE.PMREMGenerator(gl);
    const room = new RoomEnvironment();
    const t = p.fromScene(room, 0.04).texture;
    p.dispose();
    return t;
  }, [gl]);
  useEffect(() => {
    scene.environment = env;
    return () => {
      scene.environment = null;
      env.dispose();
    };
  }, [env, scene]);
  useEffect(() => void (next.current = 0), [plan]);
  useEffect(() => {
    scene.environmentIntensity = mood.env;
    scene.fog = new THREE.Fog(mood.fog, 62, 175);
    gl.toneMappingExposure = mood.exposure;
  }, [mood, scene, gl]);

  // The lit area follows the player in steps, which keeps shadow edges still.
  useFrame(() => {
    const l = sun.current, p = game.player;
    if (!l || !p) return;
    const x = Math.round(p.pos.x / 2) * 2, z = Math.round(p.pos.z / 2) * 2;
    l.position.set(x + mood.sunAt[0], mood.sunAt[1], z + mood.sunAt[2]);
    l.target.position.set(x, 0, z);
    l.target.updateMatrixWorld();
    // Clouds take the sun away and spread some of its light.
    l.intensity = mood.sunPower * (1 - 0.62 * weather.cloud - 0.1 * weather.rain + 0.07);
    if (sky.current) sky.current.intensity = mood.fillPower * (1 + 0.28 * weather.cloud);
    if (mood.lamps) {
      // A few lamps light the rooms nearest to you.
      if (game.time > next.current) {
        next.current = game.time + 0.25;
        const d = (r: WorldPlan['rooms'][number]) => (r.x + r.w / 2 - p.pos.x) ** 2 + (r.z + r.d / 2 - p.pos.z) ** 2;
        near.current = [...plan.rooms].sort((a, b) => d(a) - d(b)).slice(0, 3);
      }
      lamps.current.forEach((lamp, i) => {
        const r = near.current[i];
        if (!lamp) return;
        if (i === 3) lamp.position.set(p.pos.x, 2.7, p.pos.z);
        else if (r) lamp.position.set(r.x + r.w / 2, 2.6, r.z + r.d / 2);
      });
    }
  });
  const S = 21;
  return (
    <>
      <hemisphereLight ref={sky} args={[mood.fill, mood.ground, mood.fillPower]} />
      <directionalLight
        key={quality.shadow}
        ref={sun}
        color={mood.sun}
        intensity={mood.sunPower}
        castShadow={quality.shadow > 0}
        shadow-mapSize={[quality.shadow || 512, quality.shadow || 512]}
        shadow-camera-left={-S}
        shadow-camera-right={S}
        shadow-camera-top={S}
        shadow-camera-bottom={-S}
        shadow-camera-near={1}
        shadow-camera-far={55}
        shadow-bias={-0.0004}
        shadow-normalBias={0.03}
      />
      {mood.lamps > 0 && [0, 1, 2, 3].map((i) => <pointLight key={i} ref={(l) => void (lamps.current[i] = l)} color="#ffd9a8" intensity={mood.lamps * (i === 3 ? 7 : 26)} distance={i === 3 ? 9 : 15} decay={1.7} />)}
    </>
  );
}
