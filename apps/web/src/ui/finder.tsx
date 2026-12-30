import { useMemo, type ReactNode } from 'react';
import { list, useOffice } from '../state/office.ts';
import { ride, visit, visitRoom } from '../state/stage.ts';
import { go, useUi } from '../state/ui.ts';
import { floorsOf, placeText } from '../state/where.ts';
import { tone } from './hud/TopBar.tsx';
import { byNeed } from './parts.tsx';
import { Icon } from './icons.tsx';
import { Portrait } from './portrait.tsx';
import { cx } from './kit.tsx';

export interface Found {
  key: string;
  picture: ReactNode;
  label: string;
  note: string;
  run: () => void;
}
const has = (q: string, ...texts: string[]): boolean => q.split(/\s+/).every((w) => texts.some((t) => t.toLowerCase().includes(w)));

/** People, rooms and floors that fit some words. Choosing one takes you there at once. */
export function useFinder(text: string, max = 8): Found[] {
  const s = useOffice((x) => x.employees), rooms = useOffice((x) => x.rooms), floors = useOffice((x) => x.floors), meetings = useOffice((x) => x.meetings);
  return useMemo(() => {
    const q = text.trim().toLowerCase(), places = { rooms, floors, meetings }, many = Object.keys(floors).length > 1;
    const start = (n: string) => (q && n.toLowerCase().startsWith(q) ? 0 : 1);
    const people = list(s).filter((e) => has(q, e.name, e.title, placeText(e, places))).sort((a, b) => start(a.name) - start(b.name) || byNeed(tone)(a, b))
      .map((e): Found => ({ key: e.id, picture: <Portrait tool={e.provider} look={e.appearance} size={30} />, label: e.name, note: `${placeText(e, places)}: ${e.title}`, run: () => visit(e.id) }));
    const where = list(rooms).filter((r) => has(q, r.name)).sort((a, b) => start(a.name) - start(b.name) || a.name.localeCompare(b.name))
      .map((r): Found => ({ key: r.id, picture: <span className="grid size-[30px] shrink-0 place-items-center rounded-md text-white" style={{ background: r.color }}><Icon name="building" size={18} /></span>, label: r.name, note: many ? (floors[r.floorId]?.name ?? 'Room') : 'Room', run: () => visitRoom(r.id) }));
    const up = many ? floorsOf({ floors }).filter((f) => has(q, f.name)).map((f): Found => ({ key: f.id, picture: <span className="grid size-[30px] shrink-0 place-items-center rounded-md bg-pen text-on-pen"><Icon name="floors" size={18} /></span>, label: f.name, note: 'Floor', run: () => ride(f.id) })) : [];
    // A few of each kind, so that a short word does not hide the rooms behind sixty people.
    const share = Math.max(2, Math.floor(max / 3)), first = [...people.slice(0, max - Math.min(share, where.length)), ...where.slice(0, share), ...up.slice(0, 2)];
    return first.slice(0, max);
  }, [s, rooms, floors, meetings, text, max]);
}

export function FoundList({ items, onPick, className }: { items: Found[]; onPick?: () => void; className?: string }) {
  return (
    <ul className={cx('grid grid-cols-1', className)}>
      {items.map((f) => (
        <li key={f.key} className="min-w-0">
          <button type="button" onClick={() => (onPick?.(), f.run())} className="group flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-left hover:bg-pen-soft">
            {f.picture}
            <span className="min-w-0 flex-1"><b className="block truncate font-head text-[15px] font-medium leading-5">{f.label}</b><span className="block truncate text-[13.5px] leading-4.5 text-ink2">{f.note}</span></span>
            <span className="flex shrink-0 items-center gap-1 text-[13.5px] text-ink3 group-hover:text-pen"><Icon name="walk" size={16} />Go there</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

/** Leads from any search to the page with every session on this computer. */
export const openSessions = (find = ''): void => {
  useUi.setState({ findSession: find });
  go('desk', 'sessions');
};
