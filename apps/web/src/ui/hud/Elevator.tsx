import { useMemo, useState } from 'react';
import type { Floor } from '@agentverse/shared';
import { useGame } from '../../game/engine/state.ts';
import { api } from '../../net/api.ts';
import { list, useCanManage, useOffice } from '../../state/office.ts';
import { ride } from '../../state/stage.ts';
import { ask, attempt, useUi } from '../../state/ui.ts';
import { floorIdOf, floorsOf } from '../../state/where.ts';
import { Modal } from '../dialogs/Modal.tsx';
import { Button, IconButton, cx } from '../kit.tsx';
import { tone } from './TopBar.tsx';

/** The panel next to the elevator doors: every floor with what is on it. */
export function Elevator() {
  return useUi((s) => s.elevator) ? <Panel /> : null;
}

function Panel() {
  const floors = useOffice((s) => s.floors), rooms = useOffice((s) => s.rooms), all = useOffice((s) => s.employees), meetings = useOffice((s) => s.meetings), may = useCanManage();
  const chosen = useGame((s) => s.floorId), order = floorsOf({ floors }), here = chosen && floors[chosen] ? chosen : order[0]?.id;
  const [name, setName] = useState<string | null>(null);
  const close = () => useUi.setState({ elevator: false });
  const on = useMemo(() => {
    const n = new Map<string, { people: number; waiting: number }>();
    for (const e of list(all)) {
      const f = floorIdOf(e, { rooms, floors, meetings });
      if (!f) continue;
      const x = n.get(f) ?? { people: 0, waiting: 0 };
      x.people++;
      if (tone(e) === 'needs-you') x.waiting++;
      n.set(f, x);
    }
    return n;
  }, [all, rooms, floors, meetings]);
  return (
    <Modal title="Elevator" onClose={close}>
      <ol className="grid min-h-0 flex-1 content-start gap-2 overflow-y-auto px-5 py-4" aria-label="Floors">
        {[...order].reverse().map((f) => <Row key={f.id} f={f} here={f.id === here} n={on.get(f.id) ?? { people: 0, waiting: 0 }} rooms={list(rooms).filter((r) => r.floorId === f.id).map((r) => r.name)} may={may} last={order.length === 1} go={() => (close(), ride(f.id))} />)}
      </ol>
      <footer className="flex flex-wrap items-center gap-2 border-t border-rule bg-well px-5 py-3">
        {may && (name === null ? <Button small icon="plus" onClick={() => setName('')}>Add a floor</Button> : (
          <form className="flex flex-1 gap-2" onSubmit={(e) => {
            e.preventDefault();
            void attempt(() => api.addFloor(name.trim()), (f) => `${f.name} is ready`).then((f) => f && setName(null));
          }}>
            <input className="field py-1!" autoFocus aria-label="Name of the new floor" placeholder={`Floor ${order.length}`} maxLength={60} value={name} onChange={(e) => setName(e.target.value)} />
            <Button small look="primary" type="submit">Add</Button>
            <Button small look="quiet" onClick={() => setName(null)}>Cancel</Button>
          </form>
        ))}
        {name === null && <Button small look="quiet" icon="menu" className="ml-auto" onClick={() => useUi.setState({ elevator: false, menu: true })}>Main menu</Button>}
      </footer>
    </Modal>
  );
}

function Row({ f, here, n, rooms, may, last, go }: { f: Floor; here: boolean; n: { people: number; waiting: number }; rooms: string[]; may: boolean; last: boolean; go: () => void }) {
  const [name, setName] = useState<string | null>(null);
  const save = () => {
    const v = name?.trim();
    setName(null);
    if (v && v !== f.name) void attempt(() => api.editFloor(f.id, v), 'Renamed');
  };
  return (
    <li className={cx('flex items-center gap-2 rounded-lg border p-1.5', here ? 'border-pen bg-pen-soft' : 'border-rule')}>
      <button type="button" data-first={here ? undefined : ''} disabled={here} onClick={go} className="flex min-w-0 flex-1 items-center gap-3 rounded-md p-1 text-left enabled:hover:bg-well disabled:cursor-default!">
        <span className={cx('grid size-12 shrink-0 place-items-center rounded-full border-2 font-head text-[21px] font-semibold tabular-nums', here ? 'border-pen bg-pen text-on-pen' : 'border-ink3 bg-sheet')}>{f.level === 0 ? 'G' : f.level}</span>
        {name === null && (
          <span className="min-w-0">
            <span className="flex flex-wrap items-baseline gap-x-2"><b className="font-head text-[17px] font-semibold">{f.name}</b>{here && <span className="text-[14px] text-ink2">You are here</span>}{n.waiting > 0 && <span className="rounded bg-hilite px-1.5 text-[13.5px] text-[#1d2740]">{n.waiting === 1 ? 'Somebody needs you' : `${n.waiting} people need you`}</span>}</span>
            <span className="line-clamp-2 text-[14.5px] text-ink2">{rooms.length ? rooms.join(', ') : 'Empty so far'}</span>
          </span>
        )}
      </button>
      {name !== null && <input className="field py-1!" autoFocus aria-label={`New name for ${f.name}`} maxLength={60} value={name} onChange={(e) => setName(e.target.value)} onBlur={save} onKeyDown={(e) => (e.key === 'Enter' ? e.currentTarget.blur() : e.key === 'Escape' && (e.stopPropagation(), e.preventDefault(), setName(null)))} />}
      {may && name === null && <IconButton icon="pen" label={`Rename ${f.name}`} onClick={() => setName(f.name)} />}
      {may && name === null && !last && f.level > 0 && !rooms.length && <IconButton icon="trash" label={`Remove ${f.name}`} onClick={() => ask({ title: `Remove ${f.name}?`, body: 'It is empty. The floors above move down.', action: 'Remove floor', danger: true, run: () => attempt(() => api.removeFloor(f.id), `${f.name} is gone`).then(() => undefined) })} />}
    </li>
  );
}
