import { useEffect, useRef, useState } from 'react';
import { prank, type Prank } from '../../game/engine/fun.ts';
import { lookAtScreens } from '../../game/engine/interact.ts';
import { useCanManage, useOffice } from '../../state/office.ts';
import { openEmployee, useUi } from '../../state/ui.ts';
import { Icon, type IconName } from '../icons.tsx';
import { StatusText, cx } from '../kit.tsx';
import { useEmployee } from '../parts.tsx';
import { Portrait } from '../portrait.tsx';

interface Option {
  label: string;
  icon: IconName;
  run: () => void;
}
export const GESTURE_NAME: Record<Prank, string> = { highfive: 'High five', bump: 'Fist bump', shake: 'Shake hands', pat: 'Pat on the back', coffee: 'Bring coffee', praise: 'Applaud', wave: 'Wave', dance: 'Dance', spin: 'Spin the chair', paper: 'Throw paper', slap: 'Slap' };
const GESTURE_ICON: Record<Prank, IconName> = { highfive: 'hand', bump: 'fist', shake: 'shake', pat: 'pat', coffee: 'cup', praise: 'star', wave: 'hand', dance: 'note', spin: 'spin', paper: 'ball', slap: 'target' };
const KIND: Prank[] = ['highfive', 'bump', 'shake', 'pat', 'coffee', 'praise', 'wave'], CHEEKY: Prank[] = ['slap', 'paper', 'spin', 'dance'];
const KEYS = '1234567890-=';

/** Everything you can do with the person in front of you. Work is above, gestures are below. */
export function Wheel({ id }: { id: string }) {
  const e = useEmployee(id), may = useCanManage(), box = useRef<HTMLDivElement>(null);
  const session = useOffice((s) => (e?.sessionId ? s.sessions[e.sessionId] : undefined));
  const close = () => useUi.setState({ wheel: null });
  const lead = e?.role === 'lead';
  const work: Option[] = [
    { label: 'Talk', icon: 'chat', run: () => openEmployee(id) },
    lead ? { label: 'New session', icon: 'terminal', run: () => useUi.setState({ dialog: { kind: 'session', provider: e.provider } }) } : { label: 'Screens', icon: 'expand', run: () => lookAtScreens(id) },
    ...(may ? [lead ? { label: 'Hire', icon: 'person', run: () => useUi.setState({ dialog: { kind: 'hire', provider: e.provider } }) } as Option : { label: 'Give a task', icon: 'plus', run: () => useUi.setState({ dialog: { kind: 'task', employeeId: id } }) } as Option] : []),
    { label: 'Review', icon: 'check', run: () => openEmployee(id, 'review') },
    ...(may ? [{ label: 'Switch AI', icon: 'swap', run: () => useUi.setState({ dialog: { kind: 'ai', employeeId: id } }) } as Option] : []),
  ].filter((o) => may || o.label !== 'New session') as Option[];
  const fun = (k: Prank): Option => ({ label: GESTURE_NAME[k], icon: GESTURE_ICON[k], run: () => prank(k, id) });
  const kind = KIND.map(fun), cheeky = CHEEKY.filter((k) => !lead || k !== 'spin').map(fun);
  const all = [...work, ...kind, ...cheeky];
  const pick = (o: Option) => {
    close();
    o.run();
  };
  const [scale, setScale] = useState(1);
  useEffect(() => {
    const fit = () => setScale(Math.min(1, (innerHeight - 24) / 620, (innerWidth - 16) / 610));
    fit();
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, []);
  useEffect(() => {
    box.current?.querySelector('button')?.focus();
    const key = (k: KeyboardEvent) => {
      if (k.key === 'Escape') {
        k.stopPropagation();
        k.preventDefault();
        return close();
      }
      const n = KEYS.indexOf(k.key);
      if (n >= 0 && all[n]) {
        k.stopPropagation();
        return pick(all[n]);
      }
      const step = k.key === 'ArrowRight' || k.key === 'ArrowDown' ? 1 : k.key === 'ArrowLeft' || k.key === 'ArrowUp' ? -1 : 0;
      if (!step) return;
      k.preventDefault();
      k.stopPropagation();
      const b = [...box.current!.querySelectorAll('button')], at = b.indexOf(document.activeElement as HTMLButtonElement);
      b[(at + step + b.length) % b.length]!.focus();
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [id, may, lead]);
  if (!e) return null;
  // Work sits on the upper arc, gestures on the two lower ones.
  const place = (i: number, n: number, up: boolean, r: number, span: number) => {
    const a = ((up ? -90 : 90) + (up ? 1 : -1) * (n === 1 ? 0 : -span / 2 + (span * i) / (n - 1))) * (Math.PI / 180);
    return { left: `calc(50% + ${(Math.cos(a) * r).toFixed(1)}px)`, top: `calc(50% + ${(Math.sin(a) * r).toFixed(1)}px)` };
  };
  const item = (o: Option, style: { left: string; top: string }, up: boolean) => {
    const n = all.findIndex((x) => x.label === o.label);
    return (
      <button key={o.label} type="button" role="menuitem" onClick={() => pick(o)} style={style} className={cx('group absolute grid size-[78px] -translate-x-1/2 -translate-y-1/2 content-center justify-items-center gap-0.5 rounded-full px-1 text-center shadow-win focus-visible:outline-3', up ? 'bg-pen text-on-pen hover:bg-pen2' : 'bg-sheet text-ink hover:bg-hilite hover:text-[#1d2740]')}>
        <Icon name={o.icon} size={23} />
        <span className="font-head text-[12.5px] font-medium leading-3.5">{o.label}</span>
        {KEYS[n] && <span aria-hidden className="absolute -right-0.5 -top-0.5 hidden size-5 place-items-center rounded-full bg-[#0f1522] text-[12px] text-white [@media(pointer:fine)]:grid">{KEYS[n]}</span>}
      </button>
    );
  };
  return (
    <div className="pointer-events-auto absolute inset-0 bg-[#0f1522]/35" onPointerDown={(x) => x.target === x.currentTarget && close()}>
      <div ref={box} role="menu" aria-label={`What to do with ${e.name}`} style={{ transform: `translate(-50%, -50%) translateY(-46px) scale(${scale})` }} className="absolute left-1/2 top-1/2 size-[440px]" onPointerDown={(x) => x.target === x.currentTarget && close()}>
        {work.map((o, i) => item(o, place(i, work.length, true, 204, 32 * (work.length - 1)), true))}
        <div className="absolute left-1/2 top-1/2 grid w-52 -translate-x-1/2 -translate-y-1/2 justify-items-center gap-0.5 rounded-xl bg-sheet px-3 py-3 text-center shadow-win">
          <Portrait tool={e.provider} look={e.appearance} size={60} />
          <b className="font-head text-[18px] font-semibold leading-6">{e.name}</b>
          <span className="line-clamp-2 text-[14px] leading-4.5">{e.role === 'session' ? (session?.title ?? e.title) : e.title}</span>
          <span className="text-[14px]"><StatusText e={e} /></span>
          <span className="mt-1 text-[12.5px] leading-4 text-ink2">The white buttons are only for fun. The agent never hears of them.</span>
        </div>
        {kind.map((o, i) => item(o, place(i, kind.length, false, 180, 178), false))}
        {cheeky.map((o, i) => item(o, place(i, cheeky.length, false, 266, 62), false))}
      </div>
    </div>
  );
}
