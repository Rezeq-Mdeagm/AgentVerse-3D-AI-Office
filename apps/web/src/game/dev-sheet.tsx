import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { DEFAULT_APPEARANCE, HAIR_STYLES, OUTFITS, randomAppearance, type Appearance } from '@agentverse/shared';
import { buildPerson } from './character/build.ts';
import { Poser, type Action } from './character/pose.ts';

/** Development only: every hairstyle, outfit and action on one page. */
export function DevSheet() {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const q = new URLSearchParams(location.search);
    const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    renderer.setSize(innerWidth, innerHeight);
    renderer.shadowMap.enabled = true;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    host.current!.append(renderer.domElement);
    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#dfe8f2');
    scene.environment = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environmentIntensity = 0.5;
    const sun = new THREE.DirectionalLight('#fff4e2', 2.4);
    sun.position.set(4, 8, 7);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    Object.assign(sun.shadow.camera, { left: -8, right: 8, top: 8, bottom: -8 });
    scene.add(sun);
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(60, 60).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: '#c9d4e0' }));
    floor.receiveShadow = true;
    scene.add(floor);
    const face = q.get('view') === 'face';
    const cam = new THREE.PerspectiveCamera(face ? 24 : 32, innerWidth / innerHeight, 0.1, 100);
    const people: { m: THREE.SkinnedMesh; poser: Poser; action: Action; seated: boolean; seed: number; speed: number }[] = [];
    const add = (a: Appearance, x: number, z: number, action: Action, seated = false, yaw = 0, speed = 0) => {
      const p = buildPerson(a, true);
      if (q.get('far')) p.setFar(true);
      p.mesh.position.set(x, 0, z);
      p.mesh.rotation.y = yaw;
      scene.add(p.mesh);
      people.push({ m: p.mesh, poser: new Poser(p), action, seated, seed: people.length * 0.13, speed });
    };
    if (q.get('view') === 'suit') {
      add({ ...DEFAULT_APPEARANCE, outfit: 'suit', outfitColor: '#24324d', accentColor: '#c94f4a', trousers: '#24324d', hair: 'side-part' }, -0.45, 0, 'idle', false, 0.35);
      add({ ...DEFAULT_APPEARANCE, outfit: 'blazer', outfitColor: '#8a6a4f', hair: 'curly', glasses: 'round' }, 0.45, 0, 'idle', false, -0.3);
      cam.fov = 20;
      cam.updateProjectionMatrix();
      cam.position.set(0, 1.55, 3.6);
      cam.lookAt(0, 1.3, 0);
    } else if (q.get('view') === 'actions') {
      const list: [Action, boolean, number?][] = [['idle', false], ['walk', false, 1.4], ['walk', false, 4.5], ['type', true], ['think', true], ['watch', true], ['relax', true], ['raise', true], ['frustrated', true], ['cheer', false], ['talk', false], ['wave', false], ['dance', false], ['drink', false], ['slap', false], ['highfive', false], ['jump', false], ['facepalm', false]];
      list.forEach(([a, s, v], i) => add(randomAppearance(`p${i}`), (i % 6) * 1.35 - 3.4, Math.floor(i / 6) * -2.2, a, s, s ? 0.9 : i === 1 || i === 2 ? 1.2 : 0.25, v ?? 0));
      cam.position.set(0, 3.4, 9.6);
      cam.lookAt(0, 0.5, -2);
    } else if (face) {
      HAIR_STYLES.forEach((hair, i) => add({ ...randomAppearance(`f${i}`), hair, facialHair: (['none', 'beard', 'stubble', 'moustache'] as const)[hair === 'short' ? 1 : hair === 'buzz' ? 2 : hair === 'bald' ? 3 : 0]!, glasses: (['none', 'round', 'square'] as const)[i % 3]!, headphones: i === 1 || i === 4 }, (i % 6) * 0.62 - 1.55, Math.floor(i / 6) * -0.9, 'idle', false, i % 2 ? 0.5 : 0));
      cam.position.set(0, 1.85, 5.6);
      cam.lookAt(0, 1.5, 0);
    } else {
      OUTFITS.forEach((outfit, i) => {
        const a: Appearance = { ...DEFAULT_APPEARANCE, ...randomAppearance(`o${i + 3}`), outfit, headphones: false };
        add(a, i * 0.95 - 2.85, 0, 'idle', false, 0.25);
        add(a, i * 0.95 - 2.85, -1.6, 'idle', false, Math.PI + 0.4);
      });
      cam.position.set(0, 1.75, 6.6);
      cam.lookAt(0, 0.9, 0);
    }
    const at = Number(q.get('t') ?? 1.1);
    for (const p of people) {
      for (let i = 0; i < 90; i++) {
        const t = at + i / 60;
        p.poser.update({ action: p.action, seated: p.seated, t: ['wave', 'slap', 'highfive'].includes(p.action) ? Math.min(0.45, i / 60) : t, clock: t + p.seed * 10, speed: p.speed, stride: 0.17, lookYaw: 0, lookPitch: 0, speaking: p.action === 'talk', seed: p.seed }, 1 / 60);
      }
    }
    renderer.render(scene, cam);
    document.title = `ready ${renderer.info.render.triangles} triangles, ${renderer.info.render.calls} calls`;
    return () => renderer.dispose();
  }, []);
  return <div ref={host} style={{ position: 'fixed', inset: 0 }} />;
}
