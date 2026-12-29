import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { PRIORITY_LABEL, formatDuration, statusLabel, type Employee, type Priority, type Task, type TaskStatus } from '@agentverse/shared';
import { api } from '../net/api.ts';
import { list, mergeHistory, useCanManage, useOffice } from '../state/office.ts';
import { attempt, openEmployee, useUi } from '../state/ui.ts';
import { Icon, type IconName } from './icons.tsx';
import { visit } from '../state/stage.ts';
import { Button, IconButton, StatusIcon, cx, useNow } from './kit.tsx';
import { Portrait, ToolIcon } from './portrait.tsx';

/** Pages narrower than this show windows as full sheets. */
export function useNarrow(limit = 760): boolean {
  const [narrow, set] = useState(() => innerWidth < limit);
  useEffect(() => {
    const m = matchMedia(`(max-width: ${limit - 1}px)`), f = () => set(m.matches);
    f();
    m.addEventListener('change', f);
    return () => m.removeEventListener('change', f);
  }, [limit]);
  return narrow;
}

export const useEmployee = (id: string | null | undefined): Employee | undefined => useOffice((s) => (id ? s.employees[id] : undefined));

/** Everyone, sorted so that the people who need you come first. */
const RANK = { 'needs-you': 0, trouble: 1, busy: 2, done: 3, quiet: 4 } as const;
export const byNeed = (tone: (e: Employee) => keyof typeof RANK) => (a: Employee, b: Employee): number => RANK[tone(a)] - RANK[tone(b)] || a.name.localeCompare(b.name);

/** One line about somebody: what they do now, or what they are here for while they rest. */
export const lineOf = (e: Employee): string => (e.status === 'offline' ? (e.role === 'session' ? e.title : statusLabel(e)) : e.statusDetail || statusLabel(e));

/** Puts you right next to somebody in the office, on whatever floor they are. */
export const GoButton = ({ e, small }: { e: Pick<Employee, 'id' | 'name'>; small?: boolean }) => (small ? <IconButton icon="walk" label={`Go to ${e.name}`} onClick={() => visit(e.id, false)} /> : <Button small icon="walk" onClick={() => visit(e.id, false)}>Go there</Button>);

/** Portrait, name and what they are doing, as one line you can press. */
export function PersonLine({ e, onClick, right, detail = true, className, title }: { e: Employee; onClick?: () => void; right?: ReactNode; detail?: boolean; className?: string; title?: string }) {
  const inner = (
    <>
      <span className="relative shrink-0">
        <Portrait look={e.appearance} size={34} />
        <span className="absolute -bottom-1 -right-1 rounded-full ring-2 ring-sheet"><StatusIcon status={e.status} size={17} lead={e.role === 'lead'} /></span>
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-1.5 font-head text-[15px] font-medium leading-5">
          <span className="truncate">{e.name}</span>
          {e.role !== 'lead' && <ToolIcon id={e.provider} size={15} />}
        </span>
        {detail && <span className="block truncate text-[13.5px] leading-4.5 text-ink2" title={e.statusDetail || e.title}>{lineOf(e)}</span>}
      </span>
      {right}
    </>
  );
  return onClick ? (
    <button type="button" onClick={onClick} title={title} className={cx('flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-left hover:bg-well', className)}>{inner}</button>
  ) : (
    <div className={cx('flex items-center gap-2.5', className)}>{inner}</div>
  );
}

export function PersonLink({ id, fallback = 'Someone who left' }: { id: string | null; fallback?: string }) {
  const e = useEmployee(id);
  if (!e) return <span className="text-ink2">{id ? fallback : 'Nobody yet'}</span>;
  return <button type="button" className="font-head font-medium underline decoration-rule decoration-2 underline-offset-3 hover:decoration-pen" onClick={() => openEmployee(e.id)}>{e.name}</button>;
}

/** A select over anything with a name. */
export function Pick({ id, value, onChange, items, none, className, disabled }: { id?: string; value: string | null; onChange: (v: string | null) => void; items: { id: string; name: string }[]; none?: string; className?: string; disabled?: boolean }) {
  return (
    <select id={id} className={cx('field', className)} value={value ?? ''} disabled={disabled} onChange={(e) => onChange(e.target.value || null)}>
      {none !== undefined && <option value="">{none}</option>}
      {items.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
    </select>
  );
}
export const useNamed = (what: 'employees' | 'projects' | 'departments' | 'rooms' | 'floors'): { id: string; name: string }[] => {
  const all = useOffice((s) => s[what]) as Record<string, { id: string; name: string }>;
  return useMemo(() => list(all).sort((a, b) => a.name.localeCompare(b.name)), [all]);
};

/* ---------- tasks ---------- */

export const TASK_LABEL: Record<TaskStatus, string> = { backlog: 'Not assigned', queued: 'Waiting', running: 'Running', review: 'Ready for review', blocked: 'Blocked', done: 'Done', failed: 'Failed', cancelled: 'Cancelled' };
const TASK_LOOK: Record<TaskStatus, string> = {
  backlog: 'bg-well text-ink2', queued: 'bg-well text-ink2', running: 'bg-pen-soft text-pen', review: 'bg-hilite text-[#1d2740]', blocked: 'bg-stamp-soft text-stamp', done: 'bg-marker-soft text-marker', failed: 'bg-stamp-soft text-stamp', cancelled: 'bg-well text-ink3 line-through',
};
export const TaskState = ({ t }: { t: Task }) => <span className={cx('whitespace-nowrap rounded px-1.5 text-[13.5px] leading-5.5', TASK_LOOK[t.status])}>{TASK_LABEL[t.status]}</span>;

export function PriorityMark({ p }: { p: Priority }) {
  if (p === 1) return null;
  return (
    <span className={cx('inline-flex items-center gap-1 whitespace-nowrap text-[13.5px]', p >= 2 ? 'text-stamp' : 'text-ink3')}>
      <Icon name="flag" size={14} />
      {PRIORITY_LABEL[p]}
    </span>
  );
}

/** How long a task has been running, or how long it took. */
export function TaskTime({ t }: { t: Task }) {
  const now = useNow(t.status === 'running' ? 1000 : 60_000);
  if (!t.startedAt || (t.status !== 'running' && !t.finishedAt)) return null;
  return <span className="whitespace-nowrap tabular-nums">{formatDuration((t.finishedAt ? Date.parse(t.finishedAt) : now) - Date.parse(t.startedAt))}</span>;
}

/** Real steps the agent reported. No plan means no bar, not a guess. */
export function Steps({ t, dark, slim }: { t: Task; dark?: boolean; slim?: boolean }) {
  if (!t.steps.length) return null;
  const done = t.steps.filter((s) => s.status === 'done').length;
  return (
    <div role="img" aria-label={`${done} of ${t.steps.length} steps done`} className={cx('flex gap-1', slim ? 'h-1.5' : 'h-2')}>
      {t.steps.map((s) => <span key={s.id} title={s.title} className={cx('flex-1 rounded-full', s.status === 'done' ? (dark ? 'bg-[#5fd6a0]' : 'bg-marker') : s.status === 'active' ? cx('is-busy', dark ? 'bg-[#6fb3ff]' : 'bg-pen') : dark ? 'bg-[#26314a]' : 'bg-rule')} />)}
    </div>
  );
}

/** What can be done with a task right now. Every button is a request to the server. */
export function TaskActions({ t, small = true }: { t: Task; small?: boolean }) {
  const may = useCanManage();
  const running = useOffice((s) => (t.employeeId ? s.employees[t.employeeId]?.currentTaskId : null));
  if (!may) return null;
  const act = (a: 'cancel' | 'retry' | 'prioritise', done: string) => () => attempt(() => api.taskAction(t.id, a), done);
  const open = ['backlog', 'queued', 'running', 'blocked', 'review'].includes(t.status);
  return (
    <div className="flex flex-wrap gap-1.5">
      {t.status === 'review' && <ReviewButtons t={t} />}
      {t.status === 'queued' && running !== t.id && <Button small icon="flag" onClick={act('prioritise', `"${t.title}" goes first now`)}>Do this first</Button>}
      {(t.status === 'blocked' || t.status === 'failed' || t.status === 'cancelled') && t.employeeId && <Button small={small} icon="redo" onClick={act('retry', `"${t.title}" was sent again`)}>{t.status === 'blocked' ? 'Continue' : 'Try again'}</Button>}
      {(t.status === 'backlog' || !t.employeeId) && open && <Button small icon="person" onClick={() => useUi.setState({ dialog: { kind: 'task', taskId: t.id } })}>Assign</Button>}
      {open && t.status !== 'review' && <Button small look="quiet" icon="close" onClick={act('cancel', `"${t.title}" was cancelled`)}>Cancel task</Button>}
    </div>
  );
}

function ReviewButtons({ t }: { t: Task }) {
  const [asking, ask] = useState(false), [note, setNote] = useState('');
  if (asking) return (
    <form className="grid w-full gap-2" onSubmit={(e) => {
      e.preventDefault();
      void attempt(() => api.taskAction(t.id, 'request_changes', note.trim()), 'Your changes were sent').then((r) => r && ask(false));
    }}>
      <label className="grid gap-1 text-[14px]">What should change?
        <textarea className="field min-h-20" autoFocus required maxLength={4000} value={note} onChange={(e) => setNote(e.target.value)} />
      </label>
      <div className="flex gap-1.5">
        <Button small look="primary" type="submit" disabled={!note.trim()}>Send changes</Button>
        <Button small look="quiet" onClick={() => ask(false)}>Back</Button>
      </div>
    </form>
  );
  return (
    <>
      <Button small look="yes" icon="check" onClick={() => attempt(() => api.taskAction(t.id, 'approve'), `"${t.title}" is approved`)}>Approve</Button>
      <Button small icon="pen" onClick={() => ask(true)}>Ask for changes</Button>
    </>
  );
}

/* ---------- history ---------- */

/** Loads older events of one person when a view needs more than what is in memory. */
export function useHistory(employeeId: string, want = 150): { more: () => Promise<void>; end: boolean; loading: boolean } {
  const [end, setEnd] = useState(false), [loading, setLoading] = useState(false);
  const load = async (limit: number) => {
    setLoading(true);
    const first = useOffice.getState().eventsOf[employeeId]?.[0]?.seq;
    const items = await attempt(() => api.events({ employeeId, limit, ...(first ? { before: first } : {}) }));
    if (items) {
      mergeHistory(employeeId, items);
      if (items.length < limit) setEnd(true);
    }
    setLoading(false);
  };
  useEffect(() => {
    const have = useOffice.getState().eventsOf[employeeId]?.length ?? 0;
    if (have < want) void load(want - have);
  }, [employeeId]);
  return { more: () => load(200), end, loading };
}

/* ---------- layout ---------- */

export function Section({ title, right, children, className }: { title: string; right?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cx('grid grid-cols-1 gap-2.5', className)}>
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-[17px]">{title}</h3>
        {right}
      </div>
      {children}
    </section>
  );
}
export function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[8.5rem_1fr] gap-3 text-[14.5px]">
      <dt className="text-ink2">{label}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </div>
  );
}
export const Note = ({ icon = 'warn', children, tone = 'plain' }: { icon?: IconName; children: ReactNode; tone?: 'plain' | 'needs-you' | 'trouble' }) => (
  <div className={cx('flex items-start gap-2 rounded-md px-3 py-2 text-[14.5px]', tone === 'needs-you' ? 'bg-hilite-soft' : tone === 'trouble' ? 'bg-stamp-soft text-stamp' : 'bg-well text-ink2')}>
    <Icon name={icon} size={18} className="mt-0.5 shrink-0" />
    <div className="min-w-0 flex-1">{children}</div>
  </div>
);
