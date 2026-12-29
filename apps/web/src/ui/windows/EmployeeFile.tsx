import { lazy, Suspense, useEffect } from 'react';
import { live } from '../../net/live.ts';
import { api } from '../../net/api.ts';
import { list, useCanManage, useOffice } from '../../state/office.ts';
import { ask, attempt, changeWindow, closeWindow, useUi, type FileTab, type Win } from '../../state/ui.ts';
import { Button, DemoBadge, StatusText, cx, useNow } from '../kit.tsx';
import { Portrait } from '../portrait.tsx';
import { useEmployee } from '../parts.tsx';
import { formatDuration, isBusy, type Employee } from '@agentverse/shared';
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
  useEffect(() => {
    if (!e) closeWindow(w.id);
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
  const provider = useOffice((s) => s.providers[e.provider]);
  const now = useNow();
  return (
    <div className="grid gap-2.5 px-3">
      <div className="flex items-start gap-3">
        <Portrait look={e.appearance} size={58} className="border-2 border-white/80 shadow-[0_1px_3px_rgb(29_39_64/0.35)]" />
        <div className="min-w-0 flex-1">
          <h2 className="flex items-center gap-2 text-[21px] leading-6"><span className="truncate">{e.name}</span>{e.provider === 'demo' && <DemoBadge />}</h2>
          <p className="truncate text-[14.5px]">{e.title}{provider && !provider.demo ? `, runs on ${provider.label}` : ''}</p>
          <p className="mt-0.5 flex items-center gap-2 text-[14.5px]"><StatusText status={e.status} />{e.status !== 'offline' && e.status !== 'idle' && <span className="tabular-nums opacity-80">{formatDuration(Math.max(1000, now - Date.parse(e.statusSince)))}</span>}</p>
        </div>
      </div>
      <Controls e={e} />
    </div>
  );
}

/** The controls that fit the moment. Stopping work and ending the session are different things, in different places. */
export function Controls({ e }: { e: Employee }) {
  const may = useCanManage();
  const session = useOffice((s) => (e.sessionId ? s.sessions[e.sessionId] : undefined));
  const can = useOffice((s) => s.providers[e.provider]?.capabilities);
  if (!may) return null;
  const busy = isBusy(e.status) || e.status === 'waiting_approval' || e.status === 'waiting_input';
  const observed = session?.origin === 'observed' && e.status !== 'offline';
  if (e.status === 'offline' || (e.status === 'error' && session?.state !== 'ready' && session?.state !== 'running')) return (
    <div className="flex flex-wrap gap-2">
      <Button small look="primary" icon="link" onClick={() => attempt(() => api.session(e.id, 'reconnect'), `${e.name} is connected`)}>{e.sessionId ? 'Reconnect' : 'Start a session'}</Button>
      {can?.attachExisting && <Button small onClick={() => useUi.setState({ dialog: { kind: 'connect', employeeId: e.id } })}>Connect an existing session</Button>}
    </div>
  );
  if (observed) return (
    <div className="flex flex-wrap items-center gap-2">
      <Button small look="primary" icon="hand" onClick={() => takeOver(e, session.providerSessionId!)}>Take over</Button>
      <span className="text-[14px]">You are only watching this session.</span>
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
      <Button small icon="plus" onClick={() => useUi.setState({ dialog: { kind: 'task', employeeId: e.id } })}>Give a task</Button>
    </div>
  );
}

export function takeOver(e: Employee, providerSessionId: string): void {
  ask({
    title: `Take over the session of ${e.name}?`,
    body: 'From then on AgentVerse continues it. If the same session is still open in a terminal, close it there first. Two programs writing to one session mix up its history.',
    action: 'Take over',
    danger: false,
    run: () => attempt(() => api.startSession(e.id, { mode: 'attach', providerSessionId }), `${e.name} is yours to direct now`).then(() => undefined),
  });
}
