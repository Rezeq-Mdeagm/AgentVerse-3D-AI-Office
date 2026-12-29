import { lazy, Suspense, useEffect, useRef } from 'react';
import { live } from '../../net/live.ts';
import { api } from '../../net/api.ts';
import { list, useCanManage, useOffice } from '../../state/office.ts';
import { ask, attempt, changeWindow, closeWindow, useUi, type FileTab, type Win } from '../../state/ui.ts';
import { Button, StatusText, cx, useNow } from '../kit.tsx';
import { Portrait, ToolIcon } from '../portrait.tsx';
import { GoButton, useEmployee } from '../parts.tsx';
import { usePlace } from '../../state/where.ts';
import { formatDuration, isBusy, type Employee } from '@agentverse/shared';
import { useGame } from '../../game/engine/state.ts';
import { Frame } from './Windows.tsx';
import { Talk } from './Talk.tsx';
import { ScreensTab } from './Monitors.tsx';
import { WorkTab } from './WorkTab.tsx';
import { ReviewTab, needsReview } from './ReviewTab.tsx';

const Profile = lazy(() => import('./Profile.tsx'));
const TABS: { id: FileTab; label: string }[] = [{ id: 'talk', label: 'Talk' }, { id: 'screens', label: 'Screens' }, { id: 'work', label: 'Work' }, { id: 'review', label: 'Review' }, { id: 'profile', label: 'Profile' }];

/** A personnel folder: who they are on the cover, everything else behind five tabs. */
export function EmployeeFile({ w, narrow }: { w: Win; narrow: boolean }) {
  const e = useEmployee(w.ref);
  const open = useOffice((s) => (e ? list(s.approvals).filter((a) => a.employeeId === e.id && a.status === 'pending').length + list(s.artifacts).filter((a) => a.employeeId === e.id && needsReview(a)).length + list(s.tasks).filter((t) => t.employeeId === e.id && t.status === 'review').length : 0));
  useEffect(() => {
    live.watch(w.id, [w.ref]);
    return () => live.watch(w.id, []);
  }, [w.id, w.ref]);
  const known = useRef(false);
  if (e) known.current = true;
  useEffect(() => {
    if (e) return;
    // The news about somebody new can arrive a moment after the window was opened for them.
    const t = setTimeout(() => closeWindow(w.id), known.current ? 0 : 5000);
    return () => clearTimeout(t);
  }, [e, w.id]);
  if (!e) return null;
  const tab = w.tab ?? 'talk';
  const wide = w.full || w.w > 860;
  return (
    <Frame w={w} narrow={narrow} title={`${e.name}'s file`} className="bg-manila!" barClass="items-start! pt-2.5 text-manila-ink" bar={<Cover e={e} />}>
      <div role="tablist" aria-label={`${e.name}'s file`} className="flex shrink-0 gap-0.5 overflow-x-auto px-3 pt-2" onKeyDown={(k) => {
        const step = k.key === 'ArrowRight' ? 1 : k.key === 'ArrowLeft' ? -1 : 0;
        if (!step) return;
        const next = TABS[(TABS.findIndex((t) => t.id === tab) + step + TABS.length) % TABS.length]!;
        changeWindow(w.id, { tab: next.id });
        (k.currentTarget.children[TABS.indexOf(next)] as HTMLElement).focus();
      }}>
        {TABS.map((t) => (
          <button key={t.id} type="button" role="tab" id={`${w.id}-${t.id}`} aria-selected={t.id === tab} aria-controls={`${w.id}-panel`} tabIndex={t.id === tab ? 0 : -1} onClick={() => changeWindow(w.id, { tab: t.id })} className={cx('flex items-center gap-1.5 whitespace-nowrap rounded-t-lg px-3.5 py-1.5 font-head text-[15px] font-medium', t.id === tab ? 'bg-sheet text-ink' : 'bg-manila2/70 text-manila-ink hover:bg-manila2')}>
            {t.label}
            {t.id === 'review' && open > 0 && <span className="min-w-5 rounded-full bg-hilite px-1 text-center text-[13px] leading-5 text-[#1d2740]">{open}</span>}
          </button>
        ))}
      </div>
      <div role="tabpanel" id={`${w.id}-panel`} aria-labelledby={`${w.id}-${tab}`} className="min-h-0 flex-1 bg-sheet">
        {tab === 'talk' ? <Talk e={e} /> : (
          <div className="h-full overflow-y-auto p-4">
            {tab === 'screens' ? <ScreensTab e={e} wide={wide} /> : tab === 'work' ? <WorkTab e={e} /> : tab === 'review' ? <ReviewTab e={e} /> : <Suspense fallback={null}><Profile e={e} wide={wide} /></Suspense>}
          </div>
        )}
      </div>
    </Frame>
  );
}

function Cover({ e }: { e: Employee }) {
  const provider = useOffice((s) => s.providers[e.provider]), place = usePlace(e);
  const now = useNow();
  return (
    <div className="grid gap-2.5 px-3">
      <div className="flex items-start gap-3">
        <Portrait look={e.appearance} size={58} className="border-2 border-white/80 shadow-[0_1px_3px_rgb(29_39_64/0.35)]" />
        <div className="min-w-0 flex-1">
          <h2 className="flex items-center gap-2 text-[21px] leading-6"><span className="truncate">{e.name}</span>{e.role !== 'lead' && <ToolIcon id={e.provider} size={20} />}</h2>
          <p className="truncate text-[14.5px]" title={e.title}>{e.title}</p>
          <p className="truncate text-[13.5px] opacity-85">{place}{provider ? `, runs on ${provider.label}` : ''}</p>
          <p className="mt-0.5 flex items-center gap-2 text-[14.5px]"><StatusText e={e} />{e.status !== 'offline' && e.status !== 'idle' && <span className="tabular-nums opacity-80">{formatDuration(Math.max(1000, now - Date.parse(e.statusSince)))}</span>}</p>
        </div>
      </div>
      <Controls e={e} />
    </div>
  );
}

/** The controls that fit the moment. Stopping work and ending the session are different things, in different places. */
export function Controls({ e }: { e: Employee }) {
  const may = useCanManage(), beside = useUi((s) => s.view === 'office');
  const session = useOffice((s) => (e.sessionId ? s.sessions[e.sessionId] : undefined));
  const can = useOffice((s) => s.providers[e.provider]?.capabilities);
  const near = useGame((g) => beside && g.target?.kind === 'employee' && g.target.id === e.id);
  const go = !near && <GoButton e={e} />;
  if (!may) return go ? <div className="flex gap-2">{go}</div> : null;
  const busy = isBusy(e.status) || e.status === 'waiting_approval' || e.status === 'waiting_input';
  const observed = session?.origin === 'observed' && e.status !== 'offline';
  const task = <Button small icon="plus" onClick={() => useUi.setState({ dialog: { kind: 'task', employeeId: e.id } })}>Give a task</Button>;
  if (observed) return (
    <div className="flex flex-wrap items-center gap-2">
      {go}
      <Button small look="primary" icon="hand" onClick={() => takeOver(e, session.providerSessionId!)}>Continue here</Button>
      <span className="text-[14px]">It runs in another program. You are watching.</span>
    </div>
  );
  // Leads and sessions wake up with your first message. Only people you hired are connected by hand.
  if (e.role === 'staff' && (e.status === 'offline' || (e.status === 'error' && session?.state !== 'ready' && session?.state !== 'running'))) return (
    <div className="flex flex-wrap gap-2">
      <Button small look="primary" icon="link" onClick={() => attempt(() => api.session(e.id, 'reconnect'), `${e.name} is connected`)}>{e.sessionId ? 'Reconnect' : 'Start a session'}</Button>
      {can?.attachExisting && <Button small onClick={() => useUi.setState({ dialog: { kind: 'connect', employeeId: e.id } })}>Connect an existing session</Button>}
      {go}
    </div>
  );
  return (
    <div className="flex flex-wrap gap-2">
      {e.status === 'paused' ? (
        <Button small look="primary" icon="play" onClick={() => attempt(() => api.resume(e.id), `${e.name} goes on`)}>Resume</Button>
      ) : (
        can?.pause && busy && <Button small icon="pause" title="Takes effect before the next step" onClick={() => attempt(() => api.pause(e.id), (r) => (r.effective ? `${e.name} is paused` : `${e.name} pauses after the current step`))}>Pause</Button>
      )}
      {busy && can?.interrupt && <Button small icon="stop" title={`Stops what ${e.name} is doing now. The session stays open.`} onClick={() => attempt(() => api.interrupt(e.id), `${e.name} stopped. The session is still open.`)}>Stop this work</Button>}
      {go}
      {e.role === 'lead' ? <Button small icon="terminal" onClick={() => useUi.setState({ dialog: { kind: 'session', provider: e.provider } })}>New session</Button> : task}
      {e.role === 'session' && !busy && <Button small icon="leave" title="Takes this session out of the office. The session itself stays." onClick={() => putAway(e)}>Put away</Button>}
    </div>
  );
}

/** The person goes, the session stays. It can get a desk again at any time. */
export function putAway(e: Employee): void {
  const title = e.title;
  void attempt(() => api.letGo(e.id, false), () => `"${title}" is put away. It is still in the list of sessions.`);
}

export function takeOver(e: Employee, providerSessionId: string): void {
  ask({
    title: 'Continue this session here?',
    body: 'If it is still open in a terminal or an editor, close it there first. Two programs writing to one session mix up its history.',
    action: 'Continue here',
    danger: false,
    run: () => attempt(() => api.startSession(e.id, { mode: 'attach', providerSessionId }), `${e.name} is yours to direct now`).then(() => undefined),
  });
}
