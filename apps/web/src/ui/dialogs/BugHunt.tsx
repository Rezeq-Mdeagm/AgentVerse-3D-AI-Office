import { useEffect, useRef, useState } from 'react';
import { crestFor } from '@agentverse/shared';
import { FIELD, netHalf, newRound, step, type Falling, type Kind, type Round } from '../../game/arcade.ts';
import { game, sound } from '../../game/engine/state.ts';
import { drawCrest } from '../../game/kit/crest-canvas.ts';
import { earn } from '../../state/badges.ts';
import { list, useOffice } from '../../state/office.ts';
import { keyName, setPref, usePrefs } from '../../state/prefs.ts';
import { visit } from '../../state/stage.ts';
import { useReady } from '../ais.tsx';
import { Crest } from '../crest.tsx';
import { Icon } from '../icons.tsx';
import { Button, Key, cx } from '../kit.tsx';
import { countText, tone, useCounts } from '../hud/TopBar.tsx';
import { Modal, closeDialog } from './Modal.tsx';

/* ---------- the picture ---------- */

const COLOR: Record<Kind, string> = { bug: '#ff7a6b', moth: '#c0abff', beetle: '#7fd4ff', feature: '#63d7a3', coffee: '#ffffff' };
const CODE = ['#3c5a9c', '#3a7d74', '#6b4f94', '#40507a'];
/** Lines of code in the background, as bars: where each begins, how long it is, and its colour. */
const LINES = Array.from({ length: 26 }, (_, i) => {
  let x = 34 + ((i * 7) % 4) * 14;
  return Array.from({ length: 2 + ((i * 5) % 3) }, (_, k) => {
    const w = 20 + ((i * 31 + k * 47) % 58), bar = { x, w, color: CODE[(i + k * 3) % CODE.length]! };
    x += w + 8;
    return bar;
  });
});

function drawOne(g: CanvasRenderingContext2D, f: Falling, t: number): void {
  const color = COLOR[f.kind], line = (w: number, ...p: [number, number][]) => {
    g.lineWidth = w;
    g.beginPath();
    p.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
    g.stroke();
  }, oval = (x: number, y: number, a: number, b: number, fill: string, turn = 0) => {
    g.fillStyle = fill;
    g.beginPath();
    g.ellipse(x, y, a, b, turn, 0, Math.PI * 2);
    g.fill();
  };
  g.save();
  g.translate(f.x, f.y);
  g.lineCap = g.lineJoin = 'round';
  g.strokeStyle = color;
  if (f.kind === 'coffee') {
    for (const k of [-4, 3]) line(1.6, [k, -13], [k + Math.sin(t * 5 + k) * 2, -17], [k, -21]);
    g.lineWidth = 3;
    g.beginPath();
    g.arc(10, 0, 5, -1.3, 1.3);
    g.stroke();
    g.fillStyle = color;
    g.beginPath();
    g.roundRect(-10, -9, 20, 19, [2, 2, 7, 7]);
    g.fill();
    oval(0, -8, 8, 2.2, '#7a4a2a');
    return g.restore();
  }
  // They fall head first, and turn a little on the way.
  g.rotate(Math.sin(f.age * 3.1 + f.lane) * 0.16);
  if (f.kind === 'moth') for (const k of [-1, 1]) {
    g.globalAlpha = 0.72;
    oval(k * 11, -3, 11 * Math.abs(Math.cos(t * 9)) + 3, 8.5, color, k * 0.35);
    g.globalAlpha = 1;
  }
  else for (const k of [-1, 1]) for (let i = 0; i < 3; i++) {
    const wag = Math.sin(t * 15 + i * 2.1 + k) * 2.4, y = -5 + i * 5;
    line(2, [k * 6, y], [k * 12, y + wag], [k * 14.5, y + wag + 4]);
  }
  for (const k of [-1, 1]) line(1.6, [k * 2.5, 14], [k * 6, 20]);
  oval(0, 0, f.kind === 'moth' ? 5 : 8.5, 11, color);
  oval(0, 11, 5.5, 5, color);
  if (f.kind !== 'moth') {
    g.strokeStyle = 'rgb(15 21 34 / 0.45)';
    line(1.5, [0, -10], [0, 7]);
  }
  for (const k of [-1, 1]) {
    oval(k * 2.6, 12, 2.1, 2.1, '#ffffff');
    oval(k * 2.6, 12.9, 1, 1, '#0f1522');
  }
  if (f.kind === 'feature') {
    // Dressed for its release: a bow tie, and a little sparkle.
    g.fillStyle = '#ffffff';
    for (const k of [-1, 1]) {
      g.beginPath();
      g.moveTo(0, 5);
      g.lineTo(k * 7, 1);
      g.lineTo(k * 7, 9);
      g.fill();
    }
    g.strokeStyle = '#ffffff';
    const s = 2.5 + Math.abs(Math.sin(t * 5)) * 3;
    line(1.6, [13 - s, -12], [13 + s, -12]);
    line(1.6, [13, -12 - s], [13, -12 + s]);
  }
  g.restore();
}

function draw(g: CanvasRenderingContext2D, r: Round, who: string, hurt: number): void {
  const { w, h, net, line } = FIELD, t = r.time;
  g.fillStyle = '#111a30';
  g.fillRect(0, 0, w, h);
  const shift = (t * 9) % 17;
  LINES.forEach((bars, i) => {
    const y = ((i * 17 - Math.floor((t * 9) / 17) * 17) % (26 * 17) + 26 * 17) % (26 * 17) - shift;
    g.globalAlpha = 0.34;
    g.fillStyle = '#5c6d92';
    g.fillRect(12, y + 2, 9, 3);
    for (const b of bars) {
      g.fillStyle = b.color;
      g.beginPath();
      g.roundRect(b.x, y, b.w, 7, 3.5);
      g.fill();
    }
  });
  g.globalAlpha = 1;
  // The line that no bug should cross.
  g.fillStyle = hurt > 0 ? `rgb(255 122 107 / ${0.16 + hurt * 0.5})` : 'rgb(99 215 163 / 0.14)';
  g.fillRect(0, line, w, h - line);
  g.strokeStyle = hurt > 0 ? '#ff7a6b' : '#63d7a3';
  g.lineWidth = 2;
  g.setLineDash([7, 6]);
  g.beginPath();
  g.moveTo(0, line);
  g.lineTo(w, line);
  g.stroke();
  g.setLineDash([]);
  g.fillStyle = hurt > 0 ? '#ffb4aa' : '#a5ecc9';
  g.font = '600 12px "Gabarito Variable", sans-serif';
  g.textAlign = 'left';
  g.textBaseline = 'middle';
  g.fillText('Release', 12, line + 12);

  for (const f of r.falling) drawOne(g, f, t);

  const half = netHalf(r);
  g.save();
  g.translate(r.x, net);
  g.strokeStyle = 'rgb(233 239 249 / 0.5)';
  g.lineWidth = 1.2;
  const deep = (u: number): number => 30 * Math.sqrt(1 - u * u);
  for (let i = -3; i <= 3; i++) {
    const u = i / 3.6;
    g.beginPath();
    g.moveTo(u * half, 0);
    g.quadraticCurveTo(u * half * 0.9, deep(u) * 0.7, u * half * 0.55, deep(u));
    g.stroke();
  }
  for (const k of [0.35, 0.7]) {
    g.beginPath();
    g.ellipse(0, 0, half * (1 - k * 0.32), 30 * k, 0, 0.12, Math.PI - 0.12);
    g.stroke();
  }
  g.strokeStyle = r.coffee > 0 && r.coffee < 1.5 && Math.floor(r.coffee * 8) % 2 ? '#7f93bd' : '#f1f5fc';
  g.lineWidth = 3.5;
  g.beginPath();
  g.ellipse(0, 0, half, 6.5, 0, 0, Math.PI * 2);
  g.stroke();
  drawCrest(g, crestFor(who), -17, 11, 34);
  g.restore();

  g.textAlign = 'center';
  for (const n of r.notes) {
    g.globalAlpha = Math.min(1, (1.1 - n.age) * 2);
    g.font = `700 ${n.text.length < 4 ? 19 : 15}px "Gabarito Variable", sans-serif`;
    g.lineWidth = 4;
    g.strokeStyle = '#111a30';
    g.fillStyle = n.good ? '#ffffff' : '#ffb4aa';
    g.strokeText(n.text, n.x, n.y - n.age * 46);
    g.fillText(n.text, n.x, n.y - n.age * 46);
  }
  g.globalAlpha = 1;
}

/* ---------- the machine ---------- */

const here = { x: 0, y: 1.2, z: 0 };
const verdict = (n: number): string => (n >= 40 ? 'They write songs about you' : n >= 20 ? 'Ready for release' : n >= 10 ? 'A solid review' : n ? 'It shipped anyway' : 'Well, that was quick');

/** A round while your agents work. The machine tells you when one of them needs you. */
export default function BugHunt() {
  const ready = useReady(), { who: last, best } = usePrefs((s) => s.arcade), keys = usePrefs((s) => s.keys);
  const who = ready.some((a) => a.id === last) ? last! : (ready[0]?.id ?? last ?? ''), all = useOffice((s) => s.providers), nameOf = (id: string) => all[id]?.lead.name;
  const canvas = useRef<HTMLCanvasElement>(null), stage = useRef<HTMLDivElement>(null), held = useRef(new Set<string>()), aim = useRef<number | null>(null), player = useRef(who);
  const [state, setState] = useState<'ready' | 'on' | 'paused' | 'over'>('ready'), [score, setScore] = useState({ caught: 0, lives: 3 }), [record, setRecord] = useState(false);
  const round = useRef<Round>(newRound()), hurt = useRef(0), now = useRef(state);
  player.current = who;
  now.current = state;

  const start = () => {
    round.current = newRound();
    held.current.clear();
    setScore({ caught: 0, lives: 3 });
    setRecord(false);
    setState('on');
    stage.current?.focus();
  };
  const go = () => (now.current === 'on' ? setState('paused') : now.current === 'paused' ? (setState('on'), stage.current?.focus()) : start());

  // At the machine your figure plays too.
  useEffect(() => () => {
    const p = game.player;
    if (p?.gesture?.action === 'type') p.gesture = null;
  }, []);
  useEffect(() => {
    const pause = () => now.current === 'on' && setState('paused');
    window.addEventListener('blur', pause);
    return () => window.removeEventListener('blur', pause);
  }, []);
  useEffect(() => {
    const c = canvas.current!, g = c.getContext('2d')!, dpr = Math.min(3, devicePixelRatio || 1);
    c.width = FIELD.w * dpr;
    c.height = FIELD.h * dpr;
    let frame = 0, at = performance.now();
    if (import.meta.env.DEV) Object.assign(window, { avHunt: round });
    const noise = (name: Parameters<typeof sound>[0]) => sound(name, game.player ? { ...here, x: game.player.pos.x, z: game.player.pos.z } : here);
    const tick = (t: number) => {
      frame = requestAnimationFrame(tick);
      const dt = Math.min(0.05, (t - at) / 1000), r = round.current;
      at = t;
      hurt.current = Math.max(0, hurt.current - dt * 1.8);
      if (now.current === 'on') {
        const k = usePrefs.getState().keys, is = (...codes: string[]) => (codes.some((x) => held.current.has(x)) ? 1 : 0);
        const happened = step(r, dt, is('ArrowRight', k.right) - is('ArrowLeft', k.left), aim.current);
        if (happened.length) setScore({ caught: r.caught, lives: r.lives });
        for (const h of happened) {
          if (h === 'caught') noise('pop');
          else if (h === 'coffee') noise('sent');
          else if (h === 'over') {
            const p = usePrefs.getState().arcade, top = r.caught > (p.best[player.current] ?? 0);
            if (top) setPref('arcade', { ...p, best: { ...p.best, [player.current]: r.caught } });
            if (top && r.caught) noise('cheer');
            setRecord(top && r.caught > 0);
            setState('over');
            if (r.caught >= 20) earn('arcade');
          } else {
            hurt.current = 1;
            noise('buzz');
          }
        }
      }
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      draw(g, r, player.current, hurt.current);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, []);

  const point = (e: React.PointerEvent) => {
    const b = canvas.current!.getBoundingClientRect();
    aim.current = ((e.clientX - b.left) / b.width) * FIELD.w;
  };
  const steers = (code: string) => ['ArrowLeft', 'ArrowRight', keys.left, keys.right].includes(code);
  return (
    <Modal wide title="Bug hunt" onClose={closeDialog}>
      <div className="grid min-h-0 auto-rows-max gap-5 overflow-y-auto p-5 sm:grid-cols-[360px_1fr]!">
        <div
          ref={stage}
          tabIndex={0}
          role="application"
          aria-label="Bug hunt. Move the net with the left and right arrow keys."
          onKeyDown={(e) => {
            if (steers(e.code)) {
              e.preventDefault();
              // From now on the keys steer, until the mouse moves again.
              aim.current = null;
              held.current.add(e.code);
            } else if ((e.code === 'Space' || e.code === 'Enter') && e.target === stage.current) {
              e.preventDefault();
              if (!e.repeat) go();
            }
          }}
          onKeyUp={(e) => held.current.delete(e.code)}
          onBlur={() => held.current.clear()}
          onPointerDown={point}
          onPointerMove={point}
          className="relative mx-auto touch-none overflow-hidden rounded-lg bg-[#111a30] focus-visible:outline-offset-4"
          style={{ aspectRatio: `${FIELD.w} / ${FIELD.h}`, width: `min(100%, ${FIELD.w}px, ${(66 * FIELD.w) / FIELD.h}dvh)` }}
        >
          <canvas ref={canvas} className={cx('size-full', state === 'on' && 'cursor-none')} />
          <div className="pointer-events-none absolute inset-x-0 top-0 flex items-start justify-between px-3.5 py-2 text-white">
            <span className="font-head text-[30px] font-semibold leading-9 tabular-nums [text-shadow:0_2px_6px_rgb(15_21_34/0.9)]">{score.caught}</span>
            <span className="flex gap-1 pt-1.5" role="img" aria-label={`${score.lives} of 3 lives left`}>{[0, 1, 2].map((i) => <svg key={i} viewBox="0 0 20 20" width="20" height="20" aria-hidden><path d="M10 16.500C4 12.500 2.500 9.500 2.500 7.200A3.700 3.700 0 0 1 10 5.700a3.700 3.700 0 0 1 7.500 1.500c0 2.300-1.500 5.300-7.500 9.300z" fill={i < score.lives ? '#ff7a6b' : 'rgb(255 255 255 / 0.18)'} /></svg>)}</span>
          </div>
          {state !== 'on' && (
            <div className="absolute inset-0 grid content-center justify-items-center gap-3 bg-[#0f1522]/72 p-6 text-center text-white">
              {state === 'over' ? (
                <div role="status" className="grid justify-items-center gap-1">
                  <b className="font-head text-[24px] font-semibold leading-7">{verdict(score.caught)}</b>
                  <span className="text-[16px]">{score.caught === 0 ? 'You caught none of them.' : score.caught === 1 ? 'You caught one bug.' : `You caught ${score.caught} bugs.`} {record ? 'That is a new best!' : best[who] ? `Your best is ${best[who]}.` : ''}</span>
                </div>
              ) : <b className="font-head text-[24px] font-semibold leading-7">{state === 'paused' ? 'Paused' : 'Catch the bugs before they are released'}</b>}
              <button type="button" data-first onClick={go} className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-white px-5 font-head text-[17px] font-semibold text-[#1d2740] hover:bg-[#dbe6fb]"><Icon name="play" />{state === 'over' ? 'Play again' : state === 'paused' ? 'Go on' : 'Play'}</button>
            </div>
          )}
        </div>
        <div className="grid min-w-0 content-start gap-5">
          <Status />
          <section className="grid gap-1.5">
            <h3 className="text-[17px]">How it works</h3>
            <p className="text-ink2">Move the net with the mouse, your finger, or <Key>{keyName(keys.left)}</Key> and <Key>{keyName(keys.right)}</Key>. Coffee makes it wider. Three bugs that get through end the round.</p>
            <p className="text-ink2">Leave the green ones with the bow tie alone. They are not bugs, they are features.</p>
          </section>
          {ready.length > 0 && (
            <section className="grid gap-2">
              <h3 className="text-[17px]">Who plays?</h3>
              <ul className="grid grid-cols-[repeat(auto-fill,minmax(4.6rem,1fr))]! gap-1">
                {ready.map((a) => (
                  <li key={a.id}>
                    <button type="button" aria-pressed={a.id === who} disabled={state === 'on'} title={nameOf(a.id) ?? a.label} onClick={() => setPref('arcade', { who: a.id, best })} className={cx('grid w-full justify-items-center gap-0.5 rounded-md border-2 px-1 py-1.5', a.id === who ? 'border-pen bg-pen-soft' : 'border-transparent hover:bg-well')}>
                      <Crest tool={a.id} size={30} />
                      <span className="w-full truncate text-center text-[12.5px] leading-4">{nameOf(a.id) ?? a.label}</span>
                      <span className="text-[12.5px] leading-4 text-ink2 tabular-nums">{best[a.id] ? `Best: ${best[a.id]}` : 'Not yet'}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      </div>
    </Modal>
  );
}

/** What your agents do in the meantime. */
function Status() {
  const n = useCounts(), all = useOffice((s) => s.employees), waiting = list(all).filter((e) => tone(e) === 'needs-you');
  if (!waiting.length) return <p className="rounded-md bg-well px-3 py-2">{n.busy ? `Your agents go on without you: ${countText(n)}. You will see it here when somebody needs you.` : 'You will see it here when one of your agents needs you.'}</p>;
  return (
    <ul role="alert" className="grid gap-1.5">
      {waiting.slice(0, 3).map((e) => <li key={e.id} className="flex items-center gap-2.5 rounded-md bg-hilite px-3 py-2 text-[#1d2740]"><Icon name="hand" className="shrink-0" /><b className="min-w-0 flex-1 truncate font-head font-semibold">{e.name} waits for you</b><Button small onClick={() => (closeDialog(), visit(e.id))}>Go there</Button></li>)}
    </ul>
  );
}
