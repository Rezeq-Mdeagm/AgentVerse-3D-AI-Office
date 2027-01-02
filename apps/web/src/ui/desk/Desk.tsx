import { useEffect, useMemo, useRef, type ReactNode } from 'react';
import { list, useOffice } from '../../state/office.ts';
import { go, useUi, type DeskPage } from '../../state/ui.ts';
import { Icon, type IconName } from '../icons.tsx';
import { cx } from '../kit.tsx';
import { TopBar } from '../hud/TopBar.tsx';
import { soon } from '../soon.tsx';
import { Wordmark } from '../wordmark.tsx';
import { needsReview } from '../windows/ReviewTab.tsx';
import { Floor } from './Floor.tsx';
import { ActivityPage, MeetingsPage, ProjectsPage, ReviewPage, TasksPage } from './Pages.tsx';

const SessionsPage = soon(() => import('./Sessions.tsx'));
const UsagePage = soon(() => import('./Usage.tsx'));
const PlanPage = soon(() => import('./Plan.tsx'));
const SettingsPage = soon(() => import('./Settings.tsx'));

const PAGES: { id: DeskPage; label: string; icon: IconName; title: string }[] = [
  { id: 'floor', label: 'Overview', icon: 'people', title: 'Who is doing what' },
  { id: 'sessions', label: 'Sessions', icon: 'terminal', title: 'All sessions, by folder' },
  { id: 'tasks', label: 'Tasks', icon: 'board', title: 'Tasks' },
  { id: 'projects', label: 'Projects', icon: 'folder', title: 'Projects' },
  { id: 'review', label: 'Review', icon: 'check', title: 'Waiting for your decision' },
  { id: 'activity', label: 'Activity', icon: 'clock', title: 'Everything that happened' },
  { id: 'meetings', label: 'Meetings', icon: 'chat', title: 'Meetings' },
  { id: 'usage', label: 'Usage', icon: 'chart', title: 'Tokens, cost and time' },
  { id: 'office', label: 'Rooms', icon: 'map', title: 'Rooms and floors' },
  { id: 'settings', label: 'Settings', icon: 'gear', title: 'Settings' },
];

/** How many things only the CEO can settle. */
export function useOpenDecisions(): number {
  const approvals = useOffice((s) => s.approvals), tasks = useOffice((s) => s.tasks), artifacts = useOffice((s) => s.artifacts);
  return useMemo(() => list(approvals).filter((a) => a.status === 'pending').length + list(tasks).filter((t) => t.status === 'review').length + list(artifacts).filter(needsReview).length, [approvals, tasks, artifacts]);
}

/** The office on paper. Everything the 3D office can do also works here. */
export function Desk() {
  const page = useUi((s) => s.page), open = useOpenDecisions();
  const now = PAGES.find((p) => p.id === page) ?? PAGES[0]!, nav = useRef<HTMLElement>(null);
  // On a phone the pages are one long row. The current one has to be visible in it.
  useEffect(() => {
    // Newer browsers return a promise here, which an effect must not pass on.
    void nav.current?.querySelector('[aria-current]')?.scrollIntoView({ inline: 'center', block: 'nearest' });
  }, [now.id]);
  return (
    <div className="fixed inset-0 z-10 flex flex-col bg-paper md:flex-row">
      <nav ref={nav} aria-label="Pages" className="flex shrink-0 gap-1 overflow-x-auto border-b border-rule bg-sheet p-2 md:w-52 md:flex-col md:overflow-y-auto md:border-b-0 md:border-r md:p-3">
        <button type="button" onClick={() => go('desk', 'floor')} className="hidden px-2 pb-4 pt-1.5 text-left md:block"><Wordmark className="text-[21px]" /></button>
        {PAGES.map((p) => (
          <button key={p.id} type="button" aria-current={p.id === now.id ? 'page' : undefined} onClick={() => go('desk', p.id)} className={cx('flex min-h-10 shrink-0 items-center gap-2.5 rounded-md px-3 text-left font-head text-[16px] font-medium', p.id === now.id ? 'bg-pen text-on-pen' : 'text-ink2 hover:bg-well hover:text-ink')}>
            <Icon name={p.icon} />{p.label}
            {p.id === 'review' && open > 0 && <span className="ml-auto min-w-5.5 rounded-full bg-hilite px-1.5 text-center text-[13px] leading-5.5 text-[#1d2740]">{open}</span>}
          </button>
        ))}
        <button type="button" onClick={() => go('office')} className="flex min-h-10 shrink-0 items-center gap-2.5 rounded-md px-3 text-left font-head text-[16px] font-medium text-pen hover:bg-pen-soft md:mt-auto"><Icon name="building" />Walk around</button>
      </nav>
      <main className="flex min-h-0 min-w-0 flex-1 flex-col">
        <header className="flex flex-wrap items-center justify-between gap-3 px-4 pb-1 pt-3 md:px-7">
          <h1 className="text-[21px] md:text-[25px]">{now.title}</h1>
          <TopBar desk />
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-10 pt-3 md:px-7" id="page">
          <Page id={now.id} />
        </div>
      </main>
    </div>
  );
}
const LOADING = <p className="text-ink2">Loading…</p>;
function Page({ id }: { id: DeskPage }): ReactNode {
  switch (id) {
    case 'floor':
      return <Floor />;
    case 'sessions':
      return <SessionsPage meanwhile={LOADING} />;
    case 'tasks':
      return <TasksPage />;
    case 'projects':
      return <ProjectsPage />;
    case 'review':
      return <ReviewPage />;
    case 'activity':
      return <ActivityPage />;
    case 'meetings':
      return <MeetingsPage />;
    case 'usage':
      return <UsagePage meanwhile={LOADING} />;
    case 'office':
      return <PlanPage meanwhile={LOADING} />;
    case 'settings':
      return <SettingsPage meanwhile={LOADING} />;
  }
}
