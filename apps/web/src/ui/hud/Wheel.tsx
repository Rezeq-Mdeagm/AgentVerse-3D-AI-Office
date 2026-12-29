import { useEffect, useRef } from 'react';
import { prank, type Prank } from '../../game/engine/fun.ts';
import { lookAtScreens } from '../../game/engine/interact.ts';
import { useCanManage } from '../../state/office.ts';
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

/** Everything you can do with the person in front of you. Work is above, jokes are below. */
export function Wheel({ id }: { id: string }) {
  const e = useEmployee(id), may = useCanManage(), box = useRef<HTMLDivElement>(null);
  const close = () => useUi.setState({ wheel: null });
  const fun = (k: Prank) => () => prank(k, id);
  const work: Option[] = [
    { label: 'Talk', icon: 'chat', run: () => openEmployee(id) },
    { label: 'Screens', icon: 'expand', run: () => lookAtScreens(id) },
    ...(may ? [{ label: 'Give a task', icon: 'plus', run: () => useUi.setState({ dialog: { kind: 'task', employeeId: id } }) } as Option] : []),
    { label: 'Review', icon: 'check', run: () => openEmployee(id, 'review') },
  ];
  const jokes: Option[] = [
    { label: 'Coffee', icon: 'cup', run: fun('coffee') },
    { label: 'High five', icon: 'hand', run: fun('highfive') },
    { label: 'Praise', icon: 'star', run: fun('praise') },
    { label: 'Wave', icon: 'hand', run: fun('wave') },
    { label: 'Dance', icon: 'note', run: fun('dance') },
    { label: 'Paper ball', icon: 'ball', run: fun('paper') },
    { label: 'Slap', icon: 'target', run: fun('slap') },
  ];
  const all = [...work, ...jokes];
  const pick = (o: Option) => {
    close();
    o.run();
  };
  useEffect(() => {
    box.current?.querySelector('button')?.focus();
    const key = (k: KeyboardEvent) => {
      if (k.key === 'Escape') {
        k.stopPropagation();
        k.preventDefault();
        return close();
      }
      const n = '1234567890-'.indexOf(k.key);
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
  }, [id, may]);
  if (!e) return null;
  // Work sits on the upper arc, jokes on the lower one.
  const place = (i: number, n: number, up: boolean) => {
    const span = up ? 122 : 176, a = ((up ? -90 : 90) + (up ? 1 : -1) * (n === 1 ? 0 : -span / 2 + (span * i) / (n - 1))) * (Math.PI / 180);
    return { left: `calc(50% + ${(Math.cos(a) * 178).toFixed(1)}px)`, top: `calc(50% + ${(Math.sin(a) * 178).toFixed(1)}px)` };
  };
  const Item = ({ o, i, n, up }: { o: Option; i: number; n: number; up: boolean }) => (
    <button type="button" role="menuitem" onClick={() => pick(o)} style={place(i, n, up)} className={cx('group absolute grid size-[76px] -translate-x-1/2 -translate-y-1/2 content-center justify-items-center gap-0.5 rounded-full text-center shadow-win focus-visible:outline-3', up ? 'bg-pen text-on-pen hover:bg-pen2' : 'bg-sheet text-ink hover:bg-hilite hover:text-[#1d2740]')}>
      <Icon name={o.icon} size={24} />
      <span className="font-head text-[13px] font-medium leading-4">{o.label}</span>
      <span aria-hidden className="absolute -right-0.5 -top-0.5 hidden size-5 place-items-center rounded-full bg-[#0f1522] text-[12px] text-white [@media(pointer:fine)]:grid">{'1234567890-'[up ? i : work.length + i]}</span>
    </button>
  );
  return (
    <div className="pointer-events-auto absolute inset-0 bg-[#0f1522]/35" onPointerDown={(x) => x.target === x.currentTarget && close()}>
      <div ref={box} role="menu" aria-label={`What to do with ${e.name}`} className="absolute left-1/2 top-1/2 size-[440px] -translate-x-1/2 -translate-y-1/2 max-sm:scale-[0.82]" onPointerDown={(x) => x.target === x.currentTarget && close()}>
        {work.map((o, i) => <Item key={o.label} o={o} i={i} n={work.length} up />)}
        <div className="absolute left-1/2 top-1/2 grid w-52 -translate-x-1/2 -translate-y-1/2 justify-items-center gap-0.5 rounded-xl bg-sheet px-3 py-3 text-center shadow-win">
          <Portrait look={e.appearance} size={60} />
          <b className="font-head text-[18px] font-semibold leading-6">{e.name}</b>
          <span className="text-[14px]"><StatusText status={e.status} /></span>
          <span className="mt-1 text-[12.5px] leading-4 text-ink2">The lower ones are jokes in the game. The agent never hears of them.</span>
        </div>
        {jokes.map((o, i) => <Item key={o.label} o={o} i={i} n={jokes.length} up={false} />)}
      </div>
    </div>
  );
}
