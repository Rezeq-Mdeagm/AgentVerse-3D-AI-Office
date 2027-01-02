import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { PRIORITY_LABEL, clip, describeEvent, inWords, isStory, oneLine, wayName, type AgentEvent, type EventType, type Project, type Task, type TaskStatus } from '@agentverse/shared';
import { api } from '../../net/api.ts';
import { list, useCanManage, useOffice } from '../../state/office.ts';
import { useScores } from '../../state/scores.ts';
import { ask, attempt, openEmployee, openWindow, toast, useUi } from '../../state/ui.ts';
import { Crest } from '../crest.tsx';
import { Ago, Button, Choice, Empty, IconButton, cx, useNow } from '../kit.tsx';
import { Fact, PersonLink, Section, useNamed } from '../parts.tsx';
import { Portrait } from '../portrait.tsx';
import { ApprovalCard } from '../windows/ApprovalCard.tsx';
import { MEETING_STATE } from '../windows/MeetingWindow.tsx';
import { ArtifactLine, needsReview } from '../windows/ReviewTab.tsx';
import { TaskCard } from '../windows/WorkTab.tsx';

const Filter = ({ label, value, onChange, items }: { label: string; value: string; onChange: (v: string) => void; items: { id: string; name: string }[] }) => (
  <select aria-label={label} className={cx('field w-auto! max-w-48 py-1!', value && 'border-pen!')} value={value} onChange={(e) => onChange(e.target.value)}><option value="">{label}</option>{items.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}</select>
);

/* ---------- tasks ---------- */

const COLUMNS: { title: string; of: TaskStatus[]; empty: string }[] = [
  { title: 'Not assigned', of: ['backlog'], empty: 'Every task has someone' },
  { title: 'Waiting', of: ['queued'], empty: 'No queue' },
  { title: 'Running', of: ['running'], empty: 'Nobody is on a task' },
  { title: 'Your turn', of: ['review', 'blocked'], empty: 'Nothing is stuck' },
  { title: 'Finished', of: ['done', 'failed', 'cancelled'], empty: 'Nothing finished yet' },
];

export function TasksPage() {
  const all = useOffice((s) => s.tasks), may = useCanManage();
  const people = useNamed('employees'), projects = useNamed('projects');
  const [who, setWho] = useState(''), [project, setProject] = useState(''), [priority, setPriority] = useState(''), [text, setText] = useState('');
  const shown = useMemo(() => list(all).filter((t) => (!who || t.employeeId === who) && (!project || t.projectId === project) && (!priority || String(t.priority) === priority) && (!text.trim() || `${t.title} ${t.details}`.toLowerCase().includes(text.trim().toLowerCase()))), [all, who, project, priority, text]);
  const order = (c: (typeof COLUMNS)[number]) => (a: Task, b: Task) => (c.title === 'Finished' ? (b.finishedAt ?? b.createdAt).localeCompare(a.finishedAt ?? a.createdAt) : b.priority - a.priority || a.createdAt.localeCompare(b.createdAt));
  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <input type="search" aria-label="Search tasks" placeholder="Search tasks" className="field w-48! py-1!" value={text} onChange={(e) => setText(e.target.value)} />
        <Filter label="Who" value={who} onChange={setWho} items={people} />
        <Filter label="Project" value={project} onChange={setProject} items={projects} />
        <Filter label="Priority" value={priority} onChange={setPriority} items={([3, 2, 1, 0] as const).map((p) => ({ id: String(p), name: PRIORITY_LABEL[p] }))} />
        {may && <Button small look="primary" icon="plus" className="ml-auto" onClick={() => useUi.setState({ dialog: { kind: 'task', ...(who ? { employeeId: who } : {}), ...(project ? { projectId: project } : {}) } })}>New task</Button>}
      </div>
      <div className="grid items-start gap-3.5 lg:-mr-7 lg:auto-cols-[minmax(11.75rem,1fr)] lg:grid-flow-col lg:grid-cols-none lg:overflow-x-auto lg:pb-4 lg:pr-7">
        {COLUMNS.map((c) => {
          const mine = shown.filter((t) => c.of.includes(t.status)).sort(order(c));
          return (
            <section key={c.title} aria-label={c.title} className="grid grid-cols-1 content-start gap-2">
              <h2 className="flex items-baseline gap-2 text-[17px]">{c.title}<span className="text-[15px] text-ink2">{mine.length || ''}</span></h2>
              {mine.slice(0, 40).map((t) => <div key={t.id} className="group relative rounded-md bg-sheet"><TaskCard t={t} who={<PersonLink id={t.employeeId} />} under={c.title} />{may && t.status !== 'running' && <TaskTools t={t} />}</div>)}
              {!mine.length && <p className="rounded-md border border-dashed border-rule px-3 py-4 text-center text-ink2">{c.empty}</p>}
              {mine.length > 40 && <p className="text-ink2">and {mine.length - 40} older ones</p>}
            </section>
          );
        })}
      </div>
    </div>
  );
}
function TaskTools({ t }: { t: Task }) {
  const over = ['done', 'failed', 'cancelled'].includes(t.status);
  return (
    <div className="absolute bottom-1.5 right-1.5 flex opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100 [@media(pointer:coarse)]:opacity-100">
      {!over && <IconButton icon="pen" label="Change this task" onClick={() => useUi.setState({ dialog: { kind: 'task', taskId: t.id } })} />}
      <IconButton icon="trash" label="Delete this task" onClick={() => ask({ title: 'Delete this task?', body: `"${t.title}" disappears from the board. Files made for it stay.`, action: 'Delete task', danger: true, run: () => attempt(() => api.removeTask(t.id), 'The task is deleted').then(() => undefined) })} />
    </div>
  );
}

/* ---------- projects ---------- */

export function ProjectsPage() {
  const all = useOffice((s) => s.projects), may = useCanManage();
  const items = useMemo(() => list(all).sort((a, b) => +(a.status === 'done') - +(b.status === 'done') || a.name.localeCompare(b.name)), [all]);
  return (
    <div className="grid gap-4">
      {may && <div className="flex justify-end"><Button small look="primary" icon="plus" onClick={() => useUi.setState({ dialog: { kind: 'project' } })}>New project</Button></div>}
      {!items.length && <Empty title="No projects yet">A project is a folder that agents work in, with a description they all read.</Empty>}
      <div className="grid gap-4 xl:grid-cols-2">{items.map((p) => <ProjectCard key={p.id} p={p} />)}</div>
    </div>
  );
}

function ProjectCard({ p }: { p: Project }) {
  const people = useOffice((s) => s.employees), tasks = useOffice((s) => s.tasks), may = useCanManage();
  const team = list(people).filter((e) => e.projectId === p.id), mine = list(tasks).filter((t) => t.projectId === p.id);
  const n = (...s: TaskStatus[]) => mine.filter((t) => s.includes(t.status)).length;
  const parts = [{ k: 'done', n: n('done'), c: 'bg-marker' }, { k: 'running', n: n('running'), c: 'bg-pen' }, { k: 'waiting for you', n: n('review', 'blocked'), c: 'bg-hilite' }, { k: 'waiting', n: n('queued', 'backlog'), c: 'bg-ink3/50' }, { k: 'failed', n: n('failed'), c: 'bg-stamp' }].filter((x) => x.n);
  return (
    <article className="grid content-start gap-3 rounded-lg border border-rule bg-sheet p-4">
      <header className="flex items-start gap-3">
        <span className="mt-1 h-9 w-2 shrink-0 rounded-full" style={{ background: p.color }} />
        <div className="min-w-0 flex-1"><h2 className="break-words text-[19px]">{p.name}</h2><p className="text-[14.5px] text-ink2">{{ active: 'Active', paused: 'On hold', done: 'Done' }[p.status]}</p></div>
        {may && <IconButton icon="pen" label={`Change ${p.name}`} onClick={() => useUi.setState({ dialog: { kind: 'project', id: p.id } })} />}
        {may && <IconButton icon="trash" label={`Remove ${p.name}`} onClick={() => ask({ title: `Remove ${p.name}?`, body: `The project leaves the office. Its folder and everything in it stay: ${p.workspacePath}`, action: 'Remove project', danger: true, run: () => attempt(() => api.removeProject(p.id)).then((r) => { if (r) toast({ tone: 'plain', title: `${p.name} was removed`, body: `The folder is still there: ${r.workspacePath}` }, 9000); }) })} />}
      </header>
      {p.description && <p className="whitespace-pre-wrap break-words">{p.description}</p>}
      <dl className="grid gap-1.5"><Fact label="Folder"><span className="select-all break-all font-mono text-[13px]">{p.workspacePath}</span></Fact></dl>
      {mine.length > 0 && (
        <div className="grid gap-1.5">
          <div className="flex h-2.5 gap-0.5 overflow-hidden rounded-full" aria-hidden>{parts.map((x) => <span key={x.k} className={x.c} style={{ flexGrow: x.n }} />)}</div>
          <p className="text-[14px] text-ink2">{parts.map((x) => `${x.n} ${x.k}`).join(', ')}</p>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {team.map((e) => <button key={e.id} type="button" title={`${e.name}, ${e.title}`} onClick={() => openEmployee(e.id)} className="flex items-center gap-1.5 rounded-md border border-rule py-0.5 pl-0.5 pr-2 hover:bg-well"><Portrait tool={e.provider} look={e.appearance} size={26} />{e.name}</button>)}
        {!team.length && <span className="text-ink2">Nobody is on this project</span>}
        {may && <Button small look="quiet" icon="plus" onClick={() => useUi.setState({ dialog: { kind: 'task', projectId: p.id } })}>Add a task</Button>}
      </div>
    </article>
  );
}

/* ---------- decisions ---------- */

export function ReviewPage() {
  const approvals = useOffice((s) => s.approvals), tasks = useOffice((s) => s.tasks), arts = useOffice((s) => s.artifacts), people = useNamed('employees');
  const [who, setWho] = useState(''), [kind, setKind] = useState('');
  const open = useMemo(() => list(approvals).filter((a) => a.status === 'pending' && (!who || a.employeeId === who)).sort((a, b) => a.createdAt.localeCompare(b.createdAt)), [approvals, who]);
  const ready = list(tasks).filter((t) => t.status === 'review' && (!who || t.employeeId === who));
  const files = useMemo(() => list(arts).filter((a) => (!who || a.employeeId === who) && (!kind || a.kind === kind)).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)), [arts, who, kind]);
  const fresh = files.filter(needsReview), rest = files.filter((a) => !needsReview(a));
  return (
    <div className="grid gap-7">
      <div className="flex flex-wrap gap-2"><Filter label="Who" value={who} onChange={setWho} items={people} /><Filter label="Kind of file" value={kind} onChange={setKind} items={[['code', 'Code'], ['image', 'Images'], ['document', 'Documents'], ['report', 'Reports'], ['web', 'Web pages'], ['data', 'Data'], ['file', 'Other files']].map(([id, name]) => ({ id: id!, name: name! }))} /></div>
      {!open.length && !ready.length && !fresh.length && <Empty title="Nothing waits for you">When an agent asks for permission, has a question or hands something in, you decide here.</Empty>}
      {open.length > 0 && <Section title="Requests"><div className="grid items-start gap-3 xl:grid-cols-2">{open.map((a) => <ApprovalCard key={a.id} a={a} named />)}</div></Section>}
      {ready.length > 0 && <Section title="Finished tasks"><div className="grid items-start gap-3 xl:grid-cols-2">{ready.map((t) => <div key={t.id} className="rounded-md bg-sheet"><TaskCard t={t} who={<PersonLink id={t.employeeId} />} /></div>)}</div></Section>}
      {fresh.length > 0 && <Section title="Handed in"><div className="rounded-lg border border-rule bg-sheet p-1.5">{fresh.map((a) => <ArtifactLine key={a.id} a={a} who />)}</div></Section>}
      {rest.length > 0 && <Section title="All files"><div className="rounded-lg border border-rule bg-sheet p-1.5">{rest.slice(0, 150).map((a) => <ArtifactLine key={a.id} a={a} who />)}</div></Section>}
    </div>
  );
}

/* ---------- activity ---------- */

const GROUPS: { id: string; label: string; types: EventType[] | null }[] = [
  { id: 'story', label: 'The story', types: null },
  { id: 'messages', label: 'Messages', types: ['message.sent', 'message.reply', 'meeting.spoke'] },
  { id: 'work', label: 'Files and commands', types: ['tool.started', 'file.changed', 'artifact.saved'] },
  { id: 'tasks', label: 'Tasks', types: ['task.created', 'task.started', 'task.finished', 'blocker.reported'] },
  { id: 'team', label: 'Teamwork', types: ['handoff', 'colleague.asked', 'artifact.shared', 'meeting.started', 'meeting.ended'] },
  { id: 'trouble', label: 'Problems', types: ['session.failed', 'blocker.reported', 'notice', 'turn.ended'] },
];

export function ActivityPage() {
  const live = useOffice((s) => s.events), people = useNamed('employees');
  const [group, setGroup] = useState('story'), [who, setWho] = useState(''), [older, setOlder] = useState<AgentEvent[]>([]), [end, setEnd] = useState(false), [busy, setBusy] = useState(false);
  const types = GROUPS.find((g) => g.id === group)!.types;
  const load = async (before?: number) => {
    setBusy(true);
    const r = await attempt(() => api.events({ limit: 200, ...(who ? { employeeId: who } : {}), ...(types ? { types: types.join() } : {}), ...(before ? { before } : {}) }));
    if (r) {
      setOlder((o) => (before ? [...r, ...o] : r));
      setEnd(r.length < 200);
    }
    setBusy(false);
  };
  useEffect(() => {
    setOlder([]);
    void load();
  }, [group, who]);
  const now = useNow(15_000);
  const shown = useMemo(() => {
    const all = new Map([...older, ...live].map((e) => [e.seq, e]));
    return [...all.values()].filter((e) => (!who || e.employeeId === who) && (types ? types.includes(e.type) && !(group === 'trouble' && ((e.type === 'turn.ended' && (e.outcome === 'success' || e.outcome === 'interrupted')) || (e.type === 'notice' && e.level === 'info'))) : isStory(e))).sort((a, b) => b.seq - a.seq);
  }, [older, live, who, group]);
  const days: { day: string; items: AgentEvent[] }[] = [];
  for (const e of shown) {
    const day = new Date(e.at).toDateString();
    if (days[days.length - 1]?.day !== day) days.push({ day, items: [] });
    days[days.length - 1]!.items.push(e);
  }
  const dayName = (d: string): ReactNode => (d === new Date(now).toDateString() ? 'Today' : d === new Date(now - 86_400_000).toDateString() ? 'Yesterday' : new Date(d).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' }));
  return (
    <div className="grid max-w-[70rem] gap-4">
      <div className="flex flex-wrap items-center gap-2"><Choice label="Show" value={group} options={GROUPS} onChange={setGroup} /><Filter label="Who" value={who} onChange={setWho} items={people} /></div>
      {days.map((d) => (
        <section key={d.day} className="grid gap-1">
          <h2 className="sticky -top-3 z-10 bg-paper py-1.5 text-[17px]">{dayName(d.day)}</h2>
          <ul className="overflow-hidden rounded-lg border border-rule bg-sheet">
            {d.items.map((e) => <li key={e.seq} className="grid grid-cols-[4.2rem_minmax(0,1fr)] gap-x-3 border-b sm:grid-cols-[4.2rem_minmax(5rem,8rem)_minmax(0,1fr)] border-rule px-4 py-1.5 last:border-0"><time dateTime={e.at} className="text-[14px] tabular-nums text-ink3">{new Date(e.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</time><span className="truncate">{e.employeeId ? <PersonLink id={e.employeeId} /> : 'Office'}</span><span className="break-words text-ink2 max-sm:col-start-2">{oneLine(describeEvent(e), 400)}</span></li>)}
          </ul>
        </section>
      ))}
      {!shown.length && !busy && <Empty title="Nothing here yet">What your agents do is written down here as it happens.</Empty>}
      {!end && shown.length > 0 && <Button className="justify-self-start" disabled={busy} onClick={() => load(older[0]?.seq ?? shown[shown.length - 1]!.seq)}>{busy ? 'Loading…' : 'Load older events'}</Button>}
    </div>
  );
}

/* ---------- meetings ---------- */

/** Which AI gave the answers you liked best. */
function Scoreboard({ judged }: { judged: boolean }) {
  const scores = useScores((s) => s.scores), max = scores[0]?.wins ?? 0;
  if (!scores.length) return judged ? <p className="text-ink2">Open a council and choose the best answer. This page then shows which AI you like best.</p> : null;
  return (
    <Section title="Whose answers you liked best">
      <table className="w-full max-w-[40rem]">
        <thead className="sr-only"><tr><th>AI</th><th>Best answers</th><th>Councils</th></tr></thead>
        <tbody>
          {scores.map((s) => (
            <tr key={s.provider} title={`${wayName(s.provider)}: ${s.wins} of ${s.councils} ${s.councils === 1 ? 'council' : 'councils'}`}>
              <th scope="row" className="w-[12rem] py-1 pr-3 text-left font-normal"><span className="flex min-w-0 items-center gap-2"><Crest tool={s.provider} size={22} /><span className="truncate">{wayName(s.provider)}</span></span></th>
              <td className="py-1"><span className="flex items-center gap-2"><span className="h-4 rounded-r-[4px]" style={{ width: max && s.wins ? `calc((100% - 2rem) * ${s.wins / max})` : 2, background: 'var(--c-chart)' }} /><span className="text-[15px] tabular-nums">{s.wins}</span></span></td>
              <td className="w-[7.5rem] py-1 pl-2 text-right text-[14px] text-ink2">of {s.councils} {s.councils === 1 ? 'council' : 'councils'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Section>
  );
}

export function MeetingsPage() {
  const all = useOffice((s) => s.meetings), people = useOffice((s) => s.employees), may = useCanManage();
  const items = useMemo(() => list(all).sort((a, b) => b.createdAt.localeCompare(a.createdAt)), [all]);
  return (
    <div className="grid max-w-[60rem] gap-4">
      {may && <div className="flex justify-end gap-2"><Button small icon="people" onClick={() => useUi.setState({ dialog: { kind: 'meeting', council: true } })}>Ask a council</Button><Button small look="primary" icon="plus" onClick={() => useUi.setState({ dialog: { kind: 'meeting' } })}>Call a meeting</Button></div>}
      <Scoreboard judged={items.some((m) => m.kind === 'council' && m.status === 'ended')} />
      {!items.length && <Empty title="No meetings yet">In a meeting, agents hear each other. Each one speaks from its own session, and the first one sums up. A council asks them all the same question and puts the answers side by side.</Empty>}
      <ul className="grid gap-3">
        {items.map((m) => (
          <li key={m.id}>
            <button type="button" onClick={() => openWindow('meeting', m.id)} className="grid w-full gap-1.5 rounded-lg border border-rule bg-sheet p-4 text-left hover:border-pen">
              <span className="flex items-baseline justify-between gap-3"><b className="font-head text-[17px] font-semibold">{m.kind === 'council' && <span className="mr-2 rounded bg-pen-soft px-1.5 text-[13px] font-medium uppercase tracking-wide">Council</span>}{m.topic}</b><span className={cx('shrink-0 text-[14px]', m.status === 'active' || m.status === 'gathering' ? 'text-pen' : m.status === 'failed' ? 'text-stamp' : 'text-ink2')}>{MEETING_STATE[m.status]}, <Ago at={m.createdAt} /></span></span>
              <span className="flex flex-wrap items-center gap-1.5">{m.participantIds.map((id) => people[id] && <span key={id} className="flex items-center gap-1"><Portrait tool={people[id].provider} look={people[id].appearance} size={24} />{people[id].name}</span>)}</span>
              {(m.summary || m.error) && <span className="line-clamp-2 text-ink2">{clip(inWords(m.summary ?? m.error!), 300)}</span>}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
