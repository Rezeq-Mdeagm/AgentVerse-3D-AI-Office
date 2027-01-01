import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ROOM_KINDS, type CommandAction, type CommandPlan, type CommandResult } from '@agentverse/shared';
import { useVoice } from '../../audio/voice.ts';
import { visit, visitRoom } from '../../state/stage.ts';
import { ApiFailure, api } from '../../net/api.ts';
import { useOffice } from '../../state/office.ts';
import { go, useUi } from '../../state/ui.ts';
import { Icon, type IconName } from '../icons.tsx';
import { Button, IconButton, Markdown, Rich, cx } from '../kit.tsx';
import { FoundList, useFinder } from '../finder.tsx';
import { Note } from '../parts.tsx';
import { HoldToTalk } from '../windows/Talk.tsx';

const EXAMPLES = ['Create a new project called E-commerce Website. Assign Alex to the backend, Sarah to the frontend, and Daniel to testing.', 'Ask Sarah how far she is', 'Pause Alex', 'Meeting with Alex and Sarah about the release'];

/** The CEO's command line. It shows what it understood, and nothing happens before you agree. */
export function Command() {
  const { open, text } = useUi((s) => s.command);
  if (!open) return null;
  return <Panel first={text} />;
}

function Panel({ first }: { first: string }) {
  const close = () => useUi.setState({ command: { open: false, text: '' } });
  const [text, setText] = useState(first), [plan, setPlan] = useState<CommandPlan | null>(null), [off, setOff] = useState<Set<number>>(new Set()), [busy, setBusy] = useState<'read' | 'run' | null>(null);
  const [results, setResults] = useState<CommandResult[] | null>(null), [error, setError] = useState<ApiFailure | null>(null);
  const box = useRef<HTMLDivElement>(null), input = useRef<HTMLTextAreaElement>(null);
  const v = useVoice();
  // A name alone means that you want to go there. Whole sentences are read as commands.
  const some = useFinder(text, 5), found = text.trim() && text.trim().split(/\s+/).length < 4 ? some : [];

  const read = async (said: string) => {
    if (!said.trim()) return;
    setBusy('read');
    setError(null);
    setResults(null);
    setOff(new Set());
    try {
      const p = await api.interpret(said.trim());
      setPlan(p);
      // Looking at something needs no permission.
      if (p.actions.length && !p.needsConfirmation && !p.problems.length) await run(p.actions);
    } catch (e) {
      setError(e as ApiFailure);
    }
    setBusy(null);
  };
  const run = async (all: CommandAction[]) => {
    setBusy('run');
    setError(null);
    const shows = all.filter((a) => a.kind === 'show');
    const rest = all.filter((a) => a.kind !== 'show');
    try {
      setResults(rest.length ? await api.execute(rest) : []);
      const s = shows[0];
      if (s) {
        if (s.target === 'dashboard' || !s.id) go('desk', 'floor');
        else if (s.target === 'room') visitRoom(s.id);
        else visit(s.id);
        if (!rest.length) close();
      }
    } catch (e) {
      setError(e as ApiFailure);
    }
    setBusy(null);
  };
  useEffect(() => {
    input.current?.focus();
    if (first.trim()) void read(first);
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      close();
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, []);
  // Words that arrive by voice while this is open.
  const spoken = useUi((s) => s.command.text);
  const seen = useRef(first);
  useEffect(() => {
    if (spoken && spoken !== seen.current) {
      seen.current = spoken;
      setText(spoken);
      void read(spoken);
    }
  }, [spoken]);

  const change = (i: number, a: CommandAction) => setPlan((p) => (p ? { ...p, actions: p.actions.map((x, k) => (k === i ? a : x)) } : p));
  const chosen = (): CommandAction[] => {
    const on = plan!.actions.filter((_, i) => !off.has(i));
    const refs = new Set(plan!.actions.flatMap((a, i) => (off.has(i) && (a.kind === 'create_project' || a.kind === 'assign_task') ? [a.ref] : [])));
    // What depended on a step you removed goes on without it.
    return on.filter((a) => !(a.kind === 'move_to_project' && refs.has(a.projectRef))).map((a) => (a.kind === 'assign_task' ? { ...a, projectRef: a.projectRef && refs.has(a.projectRef) ? null : a.projectRef, after: a.after.filter((r) => !refs.has(r)) } : a));
  };
  const count = plan ? plan.actions.length - off.size : 0;

  return (
    <div className="fixed inset-0 z-40 bg-[#0f1522]/35" onPointerDown={(e) => e.target === e.currentTarget && close()}>
      <div ref={box} role="dialog" aria-label="Give a command" className="mx-auto mt-[max(5vh,1rem)] flex max-h-[84dvh] w-[min(46rem,calc(100vw-1.5rem))] flex-col overflow-hidden rounded-lg bg-sheet shadow-win">
        <form className="flex items-end gap-2 p-3" onSubmit={(e: FormEvent) => {
          e.preventDefault();
          // Enter takes you to the only one who fits, as a click on the name would.
          if (found.length === 1 && !plan) {
            close();
            found[0]!.run();
          } else void read(text);
        }}>
          <textarea ref={input} rows={Math.min(6, Math.max(2, Math.ceil(text.length / 70)))} aria-label="Command" placeholder="Tell your office what to do" className="field resize-none border-transparent! text-[18px]!" maxLength={4000} value={v.listening && v.heard ? v.heard : text} readOnly={v.listening} onChange={(e) => {
            setText(e.target.value);
            setPlan(null);
            setResults(null);
          }} onKeyDown={(e) => e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && (e.preventDefault(), e.currentTarget.form?.requestSubmit())} />
          <HoldToTalk name="the office" />
          <Button look="primary" type="submit" disabled={!!busy || !text.trim()}>{busy === 'read' ? 'Reading…' : 'Read it'}</Button>
          <IconButton icon="close" label="Close" onClick={close} />
        </form>

        {error && <div className="px-4 pb-3"><Note tone="trouble"><Rich text={`${error.message} ${error.hint ?? ''}`} /></Note></div>}
        {found.length > 0 && !plan && !busy && !error && <FoundList items={found} onPick={close} className="border-t border-rule px-2 py-2" />}
        {!plan && !busy && !error && !found.length && (
          <div className="grid gap-1 border-t border-rule bg-well px-4 py-3">
            <p className="text-[14px] text-ink2">Type a name to go there, or say things like</p>
            {EXAMPLES.map((x) => <button key={x} type="button" className="rounded px-1 py-0.5 text-left hover:bg-sheet" onClick={() => (setText(x), void read(x))}>{x}</button>)}
          </div>
        )}
        {plan && (
          <div className="min-h-0 overflow-y-auto border-t border-rule bg-well px-4 py-3">
            {plan.problems.length > 0 && <div className="mb-3 grid gap-1.5">{plan.problems.map((p) => <Note key={p} tone="needs-you" icon="ask">{p}</Note>)}</div>}
            {plan.actions.length > 0 && !results && (
              <>
                <h3 className="mb-2 text-[17px]">This is what will happen</h3>
                <ol className="grid gap-1.5">{plan.actions.map((a, i) => <Step key={i} a={a} plan={plan} on={!off.has(i)} toggle={() => setOff((s) => { const n = new Set(s); if (!n.delete(i)) n.add(i); return n; })} change={(x) => change(i, x)} />)}</ol>
              </>
            )}
            {!plan.actions.length && !plan.problems.length && <p className="text-ink2">There was nothing to do in that sentence. Try naming a person and a task.</p>}
            {results && <Results results={results} />}
          </div>
        )}
        {plan && plan.actions.length > 0 && !results && plan.needsConfirmation && (
          <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-rule px-4 py-3">
            <span className="text-[14px] text-ink2">{plan.source === 'ai' ? `Read by ${plan.provider}` : 'Read without AI'}</span>
            <span className="flex gap-2"><Button look="quiet" onClick={close}>Cancel</Button><Button look="primary" disabled={!count || !!busy} onClick={() => run(chosen())}>{busy === 'run' ? 'Doing it…' : count === 1 ? 'Do it' : `Do all ${count}`}</Button></span>
          </footer>
        )}
        {results && <footer className="flex justify-end border-t border-rule px-4 py-3"><Button look="primary" onClick={close}>Close</Button></footer>}
      </div>
    </div>
  );
}

const ICON: Record<CommandAction['kind'], IconName> = { create_project: 'folder', create_department: 'people', create_room: 'building', hire: 'person', assign_task: 'board', move_to_project: 'swap', message: 'chat', control: 'hand', meeting: 'people', show: 'eye' };

function Step({ a, plan, on, toggle, change }: { a: CommandAction; plan: CommandPlan; on: boolean; toggle: () => void; change: (a: CommandAction) => void }) {
  const people = useOffice((s) => s.employees), projects = useOffice((s) => s.projects), rooms = useOffice((s) => s.rooms), providers = useOffice((s) => s.providers);
  const name = (id: string) => people[id]?.name ?? 'someone who left';
  const project = (ref: string | null) => (ref ? (projects[ref]?.name ?? (plan.actions.find((x) => x.kind === 'create_project' && x.ref === ref) as { name: string } | undefined)?.name ?? 'a project') : null);
  const after = a.kind === 'assign_task' ? a.after.map((r) => plan.actions.find((x) => x.kind === 'assign_task' && x.ref === r)).filter((x): x is Extract<CommandAction, { kind: 'assign_task' }> => !!x) : [];
  const edit = (value: string, set: (v: string) => void, label: string) => <input aria-label={label} className="min-w-0 flex-1 rounded border border-transparent bg-transparent px-1 py-0.5 font-medium hover:border-rule focus:border-pen focus:bg-sheet" value={value} disabled={!on} maxLength={200} onChange={(e) => set(e.target.value)} />;
  const line = (() => {
    switch (a.kind) {
      case 'create_project':
        return <>Create the project {edit(a.name, (v) => change({ ...a, name: v }), 'Project name')}</>;
      case 'create_department':
        return <>Create the department {edit(a.name, (v) => change({ ...a, name: v }), 'Department name')}</>;
      case 'create_room':
        return <>Add a {ROOM_KINDS[a.roomKind].label.toLowerCase()} called {edit(a.name, (v) => change({ ...a, name: v }), 'Room name')}</>;
      case 'hire':
        return <>Hire {edit(a.name, (v) => change({ ...a, name: v }), 'Name')} <span className="text-ink2">as {a.title}{a.provider ? `, on ${providers[a.provider]?.label ?? a.provider}` : ''}</span></>;
      case 'assign_task':
        return <><span>Give <b className="font-head font-medium">{name(a.employeeId)}</b> the task</span> {edit(a.title, (v) => change({ ...a, title: v }), `Task for ${name(a.employeeId)}`)}</>;
      case 'move_to_project':
        return <span>Move <b className="font-head font-medium">{name(a.employeeId)}</b> to {project(a.projectRef)}</span>;
      case 'message':
        return <>{a.mode === 'instruction' ? 'Tell' : 'Ask'} <b className="font-head font-medium">{name(a.employeeId)}</b> {a.mode === 'report' ? 'for a status report' : edit(a.text, (v) => change({ ...a, text: v }), `Message to ${name(a.employeeId)}`)}</>;
      case 'control':
        return <span>{{ pause: 'Pause', resume: 'Let continue:', interrupt: 'Stop the work of' }[a.action]} <b className="font-head font-medium">{name(a.employeeId)}</b></span>;
      case 'meeting':
        return <>Meeting with {a.employeeIds.map(name).join(', ')} about {edit(a.topic, (v) => change({ ...a, topic: v }), 'Topic')}</>;
      case 'show':
        return <span>Go to {a.target === 'dashboard' || !a.id ? 'the dashboard' : a.target === 'room' ? (rooms[a.id]?.name ?? 'the room') : name(a.id)}</span>;
    }
  })();
  return (
    <li className={cx('grid gap-0.5 rounded-md border border-rule bg-sheet px-3 py-2', !on && 'opacity-50')}>
      <div className="flex items-center gap-2.5">
        <input type="checkbox" aria-label="Include this step" className="accent-pen" checked={on} onChange={toggle} />
        <Icon name={ICON[a.kind]} className="shrink-0 text-ink2" />
        <div className={cx('flex min-w-0 flex-1 flex-wrap items-center gap-1.5', !on && 'line-through')}>{line}</div>
      </div>
      {a.kind === 'assign_task' && (project(a.projectRef) || after.length > 0 || a.details) && <p className="pl-14 text-[14px] text-ink2">{[project(a.projectRef) && `Project: ${project(a.projectRef)}`, after.length && `Starts after: ${after.map((x) => `${name(x.employeeId)}, ${x.title}`).join('; ')}`, a.details].filter(Boolean).join('. ')}</p>}
    </li>
  );
}

function Results({ results }: { results: CommandResult[] }) {
  const bad = results.filter((r) => !r.ok).length;
  return (
    <>
      <h3 className="mb-2 text-[17px]">{!results.length ? 'Done' : bad === 0 ? 'Done' : bad === results.length ? 'This did not work' : `${results.length - bad} of ${results.length} steps worked`}</h3>
      <ul className="grid gap-1.5">
        {results.map((r) => (
          <li key={r.index} className="flex items-start gap-2.5 rounded-md bg-sheet px-3 py-2">
            <span className={cx('mt-0.5 grid size-5 shrink-0 place-items-center rounded-full text-white dark:text-carbon', r.ok ? 'bg-marker' : 'bg-stamp')}><Icon name={r.ok ? 'check' : 'close'} size={13} strokeWidth={2.6} /></span>
            <div className="min-w-0 flex-1"><Markdown text={r.message} /></div>
          </li>
        ))}
      </ul>
    </>
  );
}
