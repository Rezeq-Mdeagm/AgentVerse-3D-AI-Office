import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { AgentEvent, Employee } from '@agentverse/shared';
import { api } from '../../net/api.ts';
import { live } from '../../net/live.ts';
import { shownFloor, useGame } from '../../game/engine/state.ts';
import { list, useCanManage, useOffice } from '../../state/office.ts';
import { keyName, setPref, usePrefs } from '../../state/prefs.ts';
import { photograph, visit } from '../../state/stage.ts';
import { attempt, closePhone, connectAi, dismissToast, go, openEmployee, openPhone, openSettings, phoneBack, useUi, type PhoneApp, type Toast } from '../../state/ui.ts';
import { FoundList, useFinder } from '../finder.tsx';
import { Icon, type IconName } from '../icons.tsx';
import { Ago, Empty, IconButton, StatusText, cx, useNow } from '../kit.tsx';
import { byNeed, lineOf, useEmployee } from '../parts.tsx';
import { Portrait } from '../portrait.tsx';
import { ApprovalCard } from '../windows/ApprovalCard.tsx';
import { ArtifactView } from '../windows/ArtifactWindow.tsx';
import { ArtifactLine, needsReview } from '../windows/ReviewTab.tsx';
import { Talk } from '../windows/Talk.tsx';
import { TaskCard } from '../windows/WorkTab.tsx';
import { Notices, showNote } from './Inbox.tsx';
import { tone } from './TopBar.tsx';

/* Your phone. Whatever you do with people who are not next to you happens here: messages arrive,
 * you write, approve and review. In the office you can be seen holding it. */

const SLIDE_MS = 320;

export function Phone() {
  const phone = useUi((s) => s.phone), notes = useUi((s) => s.toasts).filter((t) => t.noteId);
  const state = phone.open ? 'open' : notes.length ? 'peek' : 'away';
  const box = useRef<HTMLDivElement>(null);
  // Stays drawn while it slides away.
  const [drawn, setDrawn] = useState(state);
  useEffect(() => {
    if (state !== 'away') return setDrawn(state);
    const t = setTimeout(() => setDrawn('away'), SLIDE_MS);
    return () => clearTimeout(t);
  }, [state]);
  useEffect(() => {
    if (phone.open && !box.current?.contains(document.activeElement)) box.current?.focus({ preventScroll: true });
  }, [phone.open, phone.app, phone.ref]);
  const show = state === 'away' ? drawn : state;
  const cards = Math.min(notes.length, 2);
  return (
    <div className={cx('pointer-events-none fixed inset-x-0 bottom-0 z-40 flex justify-end overflow-hidden px-2 pt-6 sm:px-4', state === 'away' && 'invisible delay-300')} inert={state === 'away'}>
      <div
        ref={box}
        tabIndex={-1}
        role={phone.open ? 'dialog' : 'status'}
        aria-label="Phone"
        style={{ transform: state === 'open' ? 'translateY(-12px)' : state === 'peek' ? `translateY(calc(100% - ${72 + cards * 84}px))` : 'translateY(105%)', transitionDuration: `${SLIDE_MS}ms` }}
        className={cx('pointer-events-auto relative flex h-[min(720px,calc(100dvh-76px))] w-[min(380px,100%)] flex-col rounded-[2.6rem] bg-[#10141d] p-2.5 shadow-win outline-none transition-transform ease-out', state === 'peek' && 'phone-buzz')}
      >
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-[2.05rem] bg-sheet">
          {show === 'peek' ? <Lock notes={notes} /> : show === 'open' && <Screen app={phone.app} id={phone.ref} notes={notes} />}
        </div>
      </div>
    </div>
  );
}

const clock = (now: number) => new Date(now).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

/** Only the top edge can be seen: what just came in, on a screen that is still locked. */
function Lock({ notes }: { notes: Toast[] }) {
  const now = useNow(20_000), missed = useUi((s) => s.missed), more = missed + Math.max(0, notes.length - 2);
  return (
    <div className="grid content-start gap-2 bg-[#24427f] px-2.5 pt-2.5 text-white" style={{ height: '100%' }}>
      <button type="button" className="flex items-baseline justify-between rounded-md px-2.5 text-left" onClick={() => openPhone('notices')}>
        <span className="font-head text-[22px] font-semibold leading-7 tabular-nums">{clock(now)}</span>
        <span className="text-[14px] text-white/85">{more ? `${more} more` : 'Open phone'}</span>
      </button>
      {notes.slice(-2).reverse().map((t) => <Banner key={t.id} t={t} />)}
    </div>
  );
}

const EDGE: Record<Toast['tone'], string> = { done: 'bg-[#3fae7d]', 'needs-you': 'bg-hilite', trouble: 'bg-[#e4574f]', plain: 'bg-[#8b99b4]' };
function Banner({ t }: { t: Toast }) {
  const e = useEmployee(t.employeeId);
  return (
    <div className="flex h-19 items-center gap-1 overflow-hidden rounded-2xl bg-white/95 text-[#1d2740] shadow-[0_4px_14px_rgb(15_21_34/0.25)]">
      <span className={cx('h-full w-1.5 shrink-0', EDGE[t.tone])} />
      <button type="button" onClick={() => showNote(t)} className="flex min-w-0 flex-1 items-center gap-2.5 py-2 pl-2 text-left">
        {e ? <Portrait tool={e.provider} look={e.appearance} size={40} /> : <Icon name="bell" />}
        <span className="min-w-0 flex-1"><b className="block truncate font-head text-[15px] font-semibold leading-5">{t.title}</b>{t.body && <span className="line-clamp-2 text-[13.5px] leading-4.5 text-[#4f5e7b]">{t.body}</span>}</span>
      </button>
      <button type="button" aria-label="Put this message aside" className="mr-1 grid size-8 shrink-0 place-items-center rounded-full hover:bg-black/8" onClick={() => dismissToast(t.id)}><Icon name="close" size={16} /></button>
    </div>
  );
}

function Screen({ app, id, notes }: { app: PhoneApp; id: string | null; notes: Toast[] }) {
  const now = useNow(20_000), lost = useOffice((s) => s.link === 'lost'), home = app === 'home';
  const news = notes.at(-1);
  return (
    <div className={cx('relative flex min-h-0 flex-1 flex-col', home && 'bg-[#24427f] text-white')}>
      <div className="flex shrink-0 items-center justify-between px-6 pb-0.5 pt-2 text-[14px]">
        <span className={cx('font-head font-semibold tabular-nums', home && 'invisible')}>{clock(now)}</span>
        <span aria-hidden className="h-1.5 w-16 rounded-full bg-[#10141d]" />
        <span className={lost ? 'is-busy' : ''}>{lost ? 'No signal' : 'Online'}</span>
      </div>
      <div className="flex min-h-0 flex-1 flex-col">
        {app === 'chats' ? <Chats /> : app === 'chat' ? <Chat id={id} /> : app === 'requests' ? <Requests /> : app === 'review' ? <Review /> : app === 'file' ? <File id={id} /> : app === 'notices' ? <App title="Notifications" right={<ReadAll />}><Notices /></App> : app === 'places' ? <Places /> : <Home />}
      </div>
      {news && <div className="absolute inset-x-2 top-9 z-10"><Banner t={news} /></div>}
      <div className="flex shrink-0 justify-center gap-6 pb-1.5 pt-1">
        <button type="button" aria-label={home ? 'Put the phone away' : 'Home'} title={home ? 'Put the phone away' : 'Home'} onClick={() => (home ? closePhone() : openPhone('home'))} className="group grid h-6 w-40 place-items-center"><span className={cx('h-1.5 w-28 rounded-full transition-colors', home ? 'bg-white/70 group-hover:bg-white' : 'bg-ink3 group-hover:bg-ink')} /></button>
      </div>
    </div>
  );
}

/** The frame of every app: a way back, a name, and what belongs next to it. */
function App({ title, right, children, plain }: { title: ReactNode; right?: ReactNode; children: ReactNode; plain?: boolean }) {
  return (
    <>
      <header className="flex shrink-0 items-center gap-1 border-b border-rule px-1.5 pb-1.5 pt-0.5">
        <IconButton icon="back" label="Back" onClick={phoneBack} />
        <div className="min-w-0 flex-1">{typeof title === 'string' ? <h2 className="truncate text-[19px]">{title}</h2> : title}</div>
        {right}
        <IconButton icon="close" label="Put the phone away" onClick={closePhone} />
      </header>
      <div className={cx('min-h-0 flex-1', !plain && 'overflow-y-auto')}>{children}</div>
    </>
  );
}

function useWaiting() {
  const approvals = useOffice((s) => s.approvals), arts = useOffice((s) => s.artifacts), tasks = useOffice((s) => s.tasks);
  return useMemo(() => ({
    asks: list(approvals).filter((a) => a.status === 'pending').sort((a, b) => a.createdAt.localeCompare(b.createdAt)),
    files: list(arts).filter(needsReview).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
    ready: list(tasks).filter((t) => t.status === 'review'),
  }), [approvals, arts, tasks]);
}

/* ---------- home ---------- */

function Home() {
  const { asks, files, ready } = useWaiting(), now = useNow(20_000), may = useCanManage();
  const unread = useOffice((s) => list(s.notifications).filter((n) => !n.readAt).length);
  const first = usePrefs((s) => s.camera === 'first'), muted = usePrefs((s) => s.muted), names = usePrefs((s) => s.names), keys = usePrefs((s) => s.keys);
  const apps: { label: string; icon: IconName; color: string; n?: number; run: () => void }[] = [
    { label: 'Messages', icon: 'chat', color: '#2f9e6e', run: () => openPhone('chats') },
    { label: 'Requests', icon: 'hand', color: '#c98a00', n: asks.length, run: () => openPhone('requests') },
    { label: 'Review', icon: 'eye', color: '#7a5bd0', n: files.length + ready.length, run: () => openPhone('review') },
    { label: 'Notifications', icon: 'bell', color: '#cf4a43', n: unread, run: () => openPhone('notices') },
    { label: 'Go to', icon: 'walk', color: '#2b7fc3', run: () => openPhone('places') },
    ...(may ? [{ label: 'Command', icon: 'flag' as const, color: '#1d2740', run: () => useUi.setState({ command: { open: true, text: '' } }) }] : []),
    ...(may ? [{ label: 'Your AIs', icon: 'link' as const, color: '#c05530', run: () => connectAi() }] : []),
    { label: 'Camera', icon: 'camera', color: '#2b8a86', run: () => (closePhone(), photograph()) },
    { label: 'Bug hunt', icon: 'bug', color: '#5b3fa0', run: () => useUi.setState({ dialog: { kind: 'arcade' } }) },
    { label: 'Badges', icon: 'star', color: '#a8742a', run: () => useUi.setState({ dialog: { kind: 'badges' } }) },
    { label: 'Dashboard', icon: 'board', color: '#52617d', run: () => go('desk') },
    { label: 'Settings', icon: 'gear', color: '#52617d', run: () => openSettings('agents') },
  ];
  return (
    <div className="relative flex min-h-0 flex-1 flex-col overflow-y-auto px-5 pb-3">
      <Wallpaper />
      <div className="relative pb-5 pt-6">
        <p className="font-head text-[54px] font-semibold leading-none tabular-nums">{clock(now)}</p>
        <p className="mt-1 text-[16px] text-white/90">{new Date(now).toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' })}</p>
      </div>
      {asks.length > 0 && (
        <button type="button" onClick={() => openPhone('requests')} className="relative mb-5 flex items-center gap-3 rounded-2xl bg-hilite px-3.5 py-2.5 text-left text-[#1d2740]">
          <Icon name="hand" /><span className="min-w-0 flex-1"><b className="block font-head text-[16px] font-semibold">{asks.length === 1 ? 'Somebody waits for you' : `${asks.length} requests wait for you`}</b><span className="block truncate text-[14px]">{asks[0]!.title}</span></span>
        </button>
      )}
      <div className="relative grid grid-cols-4! gap-x-2 gap-y-4">
        {apps.map((a) => (
          <button key={a.label} type="button" onClick={a.run} aria-label={a.n ? `${a.label}, ${a.n}` : a.label} className="group grid justify-items-center gap-1 text-[13px] text-white">
            <span className="relative grid size-14 place-items-center rounded-2xl border border-white/20 transition-transform group-hover:scale-105 group-active:scale-95" style={{ background: a.color }}>
              <Icon name={a.icon} size={26} />
              {!!a.n && <span className="absolute -right-1.5 -top-1.5 min-w-5.5 rounded-full bg-hilite px-1 text-center font-head text-[13px] font-semibold leading-5.5 text-[#1d2740]">{a.n > 99 ? '99+' : a.n}</span>}
            </span>
            {a.label}
          </button>
        ))}
      </div>
      <div className="relative mt-auto grid grid-cols-3! gap-2 pt-6">
        <Switch icon="eye" label="First person" on={first} set={(v) => setPref('camera', v ? 'first' : 'third')} hint={keyName(keys.camera)} />
        <Switch icon={muted ? 'mute' : 'sound'} label="Sound" on={!muted} set={(v) => setPref('muted', !v)} />
        <Switch icon="person" label="Name tags" on={names} set={(v) => setPref('names', v)} />
      </div>
    </div>
  );
}

function Switch({ icon, label, on, set, hint }: { icon: IconName; label: string; on: boolean; set: (v: boolean) => void; hint?: string }) {
  return (
    <button type="button" aria-pressed={on} title={hint ? `${label} (${hint})` : label} onClick={() => set(!on)} className={cx('grid min-h-15 content-center justify-items-center gap-0.5 rounded-2xl px-1 text-[13px]', on ? 'bg-white text-[#1d2740]' : 'bg-white/15 text-white hover:bg-white/25')}>
      <Icon name={icon} />{label}
    </button>
  );
}

/** The floor you are on, as the picture behind the apps. */
function Wallpaper() {
  const rooms = useOffice((s) => s.rooms), chosen = useGame((s) => s.floorId), floors = useOffice((s) => s.floors);
  const here = useMemo(() => {
    const id = shownFloor();
    return list(rooms).filter((r) => r.floorId === id);
  }, [rooms, chosen, floors]);
  if (!here.length) return null;
  const x0 = Math.min(...here.map((r) => r.x)), z0 = Math.min(...here.map((r) => r.z)), x1 = Math.max(...here.map((r) => r.x + r.w)), z1 = Math.max(...here.map((r) => r.z + r.d));
  return (
    <svg aria-hidden viewBox={`${x0} ${z0} ${x1 - x0} ${z1 - z0}`} preserveAspectRatio="xMidYMid slice" className="pointer-events-none absolute inset-0 size-full opacity-25">
      {here.map((r) => <rect key={r.id} x={r.x + 0.2} y={r.z + 0.2} width={r.w - 0.4} height={r.d - 0.4} rx={0.35} fill={r.color} stroke="#ffffff" strokeWidth={0.12} />)}
    </svg>
  );
}

/* ---------- messages ---------- */

const said = (events: AgentEvent[] | undefined) => events?.findLast((x) => x.type === 'message.reply' || (x.type === 'message.sent' && x.from.kind === 'ceo'));

function Chats() {
  const all = useOffice((s) => s.employees), eventsOf = useOffice((s) => s.eventsOf), [find, setFind] = useState('');
  const people = useMemo(() => {
    const q = find.trim().toLowerCase(), at = (e: Employee) => said(eventsOf[e.id])?.at ?? '';
    const need = (e: Employee) => (tone(e) === 'needs-you' ? 0 : 1);
    return list(all).filter((e) => !q || `${e.name} ${e.title}`.toLowerCase().includes(q)).sort((a, b) => need(a) - need(b) || at(b).localeCompare(at(a)) || byNeed(tone)(a, b));
  }, [all, eventsOf, find]);
  return (
    <App title="Messages">
      <div className="p-2.5"><input type="search" className="field rounded-full!" aria-label="Find a conversation" placeholder="Find a conversation" value={find} onChange={(e) => setFind(e.target.value)} /></div>
      <ul>
        {people.map((e) => {
          const last = said(eventsOf[e.id]);
          return (
            <li key={e.id}>
              <button type="button" onClick={() => openPhone('chat', e.id)} className="flex w-full items-center gap-3 px-3.5 py-2 text-left hover:bg-well">
                <Portrait tool={e.provider} look={e.appearance} size={44} />
                <span className="min-w-0 flex-1">
                  <span className="flex items-baseline justify-between gap-2"><b className="truncate font-head text-[16px] font-semibold">{e.name}</b>{last && <span className="shrink-0 text-[13px] text-ink3"><Ago at={last.at} /></span>}</span>
                  <span className="block truncate text-[14px] text-ink2">{last && 'text' in last ? `${last.type === 'message.sent' ? 'You: ' : ''}${last.text}` : lineOf(e)}</span>
                </span>
                {tone(e) === 'needs-you' && <span className="grid size-6 shrink-0 place-items-center rounded-full bg-hilite text-[#1d2740]"><Icon name="hand" size={15} /></span>}
              </button>
            </li>
          );
        })}
      </ul>
      {!people.length && <Empty title="Nobody by that name">Try a part of the name or of the session's title.</Empty>}
    </App>
  );
}

function Chat({ id }: { id: string | null }) {
  const e = useEmployee(id), office = useUi((s) => s.view === 'office');
  useEffect(() => {
    if (!id) return;
    live.watch('phone', [id]);
    return () => live.watch('phone', []);
  }, [id]);
  if (!e) return <App title="Messages"><Empty title="This person has left">The conversation is still in the list of sessions.</Empty></App>;
  return (
    <App plain title={
      <button type="button" className="flex w-full min-w-0 items-center gap-2 rounded-md text-left hover:bg-well" title={`Open ${e.name}'s file`} onClick={() => openEmployee(e.id)}>
        <Portrait tool={e.provider} look={e.appearance} size={36} />
        <span className="min-w-0"><b className="block truncate font-head text-[16.5px] font-semibold leading-5">{e.name}</b><span className="block truncate text-[13.5px] leading-4.5 text-ink2"><StatusText e={e} /></span></span>
      </button>
    } right={<IconButton icon="walk" label={`Go to ${e.name}`} onClick={() => {
      closePhone();
      visit(e.id, office);
    }} />}>
      <Talk e={e} />
    </App>
  );
}

/* ---------- decisions ---------- */

function Requests() {
  const { asks } = useWaiting();
  return (
    <App title="Requests">
      <div className="grid gap-3 p-3">{asks.map((a) => <ApprovalCard key={a.id} a={a} named />)}</div>
      {!asks.length && <Empty title="Nobody waits for you">When somebody needs your permission or an answer, it appears here.</Empty>}
    </App>
  );
}

function Review() {
  const { files, ready } = useWaiting(), people = useOffice((s) => s.employees);
  return (
    <App title="Review">
      <div className="grid gap-3 p-3">
        {ready.map((t) => <TaskCard key={t.id} t={t} who={t.employeeId ? people[t.employeeId]?.name : undefined} />)}
        {files.length > 0 && <div className="grid gap-0.5">{files.map((a) => <ArtifactLine key={a.id} a={a} />)}</div>}
      </div>
      {!files.length && !ready.length && <Empty title="Nothing to review">Finished tasks and files that were handed in arrive here.</Empty>}
    </App>
  );
}

function File({ id }: { id: string | null }) {
  const a = useOffice((s) => (id ? s.artifacts[id] : undefined));
  return a ? <App plain title={a.title}><div className="flex h-full flex-col"><ArtifactView a={a} /></div></App> : <App title="Review"><Empty title="This file is gone">It may have been removed.</Empty></App>;
}

function Places() {
  const [find, setFind] = useState(''), found = useFinder(find, find.trim() ? 30 : 200);
  return (
    <App title="Go to">
      <div className="grid gap-2 p-2.5"><input type="search" className="field rounded-full!" aria-label="Find a person, room or floor" placeholder="Find a person, room or floor" value={find} onChange={(e) => setFind(e.target.value)} />
        <FoundList items={found} onPick={closePhone} />
      </div>
    </App>
  );
}

function ReadAll() {
  const unread = useOffice((s) => list(s.notifications).some((n) => !n.readAt));
  return unread ? <IconButton icon="check" label="Mark all as read" onClick={() => void attempt(() => api.markRead('all'))} /> : null;
}
