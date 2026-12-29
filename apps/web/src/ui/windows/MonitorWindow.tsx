import { useEffect } from 'react';
import { live } from '../../net/live.ts';
import { MONITORS, changeWindow, closeWindow, openEmployee, useUi, type Win } from '../../state/ui.ts';
import { StatusIcon, cx } from '../kit.tsx';
import { useEmployee } from '../parts.tsx';
import { SCREEN } from './Monitors.tsx';
import { Frame } from './Windows.tsx';

/** One monitor of one employee, as large as you like. */
export function MonitorWindow({ w, narrow }: { w: Win; narrow: boolean }) {
  const e = useEmployee(w.ref);
  useEffect(() => {
    live.watch(w.id, [w.ref]);
    return () => live.watch(w.id, []);
  }, [w.id, w.ref]);
  useEffect(() => {
    if (!e) closeWindow(w.id);
  }, [e, w.id]);
  if (!e) return null;
  const S = SCREEN[w.monitor!];
  const show = (m: (typeof MONITORS)[number]['id']) => {
    // The same monitor may already be open on its own.
    const other = useUi.getState().windows.find((x) => x.id !== w.id && x.kind === 'monitor' && x.ref === w.ref && x.monitor === m);
    if (other) closeWindow(other.id);
    changeWindow(w.id, { monitor: m });
  };
  return (
    <Frame w={w} narrow={narrow} title={`${e.name}, ${MONITORS.find((m) => m.id === w.monitor)!.label}`} className="bg-carbon! text-[#dbe4f3]" barClass="border-b border-[#26314a] bg-[#141c2e] text-[#c3cde0]" bar={
      <div className="flex items-center gap-1 overflow-x-auto py-1 pl-3">
        <button type="button" onClick={() => openEmployee(e.id)} title={`Open ${e.name}'s file`} className="mr-2 flex shrink-0 items-center gap-1.5 font-head font-medium text-white"><StatusIcon status={e.status} size={18} />{e.name}</button>
        <div role="tablist" aria-label="Monitors" className="flex">
          {MONITORS.map((m) => <button key={m.id} type="button" role="tab" aria-selected={m.id === w.monitor} onClick={() => show(m.id)} className={cx('min-h-8 whitespace-nowrap rounded px-2.5 font-head text-[14px]', m.id === w.monitor ? 'bg-[#26314a] text-white' : 'text-[#a9b6cd] hover:text-white')}>{m.label}</button>)}
        </div>
      </div>
    }>
      <div className="min-h-0 flex-1 text-[15px]" style={w.full && !narrow ? { zoom: Math.min(1.5, Math.max(1, innerWidth / 1200)) } : undefined}><S e={e} /></div>
    </Frame>
  );
}
