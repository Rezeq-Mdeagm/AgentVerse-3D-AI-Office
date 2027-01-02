import { memo, useEffect, useMemo, useState } from 'react';
import type { Employee, Room } from '@agentverse/shared';
import { setOpenMic, useVoice } from '../../audio/voice.ts';
import { leaveScreens, lookAtScreens, toggleOverview } from '../../game/engine/interact.ts';
import { ride, visit, visitRoom } from '../../state/stage.ts';
import { floorIdOf, floorsOf, roomOf } from '../../state/where.ts';
import { input } from '../../game/engine/input.ts';
import { prank } from '../../game/engine/fun.ts';
import { game, later, useGame } from '../../game/engine/state.ts';
import { BADGES } from '../../state/badges.ts';
import { list, useCanManage, useOffice } from '../../state/office.ts';
import { INTRO, keyName, setPref, usePrefs } from '../../state/prefs.ts';
import { connectAi, useUi } from '../../state/ui.ts';
import { AiFaces, useReady } from '../ais.tsx';
import { FoundList, openSessions, useFinder } from '../finder.tsx';
import { Icon } from '../icons.tsx';
import { useDropFor } from '../attach.tsx';
import { Button, IconButton, Key, Meter, StatusIcon, cx } from '../kit.tsx';
import { PersonLine, byNeed, lineOf, useNarrow } from '../parts.tsx';
import { Portrait } from '../portrait.tsx';
import { HoldToTalk } from '../windows/Talk.tsx';
import { countText, tone, useCounts } from './TopBar.tsx';
import { PhotoBar } from './PhotoBar.tsx';
import { Touch } from './Touch.tsx';
import { GESTURE_NAME, Wheel } from './Wheel.tsx';

/** Everything that lies over the 3D office. */
export default function Hud() {
  const wheel = useUi((s) => s.wheel), photo = useGame((s) => s.mode === 'photo');
  const coarse = useMemo(() => matchMedia('(pointer: coarse)').matches, []);
  if (photo) return <div className="pointer-events-none fixed inset-0 z-20">{coarse && <Touch />}<PhotoBar /></div>;
  return (
    <div className="pointer-events-none fixed inset-0 z-20">
      {coarse && <Touch />}
      <Arrival />
      <Board />
      <Floors />
      <Aim />
      <Prompt />
      <Ears />
      <FirstSteps />
      <Intro />
      {wheel && <Wheel id={wheel} />}
    </div>
  );
}

/* ---------- the in and out board ---------- */

interface Group {
  id: string;
  room: Room | null;
  people: Employee[];
  /** Somebody in here is not just resting. */
  awake: boolean;
}

/** Who is where and what they are doing, like the board next to an office door. A click takes you there. */
function Board() {
  const all = useOffice((s) => s.employees), rooms = useOffice((s) => s.rooms), floors = useOffice((s) => s.floors), meetings = useOffice((s) => s.meetings), company = useOffice((s) => s.settings.companyName);
  const narrow = useNarrow(900), may = useCanManage();
  const [find, setFind] = useState(''), [folded, setFolded] = useState<Record<string, boolean>>({});
  // The list stays the way you left it. On a phone, and while you read somebody's screens, it makes room and opens only for a look.
  const small = useGame((s) => s.mode === 'focus') || narrow, [peek, setPeek] = useState(false), kept = usePrefs((s) => s.roster);
  useEffect(() => setPeek(false), [small]);
  const open = small ? peek : kept;
  const n = useCounts(), found = useFinder(find, 12);
  const groups = useMemo(() => {
    const by = new Map<string, Group>();
    for (const e of list(all).sort(byNeed(tone))) {
      const r = roomOf(e, { rooms, floors, meetings }) ?? null, id = r?.id ?? 'none', g = by.get(id) ?? { id, room: r, people: [], awake: false };
      g.people.push(e);
      g.awake ||= e.status !== 'offline';
      by.set(id, g);
    }
    // The front desk first, then whoever needs you, then the busy rooms.
    const rank = (g: Group) => (g.room?.kind === 'lobby' ? -1 : ['needs-you', 'trouble', 'busy', 'done', 'quiet'].indexOf(tone(g.people[0]!)) + (g.awake ? 0 : 1));
    return [...by.values()].sort((a, b) => rank(a) - rank(b) || (a.room?.name ?? '~').localeCompare(b.room?.name ?? '~'));
  }, [all, rooms, floors, meetings]);
  const many = Object.keys(floors).length > 1;
  return (
    <section aria-label="Employees" className={cx('pointer-events-auto absolute left-3 top-3 flex max-h-[min(74vh,46rem)] max-sm:top-17 max-sm:max-h-[44vh] flex-col overflow-hidden rounded-lg bg-sheet shadow-win', open ? 'w-[276px]' : '')}>
      <button type="button" aria-expanded={open} onClick={() => (small ? setPeek(!open) : setPref('roster', !open))} className="flex items-center gap-3 px-3 py-2 text-left hover:bg-well">
        <span className="min-w-0 flex-1"><b className="block truncate font-head text-[17px] font-semibold leading-5.5">{company}</b><span className={cx('block text-[13.5px] leading-4.5', n['needs-you'] ? 'font-medium' : 'text-ink2')}>{countText(n)}</span></span>
        <Icon name="chevron" className={cx('shrink-0 text-ink2 transition-transform', open && 'rotate-180')} />
      </button>
      {open && (
        <>
          {n.total > 5 && <input type="search" aria-label="Find a person or a room" placeholder="Find a person or a room" className="field mx-2 mb-1.5 w-auto! py-1!" value={find} onChange={(e) => setFind(e.target.value)} />}
          <div className="min-h-0 overflow-y-auto border-t border-rule px-1 py-1">
            {find.trim() ? (found.length ? <FoundList items={found} onPick={() => setFind('')} /> : <p className="px-2 py-1.5 text-ink2">Nobody and nothing by that name. <button type="button" className="text-pen underline" onClick={() => openSessions(find.trim())}>Look in all sessions</button></p>) : groups.map((g, i) => {
              const shut = folded[g.id] ?? (i > 5 && !g.awake), name = g.room?.name ?? 'No desk yet';
              return (
                <div key={g.id} role="group" aria-label={name}>
                  <div className="flex items-center gap-1 pl-2 pt-1.5">
                    <button type="button" disabled={!g.room} title={g.room ? `Go to ${name}` : undefined} onClick={() => g.room && visitRoom(g.room.id)} className="flex min-w-0 flex-1 items-center gap-1.5 rounded py-0.5 text-left font-head text-[14px] font-medium text-ink2 enabled:hover:text-pen">
                      <span className="size-2.5 shrink-0 rounded-sm" style={{ background: g.room?.color ?? 'var(--c-ink3)' }} />
                      <span className="truncate">{name}</span>
                      {many && g.room && <span className="shrink-0 font-sans text-[12.5px] font-normal text-ink3">{floors[g.room.floorId]?.name}</span>}
                    </button>
                    <button type="button" aria-expanded={!shut} aria-label={shut ? `Show the people in ${name}` : `Hide the people in ${name}`} onClick={() => setFolded((f) => ({ ...f, [g.id]: !shut }))} className="flex items-center gap-0.5 rounded px-1 text-[13px] tabular-nums text-ink3 hover:text-ink">{shut && g.people.length}<Icon name="chevron" size={16} className={cx('transition-transform', !shut && 'rotate-180')} /></button>
                  </div>
                  {!shut && <Counters people={g.people.filter((e) => e.role === 'lead')} />}
                  {!shut && <ul>{g.people.filter((e) => e.role !== 'lead').slice(0, 30).map((e) => <Colleague key={e.id} e={e} />)}</ul>}
                </div>
              );
            })}
          </div>
          {may && (
            <div className="flex gap-0.5 border-t border-rule p-1">
              <Button small look="quiet" icon="plus" className="flex-1 px-1.5!" onClick={() => useUi.setState({ dialog: { kind: 'hire' } })}>Hire</Button>
              <Button small look="quiet" icon="terminal" className="flex-1 px-1.5!" title="Start a new session in a folder" onClick={() => useUi.setState({ dialog: { kind: 'session' } })}>Session</Button>
              <Button small look="quiet" icon="building" className="flex-1 px-1.5!" title="Add a room" onClick={() => useUi.setState({ dialog: { kind: 'room' } })}>Room</Button>
            </div>
          )}
        </>
      )}
    </section>
  );
}

/** The AIs at the front desk, by their faces. What they look like says more than a line of text. */
function Counters({ people }: { people: Employee[] }) {
  if (!people.length) return null;
  return <ul className="grid grid-cols-4! gap-0.5 px-1 pb-1">{[...people].sort((a, b) => (a.desk ?? 99) - (b.desk ?? 99)).map((e) => <Counter key={e.id} e={e} />)}</ul>;
}
const Counter = memo(function Counter({ e }: { e: Employee }) {
  const drop = useDropFor(e.id), now = tone(e), calm = now === 'quiet' || now === 'done';
  return (
    <li {...drop.on} className={cx('rounded-md', drop.over && 'outline-2 -outline-offset-2 outline-dashed outline-pen')}>
      <button type="button" title={`Go to ${e.name}: ${lineOf(e)}`} aria-label={`${e.name}, ${lineOf(e)}`} onClick={() => visit(e.id)} className={cx('grid w-full justify-items-center gap-0.5 rounded-md px-0.5 py-1 hover:bg-well', now === 'needs-you' && 'bg-hilite-soft hover:bg-hilite/45!')}>
        <span className="relative"><Portrait tool={e.provider} look={e.appearance} size={42} />{!calm && <span className="absolute -right-1 -top-1 rounded-full ring-2 ring-sheet"><StatusIcon status={e.status} size={17} lead /></span>}</span>
        <span className="w-full truncate text-center font-head text-[12.5px] font-medium leading-4">{e.name}</span>
      </button>
    </li>
  );
});

const Colleague = memo(function Colleague({ e }: { e: Employee }) {
  const drop = useDropFor(e.id);
  return (
    <li {...drop.on} className={cx('rounded-md', drop.over && 'outline-2 -outline-offset-2 outline-dashed outline-pen')}>
      <PersonLine
        e={e}
        title={`Go to ${e.name}`}
        onClick={() => visit(e.id)}
        className={cx('group', tone(e) === 'needs-you' && 'bg-hilite-soft hover:bg-hilite/45!')}
        right={<Icon name="walk" size={17} className="shrink-0 text-ink3 opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100" />}
      />
    </li>
  );
});

/* ---------- floors ---------- */

/** The buttons of the elevator, always at hand. Only there when the building has more than one floor. */
function Floors() {
  const floors = useOffice((s) => s.floors), all = useOffice((s) => s.employees), rooms = useOffice((s) => s.rooms), meetings = useOffice((s) => s.meetings), chosen = useGame((s) => s.floorId), focus = useGame((s) => s.mode === 'focus');
  const list2 = floorsOf({ floors }), here = chosen && floors[chosen] ? chosen : list2[0]?.id;
  const waiting = useMemo(() => new Set(list(all).filter((e) => tone(e) === 'needs-you').map((e) => floorIdOf(e, { rooms, floors, meetings }))), [all, rooms, floors, meetings]);
  // The phone needs this corner while it is out.
  const phone = useUi((s) => s.phone.open || s.toasts.some((t) => t.noteId));
  if (list2.length < 2 || focus || phone) return null;
  return (
    <nav aria-label="Floors" className="pointer-events-auto absolute bottom-6 right-3 grid max-h-[60vh] gap-1 max-sm:bottom-auto max-sm:top-18 overflow-y-auto rounded-lg bg-sheet p-1 shadow-win">
      {[...list2].reverse().map((f) => (
        <button key={f.id} type="button" title={f.name} aria-label={`${f.name}${waiting.has(f.id) ? ', somebody needs you there' : ''}`} aria-current={f.id === here ? 'true' : undefined} onClick={() => ride(f.id)} className={cx('relative grid size-9 place-items-center rounded-full border-2 font-head text-[16px] font-semibold tabular-nums', f.id === here ? 'border-pen bg-pen text-on-pen' : 'border-rule text-ink2 hover:border-pen hover:text-ink')}>
          {f.level === 0 ? 'G' : f.level}
          {waiting.has(f.id) && <span className="absolute -right-0.5 -top-0.5 size-3 rounded-full border-2 border-sheet bg-hilite" />}
        </button>
      ))}
    </nav>
  );
}

/** Says where you have just come out, after a jump through a list or a ride in the elevator. */
function Arrival() {
  const a = useGame((s) => s.arrival), [gone, setGone] = useState(0);
  useEffect(() => {
    if (!a) return;
    const t = setTimeout(() => setGone(a.at), 2400);
    return () => clearTimeout(t);
  }, [a]);
  if (!a || a.at === gone) return null;
  return (
    <div key={a.at} className="absolute inset-0">
      <div className="arrive-fade absolute inset-0 bg-[#0f1522]" />
      <p role="status" className="arrive-name absolute inset-x-0 top-[17%] grid justify-items-center gap-0.5 text-center text-white">
        <b className="font-head text-[34px] font-semibold leading-10 [text-shadow:0_2px_14px_rgb(15_21_34/0.75)]">{a.title}</b>
        {a.note && <span className="text-[17px] [text-shadow:0_1px_8px_rgb(15_21_34/0.9)]">{a.note}</span>}
      </p>
    </div>
  );
}

/* ---------- what you can do here ---------- */

function Prompt() {
  const { target, mode, sitting, focus, gesture } = useGame(), may = useCanManage();
  const keys = usePrefs((s) => s.keys), busy = useUi((s) => s.menu || s.elevator || s.command.open || !!s.wheel || !!s.dialog);
  const e = useOffice((s) => (target?.kind === 'employee' ? s.employees[target.id] : undefined));
  // A window on the right leaves less room. The keys stay in the middle of what is left, beside the microphone and its hint.
  const room = useUi((s) => Math.min(...s.windows.filter((w) => !w.full && w.y + w.h > innerHeight - 80).map((w) => w.x)));
  if (busy) return null;
  const row: { key: string; label: string; run: () => void }[] = [];
  const up = { key: keyName(keys.interact), label: 'Stand up', run: () => input.press('interact') };
  if (mode === 'focus' && focus?.endsWith(':ceo')) {
    if (may) row.push({ key: keyName(keys.command), label: 'Give a command', run: () => useUi.setState({ command: { open: true, text: '' } }) }, { key: '', label: 'New task', run: () => useUi.setState({ dialog: { kind: 'task' } }) });
    row.push(up);
  } else if (mode === 'focus') row.push({ key: keyName(keys.screens), label: 'Step back', run: leaveScreens });
  else if (mode === 'overview') row.push({ key: keyName(keys.overview), label: 'Back to walking', run: toggleOverview });
  else if (sitting) row.push(up, ...(sitting.endsWith(':ceo') ? [{ key: keyName(keys.screens), label: 'Look at your screens', run: () => lookAtScreens() }] : []));
  else if (e) row.push({ key: keyName(keys.interact), label: `Interact with ${e.name}`, run: () => input.press('interact') }, ...(e.role === 'lead' ? [] : [{ key: keyName(keys.screens), label: 'Look at the screens', run: () => lookAtScreens(e.id) }]), { key: keyName(keys.gesture), label: GESTURE_NAME[gesture], run: () => input.press('gesture') });
  else if (target?.kind === 'usable') row.push({ key: keyName(target.usable.key === 'F' ? keys.screens : keys.interact), label: target.usable.label, run: () => input.press(target.usable.key === 'F' ? 'screens' : 'interact') });
  if (!row.length) return null;
  return (
    <div className="absolute inset-x-0 bottom-6 grid justify-items-center gap-2 max-sm:pl-17 max-sm:pr-3" style={room > 540 && room < innerWidth ? { right: 'auto', width: room, paddingInline: `${e ? 18 : 4.5}rem 0.75rem` } : undefined}>
      {mode === 'focus' && <p className="rounded-md bg-[#0f1522]/80 px-3 py-1 text-[14.5px] text-white">Click a screen to open it large</p>}
      {mode === 'overview' && <p className="rounded-md bg-[#0f1522]/80 px-3 py-1 text-[14.5px] text-white">Click a person or a room to go there</p>}
      <div className="pointer-events-auto flex flex-wrap justify-center gap-2">
        {row.map((r) => <button key={r.label} type="button" onClick={r.run} className="flex min-h-10 items-center gap-2 rounded-lg bg-sheet px-3.5 py-1 has-[kbd]:pl-2 font-head text-[16px] font-medium shadow-win hover:bg-well [@media(pointer:coarse)]:px-3.5">{r.key && <span className="[@media(pointer:coarse)]:hidden"><Key>{r.key}</Key></span>}{r.label}</button>)}
      </div>
    </div>
  );
}

/** Where you look, in first person. */
function Aim() {
  const on = useGame((s) => s.mode === 'first' && s.locked);
  return on ? <span aria-hidden className="absolute left-1/2 top-1/2 size-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white shadow-[0_0_0_1.5px_rgb(15_21_34/0.55)]" /> : null;
}

/* ---------- the microphone ---------- */

function Ears() {
  const v = useVoice(), mode = usePrefs((s) => s.micMode), keys = usePrefs((s) => s.keys), may = useCanManage();
  const speaker = useOffice((s) => (v.speaking ? s.employees[v.speaking] : undefined));
  const near = useGame((s) => (s.target?.kind === 'employee' ? s.target.id : null)), e = useOffice((s) => (near ? s.employees[near] : undefined));
  const open = mode === 'open';
  useEffect(() => () => setOpenMic(false), [mode]);
  if (!may) return null;
  return (
    <div className="absolute bottom-6 left-3 flex max-w-[min(26rem,calc(100vw-1.5rem))] items-end gap-2">
      <div className="pointer-events-auto rounded-lg bg-sheet shadow-win">
        {open ? <IconButton className="size-12!" icon={v.listening ? 'mic' : 'micOff'} label={v.listening ? 'Turn the microphone off' : 'Turn the microphone on'} active={v.listening} onClick={() => setOpenMic(!v.listening)} /> : <HoldToTalk big name={e?.name ?? 'the office'} />}
      </div>
      {(v.listening || v.working || speaker) && (
        <p className="rounded-lg bg-[#0f1522]/88 px-3 py-2 text-[15px] text-white" aria-live="polite">
          {v.listening ? v.heard || `Listening${e ? ` for ${e.name}` : ''}…` : v.working ? 'Turning your words into text…' : `${speaker!.name} is speaking`}
        </p>
      )}
      {!v.listening && !v.working && !speaker && e && !open && <p className="hidden rounded-lg bg-[#0f1522]/70 px-2.5 py-1.5 text-[14px] text-white lg:block">Hold {keyName(keys.talk)} and speak to {e.name}</p>}
    </div>
  );
}

/* ---------- the first minute ---------- */

/** A key as it lies on your keyboard. */
const Cap = ({ k, wide }: { k: string; wide?: boolean }) => <kbd className={cx('grid h-8 place-items-center rounded-md border border-b-3 border-rule bg-sheet font-head text-[14px] font-semibold text-ink', wide ? 'px-2.5' : 'w-8')}>{keyName(k)}</kbd>;

function Intro() {
  const done = usePrefs((s) => s.introSeen >= INTRO), keys = usePrefs((s) => s.keys), menu = useUi((s) => s.menu || !!s.ais || !!s.dialog), may = useCanManage();
  const ready = useReady(), leads = useOffice((s) => s.employees), lead = useMemo(() => list(leads).filter((e) => e.role === 'lead').sort((a, b) => (a.desk ?? 99) - (b.desk ?? 99))[0], [leads]);
  const coarse = matchMedia('(pointer: coarse)').matches;
  if (done || menu) return null;
  const close = () => setPref('introSeen', INTRO);
  const rows: [string, string][] = [[keys.interact, 'what you can do with whoever is next to you'], [keys.screens, 'look at their screens'], [keys.phone, 'your phone: write, approve and review from anywhere'], [keys.camera, 'first person on or off'], [keys.overview, 'the office from above'], [keys.command, 'tell the whole office what to do']];
  return (
    <section aria-label="Welcome" className="rise-in pointer-events-auto absolute bottom-6 left-1/2 max-h-[calc(100dvh-5.5rem)] w-[min(46rem,calc(100vw-1.5rem))] -translate-x-1/2 overflow-y-auto rounded-2xl bg-sheet shadow-win max-sm:bottom-3">
      <div className="grid gap-5 p-5 sm:grid-cols-[1.05fr_1fr]">
        <div className="grid content-start gap-3">
          <h2 className="text-[25px]">Welcome to your office</h2>
          <p>Everybody in here is a real AI at work. Every folder you worked in is a room, and the people at the front desk are your AIs. Walk up to one and ask for anything.</p>
          <div className="grid gap-2 rounded-xl bg-well p-3">
            <b className="font-head text-[15.5px] font-semibold">{ready.length ? 'Here already' : 'Nobody is here yet'}</b>
            {ready.length > 0 && <AiFaces size={38} />}
            {may && <Button small look={ready.length ? 'plain' : 'primary'} icon="plus" className="justify-self-start" onClick={() => connectAi()}>{ready.length ? 'Connect another AI' : 'Connect Claude, ChatGPT, Gemini…'}</Button>}
          </div>
        </div>
        {coarse ? <p className="self-center">Walk with the stick on the left and drag anywhere else to look around. Tap a person to talk, or a name in the list to go there.</p> : (
          <div className="grid content-start gap-3">
            <div className="flex items-end gap-4">
              <div className="grid w-26 shrink-0 grid-cols-3! gap-1">
                <span /><Cap k={keys.forward} /><span />
                <Cap k={keys.left} /><Cap k={keys.back} /><Cap k={keys.right} />
              </div>
              <p className="pb-1 text-[14.5px] text-ink2">Walk. {keyName(keys.run)} runs, {keyName(keys.jump)} jumps. Click into the office to look around with the mouse, {keyName(keys.menu)} gives it back.</p>
            </div>
            <ul className="grid gap-1">{rows.map(([k, what]) => <li key={k} className="flex items-center gap-2.5 text-[14.5px]"><Cap k={k} wide={keyName(k).length > 1} /><span className="min-w-0 flex-1">{what}</span></li>)}</ul>
          </div>
        )}
      </div>
      <footer className="flex flex-wrap items-center gap-2 border-t border-rule bg-well px-5 py-3">
        {lead && <Button look="primary" icon="chat" onClick={() => (close(), visit(lead.id))}>Say hello to {lead.name}</Button>}
        {/* The mouse stays free, because the first steps that appear now want to be clicked. */}
        <Button look={lead ? 'plain' : 'primary'} icon="walk" onClick={close}>Look around</Button>
      </footer>
    </section>
  );
}

/** What is worth trying first. Each line leads there, and is ticked off when it really happened. */
function FirstSteps() {
  const have = usePrefs((s) => s.badges), away = usePrefs((s) => s.stepsDone), met = usePrefs((s) => s.introSeen >= INTRO), may = useCanManage(), narrow = useNarrow(1000);
  const busy = useUi((s) => s.menu || !!s.wheel || !!s.dialog || !!s.ais || s.phone.open || s.windows.length > 0), focus = useGame((s) => s.mode === 'focus');
  const people = useOffice((s) => s.employees), lead = list(people).find((e) => e.role === 'lead');
  const [open, setOpen] = useState(!narrow);
  const steps = BADGES.filter((b) => b.step), n = steps.filter((b) => have[b.id]).length;
  if (away || !met || !may || busy || focus) return null;
  const run: Record<string, () => void> = {
    connect: () => connectAi(),
    hello: () => (lead ? visit(lead.id) : connectAi()),
    switch: () => (lead ? useUi.setState({ dialog: { kind: 'ai', employeeId: lead.id } }) : connectAi()),
    task: () => useUi.setState({ dialog: { kind: 'task' } }),
    council: () => useUi.setState({ dialog: { kind: 'meeting', council: true } }),
    highfive: () => lead && (visit(lead.id, false), later(1.2, () => prank('highfive', lead.id))),
  };
  return (
    <section aria-label="First steps" className="pointer-events-auto absolute right-3 top-17 w-64 rounded-lg bg-sheet shadow-win max-sm:hidden">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left hover:bg-well">
        <span className="min-w-0 flex-1"><b className="block font-head text-[16px] font-semibold leading-5">{n === steps.length ? 'You know your way around' : 'First steps'}</b><Meter value={n} max={steps.length} warn={2} label="First steps done" className="mt-1.5" /></span>
        <span className="text-[13.5px] tabular-nums text-ink2">{n} of {steps.length}</span>
        <Icon name="chevron" className={cx('shrink-0 text-ink2 transition-transform', open && 'rotate-180')} />
      </button>
      {open && (
        <div className="border-t border-rule p-1">
          <ul>
            {steps.map((b) => (
              <li key={b.id}><button type="button" disabled={!!have[b.id]} onClick={run[b.id]} className="flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-left text-[15px] enabled:hover:bg-well">
                <span className={cx('grid size-5.5 shrink-0 place-items-center rounded-full', have[b.id] ? 'bg-marker text-white dark:text-carbon' : 'border-2 border-rule text-ink3')}>{have[b.id] ? <Icon name="check" size={14} strokeWidth={2.6} /> : <Icon name={b.icon} size={13} />}</span>
                <span className={have[b.id] ? 'text-ink2 line-through' : ''}>{b.how}</span>
              </button></li>
            ))}
          </ul>
          <div className="flex justify-between px-1 pb-0.5 pt-1"><button type="button" className="rounded px-1.5 text-[14px] text-pen hover:underline" onClick={() => useUi.setState({ dialog: { kind: 'badges' } })}>All badges</button><button type="button" className="rounded px-1.5 text-[14px] text-ink2 hover:text-ink hover:underline" onClick={() => setPref('stepsDone', true)}>{n === steps.length ? 'Done' : 'Hide this'}</button></div>
        </div>
      )}
    </section>
  );
}
