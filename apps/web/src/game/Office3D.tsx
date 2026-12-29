import { PerformanceMonitor } from '@react-three/drei';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { useShallow } from 'zustand/react/shallow';
import { live } from '../net/live.ts';
import { list, useOffice } from '../state/office.ts';
import { setPref, usePrefs, type Quality } from '../state/prefs.ts';
import { MONITORS, go, openEmployee, openMonitor, toast, useUi } from '../state/ui.ts';
import { forgetPlaces } from './engine/actors.ts';
import { rig } from './engine/camera.ts';
import { input } from './engine/input.ts';
import { goToPerson, goToRoom, interact, leaveScreens, lookAtScreens, setWalkCamera, toggleOverview } from './engine/interact.ts';
import { setStage, visit, visitRoom } from '../state/stage.ts';
import { game, useGame } from './engine/state.ts';
import { Building } from './scene/Building.tsx';
import { Effects } from './scene/Effects.tsx';
import { Desks, Furniture } from './scene/Furniture.tsx';
import { LabelMover, Labels } from './scene/Labels.tsx';
import { Lights, MOODS, moodFor } from './scene/Lights.tsx';
import { Outside } from './scene/Outside.tsx';
import { Life } from './scene/People.tsx';
import { DeskScreens, WallScreens, ownScreenAt, screenAt } from './scene/Screens.tsx';
import { QUALITY } from './scene/quality.ts';
import { escape } from '../ui/keys.ts';
import { planWorld } from './world/plan.ts';

// Lets the browser console and the development screenshots move around.
if (import.meta.env.DEV) Object.assign(window, { av: { game, useGame, useUi, useOffice, visit, visitRoom, lookAtScreens, setWalkCamera } });

/** Counts pictures, not passes. */
const drawn = { now: 0 };

/** Signs and screens are painted on canvases, which need the fonts first. */
function useFonts(): boolean {
  const [ready, set] = useState(false);
  useEffect(() => {
    void Promise.all(['700 40px "Gabarito Variable"', '400 16px "Atkinson Hyperlegible Next Variable"', '600 16px "Atkinson Hyperlegible Next Variable"', '400 14px "JetBrains Mono Variable"'].map((f) => document.fonts.load(f))).finally(() => set(true));
  }, []);
  return ready;
}

function Stage() {
  const { gl, camera, scene } = useThree();
  useEffect(() => {
    // One frame draws the scene several times. The positions of thousands of bones are worked out only once.
    let last = -1;
    scene.matrixWorldAutoUpdate = false;
    scene.onBeforeRender = () => {
      if (drawn.now === last) return;
      last = drawn.now;
      scene.updateMatrixWorld();
    };
    return () => {
      scene.matrixWorldAutoUpdate = true;
      scene.onBeforeRender = () => undefined;
    };
  }, [gl, scene]);
  useFrame(() => void drawn.now++, -3);
  if (import.meta.env.DEV) Object.assign(window, { avGl: gl });
  const roomKey = useOffice((s) => JSON.stringify(list(s.rooms).sort((a, b) => a.id.localeCompare(b.id))));
  const plan = useMemo(() => {
    forgetPlaces();
    return planWorld(JSON.parse(roomKey));
  }, [roomKey]);
  game.world = plan;
  const company = useOffice((s) => s.settings.companyName);
  const prefs = usePrefs(useShallow((s) => ({ quality: s.quality, daylight: s.daylight })));
  const quality = QUALITY[prefs.quality];
  const [clock, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 60_000);
    return () => clearInterval(t);
  }, []);
  const mood = useMemo(() => MOODS[moodFor(prefs.daylight)], [prefs.daylight, clock]);
  const fonts = useFonts();
  const hovered = useRef<number | null>(null);

  useEffect(() => {
    const off = [
      input.attach(gl.domElement),
      input.on('interact', interact),
      input.on('screens', () => lookAtScreens()),
      input.on('jump', () => ['third', 'first'].includes(useGame.getState().mode) && game.player?.jump()),
      input.on('camera', () => {
        const m = useGame.getState().mode;
        if (m === 'focus' || m === 'overview') return;
        const next = m === 'first' ? 'third' : 'first';
        setWalkCamera(next);
        usePrefs.setState({ camera: next });
      }),
      input.on('overview', toggleOverview),
    ];
    setWalkCamera(usePrefs.getState().camera);
    input.onEscape = escape;
    setStage({ goToPerson, goToRoom, leaveScreens, toggleOverview });
    const ray = new THREE.Raycaster(), at = new THREE.Vector2();
    const aim = (x: number, y: number) => {
      const r = gl.domElement.getBoundingClientRect();
      ray.setFromCamera(at.set(((x - r.left) / r.width) * 2 - 1, -((y - r.top) / r.height) * 2 + 1), camera);
    };
    const ownerOf = (key: string) => list(useOffice.getState().employees).find((e) => `${e.roomId}:${e.desk}` === key);
    input.onMove = (x, y) => {
      const { mode, focus } = useGame.getState();
      if (mode !== 'focus' || !focus) return;
      aim(x, y);
      const own = focus.endsWith(':ceo') ? ownScreenAt(game.world!, focus, ray) : null;
      const h = own ? game.world!.screens.indexOf(own) : screenAt(game.world!, focus, ray);
      if (h !== hovered.current) {
        hovered.current = h;
        gl.domElement.style.cursor = h === null ? '' : 'pointer';
        useGame.setState({ hover: h });
      }
    };
    input.onClick = (x, y) => {
      const { mode, focus } = useGame.getState();
      if (document.pointerLockElement) return interact();
      // On the way to a desk nobody can aim at a screen yet, and a miss would lead straight back.
      if (mode === 'focus' && !rig.arrived) return;
      aim(x, y);
      if (mode === 'focus' && focus?.endsWith(':ceo')) {
        const s = ownScreenAt(game.world!, focus, ray);
        if (s) go('desk', s.kind === 'projects' ? 'projects' : s.kind === 'activity' ? 'activity' : 'floor');
        else leaveScreens();
        return;
      }
      if (mode === 'focus' && focus) {
        const h = screenAt(game.world!, focus, ray), e = ownerOf(focus);
        if (h !== null && e) openMonitor(e.id, MONITORS[h]!.id, true);
        else if (h === null) leaveScreens();
        return;
      }
      const meshes = [...game.actors.values()].filter((a) => a.body.mesh.visible).map((a) => a.body.mesh);
      const near = meshes.map((m) => ({ m, d: ray.ray.distanceToPoint(m.position.clone().setY(m.position.y + 1)) })).filter((k) => k.d < 0.55).sort((p, q) => p.m.position.distanceTo(camera.position) - q.m.position.distanceTo(camera.position))[0];
      if (near) return openEmployee(near.m.userData.employee as string);
      if (mode === 'overview') {
        const hit = ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), new THREE.Vector3());
        const r = hit && game.world!.rooms.find((k) => hit.x > k.x && hit.x < k.x + k.w && hit.z > k.z && hit.z < k.z + k.d);
        if (r) visitRoom(r.id);
        return;
      }
      input.capture();
    };
    return () => {
      off.forEach((f) => f());
      input.onClick = input.onMove = input.onEscape = null;
      input.release();
      setStage(null);
    };
  }, [gl, camera]);

  return (
    <>
      <Lights mood={mood} quality={quality} plan={plan} />
      <Outside plan={plan} amount={quality.outside} mood={mood} />
      <Building plan={plan} company={company} fonts={fonts} />
      <Furniture plan={plan} />
      <Desks plan={plan} detail={quality.detail} />
      <DeskScreens plan={plan} quality={quality} />
      <WallScreens plan={plan} />
      <Life plan={plan} quality={quality} />
      <LabelMover />
      <Watching />
      <Effects quality={quality} />
    </>
  );
}

/** Asks the server for live text only from people near enough to be read. */
function Watching() {
  const next = useRef(0);
  useEffect(() => () => live.watch('near', []), []);
  useFrame(() => {
    if (game.time < next.current || !game.camera) return;
    next.current = game.time + 0.7;
    const c = game.camera.position;
    live.watch('near', [...game.actors.values()].map((a) => ({ id: a.id, d: Math.hypot(a.pos.x - c.x, a.pos.z - c.z) })).filter((x) => x.d < 16).sort((a, b) => a.d - b.d).slice(0, 14).map((x) => x.id));
  });
  return null;
}

const LEVELS: Quality[] = ['low', 'medium', 'high', 'ultra'];
/** Keeps the picture fluent: first with fewer pixels, then with a lower quality level. */
function Steady({ sharp, setSharp }: { sharp: number; setSharp: (v: number) => void }) {
  const adaptive = usePrefs((s) => s.adaptive);
  useEffect(() => {
    if (!adaptive) setSharp(1);
  }, [adaptive, setSharp]);
  if (!adaptive) return null;
  return (
    <PerformanceMonitor ms={300} iterations={12} bounds={(hz) => (hz > 100 ? [52, 95] : [38, 56])} onIncline={() => setSharp(Math.min(1, sharp + 0.1))} onDecline={() => {
      if (sharp > 0.62) return setSharp(sharp - 0.15);
      const now = usePrefs.getState().quality, lower = LEVELS[LEVELS.indexOf(now) - 1];
      if (!lower) return;
      setPref('quality', lower);
      setSharp(1);
      toast({ tone: 'plain', title: `Graphics are on ${lower} now, so the picture stays fluent`, body: 'You can change this in the settings.' }, 7000);
    }} />
  );
}

export default function Office3D() {
  const quality = usePrefs((s) => QUALITY[s.quality]);
  const [sharp, setSharp] = useState(1);
  const hidden = useUi((s) => s.view !== 'office');
  const [lost, setLost] = useState(false);
  return (
    <div className="absolute inset-0">
      <Canvas
        key={String(quality.antialias)}
        shadows={quality.shadow ? 'percentage' : false}
        dpr={Math.min(quality.dpr, Math.max(1, devicePixelRatio) * Math.min(1, quality.dpr)) * sharp}
        camera={{ fov: 52, near: 0.08, far: 600, position: [2, 3, 12] }}
        gl={{ antialias: quality.antialias && !quality.ao, powerPreference: 'high-performance', toneMapping: THREE.ACESFilmicToneMapping }}
        frameloop={hidden ? 'never' : 'always'}
        onCreated={({ gl }) => {
          gl.domElement.addEventListener('webglcontextlost', (e) => {
            e.preventDefault();
            setLost(true);
          });
          gl.domElement.addEventListener('webglcontextrestored', () => setLost(false));
          document.documentElement.dataset.scene = 'ready';
        }}
        fallback={<p className="p-8">This browser cannot show 3D graphics. The dashboard has everything the office has.</p>}
      >
        <Suspense fallback={null}>
          <Stage />
        </Suspense>
        <Steady sharp={sharp} setSharp={setSharp} />
      </Canvas>
      {!hidden && <Labels />}
      {lost && <p className="absolute inset-0 grid place-items-center bg-ink text-white">The graphics card took a break. The picture comes back in a moment.</p>}
    </div>
  );
}
