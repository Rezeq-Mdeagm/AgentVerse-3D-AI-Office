import { PerformanceMonitor } from '@react-three/drei';
import { Canvas, addAfterEffect, useFrame, useThree } from '@react-three/fiber';
import { Suspense, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import * as THREE from 'three';
import { useShallow } from 'zustand/react/shallow';
import { COUNTERS, crestFor, type Room } from '@agentverse/shared';
import { live } from '../net/live.ts';
import { list, useCanManage, useOffice, type OfficeState } from '../state/office.ts';
import { setPref, usePrefs } from '../state/prefs.ts';
import { MONITORS, go, handFiles, openMonitor, toast, useUi } from '../state/ui.ts';
import { forgetPlaces } from './engine/actors.ts';
import { rig } from './engine/camera.ts';
import { cat, petCat } from './engine/cat.ts';
import { prank } from './engine/fun.ts';
import { input } from './engine/input.ts';
import { gestureAgain, goToPerson, goToRoom, interact, leaveScreens, lookAtScreens, isNear, rideTo, setWalkCamera, switchView, toggleOverview } from './engine/interact.ts';
import { LOOKS, copyOf, takePhoto, togglePhoto, usePhoto } from './engine/photo.ts';
import { lookThrough, personAt } from './engine/pick.ts';
import { reach, setStage, visit, visitRoom } from '../state/stage.ts';
import { groundFloor } from '../state/where.ts';
import { game, useGame } from './engine/state.ts';
import { moodFor } from './engine/weather.ts';
import { Building } from './scene/Building.tsx';
import { Cat } from './scene/Cat.tsx';
import { Effects } from './scene/Effects.tsx';
import { Desks, Furniture } from './scene/Furniture.tsx';
import { Gadgets } from './scene/Gadgets.tsx';
import { Helpers } from './scene/Helpers.tsx';
import { LabelMover, Labels } from './scene/Labels.tsx';
import { Lights, MOODS } from './scene/Lights.tsx';
import { Outside } from './scene/Outside.tsx';
import { Life } from './scene/People.tsx';
import { Murals } from './scene/Mural.tsx';
import { DeskScreens, WallScreens, ownScreenAt, screenAt } from './scene/Screens.tsx';
import { LEVELS, QUALITY, drawnQuality, worthATry } from './scene/quality.ts';
import { holdsFiles } from '../ui/attach.tsx';
import { escape } from '../ui/keys.ts';
import { planWorld, type CounterUse } from './world/plan.ts';

// Lets the browser console and the development screenshots move around.
if (import.meta.env.DEV) Object.assign(window, { av: { game, useGame, useUi, useOffice, visit, visitRoom, lookAtScreens, setWalkCamera, rideTo, prank, rig, cat, petCat, togglePhoto, takePhoto, usePhoto } });

/** The leads at the front desk, and one free counter while there is another tool to connect. */
function countersOf(s: Pick<OfficeState, 'employees' | 'providers'>): CounterUse[] {
  const leads = list(s.employees).filter((e) => e.role === 'lead' && e.desk !== null).sort((a, b) => a.desk! - b.desk!);
  const out: CounterUse[] = leads.map((e) => ({ index: e.desk!, text: s.providers[e.provider]?.lead.name ?? e.name, color: crestFor(e.provider).color, tool: e.provider }));
  const free = Array.from({ length: COUNTERS }, (_, i) => i).find((i) => !leads.some((e) => e.desk === i));
  if (free !== undefined && list(s.providers).some((p) => !leads.some((e) => e.provider === p.id))) out.push({ index: free, text: leads.length ? 'Connect another AI' : 'Connect an AI', color: '#c9d2dd', tool: null, free: true });
  return out;
}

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
  const { gl, scene } = useThree(), quality = usePrefs((s) => QUALITY[drawnQuality(s)]);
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
  useEffect(() => {
    gl.shadowMap.autoUpdate = false;
    return () => void (gl.shadowMap.autoUpdate = true);
  }, [gl]);
  useFrame(() => {
    drawn.now++;
    // Shadows are a second picture of everything. Every other time is enough, nobody sees them being 16 milliseconds late.
    if (quality.detail > 1 || drawn.now % 2 === 0) gl.shadowMap.needsUpdate = true;
  }, -3);
  if (import.meta.env.DEV) Object.assign(window, { avGl: gl });
  const chosen = useGame((s) => s.floorId);
  const floor = useOffice((s) => (chosen && s.floors[chosen]) || groundFloor(s));
  const floorId = floor?.id ?? null;
  // Only the floor you are on is built. Everything about it that matters for its shape is in this text.
  const shape = useOffice((s) => {
    const rooms = list(s.rooms).filter((r) => r.floorId === floorId).sort((a, b) => a.id.localeCompare(b.id));
    return JSON.stringify([floorId, rooms, rooms.some((r) => r.kind === 'lobby') ? countersOf(s) : []]);
  });
  const plan = useMemo(() => {
    forgetPlaces();
    const [id, rooms, desk] = JSON.parse(shape) as [string | null, Room[], CounterUse[]];
    return planWorld(rooms, id, desk);
  }, [shape]);
  game.world = plan;
  const company = useOffice((s) => s.settings.companyName);
  const daylight = usePrefs((s) => s.daylight);
  const [clock, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 60_000);
    return () => clearInterval(t);
  }, []);
  const mood = useMemo(() => MOODS[moodFor(daylight)], [daylight, clock]);
  const fonts = useFonts();
  const hovered = useRef<number | null>(null);

  useEffect(() => {
    const off = [
      input.attach(gl.domElement),
      // With the camera in your hands, they are not free for anything else.
      input.on('interact', () => useGame.getState().mode !== 'photo' && interact()),
      input.on('screens', () => useGame.getState().mode !== 'photo' && lookAtScreens()),
      input.on('jump', () => {
        const m = useGame.getState().mode;
        if (m === 'photo') void takePhoto();
        else if (m === 'third' || m === 'first') game.player?.jump();
      }),
      input.on('camera', () => {
        const m = useGame.getState().mode;
        if (m === 'third' || m === 'first') setPref('camera', m === 'first' ? 'third' : 'first');
      }),
      input.on('photo', () => {
        input.release();
        togglePhoto();
      }),
      input.on('overview', toggleOverview),
      input.on('gesture', gestureAgain),
    ];
    // The office is also built again when the graphics level changes. Whoever looks from above, at screens or through the camera just then, goes on doing so.
    switchView(usePrefs.getState().camera);
    // Wherever it is switched, the view follows at once.
    off.push(usePrefs.subscribe((s, old) => s.camera !== old.camera && switchView(s.camera)));
    input.onEscape = escape;
    setStage({ goToPerson, goToRoom, rideTo, leaveScreens, toggleOverview, togglePhoto, isNear });
    const ownerOf = (key: string) => list(useOffice.getState().employees).find((e) => `${e.roomId}:${e.desk}` === key);
    input.onMove = (x, y) => {
      const { mode, focus } = useGame.getState();
      const ray = mode === 'focus' && focus ? lookThrough(x, y) : null;
      if (!ray || !focus) return;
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
      if (mode === 'photo') return;
      if (document.pointerLockElement) return interact();
      // On the way to a desk nobody can aim at a screen yet, and a miss would lead straight back.
      if (mode === 'focus' && !rig.arrived) return;
      const ray = lookThrough(x, y);
      if (!ray) return;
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
      const who = personAt(x, y);
      if (who) return reach(who.id);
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
  }, [gl]);

  return (
    <>
      <Lights mood={mood} quality={quality} plan={plan} />
      <Outside plan={plan} amount={quality.outside} mood={mood} level={floor?.level ?? 0} />
      <Building plan={plan} company={company} fonts={fonts} />
      <Murals plan={plan} company={company} fonts={fonts} />
      <Furniture plan={plan} />
      <Desks plan={plan} detail={quality.detail} />
      <DeskScreens plan={plan} quality={quality} />
      <Helpers plan={plan} />
      <Gadgets />
      <WallScreens plan={plan} />
      <Cat plan={plan} />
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

let told = false;
/** Keeps the picture fluent: first with fewer pixels, then with a lower level. What you chose stays your choice: when there is room again the level goes back up. */
function Steady({ sharp, setSharp }: { sharp: number; setSharp: (v: number) => void }) {
  const adaptive = usePrefs((s) => s.adaptive), [warm, setWarm] = useState(false), easy = useRef(0);
  useEffect(() => {
    if (!adaptive) setSharp(1);
  }, [adaptive, setSharp]);
  useEffect(() => {
    // While the office is built, the first pictures take long on every computer. That says nothing yet.
    const t = setTimeout(() => setWarm(true), 5000);
    return () => clearTimeout(t);
  }, []);
  if (!adaptive || !warm) return null;
  const up = () => {
    if (sharp < 1) return setSharp(Math.min(1, sharp + 0.1));
    const p = usePrefs.getState(), now = drawnQuality(p), next = LEVELS[LEVELS.indexOf(now) + 1]!;
    if (now === p.quality || !worthATry(next, p) || ++easy.current < 5) return;
    easy.current = 0;
    setPref('eased', next === p.quality ? null : next);
  };
  const down = () => {
    easy.current = 0;
    if (sharp > 0.62) return setSharp(sharp - 0.15);
    const p = usePrefs.getState(), now = drawnQuality(p), lower = LEVELS[LEVELS.indexOf(now) - 1];
    if (!lower) return;
    usePrefs.setState({ eased: lower, heavy: { ...p.heavy, [now]: { times: (p.heavy[now]?.times ?? 0) + 1, at: Date.now() } } });
    setSharp(1);
    if (!told) toast({ tone: 'plain', title: `The office is drawn on ${lower} for now, so the picture stays fluent`, body: 'You can change this in the settings, under Graphics.' }, 7000);
    told = true;
  };
  return <PerformanceMonitor ms={300} iterations={12} bounds={(hz) => (hz > 100 ? [52, 95] : [38, 56])} onIncline={up} onDecline={down} />;
}

/** Takes the photo: a frame with more pixels than usual, copied before the browser clears it. */
function Shutter() {
  const get = useThree((s) => s.get);
  useEffect(() => {
    const press = () => new Promise<HTMLCanvasElement>((done) => {
      const { gl, size, setDpr, invalidate } = get(), usual = gl.getPixelRatio();
      setDpr(Math.min(3, Math.max(usual, 2400 / size.width)));
      let n = 0;
      const stop = addAfterEffect(() => {
        // The first frame of the new size still waits for its buffers.
        if (++n < 2) return invalidate();
        stop();
        const picture = copyOf(gl.domElement);
        setDpr(usual);
        done(picture);
      });
      invalidate();
    });
    usePhoto.setState({ press });
    return () => usePhoto.setState({ press: null });
  }, [get]);
  return null;
}
/** The look you chose for your photos, over the office itself. */
function PhotoLook() {
  const on = useGame((s) => s.mode === 'photo'), look = usePhoto((s) => s.look);
  return on ? LOOKS[look].layers.map(([how, color, strength]) => <div key={how} aria-hidden className="pointer-events-none absolute inset-0" style={{ background: color, opacity: strength, mixBlendMode: how }} />) : null;
}

/** You are working in another window. */
function useAway(): boolean {
  const [away, set] = useState(false);
  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | undefined;
    const out = () => void (t = setTimeout(() => set(true), 6000));
    const back = () => {
      clearTimeout(t);
      set(false);
    };
    window.addEventListener('blur', out);
    for (const e of ['focus', 'pointermove', 'keydown'] as const) window.addEventListener(e, back);
    return () => {
      clearTimeout(t);
      window.removeEventListener('blur', out);
      for (const e of ['focus', 'pointermove', 'keydown'] as const) window.removeEventListener(e, back);
    };
  }, []);
  return away;
}
/** Behind another window the office is drawn 15 times a second. That leaves the computer to your work and its fan quiet. */
function Seldom({ hz }: { hz: number }) {
  const invalidate = useThree((s) => s.invalidate);
  useEffect(() => {
    const t = setInterval(() => invalidate(), 1000 / hz);
    return () => clearInterval(t);
  }, [invalidate, hz]);
  return null;
}

/** Files from your computer: let go of them over somebody, and they wait in your message to that person. */
function Gifts({ children }: { children: ReactNode }) {
  const [over, setOver] = useState<{ x: number; y: number; id: string | null } | null>(null);
  const name = useOffice((s) => (over?.id ? s.employees[over.id]?.name : undefined)), may = useCanManage();
  const end = () => {
    game.gift = null;
    setOver(null);
  };
  return (
    <div
      className="absolute inset-0"
      onDragOver={(e) => {
        if (!may || !holdsFiles(e)) return;
        const id = personAt(e.clientX, e.clientY)?.id ?? null;
        e.preventDefault();
        e.stopPropagation();
        e.dataTransfer.dropEffect = id ? 'copy' : 'none';
        game.gift = id;
        setOver({ x: e.clientX, y: e.clientY, id });
      }}
      onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && end()}
      onDrop={(e) => {
        if (!may || !holdsFiles(e)) return;
        e.preventDefault();
        e.stopPropagation();
        end();
        const id = personAt(e.clientX, e.clientY)?.id;
        if (id) handFiles(id, [...e.dataTransfer.files]);
      }}
    >
      {children}
      {over && <p className="pointer-events-none fixed z-30 whitespace-nowrap rounded-md bg-[#0f1522]/88 px-3 py-1.5 font-head text-[15px] font-medium text-white" style={{ left: Math.min(over.x + 16, innerWidth - 230), top: over.y + 20 }}>{name ? `Give to ${name}` : 'Let go over a person'}</p>}
    </div>
  );
}

export default function Office3D() {
  const quality = usePrefs((s) => QUALITY[drawnQuality(s)]), away = useAway();
  const [sharp, setSharp] = useState(1);
  const hidden = useUi((s) => s.view !== 'office'), photo = useGame((s) => s.mode === 'photo');
  const [lost, setLost] = useState(false);
  // While you play at the arcade machine, the game gets the computer.
  const hz = useUi((s) => s.dialog?.kind === 'arcade') ? 6 : away ? 15 : 0;
  return (
    <Gifts>
      <Canvas
        key={String(quality.antialias)}
        shadows={quality.shadow ? 'percentage' : false}
        dpr={Math.min(quality.dpr, Math.max(1, devicePixelRatio) * Math.min(1, quality.dpr)) * sharp}
        camera={{ fov: 52, near: 0.08, far: 600, position: [2, 3, 12] }}
        gl={{ antialias: quality.antialias && !quality.ao, powerPreference: 'high-performance', toneMapping: THREE.ACESFilmicToneMapping }}
        frameloop={hidden ? 'never' : hz ? 'demand' : 'always'}
        onCreated={({ gl }) => {
          setLost(false);
          gl.domElement.addEventListener('webglcontextlost', (e) => {
            e.preventDefault();
            // A canvas that was replaced, for example after a change of quality, gives its context back on purpose.
            if (gl.domElement.isConnected) setLost(true);
          });
          gl.domElement.addEventListener('webglcontextrestored', () => setLost(false));
          document.documentElement.dataset.scene = 'ready';
        }}
        fallback={<p className="p-8">This browser cannot show 3D graphics. The dashboard has everything the office has.</p>}
      >
        <Suspense fallback={null}>
          <Stage />
        </Suspense>
        <Shutter />
        {hz ? <Seldom hz={hz} /> : <Steady sharp={sharp} setSharp={setSharp} />}
      </Canvas>
      <PhotoLook />
      {!hidden && !photo && <Labels />}
      {lost && <p className="absolute inset-0 grid place-items-center bg-ink text-white">The graphics card took a break. The picture comes back in a moment.</p>}
    </Gifts>
  );
}
