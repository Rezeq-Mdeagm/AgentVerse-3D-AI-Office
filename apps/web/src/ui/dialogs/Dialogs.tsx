import { useEffect, useMemo, useState } from 'react';
import { PRIORITY_LABEL, STATUS_LABEL, randomAppearance, type Autonomy, type Employee, type ExternalSession, type Priority } from '@agentverse/shared';
import { ApiFailure, api, type Folders } from '../../net/api.ts';
import { list, useOffice } from '../../state/office.ts';
import { go, openEmployee, openWindow, toast, useUi, type Dialog } from '../../state/ui.ts';
import { AutonomyPick, LookEditor, ModelPick, ProviderPick } from '../forms.tsx';
import { HUMOR } from '../windows/Profile.tsx';
import { Icon } from '../icons.tsx';
import { Ago, Button, Choice, Field, Switch, cx } from '../kit.tsx';
import { Note, Pick, useEmployee, useNamed } from '../parts.tsx';
import { Portrait } from '../portrait.tsx';
import { DialogForm, Modal, closeDialog } from './Modal.tsx';

export default function Dialogs() {
  const d = useUi((s) => s.dialog), c = useUi((s) => s.confirm);
  return (
    <>
      {d && <One key={JSON.stringify(d)} d={d} />}
      {c && <Confirm key={c.title} c={c} />}
    </>
  );
}
function One({ d }: { d: Dialog }) {
  switch (d.kind) {
    case 'hire':
      return <Hire roomId={d.roomId ?? null} />;
    case 'task':
      return <TaskForm employeeId={d.employeeId ?? null} projectId={d.projectId ?? null} taskId={d.taskId} />;
    case 'project':
      return <ProjectForm id={d.id} />;
    case 'meeting':
      return <MeetingForm ids={d.ids ?? []} about={d.topic ?? ''} />;
    case 'connect':
      return <Connect id={d.employeeId} />;
    case 'letgo':
      return <LetGo id={d.employeeId} />;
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

function Hire({ roomId }: { roomId: string | null }) {
  const providers = useOffice((s) => s.providers), taken = useOffice((s) => s.employees);
  const best = useMemo(() => list(providers).find((p) => p.state === 'ready' && !p.demo)?.id ?? list(providers).find((p) => p.demo)?.id ?? 'demo', []);
  const [v, set] = useState({ name: '', title: '', responsibilities: '', personality: '', humor: 'cheerful' as Employee['humor'], provider: best, model: null as string | null, autonomy: 'ask' as Autonomy, departmentId: null as string | null, projectId: null as string | null, roomId, appearance: randomAppearance(crypto.randomUUID()), start: true });
  const put = <K extends keyof typeof v>(k: K) => (x: (typeof v)[K]) => set((s) => ({ ...s, [k]: x }));
  const departments = useNamed('departments'), projects = useNamed('projects'), rooms = useNamed('rooms'), all = useOffice((s) => s.rooms);
  const p = providers[v.provider];
  const double = list(taken).some((e) => e.name.toLowerCase() === v.name.trim().toLowerCase());
  return (
    <DialogForm wide title="Hire someone" action={v.start ? 'Hire and connect' : 'Hire'} busyText="Preparing the desk…" disabled={double} onSubmit={async () => {
      const { start, ...b } = v;
      const e = await api.hire(b);
      if (start) await api.startSession(e.id, { mode: 'launch' }).catch((x: ApiFailure) => toast({ tone: 'trouble', title: `${e.name} is hired, but the session did not start: ${x.message}`, ...(x.hint ? { body: x.hint } : {}), employeeId: e.id }, 12_000));
      toast({ tone: 'done', title: `${e.name} is in the office` }, 4000);
      openEmployee(e.id);
    }}>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Name" error={double ? 'Someone with this name works here already.' : null}>{(id) => <input id={id} className="field" autoFocus required maxLength={60} value={v.name} onChange={(e) => put('name')(e.target.value)} />}</Field>
        <Field label="Job title">{(id) => <input id={id} className="field" required maxLength={80} value={v.title} onChange={(e) => put('title')(e.target.value)} />}</Field>
      </div>
      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Fill in a common job">
        {JOBS.map((j) => <button key={j.title} type="button" onClick={() => set((s) => ({ ...s, title: j.title, responsibilities: j.duties }))} className="min-h-7 rounded-full border border-rule bg-sheet px-2.5 font-head text-[14px] text-ink2 hover:text-ink">{j.title}</button>)}
      </div>
      <Field label="Responsibilities" hint="The agent reads this as its job description.">{(id) => <textarea id={id} className="field min-h-20" maxLength={4000} value={v.responsibilities} onChange={(e) => put('responsibilities')(e.target.value)} />}</Field>

      <div className="grid gap-1.5"><h3 className="text-[17px]">Runs on</h3><ProviderPick value={v.provider} onChange={(x) => set((s) => ({ ...s, provider: x, model: null }))} /></div>
      <ModelPick provider={v.provider} value={v.model} onChange={put('model')} />
      <div className="grid gap-1.5"><h3 className="text-[17px]">What needs your permission</h3><AutonomyPick value={v.autonomy} onChange={put('autonomy')} /></div>

      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Department">{(id) => <Pick id={id} value={v.departmentId} onChange={put('departmentId')} items={departments} none="None" />}</Field>
        <Field label="Project" hint="Works in its folder.">{(id) => <Pick id={id} value={v.projectId} onChange={put('projectId')} items={projects} none="None, a folder of their own" />}</Field>
        <Field label="Room">{(id) => <Pick id={id} value={v.roomId} onChange={put('roomId')} items={rooms.filter((r) => ['team', 'project', 'private'].includes(all[r.id]?.kind ?? ''))} none="Any free desk" />}</Field>
      </div>
      <details>
        <summary className="cursor-pointer font-head text-[17px] font-medium">Personality and looks</summary>
        <div className="mt-3 grid gap-4">
          <Field label="Personality" hint="Colours how the agent talks to you.">{(id) => <textarea id={id} className="field min-h-16" maxLength={600} value={v.personality} onChange={(e) => put('personality')(e.target.value)} />}</Field>
          <Field label="Humour in the office" hint="Only for the game.">{(id) => <select id={id} className="field" value={v.humor} onChange={(e) => put('humor')(e.target.value as Employee['humor'])}>{Object.entries(HUMOR).map(([k, x]) => <option key={k} value={k}>{x}</option>)}</select>}</Field>
          <LookEditor value={v.appearance} onChange={put('appearance')} />
        </div>
      </details>
      <Switch label="Start a session right away" hint={p && p.state !== 'ready' ? `${p.label} is not ready yet, so this will not work until it is set up.` : 'Otherwise it starts with your first message.'} checked={v.start} onChange={put('start')} />
      {p?.capabilities.attachExisting && <Note icon="terminal">To continue a session that already exists, hire first, then choose "Connect an existing session" in the file.</Note>}
    </DialogForm>
  );
}

/* ---------- tasks ---------- */

function TaskForm({ employeeId, projectId, taskId }: { employeeId: string | null; projectId: string | null; taskId: string | undefined }) {
  const old = useOffice((s) => (taskId ? s.tasks[taskId] : undefined));
  const who = useEmployee(employeeId);
  const [v, set] = useState(() => ({ title: old?.title ?? '', details: old?.details ?? '', employeeId: old ? old.employeeId : employeeId, projectId: old ? old.projectId : (projectId ?? who?.projectId ?? null), priority: old?.priority ?? (1 as Priority), dependsOn: old?.dependsOn ?? [], requiresReview: old?.requiresReview ?? false, interrupt: false }));
  const put = <K extends keyof typeof v>(k: K) => (x: (typeof v)[K]) => set((s) => ({ ...s, [k]: x }));
  const people = useNamed('employees'), projects = useNamed('projects'), tasks = useOffice((s) => s.tasks), e = useEmployee(v.employeeId);
  const open = useMemo(() => list(tasks).filter((t) => t.id !== taskId && !['done', 'cancelled', 'failed'].includes(t.status)), [tasks, taskId]);
  const busy = !!e && !['offline', 'idle', 'completed'].includes(e.status);
  return (
    <DialogForm title={old ? 'Change the task' : who ? `A task for ${who.name}` : 'New task'} action={old ? 'Save changes' : v.employeeId ? 'Give the task' : 'Add to the list'} onSubmit={async () => {
      const { interrupt, ...b } = v;
      if (old) await api.editTask(old.id, b);
      else await api.addTask({ ...b, interrupt: interrupt && !!b.employeeId });
      toast({ tone: 'done', title: old ? 'Saved' : e ? (busy && !interrupt ? `${e.name} starts after the current work` : `${e.name} has the task`) : 'Added. Nobody is assigned yet.' }, 3500);
    }}>
      <Field label="What should be done?">{(id) => <input id={id} className="field" autoFocus required maxLength={200} value={v.title} onChange={(x) => put('title')(x.target.value)} />}</Field>
      <Field label="Details" hint="Files, links, what the result should look like.">{(id) => <textarea id={id} className="field min-h-28" maxLength={20_000} value={v.details} onChange={(x) => put('details')(x.target.value)} />}</Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Who">{(id) => <Pick id={id} value={v.employeeId} onChange={(x) => set((s) => ({ ...s, employeeId: x, projectId: s.projectId ?? (x ? (useOffice.getState().employees[x]?.projectId ?? null) : null) }))} items={people} none="Nobody yet" disabled={old?.status === 'running'} />}</Field>
        <Field label="Project">{(id) => <Pick id={id} value={v.projectId} onChange={put('projectId')} items={projects} none="None" />}</Field>
      </div>
      <div className="grid gap-1"><span className="font-head text-[15px] font-medium">Priority</span><Choice label="Priority" value={String(v.priority)} options={([0, 1, 2, 3] as const).map((p) => ({ id: String(p), label: PRIORITY_LABEL[p] }))} onChange={(x) => put('priority')(+x as Priority)} /></div>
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

function MeetingForm({ ids, about }: { ids: string[]; about: string }) {
  const all = useOffice((s) => s.employees), projects = useNamed('projects');
  const [v, set] = useState({ topic: about, who: ids, projectId: null as string | null, rounds: 2 });
  const people = useMemo(() => list(all).sort((a, b) => a.name.localeCompare(b.name)), [all]);
  const n = v.who.length;
  return (
    <DialogForm title="Call a meeting" action="Start the meeting" disabled={n < 2} onSubmit={async () => {
      const m = await api.meeting({ topic: v.topic, participantIds: v.who, projectId: v.projectId, rounds: v.rounds });
      openWindow('meeting', m.id);
    }}>
      <p className="text-[14.5px] text-ink2">Each person speaks from their own session and hears what the others said. Every turn is a real request, so it uses tokens.</p>
      <Field label="What is it about?">{(id) => <textarea id={id} className="field min-h-18" autoFocus required maxLength={500} value={v.topic} onChange={(e) => set({ ...v, topic: e.target.value })} />}</Field>
      <fieldset className="grid gap-1.5">
        <legend className="mb-1 font-head text-[15px] font-medium">Who takes part? {n < 2 ? 'Pick at least two.' : `${n} of 8`}</legend>
        <div className="grid max-h-60 gap-1 overflow-y-auto">
          {people.map((e) => {
            const on = v.who.includes(e.id);
            return (
              <label key={e.id} className={cx('flex cursor-pointer items-center gap-2.5 rounded-md border px-2.5 py-1.5', on ? 'border-pen bg-pen-soft' : 'border-rule')}>
                <input type="checkbox" className="accent-pen" checked={on} disabled={!on && n >= 8} onChange={() => set({ ...v, who: on ? v.who.filter((x) => x !== e.id) : [...v.who, e.id] })} />
                <Portrait look={e.appearance} size={30} />
                <span className="min-w-0 flex-1"><b className="font-head font-medium">{e.name}</b>, {e.title}</span>
                <span className="text-[13.5px] text-ink2">{['idle', 'completed'].includes(e.status) ? 'Free' : e.status === 'offline' ? 'Will be connected' : `${STATUS_LABEL[e.status]}, joins afterwards`}</span>
              </label>
            );
          })}
        </div>
      </fieldset>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Project">{(id) => <Pick id={id} value={v.projectId} onChange={(projectId) => set({ ...v, projectId })} items={projects} none="None" />}</Field>
        <Field label="Rounds" hint={n >= 2 ? `${n * v.rounds + 1} turns with the summary` : undefined}>{(id) => <select id={id} className="field" value={v.rounds} onChange={(e) => set({ ...v, rounds: +e.target.value })}>{[1, 2, 3, 4].map((r) => <option key={r} value={r}>{r === 1 ? 'Everyone speaks once' : `Everyone speaks ${r} times`}</option>)}</select>}</Field>
      </div>
    </DialogForm>
  );
}

/* ---------- sessions that already exist ---------- */

function Connect({ id }: { id: string }) {
  const e = useEmployee(id), people = useOffice((s) => s.employees);
  const provider = useOffice((s) => (e ? s.providers[e.provider] : undefined));
  const [all, setAll] = useState<ExternalSession[] | null>(null), [error, setError] = useState<ApiFailure | null>(null), [find, setFind] = useState(''), [pick, setPick] = useState<string | null>(null), [busy, setBusy] = useState(false);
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
        {all && !all.length && <Note icon="terminal">No sessions were found. Start Claude Code in a project folder once, then look again.</Note>}
        <div role="radiogroup" aria-label="Sessions" className="grid gap-1.5">
          {shown?.slice(0, 100).map((s) => (
            <label key={s.id} className={cx('flex cursor-pointer items-start gap-3 rounded-md border px-3 py-2', s.id === pick ? 'border-pen bg-pen-soft' : 'border-rule hover:bg-well')}>
              <input type="radio" name="session" className="mt-1.5 accent-pen" checked={s.id === pick} onChange={() => setPick(s.id)} />
              <span className="min-w-0 flex-1">
                <b className="block break-words font-head font-medium">{s.title || 'Without a title'}</b>
                <span className="block break-all font-mono text-[12.5px] text-ink2">{s.cwd ?? 'Folder not known'}{s.gitBranch ? `, branch ${s.gitBranch}` : ''}</span>
                {s.employeeId && <span className="text-[14px] text-stamp">Connected to {people[s.employeeId]?.name ?? 'someone who left'}</span>}
              </span>
              <span className="shrink-0 text-[13.5px] text-ink2"><Ago at={s.lastModified} /></span>
            </label>
          ))}
        </div>
      </div>
      <footer className="grid gap-2 border-t border-rule bg-well px-5 py-3">
        {error && <p role="alert" className="text-stamp">{error.message} {error.hint}</p>}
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
