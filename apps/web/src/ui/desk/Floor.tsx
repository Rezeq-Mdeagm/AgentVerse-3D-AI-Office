import { memo, useEffect, useMemo, useState } from 'react';
import { EMPLOYEE_STATUSES, PRIORITY_LABEL, STATUS_LABEL, describeEvent, effortLabel, formatDuration, formatTokens, formatUsd, isStory, oneLine, type Employee, type EmployeeStatus, type FormerEmployee } from '@agentverse/shared';
import { visit, visitRoom } from '../../state/stage.ts';
import { api } from '../../net/api.ts';
import { list, useCanManage, useOffice } from '../../state/office.ts';
import { attempt, connectAi, go, openEmployee, useUi, type DeskPage } from '../../state/ui.ts';
import { Ago, Button, Empty, IconButton, StatusIcon, StatusText, cx } from '../kit.tsx';
import { PersonLink, Section, Steps, useNamed } from '../parts.tsx';
import { Portrait } from '../portrait.tsx';
import { roomOf } from '../../state/where.ts';
import { countText, tone, useCounts } from '../hud/TopBar.tsx';
import { byNeed } from '../parts.tsx';
import { ApprovalCard } from '../windows/ApprovalCard.tsx';
import { ArtifactLine, needsReview } from '../windows/ReviewTab.tsx';
import { TaskCard } from '../windows/WorkTab.tsx';

interface Filters {
  text: string;
  department: string;
  project: string;
  provider: string;
  status: string;
  priority: string;
}
const NONE: Filters = { text: '', department: '', project: '', provider: '', status: '', priority: '' };

/** The big in and out board: everyone, room by room, with what they are doing right now. */
export function Floor() {
  const all = useOffice((s) => s.employees), tasks = useOffice((s) => s.tasks), rooms = useOffice((s) => s.rooms), floors = useOffice((s) => s.floors), meetings = useOffice((s) => s.meetings);
  const [f, setF] = useState(NONE), may = useCanManage(), n = useCounts();
  const people = useMemo(() => {
    const q = f.text.trim().toLowerCase();
    return list(all).filter((e) => {
      const t = e.currentTaskId ? tasks[e.currentTaskId] : undefined;
      return (!q || `${e.name} ${e.title} ${e.statusDetail} ${t?.title ?? ''}`.toLowerCase().includes(q)) && (!f.department || e.departmentId === f.department) && (!f.project || e.projectId === f.project) && (!f.provider || e.provider === f.provider) && (!f.status || e.status === f.status) && (!f.priority || (!!t && String(t.priority) === f.priority));
    }).sort(byNeed(tone));
  }, [all, tasks, f]);
  const groups = useMemo(() => {
    const g = new Map<string | null, Employee[]>();
    for (const e of people) {
      const k = roomOf(e, { rooms, floors, meetings })?.id ?? null;
      g.set(k, [...(g.get(k) ?? []), e]);
    }
    const rank = (id: string | null) => (id === null ? 2 : rooms[id]!.kind === 'lobby' ? 0 : 1);
    return [...g].sort(([a], [b]) => rank(a) - rank(b) || (a && b ? rooms[a]!.name.localeCompare(rooms[b]!.name) : 0));
  }, [people, rooms, floors, meetings]);
  const many = Object.keys(floors).length > 1;
  const away = list(all).filter((e) => e.role === 'staff' && e.status === 'offline' && e.sessionId);
  return (
    <div className="grid gap-5">
      <Facts />
      <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_23.5rem]">
        <section aria-label="Employees" className="grid grid-cols-1 gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="font-head text-[17px]">{countText(n)}</p>
            {may && (
              <div className="flex gap-2">
                {away.length > 1 && <Button small icon="link" onClick={() => attempt(async () => {
                  const r = await Promise.allSettled(away.map((e) => api.session(e.id, 'reconnect')));
                  const bad = r.filter((x) => x.status === 'rejected').length;
                  if (bad) throw new Error(`${away.length - bad} of ${away.length} are connected. The others show what went wrong.`);
                }, 'Everyone is connected')}>Reconnect {away.length} people</Button>}
                <Button small icon="terminal" onClick={() => useUi.setState({ dialog: { kind: 'session' } })}>New session</Button>
                <Button small look="primary" icon="plus" onClick={() => useUi.setState({ dialog: { kind: 'hire' } })}>Hire someone</Button>
              </div>
            )}
          </div>
          <Statuses f={f} set={setF} />
          <FilterRow f={f} set={setF} />
          {groups.map(([id, people]) => (
            <div key={id ?? 'none'} className="@container overflow-hidden rounded-lg border border-rule bg-sheet">
              <h2 className="flex items-center gap-2 border-b border-rule bg-well px-4 py-1 text-[16px]"><span className="size-3 rounded-sm" style={{ background: id ? rooms[id]!.color : 'var(--c-ink3)' }} />{id ? rooms[id]!.name : 'No desk yet'}{id && many && <span className="font-sans text-[13.5px] font-normal text-ink2">{floors[rooms[id]!.floorId]?.name}</span>}{id && <span className="ml-auto"><IconButton icon="walk" label={`Go to ${rooms[id]!.name}`} onClick={() => visitRoom(id)} /></span>}</h2>
              <ul>{people.map((e) => <Row key={e.id} e={e} />)}</ul>
            </div>
          ))}
          {!people.length && (n.total ? <Empty title="Nobody matches these filters"><Button small onClick={() => setF(NONE)}>Remove the filters</Button></Empty> : <Empty title="Your office is empty"><p>Connect an AI first. The sessions you already have move in by themselves, and you can hire people.</p><Button look="primary" icon="plus" className="mt-3" onClick={() => connectAi()}>Connect Claude, ChatGPT, Gemini…</Button></Empty>)}
          <Former />
        </section>
        <NeedsYou />
      </div>
    </div>
  );
}

/** How many people are in each state. Pressing one shows only them. */
function Statuses({ f, set }: { f: Filters; set: (f: Filters) => void }) {
  const all = useOffice((s) => s.employees);
  const n = useMemo(() => {
    const c = new Map<EmployeeStatus, number>();
    for (const e of list(all)) c.set(e.status, (c.get(e.status) ?? 0) + 1);
    return c;
  }, [all]);
  // These three are always listed, because they are the first thing a CEO asks about.
  const shown = EMPLOYEE_STATUSES.filter((s) => n.get(s) || f.status === s || s === 'working' || s === 'waiting_input' || s === 'waiting_approval');
  const order = ['waiting_approval', 'waiting_input', 'error', 'blocked', 'working', 'generating', 'executing', 'thinking', 'meeting', 'completed', 'paused', 'idle', 'offline'];
  return (
    <div className="flex flex-wrap gap-1.5" role="group" aria-label="Show only one status">
      {shown.sort((a, b) => order.indexOf(a) - order.indexOf(b)).map((s) => (
        <button key={s} type="button" aria-pressed={f.status === s} onClick={() => set({ ...f, status: f.status === s ? '' : s })} className={cx('flex min-h-8 items-center gap-1.5 rounded-full border py-0.5 pl-1 pr-3 text-[14.5px]', f.status === s ? 'border-pen bg-pen-soft' : 'border-rule bg-sheet hover:bg-well', !n.get(s) && 'text-ink3')}>
          <StatusIcon status={s} size={20} />{s === 'offline' ? 'Resting' : STATUS_LABEL[s]} <b className="font-head font-semibold tabular-nums">{n.get(s) ?? 0}</b>
        </button>
      ))}
    </div>
  );
}

function FilterRow({ f, set }: { f: Filters; set: (f: Filters) => void }) {
  const departments = useNamed('departments'), projects = useNamed('projects'), providers = useOffice((s) => s.providers);
  const [open, setOpen] = useState(false), used = Object.entries(f).filter(([k, v]) => k !== 'text' && v).length;
  const Sel = ({ k, label, items }: { k: keyof Filters; label: string; items: { id: string; name: string }[] }) => (
    <select aria-label={label} className={cx('field w-auto! max-w-44 py-1!', f[k] && 'border-pen!', !open && 'max-sm:hidden')} value={f[k]} onChange={(e) => set({ ...f, [k]: e.target.value })}><option value="">{label}</option>{items.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}</select>
  );
  return (
    <div className="flex flex-wrap items-center gap-2" role="search">
      <input type="search" aria-label="Search employees" placeholder="Name, job or task" className="field w-48! py-1!" value={f.text} onChange={(e) => set({ ...f, text: e.target.value })} />
      <Button small className="sm:hidden" aria-expanded={open} onClick={() => setOpen(!open)}>{used ? `Filters (${used})` : 'Filters'}</Button>
      {Sel({ k: 'department', label: 'Department', items: departments })}
      {Sel({ k: 'project', label: 'Project', items: projects })}
      {Sel({ k: 'provider', label: 'Runs on', items: list(providers).map((p) => ({ id: p.id, name: p.label })) })}
      {Sel({ k: 'priority', label: 'Task priority', items: ([3, 2, 1, 0] as const).map((p) => ({ id: String(p), name: PRIORITY_LABEL[p] })) })}
      {Object.values(f).some(Boolean) && <Button small look="quiet" onClick={() => set(NONE)}>Remove filters</Button>}
    </div>
  );
}

const Row = memo(function Row({ e }: { e: Employee }) {
  const t = useOffice((s) => (e.currentTaskId ? s.tasks[e.currentTaskId] : undefined)), project = useOffice((s) => (e.projectId ? s.projects[e.projectId] : undefined));
  const provider = useOffice((s) => s.providers[e.provider]);
  const open = t && !['done', 'cancelled'].includes(t.status) ? t : undefined;
  return (
    <li className={cx('grid grid-cols-[2.75rem_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 border-b border-rule px-4 py-2.5 last:border-0 @lg:grid-cols-[2.75rem_minmax(0,11.5rem)_minmax(0,1fr)_auto] @3xl:grid-cols-[2.75rem_minmax(8.5rem,12rem)_minmax(0,1fr)_minmax(7rem,12rem)_auto]', tone(e) === 'needs-you' && 'bg-hilite-soft')}>
      <Portrait tool={e.provider} look={e.appearance} size={44} />
      <div className="min-w-0">
        <button type="button" onClick={() => openEmployee(e.id)} className="block max-w-full truncate font-head text-[16.5px] font-semibold leading-5.5 hover:underline">{e.name}</button>
        <p className="flex items-center gap-1.5 truncate text-[14px] text-ink2"><span className="truncate" title={e.title}>{e.title}</span></p>
      </div>
      <div className="order-4 col-span-3 min-w-0 @lg:order-none @lg:col-span-1">
        <p className="flex items-baseline gap-2 text-[14.5px]"><StatusText e={e} className="font-medium" /><span className="hidden text-[13.5px] text-ink3 2xl:inline"><Ago at={e.statusSince} /></span></p>
        <p className="truncate text-[14.5px] text-ink2" title={e.statusDetail}>{e.status === 'offline' ? (e.role === 'staff' ? (e.sessionId ? 'The session is kept' : 'Starts with your first message') : e.role === 'lead' ? 'At the front desk' : <>Last active <Ago at={e.statusSince} /></>) : e.statusDetail}</p>
      </div>
      <div className={cx('order-5 col-span-3 min-w-0 gap-1 text-[14px] @lg:col-start-2 @3xl:order-none @3xl:col-span-1 @3xl:col-start-auto', open ? 'grid' : 'hidden @3xl:grid')}>
        {open ? <><p className="truncate" title={open.title}>{open.title}</p><Steps t={open} slim /></> : <p className="truncate text-ink3">No open task</p>}
        <p className="truncate text-[13px] text-ink3">{[e.role === 'staff' ? project?.name : '', provider?.label, e.model, e.effort ? `${effortLabel(e.effort).toLowerCase()} effort` : ''].filter(Boolean).join(', ')}</p>
      </div>
      <div className="flex justify-self-end">
        <IconButton icon="chat" label={`Talk to ${e.name}`} onClick={() => openEmployee(e.id)} />
        <IconButton icon="walk" label={`Go to ${e.name}`} onClick={() => visit(e.id)} />
      </div>
    </li>
  );
});

/** People who left are not gone: their session, history and files are still here. */
function Former() {
  const n = useOffice((s) => Object.keys(s.employees).length), may = useCanManage();
  const [people, setPeople] = useState<FormerEmployee[]>([]);
  useEffect(() => {
    let on = true;
    void api.former().then((r) => on && setPeople(r), () => undefined);
    return () => {
      on = false;
    };
  }, [n]);
  if (!people.length) return null;
  return (
    <details className="rounded-lg border border-rule bg-sheet">
      <summary className="cursor-pointer px-4 py-2 font-head text-[16px] font-medium">People who left ({people.length})</summary>
      <ul className="border-t border-rule">
        {people.map((p) => (
          <li key={p.id} className="flex items-center gap-3 border-b border-rule px-4 py-2 last:border-0">
            <Portrait tool={p.provider} look={p.appearance} size={36} />
            <div className="min-w-0 flex-1">
              <p className="truncate font-head font-medium">{p.name}</p>
              <p className="truncate text-[14px] text-ink2">{p.title}, left <Ago at={p.leftAt} />, {p.tasksDone} {p.tasksDone === 1 ? 'task' : 'tasks'} done{p.hasSession ? '' : ', without a session'}</p>
            </div>
            {may && <Button small icon="redo" className="[&_svg]:-scale-x-100" onClick={() => attempt(() => api.bringBack(p.id), `${p.name} is back in the office`)}>Bring back</Button>}
          </li>
        ))}
      </ul>
    </details>
  );
}

/* ---------- the numbers ---------- */

function Facts() {
  const employees = useOffice((s) => s.employees), sessions = useOffice((s) => s.sessions), tasks = useOffice((s) => s.tasks), projects = useOffice((s) => s.projects);
  const f = useMemo(() => {
    const people = list(employees), t = list(tasks), done = t.filter((x) => x.status === 'done');
    const times = done.filter((x) => x.startedAt && x.finishedAt).map((x) => Date.parse(x.finishedAt!) - Date.parse(x.startedAt!));
    return {
      people: people.length, sessions: list(sessions).filter((s) => ['ready', 'running', 'paused'].includes(s.state)).length, projects: list(projects).filter((p) => p.status === 'active').length,
      done: done.length, failed: t.filter((x) => x.status === 'failed').length, mean: times.length ? times.reduce((a, b) => a + b, 0) / times.length : null,
      tokens: people.reduce((n, e) => n + e.stats.inputTokens + e.stats.outputTokens, 0), cost: people.reduce((n, e) => n + e.stats.costUsd, 0), unknown: people.some((e) => e.stats.costIncomplete),
    };
  }, [employees, sessions, tasks, projects]);
  const Fact = ({ n, label, to }: { n: string; label: string; to: DeskPage }) => <button type="button" onClick={() => go('desk', to)} className="flex items-baseline gap-1.5 rounded px-1.5 py-0.5 hover:bg-sheet"><b className="font-head text-[21px] font-semibold tabular-nums">{n}</b><span className="text-[15px] text-ink2">{label}</span></button>;
  const many = (k: number, one: string, more: string) => (k === 1 ? one : more);
  return (
    <div className="-mx-1.5 flex flex-wrap gap-x-4 gap-y-1">
      <Fact n={String(f.people)} label={many(f.people, 'employee', 'employees')} to="floor" />
      <Fact n={String(f.sessions)} label={many(f.sessions, 'open session', 'open sessions')} to="floor" />
      <Fact n={String(f.projects)} label={many(f.projects, 'active project', 'active projects')} to="projects" />
      <Fact n={String(f.done)} label={`${many(f.done, 'task', 'tasks')} done${f.mean ? `, ${formatDuration(f.mean)} on average` : ''}`} to="tasks" />
      <Fact n={String(f.failed)} label="failed" to="tasks" />
      <Fact n={formatTokens(f.tokens)} label={`tokens, ${f.cost < 0.01 ? '' : 'about '}${formatUsd(f.cost)}${f.unknown ? ' and more' : ''}`} to="usage" />
    </div>
  );
}

/* ---------- what waits for you, and what just happened ---------- */

function NeedsYou() {
  const approvals = useOffice((s) => s.approvals), tasks = useOffice((s) => s.tasks), artifacts = useOffice((s) => s.artifacts), events = useOffice((s) => s.events);
  const open = useMemo(() => list(approvals).filter((a) => a.status === 'pending').sort((a, b) => a.createdAt.localeCompare(b.createdAt)), [approvals]);
  const ready = useMemo(() => list(tasks).filter((t) => t.status === 'review'), [tasks]), fresh = useMemo(() => list(artifacts).filter(needsReview).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)), [artifacts]);
  const latest = useMemo(() => events.filter(isStory).slice(-14).reverse(), [events]);
  const count = open.length + ready.length + fresh.length;
  return (
    <aside className="grid min-w-0 grid-cols-1 content-start gap-6">
      <Section title={count ? 'Needs you' : 'Nothing needs you'} right={count > 0 && <Button small look="quiet" onClick={() => go('desk', 'review')}>See all {count}</Button>}>
        {open.slice(0, 4).map((a) => <ApprovalCard key={a.id} a={a} named />)}
        {ready.slice(0, 3).map((t) => <div key={t.id} className="rounded-md bg-sheet"><TaskCard t={t} who={<PersonLink id={t.employeeId} />} /></div>)}
        {fresh.length > 0 && <div className="rounded-lg border border-rule bg-sheet p-1.5">{fresh.slice(0, 5).map((a) => <ArtifactLine key={a.id} a={a} who />)}</div>}
        {!count && <p className="text-ink2">Requests for permission, questions and finished work show up here.</p>}
      </Section>
      <Section title="Just now" right={<Button small look="quiet" onClick={() => go('desk', 'activity')}>See everything</Button>}>
        <ul className="grid gap-2 text-[14.5px]">
          {latest.map((e) => <li key={e.seq} className="flex items-baseline gap-2"><span className="min-w-0 flex-1 break-words">{e.employeeId && <><PersonLink id={e.employeeId} /> </>}<span className="text-ink2">{oneLine(describeEvent(e), 130)}</span></span><span className="shrink-0 text-[13px] text-ink3"><Ago at={e.at} /></span></li>)}
          {!latest.length && <li className="text-ink2">Quiet so far.</li>}
        </ul>
      </Section>
    </aside>
  );
}
