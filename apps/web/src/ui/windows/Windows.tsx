import { useEffect, useRef, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import { changeWindow, closeWindow, focusWindow, useUi, type Win } from '../../state/ui.ts';
import { IconButton, cx } from '../kit.tsx';
import { useNarrow } from '../parts.tsx';
import { ArtifactWindow } from './ArtifactWindow.tsx';
import { EmployeeFile } from './EmployeeFile.tsx';
import { MeetingWindow } from './MeetingWindow.tsx';
import { MonitorWindow } from './MonitorWindow.tsx';

/** All open windows. They can be moved, resized, stacked and shown full screen. */
export function Windows() {
  const wins = useUi((s) => s.windows);
  const narrow = useNarrow();
  return (
    <div className="pointer-events-none fixed inset-0 isolate z-30">
      {wins.map((w) => {
        switch (w.kind) {
          case 'employee':
            return <EmployeeFile key={w.id} w={w} narrow={narrow} />;
          case 'monitor':
            return <MonitorWindow key={w.id} w={w} narrow={narrow} />;
          case 'artifact':
            return <ArtifactWindow key={w.id} w={w} narrow={narrow} />;
          case 'meeting':
            return <MeetingWindow key={w.id} w={w} narrow={narrow} />;
        }
      })}
    </div>
  );
}

const MIN_W = 320, MIN_H = 260;
const keep = (w: Win): Partial<Win> => ({ x: Math.min(Math.max(w.x, 60 - w.w), innerWidth - 60), y: Math.min(Math.max(w.y, 0), innerHeight - 44) });

export function Frame({ w, narrow, title, bar, children, className, barClass, bare }: { w: Win; narrow: boolean; title: string; bar: ReactNode; children: ReactNode; className?: string; barClass?: string; bare?: boolean }) {
  const root = useRef<HTMLDivElement>(null);
  const start = useRef<{ px: number; py: number; w: Win; resize: boolean } | null>(null);
  const full = w.full || narrow;

  // A window that opens takes the keyboard, and gives it back when it closes.
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    if (!root.current?.contains(before)) root.current?.focus({ preventScroll: true });
    return () => before?.focus?.({ preventScroll: true });
  }, []);
  useEffect(() => {
    const fit = () => changeWindow(w.id, keep(useUi.getState().windows.find((x) => x.id === w.id) ?? w));
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, [w.id]);

  const grab = (resize: boolean) => (e: PointerEvent<HTMLElement>) => {
    if (full || e.button !== 0 || (!resize && (e.target as HTMLElement).closest('button, a, input, select, textarea'))) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    start.current = { px: e.clientX, py: e.clientY, w, resize };
  };
  const drag = (e: PointerEvent) => {
    const s = start.current;
    if (!s) return;
    const dx = e.clientX - s.px, dy = e.clientY - s.py;
    changeWindow(w.id, s.resize ? { w: Math.max(MIN_W, s.w.w + dx), h: Math.max(MIN_H, s.w.h + dy) } : keep({ ...s.w, x: s.w.x + dx, y: s.w.y + dy }));
  };
  const drop = () => void (start.current = null);
  const nudge = (resize: boolean) => (e: KeyboardEvent) => {
    const d = { ArrowLeft: [-20, 0], ArrowRight: [20, 0], ArrowUp: [0, -20], ArrowDown: [0, 20] }[e.key];
    if (!d || full || e.target !== e.currentTarget) return;
    e.preventDefault();
    changeWindow(w.id, resize ? { w: Math.max(MIN_W, w.w + d[0]!), h: Math.max(MIN_H, w.h + d[1]!) } : keep({ ...w, x: w.x + d[0]!, y: w.y + d[1]! }));
  };

  return (
    <div
      ref={root}
      role="dialog"
      aria-label={title}
      tabIndex={-1}
      onPointerDownCapture={() => focusWindow(w.id)}
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || e.defaultPrevented) return;
        e.stopPropagation();
        if (w.full && !w.direct) changeWindow(w.id, { full: false });
        else closeWindow(w.id);
      }}
      className={cx('rise-in pointer-events-auto absolute flex flex-col outline-none', !bare && 'overflow-hidden rounded-lg bg-sheet shadow-win', full && 'rounded-none!', className)}
      style={full ? { inset: 0, zIndex: w.z } : { left: w.x, top: w.y, width: w.w, height: w.h, zIndex: w.z }}
    >
      <div className={cx('flex shrink-0 touch-none select-none items-center gap-1', !full && 'cursor-grab active:cursor-grabbing', barClass)} onPointerDown={grab(false)} onPointerMove={drag} onPointerUp={drop} onPointerCancel={drop} onDoubleClick={(e) => !(e.target as HTMLElement).closest('button, input, select') && !narrow && changeWindow(w.id, { full: !w.full, direct: false })} onKeyDown={nudge(false)} tabIndex={full ? -1 : 0} aria-label={full ? undefined : `Move ${title} with the arrow keys`} role={full ? undefined : 'group'}>
        <div className="min-w-0 flex-1">{bar}</div>
        {!narrow && <IconButton icon={w.full ? 'shrink' : 'expand'} label={w.full ? 'Leave full screen' : 'Full screen'} onClick={() => changeWindow(w.id, { full: !w.full, direct: false })} className="text-current! hover:bg-black/10! dark:hover:bg-white/10!" />}
        <IconButton icon="close" label="Close" onClick={() => closeWindow(w.id)} className="mr-1 text-current! hover:bg-black/10! dark:hover:bg-white/10!" />
      </div>
      {children}
      {!full && (
        <div role="separator" tabIndex={0} aria-label={`Resize ${title} with the arrow keys`} onKeyDown={nudge(true)} onPointerDown={grab(true)} onPointerMove={drag} onPointerUp={drop} onPointerCancel={drop} className="absolute bottom-0 right-0 size-5 cursor-nwse-resize touch-none">
          <svg viewBox="0 0 20 20" className="size-5 text-ink3" aria-hidden><path d="M17 9l-8 8M17 14l-3 3" stroke="currentColor" strokeWidth="1.600" strokeLinecap="round" /></svg>
        </div>
      )}
    </div>
  );
}
