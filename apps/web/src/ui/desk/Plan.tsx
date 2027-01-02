import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { CLOTH_COLORS, DOOR_WIDTH, ROOM_KINDS, checkPlan, clip, counterAt, crestFor, deskCapacity, deskSlots, doorOf, footprint, isOpen, roomHasDesks, suggestSpot, type FloorFinish, type Room, type RoomKind, type Side } from '@agentverse/shared';
import { useGame } from '../../game/engine/state.ts';
import { visitRoom } from '../../state/stage.ts';
import { floorsOf } from '../../state/where.ts';
import { api } from '../../net/api.ts';
import { list, useCanManage, useOffice } from '../../state/office.ts';
import { ask, attempt, useUi } from '../../state/ui.ts';
import { CrestArt } from '../crest.tsx';
import { Swatches } from '../forms.tsx';
import { Button, Field, IconButton, Slider, cx } from '../kit.tsx';
import { Note, Pick, useNamed } from '../parts.tsx';

/** The badge of the AI that somebody runs on. It stands upright, whichever way the desk is turned. */
const Badge = ({ tool, y, size, turned, label }: { tool: string; y: number; size: number; turned: number; label: string }) => (
  <g transform={`translate(0 ${y}) rotate(${turned}) translate(${-size / 2} ${-size / 2}) scale(${size / 24})`}>
    <title>{label}</title>
    <CrestArt tool={tool} />
  </g>
);

const SNAP = 0.5;
const snap = (v: number): number => Math.round(v / SNAP) * SNAP;
type Edge = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';

/** Every floor has a plan of its own. You draw here, and the 3D office is built from it. */
export default function PlanPage() {
  const floors = useOffice((s) => s.floors), may = useCanManage(), order = floorsOf({ floors }), seen = useGame((s) => s.floorId);
  const [chosen, setChosen] = useState<string | null>(seen), [dirty, setDirty] = useState(false);
  const floor = (chosen && floors[chosen]) || order[0];
  const add = () => void attempt(() => api.addFloor(''), (f) => `${f.name} is ready`).then((f) => f && setChosen(f.id));
  const leave = (go: () => void) => (dirty ? ask({ title: 'Leave without saving?', body: 'The changes to this floor are not saved yet.', action: 'Leave', danger: true, run: go }) : go());
  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Floors">
        {order.map((f) => <button key={f.id} type="button" aria-pressed={f.id === floor?.id} onClick={() => leave(() => setChosen(f.id))} className={cx('min-h-9 rounded-md border px-3 font-head text-[15px] font-medium', f.id === floor?.id ? 'border-pen bg-pen text-on-pen' : 'border-rule bg-sheet text-ink2 hover:text-ink')}>{f.name}</button>)}
        {may && <Button small look="quiet" icon="plus" onClick={() => leave(add)}>Add a floor</Button>}
        {may && floor && <FloorName key={floor.id} id={floor.id} name={floor.name} empty={floor.level > 0} gone={() => setChosen(null)} />}
      </div>
      {floor && <OneFloor key={floor.id} floorId={floor.id} onDirty={setDirty} />}
    </div>
  );
}

function FloorName({ id, name, empty, gone }: { id: string; name: string; empty: boolean; gone: () => void }) {
  const [v, setV] = useState<string | null>(null), rooms = useOffice((s) => list(s.rooms).filter((r) => r.floorId === id).length);
  if (v === null) return (
    <span className="ml-auto flex gap-1">
      <IconButton icon="pen" label={`Rename ${name}`} onClick={() => setV(name)} />
      {empty && <IconButton icon="trash" label={`Remove ${name}`} onClick={() => ask({ title: `Remove ${name}?`, body: rooms ? 'There are still rooms on it. Move them to another floor or remove them first.' : 'It is empty. The floors above move down.', action: 'Remove floor', danger: true, run: () => attempt(() => api.removeFloor(id), `${name} is gone`).then((r) => { if (r !== undefined) gone(); }) })} />}
    </span>
  );
  return (
    <form className="ml-auto flex gap-1.5" onSubmit={(e) => {
      e.preventDefault();
      void attempt(() => api.editFloor(id, v.trim()), 'Renamed').then((r) => r && setV(null));
    }}><input className="field w-44! py-1!" autoFocus aria-label="Name of the floor" maxLength={60} required value={v} onChange={(e) => setV(e.target.value)} /><Button small look="primary" type="submit">Save</Button><Button small look="quiet" onClick={() => setV(null)}>Cancel</Button></form>
  );
}

function OneFloor({ floorId, onDirty }: { floorId: string; onDirty: (v: boolean) => void }) {
  const saved = useOffice((s) => s.rooms), may = useCanManage();
  const base = useMemo(() => list(saved).filter((r) => r.floorId === floorId), [saved, floorId]);
  const [rooms, setRooms] = useState<Room[]>(base), [past, setPast] = useState<Room[][]>([]), [pick, setPick] = useState<string | null>(null);
  const dirty = past.length > 0;
  useEffect(() => {
    onDirty(dirty);
    return () => onDirty(false);
  }, [dirty]);
  // Changes by others arrive as long as nothing is being edited here.
  useEffect(() => {
    if (!dirty) setRooms(base);
  }, [base, dirty]);
  const problems = useMemo(() => checkPlan(rooms), [rooms]);
  const room = rooms.find((r) => r.id === pick);
  const change = (next: Room[]) => {
    setPast((p) => [...p.slice(-60), rooms]);
    setRooms(next.map((r) => ({ ...r, desks: Math.min(r.desks, deskCapacity(r)) })));
  };
  const edit = (id: string, p: Partial<Room>) => change(rooms.map((r) => (r.id === id ? { ...r, ...p } : r)));
  const add = (kind: RoomKind) => {
    const k = ROOM_KINDS[kind], n = rooms.filter((r) => r.kind === kind).length;
    const draft: Room = { id: `new-${Date.now()}`, name: n ? `${k.label} ${n + 1}` : k.label, kind, floorId, departmentId: null, projectId: null, ...suggestSpot(rooms, k.w, k.d), w: k.w, d: k.d, doorAt: 0.5, color: k.color, floor: k.floor, desks: k.desks };
    change([...rooms, draft]);
    setPick(draft.id);
  };
  const errors = problems.filter((p) => p.level === 'error');
  const save = () => attempt(() => api.savePlan(floorId, rooms), 'The floor was rebuilt').then((r) => {
    if (!r) return;
    setPast([]);
    setPick((id) => (id && r.some((x) => x.id === id) ? id : null));
  });
  const undo = () => {
    setRooms(past[past.length - 1]!);
    setPast(past.slice(0, -1));
  };
  const keys = (e: KeyboardEvent) => {
    if (!room || !may || (e.target as HTMLElement).closest('input, select, textarea')) return;
    const d = { ArrowLeft: [-SNAP, 0], ArrowRight: [SNAP, 0], ArrowUp: [0, -SNAP], ArrowDown: [0, SNAP] }[e.key];
    if (d) {
      e.preventDefault();
      edit(room.id, e.shiftKey ? { w: Math.max(3, room.w + d[0]!), d: Math.max(3, room.d + d[1]!) } : { x: room.x + d[0]!, z: room.z + d[1]! });
    }
  };

  return (
    <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_20rem]" onKeyDown={keys}>
      <div className="grid gap-3">
        {may && (
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="mr-1 font-head text-[15px] font-medium">Add</span>
            <Button small icon="folder" title="A room for one of your folders, with the sessions in it" onClick={() => useUi.setState({ dialog: { kind: 'room', floorId } })}>Room for a folder</Button>
            {(Object.keys(ROOM_KINDS) as RoomKind[]).filter((k) => k !== 'lobby' && k !== 'project').map((k) => <Button key={k} small onClick={() => add(k)} title={ROOM_KINDS[k].hint}>{ROOM_KINDS[k].label}</Button>)}
          </div>
        )}
        <Drawing rooms={rooms} pick={pick} bad={new Set(errors.map((p) => p.roomId))} may={may} onPick={setPick} onChange={(id, p) => edit(id, p)} />
        <p className="text-[14px] text-ink2">Drag a room to move it, or its edges to change its size. With a room selected, the arrow keys move it, and Shift with the arrow keys resizes it. Everything snaps to half metres.</p>
        {problems.length > 0 && <div className="grid gap-1.5">{problems.map((p, i) => <Note key={i} tone={p.level === 'error' ? 'trouble' : 'needs-you'}><button type="button" className="text-left underline" onClick={() => setPick(p.roomId ?? null)}>{p.text}</button></Note>)}</div>}
      </div>
      <aside className="grid gap-4 rounded-lg border border-rule bg-sheet p-4 xl:sticky xl:top-0">
        {dirty && (
          <div className="-m-4 mb-0 grid gap-2 rounded-t-lg border-b border-rule bg-hilite-soft p-4">
            <p className="font-head font-medium">{errors.length ? 'Fix the problems before you save' : 'The plan has changes'}</p>
            <div className="flex flex-wrap gap-2"><Button small look="primary" disabled={errors.length > 0} onClick={save}>Save the plan</Button><Button small icon="redo" className="[&_svg]:-scale-x-100" onClick={undo}>Undo</Button><Button small look="quiet" onClick={() => (setPast([]), setRooms(base))}>Discard</Button></div>
          </div>
        )}
        {room ? <RoomForm key={room.id} r={room} may={may} edit={(p) => edit(room.id, p)} remove={() => { change(rooms.filter((r) => r.id !== room.id)); setPick(null); }} dirty={dirty} /> : <Summary rooms={rooms} />}
      </aside>
    </div>
  );
}

function Summary({ rooms }: { rooms: Room[] }) {
  const all = useOffice((s) => s.employees), here = new Set(rooms.map((r) => r.id)), people = list(all).filter((e) => e.role !== 'lead' && e.roomId && here.has(e.roomId)).length;
  const desks = rooms.reduce((n, r) => n + deskSlots(r).length, 0), f = rooms.length ? footprint(rooms) : null;
  return (
    <div className="grid gap-2">
      <h2 className="text-[18px]">{rooms.length} rooms, {desks} desks</h2>
      <p className="text-ink2">{people} of {desks} desks are taken. {f ? `This floor is ${Math.round(f.w)} by ${Math.round(f.d)} metres.` : ''}</p>
      <p className="text-ink2">Pick a room in the plan to change it.</p>
      <Departments />
    </div>
  );
}

function Departments() {
  const all = useOffice((s) => s.departments), may = useCanManage();
  const [name, setName] = useState('');
  const items = list(all).sort((a, b) => a.name.localeCompare(b.name));
  return (
    <div className="mt-3 grid gap-2 border-t border-rule pt-4">
      <h2 className="text-[18px]">Departments</h2>
      <ul className="grid gap-1.5">
        {items.map((d) => (
          <li key={d.id} className="flex items-center gap-2">
            <input type="color" aria-label={`Colour of ${d.name}`} disabled={!may} className="size-7 shrink-0 cursor-pointer rounded border border-rule bg-transparent" defaultValue={d.color} onBlur={(e) => e.target.value !== d.color && void attempt(() => api.editDepartment(d.id, { color: e.target.value }))} />
            <input aria-label="Name of the department" className="field py-1!" disabled={!may} defaultValue={d.name} maxLength={60} onBlur={(e) => { const v = e.target.value.trim(); if (v && v !== d.name) void attempt(() => api.editDepartment(d.id, { name: v }), 'Renamed'); else e.target.value = d.name; }} onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()} />
            {may && <IconButton icon="trash" label={`Remove ${d.name}`} onClick={() => ask({ title: `Remove ${d.name}?`, body: 'Its employees and rooms stay, without a department.', action: 'Remove department', danger: true, run: () => attempt(() => api.removeDepartment(d.id), 'Removed').then(() => undefined) })} />}
          </li>
        ))}
      </ul>
      {may && (
        <form className="flex gap-2" onSubmit={(e) => {
          e.preventDefault();
          void attempt(() => api.addDepartment({ name: name.trim(), color: CLOTH_COLORS[items.length % CLOTH_COLORS.length]! })).then((r) => r && setName(''));
        }}><input className="field py-1!" aria-label="New department" placeholder="New department" maxLength={60} value={name} onChange={(e) => setName(e.target.value)} /><Button small type="submit" disabled={!name.trim()}>Add</Button></form>
      )}
    </div>
  );
}

function RoomForm({ r, may, edit, remove, dirty }: { r: Room; may: boolean; edit: (p: Partial<Room>) => void; remove: () => void; dirty: boolean }) {
  const departments = useNamed('departments'), projects = useNamed('projects'), people = useOffice((s) => s.employees);
  const here = list(people).filter((e) => e.roomId === r.id), cap = deskCapacity(r), real = !r.id.startsWith('new-'), open = isOpen(r), floors = useOffice((s) => s.floors);
  return (
    <fieldset disabled={!may} className="grid gap-3.5">
      <Field label="Name">{(id) => <input id={id} className="field" maxLength={60} value={r.name} onChange={(e) => edit({ name: e.target.value })} />}</Field>
      {open ? <p className="text-[14.5px] text-ink2">{ROOM_KINDS.lobby.hint}. It is a part of the hall and has no walls.</p> : <Field label="Kind" hint={ROOM_KINDS[r.kind].hint}>{(id) => <select id={id} className="field" value={r.kind} onChange={(e) => { const kind = e.target.value as RoomKind; edit({ kind, floor: ROOM_KINDS[kind].floor, desks: roomHasDesks(kind) ? Math.max(r.desks, ROOM_KINDS[kind].desks) : 0 }); }}>{(Object.keys(ROOM_KINDS) as RoomKind[]).filter((k) => k !== 'lobby').map((k) => <option key={k} value={k}>{ROOM_KINDS[k].label}</option>)}</select>}</Field>}
      {real && !open && Object.keys(floors).length > 1 && <Field label="On which floor" hint={dirty ? 'Save the plan first.' : 'It moves at once, to a free place there.'}>{(id) => <select id={id} className="field" disabled={dirty} value={r.floorId} onChange={(e) => void attempt(() => api.editRoom(r.id, { floorId: e.target.value }), `${r.name} moved to ${floors[e.target.value]?.name}`)}>{floorsOf({ floors }).map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}</select>}</Field>}
      {roomHasDesks(r.kind) && <Slider label="Desks" min={0} max={Math.max(1, cap)} step={1} value={r.desks} onChange={(desks) => edit({ desks })} show={(v) => `${v} of ${cap}`} />}
      <div className="grid grid-cols-2 gap-3">
        <Field label="Width">{(id) => <input id={id} type="number" className="field" min={3} max={40} step={0.5} value={r.w} onChange={(e) => +e.target.value && edit({ w: +e.target.value })} />}</Field>
        <Field label="Depth">{(id) => <input id={id} type="number" className="field" min={3} max={40} step={0.5} value={r.d} onChange={(e) => +e.target.value && edit({ d: +e.target.value })} />}</Field>
        <Field label={open ? 'Opens to' : 'Door'}>{(id) => <select id={id} className="field" value={r.doorSide} onChange={(e) => edit({ doorSide: e.target.value as Side })}>{([['n', 'Top'], ['s', 'Bottom'], ['w', 'Left'], ['e', 'Right']] as const).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>}</Field>
        <Field label="Floor">{(id) => <select id={id} className="field" value={r.floor} onChange={(e) => edit({ floor: e.target.value as FloorFinish })}>{([['oak', 'Oak'], ['walnut', 'Walnut'], ['carpet', 'Carpet'], ['tile', 'Tiles'], ['concrete', 'Terrazzo']] as const).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>}</Field>
      </div>
      {!open && <Slider label="Door position" min={0} max={1} step={0.05} value={r.doorAt} onChange={(doorAt) => edit({ doorAt })} />}
      {!open && (
        <>
          <Swatches label="Wall colour" colors={CLOTH_COLORS} value={r.color} onChange={(color) => edit({ color })} />
          <Field label="Folder or project" hint="Whoever works in it gets a desk here.">{(id) => <Pick id={id} value={r.projectId} onChange={(projectId) => edit({ projectId })} items={projects} none="None" />}</Field>
          <Field label="Department">{(id) => <Pick id={id} value={r.departmentId} onChange={(departmentId) => edit({ departmentId })} items={departments} none="None" />}</Field>
        </>
      )}
      {here.length > 0 && <p className="text-[14.5px] text-ink2">Sits here: {here.map((e) => e.name).join(', ')}</p>}
      <div className="flex flex-wrap gap-2">
        {real && <Button small icon="walk" onClick={() => visitRoom(r.id)}>Go there</Button>}
        {may && !open && <Button small look="danger" icon="trash" onClick={remove}>Remove room</Button>}
      </div>
      {here.length > 0 && !open && <p className="text-[14px] text-ink2">If you remove it, the people inside get another free desk.</p>}
    </fieldset>
  );
}

/* ---------- the drawing ---------- */

const FILL: Record<FloorFinish, string> = { oak: '#ecd9bd', walnut: '#c9a98c', carpet: '#dfe6ee', tile: '#eef1f4', concrete: '#e4e7ea' };

function Drawing({ rooms, pick, bad, may, onPick, onChange }: { rooms: Room[]; pick: string | null; bad: Set<string | null | undefined>; may: boolean; onPick: (id: string | null) => void; onChange: (id: string, p: Partial<Room>) => void }) {
  const svg = useRef<SVGSVGElement>(null), people = useOffice((s) => s.employees);
  const [drag, setDrag] = useState<{ id: string; edge: Edge | null; sx: number; sz: number; from: Room; now: Room } | null>(null);
  const view = useMemo(() => {
    const f = rooms.length ? footprint(rooms) : { x: 0, z: 0, w: 20, d: 14 };
    return { x: f.x - 3, z: f.z - 3, w: f.w + 6, d: f.d + 6, f };
  }, [drag ? null : rooms]);
  const at = (e: PointerEvent): { x: number; z: number } => {
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(svg.current!.getScreenCTM()!.inverse());
    return { x: p.x, z: p.y };
  };
  const start = (r: Room, edge: Edge | null) => (e: PointerEvent) => {
    e.stopPropagation();
    onPick(r.id);
    if (!may) return;
    (e.target as Element).setPointerCapture(e.pointerId);
    const p = at(e);
    setDrag({ id: r.id, edge, sx: p.x, sz: p.z, from: r, now: r });
  };
  const move = (e: PointerEvent) => {
    if (!drag) return;
    const p = at(e), dx = snap(p.x - drag.sx), dz = snap(p.z - drag.sz), f = drag.from, n = { ...f };
    if (!drag.edge) {
      n.x = f.x + dx;
      n.z = f.z + dz;
    } else {
      if (drag.edge.includes('e')) n.w = Math.max(3, f.w + dx);
      if (drag.edge.includes('s')) n.d = Math.max(3, f.d + dz);
      if (drag.edge.includes('w')) {
        n.w = Math.max(3, f.w - dx);
        n.x = f.x + f.w - n.w;
      }
      if (drag.edge.includes('n')) {
        n.d = Math.max(3, f.d - dz);
        n.z = f.z + f.d - n.d;
      }
    }
    setDrag({ ...drag, now: n });
  };
  const end = () => {
    if (drag && JSON.stringify(drag.now) !== JSON.stringify(drag.from)) onChange(drag.id, { x: drag.now.x, z: drag.now.z, w: drag.now.w, d: drag.now.d });
    setDrag(null);
  };
  const shown = rooms.map((r) => (drag?.id === r.id ? drag.now : r)).sort((a, b) => +(a.id === pick) - +(b.id === pick));
  return (
    <svg ref={svg} viewBox={`${view.x} ${view.z} ${view.w} ${view.d}`} className="max-h-[68vh] w-full touch-none select-none rounded-lg border border-rule bg-sheet" onPointerDown={() => onPick(null)} onPointerMove={move} onPointerUp={end} onPointerCancel={() => setDrag(null)} role="group" aria-label="Floor plan">
      <defs><pattern id="grid" width="1" height="1" patternUnits="userSpaceOnUse"><path d="M1 0H0V1" fill="none" stroke="var(--c-rule)" strokeWidth=".03" /></pattern></defs>
      <rect x={view.x} y={view.z} width={view.w} height={view.d} fill="url(#grid)" />
      {rooms.length > 0 && <rect x={view.f.x} y={view.f.z} width={view.f.w} height={view.f.d} fill="#e9edf2" stroke="#2a3346" strokeWidth=".16" />}
      {shown.map((r) => {
        const on = r.id === pick, door = doorOf(r), size = Math.min(0.95, (r.w - 0.6) / (r.name.length * 0.52));
        // The name stands at the door, because the desks are at the far wall.
        const strip = r.doorSide === 's' ? r.z + r.d - 1.47 : r.z + 0.12;
        return (
          <g key={r.id} tabIndex={0} role="button" aria-label={`${r.name}, ${ROOM_KINDS[r.kind].label}`} aria-pressed={on} onFocus={() => onPick(r.id)} onPointerDown={start(r, null)} className={cx('outline-none', may && 'cursor-move')}>
            <rect x={r.x} y={r.z} width={r.w} height={r.d} fill={FILL[r.floor]} stroke={bad.has(r.id) ? '#c23a34' : on ? '#2b59c3' : '#2a3346'} strokeWidth={on || bad.has(r.id) ? 0.3 : 0.16} strokeDasharray={isOpen(r) && !on ? '.6 .5' : undefined} />
            <rect x={r.x + 0.12} y={strip} width={r.w - 0.24} height={1.35} fill={r.color} opacity=".92" />
            <text x={r.x + 0.4} y={strip + 0.96} fontSize={size} fontWeight="600" fill="#fff" style={{ fontFamily: 'var(--font-head)' }}>{r.name}</text>
            {deskSlots(r).map((d, i) => {
              const e = list(people).find((p) => p.roomId === r.id && p.desk === i), turned = (d.yaw * 180) / Math.PI;
              return (
                <g key={i} transform={`translate(${d.x} ${d.z}) rotate(${-turned})`}>
                  <rect x={-0.98} y={-0.45} width={1.96} height={0.9} rx={0.1} fill={e ? '#e0bd93' : '#f7f8fa'} stroke="#2a3346" strokeWidth=".05" />
                  {e ? <Badge tool={e.provider} y={-0.88} size={0.9} turned={turned} label={`${e.name}, ${e.title}`} /> : <circle cx={0} cy={-0.85} r={0.32} fill="#c3cbd8" />}
                  {/* The name lies on the desk, never upside down. */}
                  {e && <text transform={`rotate(${Math.abs(turned) > 100 ? 180 : 0})`} y=".03" textAnchor="middle" dominantBaseline="middle" fontSize=".62" fill="#1d2740" {...(e.name.length > 6 ? { textLength: 1.78, lengthAdjust: 'spacingAndGlyphs' } : {})}>{clip(e.name, 11)}</text>}
                </g>
              );
            })}
            {r.kind === 'lobby' && list(people).filter((p) => p.role === 'lead' && p.roomId === r.id && p.desk !== null).map((e) => {
              const c = counterAt(r, e.desk!), across = r.doorSide === 'w' || r.doorSide === 'e';
              return c && (
                <g key={e.id} transform={`translate(${c.x} ${c.z}) rotate(${across ? 90 : 0})`}>
                  <rect x={-0.45} y={-0.98} width={0.9} height={1.96} rx={0.1} fill={crestFor(e.provider).color} stroke="#2a3346" strokeWidth=".05" />
                  <Badge tool={e.provider} y={0} size={1.5} turned={across ? -90 : 0} label={`${e.name}, ${e.title}`} />
                </g>
              );
            })}
            {!isOpen(r) && <><path d={door.nz !== 0 ? `M${door.x - DOOR_WIDTH / 2} ${door.z}h${DOOR_WIDTH}` : `M${door.x} ${door.z - DOOR_WIDTH / 2}v${DOOR_WIDTH}`} stroke="#ffffff" strokeWidth=".34" />
            <path d={door.nz !== 0 ? `M${door.x - DOOR_WIDTH / 2} ${door.z}h${DOOR_WIDTH}` : `M${door.x} ${door.z - DOOR_WIDTH / 2}v${DOOR_WIDTH}`} stroke="#187a50" strokeWidth=".12" /></>}
            {on && <text x={r.x + r.w / 2} y={r.z + r.d + 0.95} textAnchor="middle" fontSize=".7" fill="var(--c-ink2)">{r.w} by {r.d} m</text>}
            {on && may && ([['n', 0.5, 0], ['s', 0.5, 1], ['w', 0, 0.5], ['e', 1, 0.5], ['nw', 0, 0], ['ne', 1, 0], ['sw', 0, 1], ['se', 1, 1]] as [Edge, number, number][]).map(([k, u, v]) => <rect key={k} x={r.x + r.w * u - 0.32} y={r.z + r.d * v - 0.32} width=".64" height=".64" rx=".12" fill="#fff" stroke="#2b59c3" strokeWidth=".1" style={{ cursor: `${k}-resize` }} onPointerDown={start(r, k)} />)}
          </g>
        );
      })}
    </svg>
  );
}
