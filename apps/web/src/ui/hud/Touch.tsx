import { useRef, useState, type PointerEvent } from 'react';
import { input } from '../../game/engine/input.ts';
import { useGame } from '../../game/engine/state.ts';
import { Icon } from '../icons.tsx';
import { cx } from '../kit.tsx';

/** A stick and two buttons for phones and tablets. */
export function Touch() {
  const mode = useGame((s) => s.mode);
  const base = useRef<HTMLDivElement>(null), [at, setAt] = useState({ x: 0, y: 0 });
  if (mode === 'focus') return null;
  const move = (e: PointerEvent) => {
    if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
    const r = base.current!.getBoundingClientRect(), R = r.width / 2;
    let x = (e.clientX - r.left - R) / R, y = (e.clientY - r.top - R) / R;
    const l = Math.hypot(x, y);
    if (l > 1) {
      x /= l;
      y /= l;
    }
    setAt({ x, y });
    input.stick = { x, y: -y };
    input.touchRun = l > 0.95;
  };
  const end = () => {
    setAt({ x: 0, y: 0 });
    input.stick = { x: 0, y: 0 };
    input.touchRun = false;
  };
  return (
    <>
      <div ref={base} aria-hidden onPointerDown={(e) => (e.currentTarget.setPointerCapture(e.pointerId), move(e))} onPointerMove={move} onPointerUp={end} onPointerCancel={end} className={cx('pointer-events-auto absolute left-6 size-32 touch-none rounded-full border-2 border-white/60 bg-[#0f1522]/30', mode === 'photo' ? 'bottom-58' : 'bottom-24')}>
        <span className="absolute left-1/2 top-1/2 size-13 rounded-full bg-white/85 shadow-win" style={{ transform: `translate(calc(-50% + ${at.x * 38}px), calc(-50% + ${at.y * 38}px))` }} />
      </div>
      {mode !== 'photo' && <button type="button" aria-label="Jump" onClick={() => input.press('jump')} className="pointer-events-auto absolute bottom-28 right-6 grid size-14 place-items-center rounded-full bg-white/85 text-[#1d2740] shadow-win"><Icon name="chevron" size={28} className="rotate-180" /></button>}
    </>
  );
}
