import { useEffect, useMemo, useRef, useState } from 'react';
import { PRIORITY_LABEL, ROOM_KINDS, baseName, randomAppearance, statusLabel, titleOfAgent, type AgentFile, type Appearance, type Autonomy, type Employee, type FoundSession, type Priority, type RoomKind, type Suggestion } from '@agentverse/shared';
import { ApiFailure, api, type Folders } from '../../net/api.ts';
import { list, useOffice } from '../../state/office.ts';
import { visit, visitRoom } from '../../state/stage.ts';
import { attempt, go, openEmployee, openWindow, toast, useUi, type Dialog } from '../../state/ui.ts';
import { floorsOf } from '../../state/where.ts';
import { AttachButton, AttachList, DropZone, onPasteFiles, useAttachments } from '../attach.tsx';
import { AiPick, useAis } from '../ais.tsx';
import { Badges } from '../badges.tsx';
import { AutonomyPick, EffortPick, LookEditor, ModelPick } from '../forms.tsx';
import { HUMOR } from '../windows/Profile.tsx';
import { Icon } from '../icons.tsx';
import { Ago, Button, Choice, Field, Rich, Switch, cx } from '../kit.tsx';
import { Note, Pick, useEmployee, useNamed } from '../parts.tsx';
import { Portrait } from '../portrait.tsx';
import { soon } from '../soon.tsx';
import { ConnectAi } from './ConnectAi.tsx';
import { DialogForm, Modal, closeDialog } from './Modal.tsx';
import { SwitchAi } from './SwitchAi.tsx';

// These two bring parts of the game along, which nobody needs who only works at the dashboard.
const Photo = soon(() => import('./Photo.tsx'));
const BugHunt = soon(() => import('./BugHunt.tsx'));

export default function Dialogs() {
  const d = useUi((s) => s.dialog), ais = useUi((s) => s.ais), c = useUi((s) => s.confirm);
  return (
    <>
      {d && <One key={JSON.stringify({ ...d, files: undefined })} d={d} />}
      {ais && <ConnectAi family={ais.family} />}
      {c && <Confirm key={c.title} c={c} />}
    </>
  );
}
function One({ d }: { d: Dialog }) {
  switch (d.kind) {
    case 'hire':
      return <Hire roomId={d.roomId ?? null} provider={d.provider} />;
    case 'session':
      return <NewSession projectId={d.projectId ?? null} provider={d.provider} />;
    case 'room':
      return <NewRoom floorId={d.floorId} />;
    case 'task':
      return <TaskForm employeeId={d.employeeId ?? null} projectId={d.projectId ?? null} taskId={d.taskId} files={d.files} />;
    case 'project':
      return <ProjectForm id={d.id} />;
    case 'meeting':
      return <MeetingForm ids={d.ids ?? []} about={d.topic ?? ''} council={!!d.council} />;
    case 'connect':
      return <Connect id={d.employeeId} />;
    case 'letgo':
      return <LetGo id={d.employeeId} />;
    case 'ai':
      return <SwitchAi id={d.employeeId} to={d.to} />;
    case 'badges':
      return <Badges />;
    case 'photo':
      return <Photo />;
    case 'arcade':
      return <BugHunt />;
  }
}

function Confirm({ c }: { c: NonNullable<ReturnType<typeof useUi.getState>['confirm']> }) {
  const close = () => useUi.setState({ confirm: null });
  return (
    <Modal title={c.title} onClose={close}>
      <p className="px-5 py-4">{c.body}</p>
      <footer className="flex justify-end gap-2 border-t border-rule bg-well px-5 py-3">
        <Button look="quiet" onClick={close}>Cancel</Button>
        <Button look={c.danger ? 'danger' : 'primary'} onClick={async () => {
          await c.run();
          close();
        }}>{c.action}</Button>
      </footer>
    </Modal>
  );
}

/* ---------- hiring ---------- */

const JOBS: { title: string; duties: string }[] = [
  { title: 'Backend Developer', duties: 'Builds and maintains server code, databases and APIs. Writes tests for every change.' },
  { title: 'Frontend Developer', duties: 'Builds user interfaces. Checks that they work with a keyboard and on small screens.' },
  { title: 'QA Engineer', duties: 'Tests what others build, finds edge cases and reports problems with clear steps to repeat them.' },
  { title: 'Code Reviewer', duties: 'Reads changes, points out mistakes and risks, and suggests simpler solutions. Does not change code without being asked.' },
  { title: 'Researcher', duties: 'Finds and compares sources, separates facts from guesses, and sums up findings with links.' },
  { title: 'Technical Writer', duties: 'Writes and updates documentation so that new people can follow it.' },
];

/** The first AI that is ready and can work with files. */
function useBestTool(wish?: string): string {
  const ais = useAis();
  const [best] = useState(() => wish ?? ais.flatMap((a) => a.ready).find((p) => p.capabilities.tools)?.id ?? ais[0]?.ways[0]?.id ?? 'claude-agent');
  return best;
}

/** One of the folders that are known here, or any other one on this computer. */
const OTHER = 'other';
function WherePick({ value, path, onChange, own }: { value: string | null; path: string; onChange: (projectId: string | null, path: string) => void; own?: string }) {
  const projects = useNamed('projects');
  const other = value === OTHER;
  return (
    <div className="grid gap-2">
      <Field label="Folder" hint={other ? undefined : own && !value ? own : undefined}>
        {(id) => (
          <select id={id} className="field" value={value ?? ''} onChange={(e) => onChange(e.target.value || null, path)}>
            {own && <option value="">None, a folder of their own</option>}
            {!own && value === null && <option value="">Choose a folder</option>}
            {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            <option value={OTHER}>Another folder…</option>
          </select>
        )}
      </Field>
      {other && <FolderPick value={path} onChange={(p) => onChange(OTHER, p)} />}
    </div>
  );
}

/** Hiring begins with what somebody should do. A name and a title that fit are found from that. */
function Hire({ roomId, provider }: { roomId: string | null; provider: string | undefined }) {
  const providers = useOffice((s) => s.providers), taken = useOffice((s) => s.employees), best = useBestTool(provider);
  const [v, set] = useState({ responsibilities: '', personality: '', humor: 'cheerful' as Employee['humor'], provider: best, model: null as string | null, effort: null as string | null, autonomy: 'ask' as Autonomy, departmentId: null as string | null, projectId: null as string | null, path: '', roomId, appearance: null as Appearance | null, start: true });
  // Until you change the looks yourself, they follow the name.
  const [face] = useState(() => crypto.randomUUID());
  const put = <K extends keyof typeof v>(k: K) => (x: (typeof v)[K]) => set((s) => ({ ...s, [k]: x }));
  /** What you typed yourself. Null means: take the suggestion. */
  const [own, setOwn] = useState<{ name: string | null; title: string | null }>({ name: null, title: null }), [idea, setIdea] = useState<Suggestion | null>(null), [asking, setAsking] = useState(false);
  const [files, setFiles] = useState<AgentFile[]>([]);
  const departments = useNamed('departments'), rooms = useNamed('rooms'), all = useOffice((s) => s.rooms);
  const p = providers[v.provider], text = v.responsibilities.trim(), latest = useRef(text);
  latest.current = text;
  useEffect(() => void api.agentFiles().then(setFiles, () => undefined), []);
  useEffect(() => {
    if (text.length < 6) return setIdea(null);
    const t = setTimeout(() => void api.suggest(text, '', false).then((r) => latest.current === text && setIdea(r), () => undefined), 350);
    return () => clearTimeout(t);
  }, [text]);
  const better = async () => {
    setAsking(true);
    const r = await attempt(() => api.suggest(text, v.provider, true));
    if (r && latest.current === text) {
      setIdea(r);
      setOwn({ name: null, title: null });
      if (!r.by) toast({ tone: 'plain', title: 'No AI had time for that, so this is the best guess' }, 5000);
    }
    setAsking(false);
  };
  const name = own.name ?? idea?.name ?? '', title = own.title ?? idea?.title ?? '';
  const look = v.appearance ?? randomAppearance(face, name);
  const double = list(taken).some((e) => e.name.toLowerCase() === name.trim().toLowerCase());
  const suggested = (k: 'name' | 'title') => own[k] === null && !!(k === 'name' ? idea?.name : idea?.title);
  const from = idea?.by ? `Suggested by ${idea.by}` : 'Suggested from the description';
  const take = (f: AgentFile) => {
    set((s) => ({ ...s, responsibilities: f.instructions || f.description, model: f.provider === s.provider || providers[f.provider]?.state === 'ready' ? f.model : null, effort: f.effort, provider: providers[f.provider]?.state === 'ready' ? f.provider : s.provider }));
    setOwn((o) => ({ ...o, title: f.title || titleOfAgent(f.name) }));
  };
  return (
    <DialogForm wide title="Hire someone" action={v.start ? 'Hire and connect' : 'Hire'} busyText="Preparing the desk…" disabled={double || (v.projectId === OTHER && !v.path.trim())} onSubmit={async () => {
      const { start, path, projectId, ...b } = v;
      const folder = projectId === OTHER ? (await api.addRoom({ kind: 'project', name: baseName(path) || 'Folder', path })).projectId : projectId;
      const e = await api.hire({ ...b, appearance: look, name: name.trim(), title: title.trim(), projectId: folder });
      if (start) await api.startSession(e.id, { mode: 'launch' }).catch((x: ApiFailure) => toast({ tone: 'trouble', title: `${e.name} is hired, but the session did not start: ${x.message}`, ...(x.hint ? { body: x.hint } : {}), employeeId: e.id }, 12_000));
      toast({ tone: 'done', title: `${e.name} joins as ${e.title}` }, 4000);
      if (useUi.getState().view === 'office') visit(e.id);
      else openEmployee(e.id);
    }}>
      <Field label="What should they do?" hint="Write it like a job description or like instructions. The agent reads it before every conversation.">{(id) => <textarea id={id} className="field min-h-26" autoFocus maxLength={4000} placeholder="For example: Reviews every change in the shop for security problems and explains them in plain words" value={v.responsibilities} onChange={(e) => put('responsibilities')(e.target.value)} />}</Field>
      <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Fill in a common job">
        {JOBS.map((j) => <button key={j.title} type="button" onClick={() => (put('responsibilities')(j.duties), setOwn((o) => ({ ...o, title: j.title })))} className="min-h-7 rounded-full border border-rule bg-sheet px-2.5 font-head text-[14px] text-ink2 hover:text-ink">{j.title}</button>)}
      </div>
      {files.length > 0 && (
        <Field label="Or take one of your agents" hint="Read from the agents folder of Claude Code.">{(id) => <select id={id} className="field" value="" onChange={(e) => files[+e.target.value] && take(files[+e.target.value]!)}><option value="">Choose an agent</option>{files.map((f, i) => <option key={`${f.from}${f.name}`} value={i}>{f.title}{f.description ? `: ${f.description.slice(0, 80)}` : ''}</option>)}</select>}</Field>
      )}
      <div className="grid gap-x-4 gap-y-3 sm:grid-cols-2">
        <Field label="Name" error={double ? 'Someone with this name works here already.' : null} hint={suggested('name') ? from : 'Leave it empty, and the office finds one.'}>{(id) => <input id={id} className={cx('field', suggested('name') && 'text-pen!')} maxLength={60} value={name} onChange={(e) => setOwn({ ...own, name: e.target.value })} onBlur={() => own.name === '' && setOwn({ ...own, name: null })} />}</Field>
        <Field label="Job title" hint={suggested('title') ? from : 'Leave it empty, and the office finds one.'}>{(id) => <input id={id} className={cx('field', suggested('title') && 'text-pen!')} maxLength={80} value={title} onChange={(e) => setOwn({ ...own, title: e.target.value })} onBlur={() => own.title === '' && setOwn({ ...own, title: null })} />}</Field>
        {text.length >= 6 && p?.state === 'ready' && <Button small icon="star" className="justify-self-start sm:col-span-2" disabled={asking} onClick={better}>{asking ? 'Thinking…' : `Ask ${p.lead.name} for a better name and title`}</Button>}
      </div>

      <div className="grid gap-1.5"><h3 className="text-[17px]">Which AI</h3><AiPick value={v.provider} onChange={(x) => set((s) => ({ ...s, provider: x, model: null, effort: null }))} /></div>
      <ModelPick provider={v.provider} value={v.model} onChange={put('model')} />
      <EffortPick provider={v.provider} model={v.model} value={v.effort} onChange={put('effort')} />
      <div className="grid gap-1.5"><h3 className="text-[17px]">What needs your permission</h3><AutonomyPick value={v.autonomy} onChange={put('autonomy')} /></div>

      <WherePick value={v.projectId} path={v.path} own="They get an empty folder to work in." onChange={(projectId, path) => set((s) => ({ ...s, projectId, path }))} />
      <details>
        <summary className="cursor-pointer font-head text-[17px] font-medium">Department, desk, personality and looks</summary>
        <div className="mt-3 grid gap-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Department">{(id) => <Pick id={id} value={v.departmentId} onChange={put('departmentId')} items={departments} none="None" />}</Field>
            <Field label="Room" hint="Otherwise they sit in the room of their folder.">{(id) => <Pick id={id} value={v.roomId} onChange={put('roomId')} items={rooms.filter((r) => ['team', 'project', 'private'].includes(all[r.id]?.kind ?? ''))} none="The best free desk" />}</Field>
          </div>
          <Field label="Personality" hint="Colours how the agent talks to you.">{(id) => <textarea id={id} className="field min-h-16" maxLength={600} value={v.personality} onChange={(e) => put('personality')(e.target.value)} />}</Field>
          <Field label="Humour in the office" hint="Only for the game.">{(id) => <select id={id} className="field" value={v.humor} onChange={(e) => put('humor')(e.target.value as Employee['humor'])}>{Object.entries(HUMOR).map(([k, x]) => <option key={k} value={k}>{x}</option>)}</select>}</Field>
          <LookEditor value={look} onChange={put('appearance')} />
        </div>
      </details>
      <Switch label="Start a session right away" hint={p && p.state !== 'ready' ? `${p.label} is not ready yet, so this will not work until it is set up.` : 'Otherwise it starts with your first message.'} checked={v.start} onChange={put('start')} />
    </DialogForm>
  );
}

/* ---------- a new session ---------- */

function NewSession({ projectId, provider }: { projectId: string | null; provider: string | undefined }) {
  const best = useBestTool(provider), files = useAttachments();
  const [v, set] = useState({ text: '', projectId, path: '', provider: best, model: null as string | null, effort: null as string | null, autonomy: 'ask' as Autonomy });
  const put = <K extends keyof typeof v>(k: K) => (x: (typeof v)[K]) => set((s) => ({ ...s, [k]: x }));
  const p = useOffice((s) => s.providers[v.provider]), other = v.projectId === OTHER;
  return (
    <DialogForm wide title="New session" action="Start the session" busyText="Preparing the desk…" disabled={files.busy || p?.state !== 'ready' || (other ? !v.path.trim() : !v.projectId)} onSubmit={async () => {
      const e = await api.newSession({ provider: v.provider, projectId: other ? null : v.projectId, path: other ? v.path : '', model: v.model, effort: v.effort, autonomy: v.autonomy, text: v.text.trim(), attachments: files.ids });
      toast({ tone: 'done', title: `${e.name} sits at the desk for it` }, 4000);
      if (useUi.getState().view === 'office') visit(e.id);
      else openEmployee(e.id);
    }}>
      <DropZone a={files} text="Drop files for this session" className="grid gap-2">
        <Field label="What should be done?" hint="This is the first message. Leave it empty to begin with an open conversation.">{(id) => <textarea id={id} className="field min-h-26" autoFocus maxLength={20_000} value={v.text} onChange={(e) => put('text')(e.target.value)} onPaste={onPasteFiles(files)} />}</Field>
        <AttachList a={files} />
        <AttachButton a={files} label="Attach files" className="justify-self-start" />
      </DropZone>
      <WherePick value={v.projectId} path={v.path} onChange={(x, path) => set((s) => ({ ...s, projectId: x, path }))} />
      <div className="grid gap-1.5"><h3 className="text-[17px]">Which AI</h3><AiPick value={v.provider} need={(x) => x.capabilities.tools} onChange={(x) => set((s) => ({ ...s, provider: x, model: null, effort: null }))} /></div>
      <ModelPick provider={v.provider} value={v.model} onChange={put('model')} />
      <EffortPick provider={v.provider} model={v.model} value={v.effort} onChange={put('effort')} />
      <div className="grid gap-1.5"><h3 className="text-[17px]">What needs your permission</h3><AutonomyPick value={v.autonomy} onChange={put('autonomy')} /></div>
    </DialogForm>
  );
}

/* ---------- a new room ---------- */

const NEW_FLOOR = 'new';
function NewRoom({ floorId }: { floorId: string | undefined }) {
  const floors = useOffice((s) => s.floors);
  const [v, set] = useState({ what: 'folder' as 'folder' | 'other', kind: 'team' as RoomKind, name: '', path: '', floorId: floorId ?? '' });
  const kinds = (Object.keys(ROOM_KINDS) as RoomKind[]).filter((k) => k !== 'lobby' && k !== 'project'), folder = v.what === 'folder';
  const name = v.name.trim() || (folder ? baseName(v.path) : ROOM_KINDS[v.kind].label);
  return (
    <DialogForm wide title="New room" action="Build it" busyText="Building…" disabled={folder && !v.path.trim()} onSubmit={async () => {
      const where = v.floorId === NEW_FLOOR ? (await api.addFloor('')).id : v.floorId;
      const r = await api.addRoom({ name: name || 'Room', kind: folder ? 'project' : v.kind, ...(folder ? { path: v.path } : {}), ...(where ? { floorId: where } : {}) });
      toast({ tone: 'done', title: `${r.name} is ready` }, 3500);
      if (useUi.getState().view === 'office') visitRoom(r.id);
    }}>
      <Choice label="What it is for" value={v.what} options={[{ id: 'folder', label: 'For a folder', icon: 'folder' }, { id: 'other', label: 'For something else', icon: 'building' }]} onChange={(what) => set({ ...v, what })} />
      {folder ? (
        <div className="grid gap-1.5"><span className="font-head text-[15px] font-medium">Folder</span><FolderPick value={v.path} onChange={(path) => set((s) => ({ ...s, path }))} /><p className="text-[14px] text-ink2">Everybody who works in this folder gets a desk here, and new sessions start in it.</p></div>
      ) : (
        <Field label="Kind" hint={ROOM_KINDS[v.kind].hint}>{(id) => <select id={id} className="field" value={v.kind} onChange={(e) => set({ ...v, kind: e.target.value as RoomKind })}>{kinds.map((k) => <option key={k} value={k}>{ROOM_KINDS[k].label}</option>)}</select>}</Field>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Name">{(id) => <input id={id} className="field" maxLength={60} placeholder={name || 'Like the folder'} value={v.name} onChange={(e) => set({ ...v, name: e.target.value })} />}</Field>
        <Field label="Floor">{(id) => <select id={id} className="field" value={v.floorId} onChange={(e) => set({ ...v, floorId: e.target.value })}><option value="">Wherever there is space</option>{floorsOf({ floors }).map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}<option value={NEW_FLOOR}>A new floor</option></select>}</Field>
      </div>
    </DialogForm>
  );
}

/* ---------- tasks ---------- */

function TaskForm({ employeeId, projectId, taskId, files: given }: { employeeId: string | null; projectId: string | null; taskId: string | undefined; files: File[] | undefined }) {
  const old = useOffice((s) => (taskId ? s.tasks[taskId] : undefined));
  const who = useEmployee(employeeId);
  const [v, set] = useState(() => ({ title: old?.title ?? '', details: old?.details ?? '', employeeId: old ? old.employeeId : employeeId, projectId: old ? old.projectId : (projectId ?? who?.projectId ?? null), priority: old?.priority ?? (1 as Priority), dependsOn: old?.dependsOn ?? [], requiresReview: old?.requiresReview ?? false, effort: old?.effort ?? null, interrupt: false }));
  const files = useAttachments(old?.attachments ?? []);
  useEffect(() => given && files.add(given), []);
  const put = <K extends keyof typeof v>(k: K) => (x: (typeof v)[K]) => set((s) => ({ ...s, [k]: x }));
  const people = useNamed('employees'), projects = useNamed('projects'), tasks = useOffice((s) => s.tasks), e = useEmployee(v.employeeId);
  const open = useMemo(() => list(tasks).filter((t) => t.id !== taskId && !['done', 'cancelled', 'failed'].includes(t.status)), [tasks, taskId]);
  const busy = !!e && !['offline', 'idle', 'completed'].includes(e.status);
  return (
    <DialogForm title={old ? 'Change the task' : who ? `A task for ${who.name}` : 'New task'} action={old ? 'Save changes' : v.employeeId ? 'Give the task' : 'Add to the list'} disabled={files.busy} onSubmit={async () => {
      const { interrupt, ...rest } = v, b = { ...rest, attachments: files.ids };
      if (old) await api.editTask(old.id, b);
      else await api.addTask({ ...b, interrupt: interrupt && !!b.employeeId });
      toast({ tone: 'done', title: old ? 'Saved' : e ? (busy && !interrupt ? `${e.name} starts after the current work` : `${e.name} has the task`) : 'Added. Nobody is assigned yet.' }, 3500);
    }}>
      <Field label="What should be done?">{(id) => <input id={id} className="field" autoFocus required maxLength={200} value={v.title} onChange={(x) => put('title')(x.target.value)} />}</Field>
      <DropZone a={files} text="Drop files for this task" className="grid gap-2">
        <Field label="Details" hint="What the result should look like, and what to watch out for.">{(id) => <textarea id={id} className="field min-h-28" maxLength={20_000} value={v.details} onChange={(x) => put('details')(x.target.value)} onPaste={onPasteFiles(files)} />}</Field>
        <AttachList a={files} />
        <AttachButton a={files} label="Attach files" className="justify-self-start" />
      </DropZone>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Who">{(id) => <Pick id={id} value={v.employeeId} onChange={(x) => set((s) => ({ ...s, employeeId: x, projectId: s.projectId ?? (x ? (useOffice.getState().employees[x]?.projectId ?? null) : null) }))} items={people} none="Nobody yet" disabled={old?.status === 'running'} />}</Field>
        <Field label="Project">{(id) => <Pick id={id} value={v.projectId} onChange={put('projectId')} items={projects} none="None" />}</Field>
      </div>
      <div className="grid gap-1"><span className="font-head text-[15px] font-medium">Priority</span><Choice label="Priority" value={String(v.priority)} options={([0, 1, 2, 3] as const).map((p) => ({ id: String(p), label: PRIORITY_LABEL[p] }))} onChange={(x) => put('priority')(+x as Priority)} /></div>
      {e && <EffortPick provider={e.provider} model={e.model} value={v.effort} onChange={put('effort')} none="As usual" label="Effort for this task" />}
      {open.length > 0 && (
        <details open={v.dependsOn.length > 0}>
          <summary className="cursor-pointer font-head text-[15px] font-medium">Starts only after other tasks{v.dependsOn.length ? ` (${v.dependsOn.length})` : ''}</summary>
          <div className="mt-2 grid max-h-44 gap-1 overflow-y-auto rounded-md border border-rule p-2">
            {open.map((t) => <label key={t.id} className="flex items-start gap-2"><input type="checkbox" className="mt-1 accent-pen" checked={v.dependsOn.includes(t.id)} onChange={(x) => put('dependsOn')(x.target.checked ? [...v.dependsOn, t.id] : v.dependsOn.filter((d) => d !== t.id))} /><span>{t.title}<span className="text-ink2"> ({people.find((p) => p.id === t.employeeId)?.name ?? 'nobody yet'})</span></span></label>)}
          </div>
        </details>
      )}
      <Switch label="I want to approve the result" hint="The task counts as done only after your yes. Tasks that wait for it start then." checked={v.requiresReview} onChange={put('requiresReview')} />
      {!old && busy && <Switch label={`Interrupt what ${e.name} is doing`} hint="The current task goes back into the queue and continues afterwards." checked={v.interrupt} onChange={put('interrupt')} />}
    </DialogForm>
  );
}

/* ---------- projects ---------- */

function ProjectForm({ id: old }: { id: string | undefined }) {
  const p = useOffice((s) => (old ? s.projects[old] : undefined));
  const [v, set] = useState({ name: p?.name ?? '', description: p?.description ?? '', where: (p ? 'pick' : 'new') as 'new' | 'pick', path: p?.workspacePath ?? '' });
  const [status, setStatus] = useState(p?.status ?? 'active');
  return (
    <DialogForm title={p ? 'Change the project' : 'New project'} action={p ? 'Save changes' : 'Create project'} disabled={v.where === 'pick' && !v.path.trim()} onSubmit={async () => {
      const b = { name: v.name, description: v.description, workspacePath: v.where === 'pick' ? v.path : '' };
      if (p) await api.editProject(p.id, { ...b, status, ...(v.path === p.workspacePath ? { workspacePath: undefined } : {}) });
      else {
        const made = await api.addProject(b);
        toast({ tone: 'done', title: `${made.name} is ready`, body: `Folder: ${made.workspacePath}` }, 6000);
      }
    }}>
      <Field label="Name">{(id) => <input id={id} className="field" autoFocus required maxLength={60} value={v.name} onChange={(e) => set({ ...v, name: e.target.value })} />}</Field>
      <Field label="Description" hint="Every agent on this project reads it.">{(id) => <textarea id={id} className="field min-h-24" maxLength={4000} value={v.description} onChange={(e) => set({ ...v, description: e.target.value })} />}</Field>
      {p && <div className="grid gap-1"><span className="font-head text-[15px] font-medium">State</span><Choice label="State" value={status} options={[{ id: 'active', label: 'Active' }, { id: 'paused', label: 'On hold' }, { id: 'done', label: 'Done' }]} onChange={setStatus} /></div>}
      <div className="grid gap-2">
        <span className="font-head text-[15px] font-medium">Folder on the server</span>
        {!p && <Choice label="Folder" value={v.where} options={[{ id: 'new', label: 'Create a new one' }, { id: 'pick', label: 'Use an existing one' }]} onChange={(where) => set({ ...v, where })} />}
        {v.where === 'new' ? <p className="text-[14px] text-ink2">AgentVerse creates an empty folder in its data folder. Agents on this project read and write there.</p> : <FolderPick value={v.path} onChange={(path) => set((s) => ({ ...s, path }))} />}
        {p && v.path !== p.workspacePath && <Note icon="warn">Sessions that are open keep working in the old folder until they reconnect.</Note>}
      </div>
    </DialogForm>
  );
}

function FolderPick({ value, onChange }: { value: string; onChange: (p: string) => void }) {
  const [f, setF] = useState<Folders | null>(null), [error, setError] = useState('');
  const open = (path: string, pick = true) => api.folders(path).then((r) => {
    setF(r);
    setError('');
    if (pick) onChange(r.path);
  }, (e: ApiFailure) => setError(e.message));
  useEffect(() => void open(value, false), []);
  const join = (dir: string) => `${f!.path.replace(/[\\/]$/, '')}${f!.separator}${dir}`;
  return (
    <div className="grid gap-2">
      <div className="flex gap-2">
        <input className="field font-mono text-[14px]!" aria-label="Path of the folder" placeholder="Full path, or choose below" value={value} onChange={(e) => onChange(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), void open(value))} />
        <Button onClick={() => open(value)}>Open</Button>
      </div>
      {error && <p className="text-[14px] text-stamp">{error}</p>}
      {f && (
        <ul className="grid max-h-48 overflow-y-auto rounded-md border border-rule py-1">
          {f.parent && <li><button type="button" className="flex w-full items-center gap-2 px-3 py-1 text-left hover:bg-well" onClick={() => open(f.parent!)}><Icon name="back" size={16} />One folder up</button></li>}
          {f.folders.map((x) => <li key={x}><button type="button" className={cx('flex w-full items-center gap-2 px-3 py-1 text-left hover:bg-well', value === join(x) && 'bg-pen-soft')} onClick={() => open(join(x))}><Icon name="folder" size={16} className="text-ink2" />{x}</button></li>)}
          {!f.folders.length && <li className="px-3 py-1 text-ink2">No folders inside</li>}
        </ul>
      )}
      {f?.isRepo && value === f.path && <p className="text-[14px] text-marker">This folder is a git repository.</p>}
    </div>
  );
}

/* ---------- meetings ---------- */

/** A council starts with the lead of every connected tool, so different agents are compared. */
const firstOfEach = (people: Employee[]): string[] => people.filter((e) => e.role === 'lead').slice(0, 8).map((e) => e.id);


function MeetingForm({ ids, about, council }: { ids: string[]; about: string; council: boolean }) {
  const all = useOffice((s) => s.employees), projects = useNamed('projects');
  const [v, set] = useState(() => ({ topic: about, who: ids.length || !council ? ids : firstOfEach(list(useOffice.getState().employees)), projectId: null as string | null, rounds: 2, council, blind: false }));
  const people = useMemo(() => list(all).sort((a, b) => a.name.localeCompare(b.name)), [all]);
  const n = v.who.length;
  return (
    <DialogForm title={v.council ? 'Ask a council' : 'Call a meeting'} action={v.council ? 'Ask them all' : 'Start the meeting'} disabled={n < 2} onSubmit={async () => {
      const m = await api.meeting({ topic: v.topic, participantIds: v.who, projectId: v.projectId, rounds: v.rounds, kind: v.council ? 'council' : 'talk', blind: v.council && v.blind });
      openWindow('meeting', m.id);
    }}>
      <div role="radiogroup" aria-label="How they answer" className="grid grid-cols-2 gap-2">
        {([[false, 'Meeting', 'They talk in turns and hear each other. One sums up.'], [true, 'Council', 'Everyone answers on their own, side by side. Compare Claude, GPT and Gemini.']] as const).map(([c, name, what]) => (
          <label key={name} className={cx('cursor-pointer rounded-md border px-3 py-2', v.council === c ? 'border-pen bg-pen-soft' : 'border-rule hover:bg-well')}>
            <input type="radio" name="how" className="sr-only" checked={v.council === c} onChange={() => set({ ...v, council: c })} />
            <b className="block font-head font-medium">{name}</b>
            <span className="block text-[13.5px] leading-4.5 text-ink2">{what}</span>
          </label>
        ))}
      </div>
      <p className="text-[14.5px] text-ink2">{v.council ? 'Everyone answers the same question from their own session. Every answer is a real request, so it uses tokens.' : 'Each person speaks from their own session and hears what the others said. Every turn is a real request, so it uses tokens.'}</p>
      <Field label={v.council ? 'What is the question?' : 'What is it about?'}>{(id) => <textarea id={id} className="field min-h-18" autoFocus required maxLength={500} value={v.topic} onChange={(e) => set({ ...v, topic: e.target.value })} />}</Field>
      {v.council && <Switch checked={v.blind} onChange={(blind) => set({ ...v, blind })} label="Blind comparison" hint="Hides who wrote which answer until you have chosen the best one." />}
      <fieldset className="grid gap-1.5">
        <legend className="mb-1 font-head text-[15px] font-medium">Who takes part? {n < 2 ? 'Pick at least two.' : `${n} of 8`}</legend>
        <div className="grid max-h-60 gap-1 overflow-y-auto">
          {people.map((e) => {
            const on = v.who.includes(e.id);
            return (
              <label key={e.id} className={cx('flex cursor-pointer items-center gap-2.5 rounded-md border px-2.5 py-1.5', on ? 'border-pen bg-pen-soft' : 'border-rule')}>
                <input type="checkbox" className="accent-pen" checked={on} disabled={!on && n >= 8} onChange={() => set({ ...v, who: on ? v.who.filter((x) => x !== e.id) : [...v.who, e.id] })} />
                <Portrait tool={e.provider} look={e.appearance} size={30} />
                <span className="min-w-0 flex-1"><b className="font-head font-medium">{e.name}</b>, {e.title}</span>
                <span className="text-[13.5px] text-ink2">{['idle', 'completed'].includes(e.status) ? 'Free' : e.status === 'offline' ? 'Will be connected' : `${statusLabel(e)}, joins afterwards`}</span>
              </label>
            );
          })}
        </div>
      </fieldset>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Project">{(id) => <Pick id={id} value={v.projectId} onChange={(projectId) => set({ ...v, projectId })} items={projects} none="None" />}</Field>
        {!v.council && <Field label="Rounds" hint={n >= 2 ? `${n * v.rounds + 1} turns with the summary` : undefined}>{(id) => <select id={id} className="field" value={v.rounds} onChange={(e) => set({ ...v, rounds: +e.target.value })}>{[1, 2, 3, 4].map((r) => <option key={r} value={r}>{r === 1 ? 'Everyone speaks once' : `Everyone speaks ${r} times`}</option>)}</select>}</Field>}
      </div>
    </DialogForm>
  );
}

/* ---------- sessions that already exist ---------- */

function Connect({ id }: { id: string }) {
  const e = useEmployee(id), people = useOffice((s) => s.employees);
  const provider = useOffice((s) => (e ? s.providers[e.provider] : undefined));
  const [all, setAll] = useState<FoundSession[] | null>(null), [error, setError] = useState<ApiFailure | null>(null), [find, setFind] = useState(''), [pick, setPick] = useState<string | null>(null), [busy, setBusy] = useState(false);
  const load = () => {
    setError(null);
    if (e) api.sessions(e.provider).then(setAll, setError);
  };
  useEffect(load, [e?.provider]);
  if (!e) return null;
  const q = find.trim().toLowerCase();
  const shown = all?.filter((s) => !q || `${s.title} ${s.cwd} ${s.gitBranch} ${s.id}`.toLowerCase().includes(q));
  const chosen = all?.find((s) => s.id === pick);
  const run = async (mode: 'attach' | 'observe') => {
    setBusy(true);
    setError(null);
    try {
      await api.startSession(e.id, { mode, providerSessionId: pick! });
      toast({ tone: 'done', title: mode === 'attach' ? `${e.name} continues that session` : `${e.name} shows that session` }, 4500);
      closeDialog();
    } catch (x) {
      setError(x as ApiFailure);
      setBusy(false);
    }
  };
  return (
    <Modal wide title={`Connect a session to ${e.name}`} onClose={closeDialog}>
      <div className="grid min-h-0 flex-1 content-start gap-3 overflow-y-auto px-5 py-4">
        <p className="text-[14.5px] text-ink2">Sessions that {provider?.label ?? 'this runtime'} has stored on the computer where the AgentVerse server runs.</p>
        <input className="field" type="search" aria-label="Search sessions" placeholder="Search by title, folder, branch or ID" value={find} onChange={(x) => setFind(x.target.value)} />
        {!all && !error && <p className="text-ink2" role="status">Looking for sessions…</p>}
        {all && !all.length && <Note icon="terminal">No sessions were found. Work with {provider?.label ?? 'the tool'} in a folder once, then look again.</Note>}
        <div role="radiogroup" aria-label="Sessions" className="grid gap-1.5">
          {shown?.slice(0, 100).map((s) => (
            <label key={s.id} className={cx('flex cursor-pointer items-start gap-3 rounded-md border px-3 py-2', s.id === pick ? 'border-pen bg-pen-soft' : 'border-rule hover:bg-well')}>
              <input type="radio" name="session" className="mt-1.5 accent-pen" checked={s.id === pick} onChange={() => setPick(s.id)} />
              <span className="min-w-0 flex-1">
                <b className="block break-words font-head font-medium">{s.title || 'Without a title'}</b>
                <span className="block break-all font-mono text-[12.5px] text-ink2">{s.cwd ?? 'Folder not known'}{s.gitBranch ? `, branch ${s.gitBranch}` : ''}</span>
                {s.employeeId && people[s.employeeId] && <span className="text-[14px] text-ink2">{people[s.employeeId]!.name} {people[s.employeeId]!.role === 'session' ? `stands for it now, and makes way for ${e.name}` : 'works in it now'}</span>}
              </span>
              <span className="shrink-0 text-[13.5px] text-ink2"><Ago at={s.lastModified} /></span>
            </label>
          ))}
        </div>
      </div>
      <footer className="grid gap-2 border-t border-rule bg-well px-5 py-3">
        {error && <p role="alert" className="text-stamp"><Rich text={`${error.message} ${error.hint ?? ''}`} /></p>}
        <p className="text-[14px] text-ink2">Take over: AgentVerse continues the session, and you control it from here. Close it in the terminal first. Watch only: it goes on where it runs now, and you see what happens and can ask about it.</p>
        <div className="flex flex-wrap justify-end gap-2">
          <Button look="quiet" icon="redo" className="mr-auto" onClick={load}>Look again</Button>
          <Button icon="eye" disabled={!chosen || busy || !provider?.capabilities.observe} onClick={() => run('observe')}>Watch only</Button>
          <Button look="primary" icon="hand" disabled={!chosen || busy} onClick={() => run('attach')}>Take over</Button>
        </div>
      </footer>
    </Modal>
  );
}

/* ---------- goodbye ---------- */

function LetGo({ id }: { id: string }) {
  const e = useEmployee(id), s = useOffice((x) => (e?.sessionId ? x.sessions[e.sessionId] : undefined));
  const [first] = useState(e);
  const who = e ?? first;
  // Only some runtimes keep sessions that others can open. Everything else stays in the database of this office.
  const elsewhere = useOffice((x) => !!x.providers[who?.provider ?? '']?.capabilities.attachExisting);
  if (!who) return null;
  const busy = !!e && !['offline', 'idle', 'completed', 'error', 'blocked'].includes(e.status) && s?.origin !== 'observed';
  return (
    <DialogForm look="danger" title={`Let ${who.name} go?`} action={busy ? 'Stop the work and let go' : 'Let go'} onSubmit={async () => {
      const r = await api.letGo(who.id, busy);
      toast({ tone: 'plain', title: `${r.name} left the office`, body: `${elsewhere && r.providerSessionId ? `The session is kept: ${r.providerSessionId}.` : 'The session and all files are kept.'} The overview lists everyone who left.` }, 10_000);
      if (useUi.getState().view === 'office') go('office');
    }}>
      <p>{who.name} leaves the office. These things stay:</p>
      <ul className="grid list-disc gap-1 pl-5">
        <li>The session{elsewhere && s?.providerSessionId ? <>, <span className="select-all break-all font-mono text-[13px]">{s.providerSessionId}</span>. Another employee can connect it, or you continue it in a terminal.</> : ' and its history.'}</li>
        <li>All files{s ? <> in <span className="break-all font-mono text-[13px]">{s.cwd}</span></> : ''} and everything handed in.</li>
        <li>Open tasks. They go back to the list without anyone assigned.</li>
      </ul>
      <p>You can bring {who.name} back at any time, from the end of the overview.</p>
      {busy && <Note tone="trouble">{who.name} is working right now. Letting go interrupts that work.</Note>}
    </DialogForm>
  );
}
