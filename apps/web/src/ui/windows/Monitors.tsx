import { useMemo, useState, type ReactNode } from 'react';
import { STATUS_LABEL, STATUS_TONE, baseName, describeEvent, describeUse, formatDuration, formatTokens, inTurn, isBusy, isBuildCommand, isTestCommand, oneLine, type AgentEvent, type Artifact, type Employee, type EventOf } from '@agentverse/shared';
import { api } from '../../net/api.ts';
import { list, proposalOf, useLive, useOffice } from '../../state/office.ts';
import { MONITORS, openArtifact, openEmployee, openMonitor, type MonitorId } from '../../state/ui.ts';
import { Code, Diff, Terminal } from '../code.tsx';
import { Icon, type IconName } from '../icons.tsx';
import { Button, Markdown, agoText, cx, useNow } from '../kit.tsx';
import { Steps, TASK_LABEL, useHistory } from '../parts.tsx';

/* The five monitors of a desk, as readable pages. They show the same events as the
 * screens in the 3D office, with room for detail. */

const TONE = { busy: 'text-[#6fb3ff]', 'needs-you': 'text-[#ffd23f]', trouble: 'text-[#ff8b83]', done: 'text-[#5fd6a0]', quiet: 'text-[#a9b6cd]' } as const;
const NO_EVENTS: AgentEvent[] = [];
const useEvents = (id: string): AgentEvent[] => useOffice((s) => s.eventsOf[id]) ?? NO_EVENTS;
const Quiet = ({ children }: { children: ReactNode }) => <p className="grid h-full min-h-24 place-items-center px-6 text-center text-[#8492ab]">{children}</p>;

/* ---------- 1: live activity ---------- */

export function Activity({ e, small }: { e: Employee; small?: boolean }) {
  const now = useNow();
  const s = useLive((x) => x.streams[e.id]);
  const task = useOffice((x) => (e.currentTaskId ? x.tasks[e.currentTaskId] : undefined));
  const events = useEvents(e.id);
  const session = useOffice((x) => (e.sessionId ? x.sessions[e.sessionId] : undefined));
  const provider = useOffice((x) => x.providers[e.provider]);
  const turn = events.findLast((x) => x.type === 'turn.started');
  const files = [...new Set(events.filter((x): x is EventOf<'file.changed'> => x.type === 'file.changed' && (!turn || x.seq > turn.seq)).map((x) => x.path))];
  const latest = events.findLast((x) => !['turn.started', 'tool.ended'].includes(x.type));
  const live = s?.code?.path ? `Writing ${s.code.path}` : s?.command?.text ? `Preparing: ${oneLine(s.command.text, 120)}` : s?.reasoning?.text ? oneLine(s.reasoning.text.slice(-200), 200) : null;
  const rows: [string, ReactNode][] = [
    ['Task', task ? task.title : 'None'],
    ['Tool', e.currentTool ?? 'None'],
    ['Files in this turn', files.length ? files.slice(-4).join(', ') + (files.length > 4 ? ` and ${files.length - 4} more` : '') : 'None'],
    ['Running for', inTurn(e.status) && turn ? formatDuration(now - Date.parse(turn.at)) : 'Not running'],
    ['Time on this task', task?.startedAt ? formatDuration((task.finishedAt ? Date.parse(task.finishedAt) : now) - Date.parse(task.startedAt)) : 'No task'],
    ['Latest event', latest ? agoText(latest.at, now) : 'None'],
  ];
  if (!small) rows.push(['Model', `${session?.model ?? e.model ?? provider?.defaultModel ?? 'Default of the runtime'} (${provider?.label ?? e.provider})`], ['Session', session?.providerSessionId ?? session?.id ?? 'None'], ['Folder', session?.cwd ?? 'None'], ['Tokens in this session', session ? `${formatTokens(session.usage.inputTokens + session.usage.cacheReadTokens + session.usage.cacheWriteTokens)} in, ${formatTokens(session.usage.outputTokens)} out` : 'None']);
  return (
    <div className={cx('grid content-start gap-3 overflow-y-auto', small ? 'p-3' : 'h-full p-5')}>
      <p className={cx('flex items-center gap-2.5 font-head font-semibold', small ? 'text-[17px]' : 'text-[24px]', TONE[STATUS_TONE[e.status]])}>
        <span className={cx('size-3 rounded-full bg-current', isBusy(e.status) && 'is-busy')} />{STATUS_LABEL[e.status]}
      </p>
      <p className={cx('break-words text-[#e6edf8]', small ? 'line-clamp-3 text-[14px]' : 'text-[17px]')} aria-live="polite">{live ?? (e.statusDetail || 'Nothing is happening right now.')}</p>
      <dl className="grid gap-1.5 border-t border-[#26314a] pt-3 text-[14px]">
        {rows.slice(0, small ? 3 : undefined).map(([k, v]) => (
          <div key={k} className={cx('grid gap-3', small ? 'grid-cols-[6.5rem_1fr]' : 'grid-cols-[11rem_1fr]')}><dt className="text-[#8492ab]">{k}</dt><dd className={cx('min-w-0 text-[#dbe4f3]', small ? 'truncate' : 'break-words')}>{v}</dd></div>
        ))}
      </dl>
    </div>
  );
}

/* ---------- 2: code and terminal ---------- */

interface Run {
  id: string;
  command: string;
  test: boolean;
  build: boolean;
  git: boolean;
  end: EventOf<'tool.ended'> | null;
  at: string;
}
function runsOf(events: AgentEvent[]): Run[] {
  const out: Run[] = [];
  const byId = new Map<string, Run>();
  for (const e of events) {
    if (e.type === 'tool.started' && (e.category === 'command' || e.category === 'test')) {
      const command = String(e.input.command ?? e.summary);
      const r: Run = { id: e.callId, command, test: e.category === 'test' || isTestCommand(command), build: isBuildCommand(command), git: /(^|[;&|]\s*)git\s/.test(command), end: null, at: e.at };
      out.push(r);
      byId.set(e.callId, r);
    } else if (e.type === 'tool.ended') {
      const r = byId.get(e.callId);
      if (r) r.end = e;
    }
  }
  return out;
}

export function CodeScreen({ e, small }: { e: Employee; small?: boolean }) {
  const events = useEvents(e.id);
  const s = useLive((x) => x.streams[e.id]);
  const [pick, setPick] = useState<number | null>(null), [shown, setShown] = useState<string | null>(null);
  const changes = useMemo(() => events.filter((x): x is EventOf<'file.changed'> => x.type === 'file.changed'), [events]);
  const runs = useMemo(() => runsOf(events), [events]);
  const file = changes.find((c) => c.seq === pick) ?? changes.findLast((c) => c.diff) ?? changes[changes.length - 1];
  const live = pick === null ? s?.code : null;
  // What waits for your permission is on the screen too, but never looks as if it had happened.
  const asks = useOffice((x) => proposalOf(x.approvals, e.id)), wants = !live && pick === null && asks?.detail.diff ? asks.detail : null, order = !s?.command && shown === null ? asks?.detail.command : undefined;
  const run = runs.find((r) => r.id === shown) ?? runs[runs.length - 1];
  const failed = run?.end && !run.end.ok;
  const lastTest = runs.findLast((r) => r.test && r.end), lastBuild = runs.findLast((r) => r.build && r.end), lastGit = runs.findLast((r) => r.git && r.end);
  if (small) return (
    <div className="grid h-full grid-rows-[1fr_auto]">
      <div className="overflow-hidden py-2">
        {live ? <div className="flex h-full flex-col justify-end overflow-hidden px-2"><Code text={live.text.split('\n').slice(-12).join('\n')} path={live.path ?? ''} /></div> : wants ? <><p className="truncate px-3 pb-1 text-[13px] text-[#ffd23f]">{wants.path ? baseName(wants.path) : 'This change'} waits for your approval</p><Diff diff={wants.diff!.split('\n').slice(0, 12).join('\n')} /></> : file?.diff ? <Diff diff={file.diff.split('\n').slice(0, 14).join('\n')} /> : <Quiet>No files changed yet</Quiet>}
      </div>
      <p className="truncate border-t border-[#26314a] bg-[#0a0f19] px-3 py-1.5 font-mono text-[12.5px]"><span className={order ? 'text-[#ffd23f]' : 'text-[#5fd6a0]'}>$</span> {s?.command?.text ?? order ?? run?.command ?? 'no commands yet'}</p>
    </div>
  );
  return (
    <div className="grid h-full grid-rows-[minmax(0,3fr)_minmax(0,2fr)]">
      <div className="grid min-h-0 grid-cols-[minmax(9rem,14rem)_1fr]">
        <nav aria-label="Changed files" className="overflow-y-auto border-r border-[#26314a] py-2 text-[14px]">
          {live && <p className="is-busy truncate px-3 py-1 text-[#6fb3ff]">{live.path ? baseName(live.path) : 'A new file'}, writing now</p>}
          {wants && <p className="truncate px-3 py-1 text-[#ffd23f]" title={wants.path}>{wants.path ? baseName(wants.path) : 'A change'}, waits for you</p>}
          {pick !== null && <button type="button" className="px-3 py-1 text-[#7cc4ff] underline" onClick={() => setPick(null)}>Follow along</button>}
          {!changes.length && !live && !wants && <p className="px-3 py-1 text-[#8492ab]">No files changed yet</p>}
          {[...changes].reverse().map((c) => (
            <button key={c.seq} type="button" title={c.path} aria-current={c === file && !live && !wants} onClick={() => setPick(c.seq)} className={cx('block w-full truncate px-3 py-1 text-left hover:bg-[#1a2338]', c === file && !live && !wants ? 'bg-[#1a2338] text-white' : 'text-[#c3cde0]')}>
              {baseName(c.path)} <span className="text-[12.5px]"><span className="text-[#5fd6a0]">+{c.added}</span> <span className="text-[#ff8b83]">−{c.removed}</span></span>
            </button>
          ))}
        </nav>
        <div className="min-w-0 overflow-auto">
          {live ? (
            <>
              <p className="sticky left-0 top-0 z-10 bg-[#141c2e] px-3 py-1.5 font-mono text-[12.5px] text-[#a9b6cd]">{live.path ?? 'new file'}</p>
              <div className="flex flex-col-reverse px-2 py-2"><Code text={live.text} path={live.path ?? ''} /></div>
            </>
          ) : wants ? (
            <>
              <p className="sticky left-0 top-0 z-10 flex flex-wrap items-center gap-x-3 bg-[#141c2e] px-3 py-1.5 font-mono text-[12.5px] text-[#a9b6cd]">{wants.path ?? 'A change'} <button type="button" className="font-sans text-[13.5px] text-[#ffd23f] underline" onClick={() => openEmployee(e.id, 'review')}>Not done yet. It waits for your approval</button></p>
              <div className="py-2"><Diff diff={wants.diff!} /></div>
            </>
          ) : file ? (
            <>
              <p className="sticky left-0 top-0 z-10 bg-[#141c2e] px-3 py-1.5 font-mono text-[12.5px] text-[#a9b6cd]">{file.path} {file.op === 'create' ? '(new)' : file.op === 'delete' ? '(deleted)' : ''}</p>
              <div className="py-2">{file.diff ? <Diff diff={file.diff} /> : <Quiet>Saved without changes</Quiet>}</div>
            </>
          ) : <Quiet>Code appears here while {e.name} writes it.</Quiet>}
        </div>
      </div>
      <div className="grid min-h-0 grid-cols-[minmax(9rem,14rem)_1fr] border-t border-[#26314a] bg-[#0a0f19]">
        <nav aria-label="Commands" className="overflow-y-auto border-r border-[#26314a] py-2 text-[13px]">
          {([['Tests', lastTest], ['Build', lastBuild], ['Git', lastGit]] as const).map(([k, r]) => r && <p key={k} className="flex justify-between gap-2 px-3 py-0.5 text-[#a9b6cd]">{k}<span className={r.end!.ok ? 'text-[#5fd6a0]' : 'text-[#ff8b83]'}>{r.end!.ok ? 'passed' : 'failed'}</span></p>)}
          {[...runs].reverse().map((r) => (
            <button key={r.id} type="button" title={r.command} aria-current={r === run} onClick={() => setShown(r.id)} className={cx('flex w-full items-center gap-1.5 px-3 py-1 text-left font-mono hover:bg-[#1a2338]', r === run ? 'bg-[#1a2338] text-white' : 'text-[#a9b6cd]')}>
              <span className={cx('size-1.5 shrink-0 rounded-full', !r.end ? 'is-busy bg-[#6fb3ff]' : r.end.ok ? 'bg-[#5fd6a0]' : 'bg-[#ff8b83]')} /><span className="truncate">{oneLine(r.command, 60)}</span>
            </button>
          ))}
        </nav>
        <div className="min-w-0 overflow-auto p-3">
          {s?.command?.text ? <p className="code whitespace-pre-wrap"><span className="text-[#5fd6a0]">$</span> {s.command.text}<span className="is-busy">▍</span></p> : order ? (
            <>
              <p className="code mb-2 whitespace-pre-wrap break-words"><span className="text-[#ffd23f]">$</span> {order}</p>
              <button type="button" className="text-[13.5px] text-[#ffd23f] underline" onClick={() => openEmployee(e.id, 'review')}>Not started yet. It waits for your approval</button>
            </>
          ) : run ? (
            <>
              <p className="code mb-2 whitespace-pre-wrap break-words"><span className="text-[#5fd6a0]">$</span> {run.command}</p>
              {run.end ? <Terminal text={run.end.output} ok={run.end.ok} /> : <Terminal text={s?.output?.text ?? ''} />}
              {run.end && <p className={cx('mt-2 text-[13px]', failed ? 'text-[#ff8b83]' : 'text-[#8492ab]')}>{run.end.ok ? 'Finished' : 'Failed'}{run.end.exitCode !== undefined && run.end.exitCode !== null ? ` with exit code ${run.end.exitCode}` : ''} after {formatDuration(run.end.durationMs)}</p>}
            </>
          ) : <Quiet>No commands yet</Quiet>}
        </div>
      </div>
    </div>
  );
}

/* ---------- 3: timeline ---------- */

const GROUPS: { id: string; label: string; icon: IconName; types: AgentEvent['type'][] }[] = [
  { id: 'thoughts', label: 'Thoughts', icon: 'dots', types: ['reasoning.summary'] },
  { id: 'plans', label: 'Plans', icon: 'board', types: ['plan.updated'] },
  { id: 'tools', label: 'Tools', icon: 'terminal', types: ['tool.started', 'tool.ended'] },
  { id: 'calls', label: 'Model calls', icon: 'chart', types: ['turn.ended'] },
  { id: 'files', label: 'Files', icon: 'file', types: ['file.changed', 'artifact.saved', 'artifact.reviewed', 'artifact.shared'] },
  { id: 'messages', label: 'Messages', icon: 'chat', types: ['message.sent', 'message.reply', 'meeting.spoke'] },
  { id: 'tasks', label: 'Tasks', icon: 'flag', types: ['task.created', 'task.started', 'task.finished'] },
  { id: 'team', label: 'Team', icon: 'people', types: ['handoff', 'colleague.asked', 'meeting.started', 'meeting.ended'] },
  { id: 'decisions', label: 'Decisions', icon: 'hand', types: ['approval.requested', 'approval.decided', 'blocker.reported', 'control'] },
];
const groupOf = (t: AgentEvent['type']) => GROUPS.find((g) => g.types.includes(t));
const DOT: Record<string, string> = { thoughts: '#c4a5ff', plans: '#8492ab', tools: '#6fb3ff', calls: '#56637e', files: '#5fd6a0', messages: '#dbe4f3', tasks: '#ff9ac1', team: '#ffb27a', decisions: '#ffd23f' };

export function Timeline({ e, small }: { e: Employee; small?: boolean }) {
  const events = useEvents(e.id);
  const { more, end, loading } = useHistory(e.id, small ? 30 : 200);
  const [only, setOnly] = useState<string | null>(null), [open, setOpen] = useState<number | null>(null);
  const s = useLive((x) => x.streams[e.id]);
  const now = useNow(10_000);
  const shown = useMemo(() => events.filter((x) => x.type !== 'turn.started' && !(x.type === 'tool.ended' && x.ok) && !(x.type === 'turn.ended' && x.outcome === 'success' && !describeUse(x)) && (!only || groupOf(x.type)?.id === only)).reverse(), [events, only]);
  if (small) return (
    <ul className="grid gap-1.5 overflow-hidden p-3 text-[13.5px]">
      {shown.filter((x) => x.type !== 'turn.ended' || x.outcome !== 'success').slice(0, 7).map((x) => <li key={x.seq} className="flex items-center gap-2"><span className="size-2 shrink-0 rounded-full" style={{ background: DOT[groupOf(x.type)?.id ?? ''] ?? '#56637e' }} /><span className="truncate">{oneLine(describeEvent(x), 120)}</span></li>)}
      {!shown.length && <Quiet>Nothing has happened yet</Quiet>}
    </ul>
  );
  return (
    <div className="grid h-full grid-rows-[auto_1fr]">
      <div className="grid gap-2 border-b border-[#26314a] px-4 py-3">
        <p className="text-[13.5px] text-[#8492ab]">What {e.name} reports: actions, plans and the summaries the model publishes. The private reasoning of a model is not available to anyone.</p>
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Show only">
          <Chip on={!only} onClick={() => setOnly(null)}>Everything</Chip>
          {GROUPS.map((g) => <Chip key={g.id} on={only === g.id} onClick={() => setOnly(only === g.id ? null : g.id)}>{g.label}</Chip>)}
        </div>
      </div>
      <ol className="overflow-y-auto px-4 py-3">
        {s?.reasoning?.text && (!only || only === 'thoughts') && <li className="mb-3 border-l-2 border-[#c4a5ff] pl-3 italic text-[#c9bdf0]">{s.reasoning.text}</li>}
        {shown.map((x) => {
          const g = groupOf(x.type), long = detailOf(x), isOpen = open === x.seq;
          return (
            <li key={x.seq} className="relative border-l-2 border-[#26314a] pb-3 pl-4 last:border-transparent">
              <span className="absolute -left-[6px] top-1.5 size-2.5 rounded-full" style={{ background: DOT[g?.id ?? ''] ?? '#56637e' }} />
              <button type="button" disabled={!long} aria-expanded={long ? isOpen : undefined} onClick={() => setOpen(isOpen ? null : x.seq)} className="flex w-full items-baseline justify-between gap-3 text-left disabled:cursor-default">
                <span className={cx('min-w-0 break-words', x.type === 'reasoning.summary' && 'italic text-[#c9bdf0]', !!long && 'underline decoration-[#3a4763] underline-offset-3')}>{oneLine((x.type === 'turn.ended' && x.outcome === 'success' && describeUse(x)) || describeEvent(x), isOpen ? 4000 : 260)}</span>
                <time dateTime={x.at} title={new Date(x.at).toLocaleString()} className="shrink-0 text-[13px] tabular-nums text-[#8492ab]">{agoText(x.at, now)}</time>
              </button>
              {isOpen && long && <div className="mt-2 max-h-96 overflow-auto rounded-md bg-[#0a0f19] p-3">{long}</div>}
            </li>
          );
        })}
        {!shown.length && <Quiet>Nothing to show here yet</Quiet>}
        {!end && events.length > 0 && <li className="pt-2"><button type="button" disabled={loading} onClick={() => void more()} className="text-[#7cc4ff] underline">{loading ? 'Loading…' : 'Load older events'}</button></li>}
      </ol>
    </div>
  );
}
const Chip = ({ on, onClick, children }: { on: boolean; onClick: () => void; children: ReactNode }) => <button type="button" aria-pressed={on} onClick={onClick} className={cx('min-h-7 rounded-full border px-2.5 font-head text-[13.5px]', on ? 'border-[#6fb3ff] bg-[#1f3357] text-white' : 'border-[#33405c] text-[#a9b6cd] hover:text-white')}>{children}</button>;

function detailOf(x: AgentEvent): ReactNode | null {
  switch (x.type) {
    case 'tool.started':
      return Object.keys(x.input).length ? <Code text={typeof x.input.command === 'string' ? x.input.command : JSON.stringify(x.input, null, 2)} path={typeof x.input.command === 'string' ? 'c.sh' : 'i.json'} /> : null;
    case 'tool.ended':
      return x.output ? <Terminal text={x.output} ok={x.ok} /> : null;
    case 'file.changed':
      return x.diff ? <Diff diff={x.diff} max={200} /> : null;
    case 'plan.updated':
      return <ul className="grid gap-1">{x.steps.map((s) => <li key={s.id} className={s.status === 'done' ? 'text-[#5fd6a0]' : s.status === 'active' ? 'text-white' : 'text-[#a9b6cd]'}>{s.status === 'done' ? '✓' : s.status === 'active' ? '▸' : '○'} {s.title}</li>)}</ul>;
    case 'message.reply':
    case 'message.sent':
    case 'reasoning.summary':
      // The line above is in plain words, so code is only here.
      return x.text.length > 200 || x.text.includes('```') ? <Markdown text={x.text} /> : null;
    case 'colleague.asked':
      return x.answer ? <Markdown text={x.answer} /> : null;
    case 'turn.ended':
      return x.error || x.modelCalls ? (
        <dl className="grid grid-cols-[auto_1fr] gap-x-5 gap-y-1 text-[13.5px] tabular-nums [&_dt]:text-[#8492ab]">
          {x.error && <><dt>Error</dt><dd className="text-[#ff8b83]">{x.error}</dd></>}
          {!!x.modelCalls && <><dt>Requests</dt><dd>{x.modelCalls}{x.model ? ` to ${x.model}` : ''}</dd><dt>New input</dt><dd>{x.usage.inputTokens.toLocaleString()} tokens</dd><dt>From the cache</dt><dd>{x.usage.cacheReadTokens.toLocaleString()} tokens</dd><dt>Into the cache</dt><dd>{x.usage.cacheWriteTokens.toLocaleString()} tokens</dd><dt>Output</dt><dd>{x.usage.outputTokens.toLocaleString()} tokens</dd></>}
          <dt>Took</dt><dd>{formatDuration(x.durationMs)}</dd>
        </dl>
      ) : null;
    default:
      return null;
  }
}

/* ---------- 4: deliverables ---------- */

export const KIND_ICON: Record<Artifact['kind'], IconName> = { code: 'code', image: 'image', document: 'file', report: 'chart', web: 'expand', data: 'board', audio: 'sound', video: 'play', file: 'file' };
export const REVIEW_LABEL: Record<Artifact['reviewStatus'], string> = { unreviewed: 'Not reviewed', approved: 'Approved', rejected: 'Rejected', changes_requested: 'Changes asked' };

export const artifactsOf = (all: Record<string, Artifact>, id: string): Artifact[] => list(all).filter((a) => a.employeeId === id).sort((a, b) => +b.submitted - +a.submitted || b.updatedAt.localeCompare(a.updatedAt));

export function Deliverables({ e, small }: { e: Employee; small?: boolean }) {
  const all = useOffice((s) => s.artifacts);
  const mine = useMemo(() => artifactsOf(all, e.id), [all, e.id]);
  const [kind, setKind] = useState<string | null>(null);
  if (!mine.length) return <Quiet>Finished files appear here: screenshots, code, documents, reports and pages.</Quiet>;
  if (small) return (
    <div className="grid grid-cols-[repeat(auto-fill,minmax(88px,1fr))] gap-2 overflow-hidden p-3">
      {mine.slice(0, 6).map((a) => <Tile key={a.id} a={a} small />)}
    </div>
  );
  const kinds = [...new Set(mine.map((a) => a.kind))];
  return (
    <div className="grid h-full grid-rows-[auto_1fr]">
      <div className="flex flex-wrap gap-1.5 border-b border-[#26314a] px-4 py-3" role="group" aria-label="Show only">
        <Chip on={!kind} onClick={() => setKind(null)}>All {mine.length}</Chip>
        {kinds.map((k) => <Chip key={k} on={kind === k} onClick={() => setKind(kind === k ? null : k)}>{{ code: 'Code', image: 'Images', document: 'Documents', report: 'Reports', web: 'Web pages', data: 'Data', audio: 'Audio', video: 'Video', file: 'Other files' }[k]}</Chip>)}
      </div>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(180px,1fr))] content-start gap-3 overflow-y-auto p-4">
        {mine.filter((a) => !kind || a.kind === kind).map((a) => <Tile key={a.id} a={a} />)}
      </div>
    </div>
  );
}

export function Tile({ a, small }: { a: Artifact; small?: boolean }) {
  const [broken, setBroken] = useState(false);
  return (
    <button type="button" onClick={() => openArtifact(a.id)} className="grid content-start gap-1.5 rounded-md bg-[#1a2338] p-2 text-left text-[#dbe4f3] hover:bg-[#223052]" title={a.path}>
      <span className={cx('grid w-full place-items-center overflow-hidden rounded bg-[#0a0f19]', small ? 'h-12' : 'h-28')}>
        {a.kind === 'image' && !broken ? <img src={api.contentUrl(a.id, a.version)} alt="" loading="lazy" className="size-full bg-white object-contain" onError={() => setBroken(true)} /> : <Icon name={KIND_ICON[a.kind]} size={small ? 20 : 34} className="text-[#8492ab]" />}
      </span>
      <span className={cx('truncate font-head font-medium', small && 'text-[12.5px]')}>{a.title}</span>
      {!small && <span className={cx('text-[13px]', a.reviewStatus === 'approved' ? 'text-[#5fd6a0]' : a.reviewStatus === 'unreviewed' ? 'text-[#8492ab]' : 'text-[#ff8b83]')}>{a.submitted && a.reviewStatus === 'unreviewed' ? 'Handed in, not reviewed' : REVIEW_LABEL[a.reviewStatus]}, version {a.version}</span>}
    </button>
  );
}

/* ---------- 5: progress ---------- */

export function Progress({ e, small }: { e: Employee; small?: boolean }) {
  const tasks = useOffice((s) => s.tasks), approvals = useOffice((s) => s.approvals), artifacts = useOffice((s) => s.artifacts), people = useOffice((s) => s.employees);
  const now = useNow(5000);
  const t = e.currentTaskId ? tasks[e.currentTaskId] : undefined;
  if (!t) return <Quiet>No task is assigned. {small ? '' : 'Progress is shown for tasks, because only then the agent reports steps.'}</Quiet>;
  const done = t.steps.filter((s) => s.status === 'done').length, left = t.steps.length - done;
  const spent = t.startedAt ? (t.finishedAt ? Date.parse(t.finishedAt) : now) - Date.parse(t.startedAt) : 0;
  const waiting = list(approvals).filter((a) => a.employeeId === e.id && a.status === 'pending');
  const files = list(artifacts).filter((a) => a.taskId === t.id && a.submitted);
  if (small) return (
    <div className="grid content-start gap-2 p-3 text-[13.5px]">
      <p className="truncate font-head text-[15px] font-medium text-white">{t.title}</p>
      <Steps t={t} dark />
      <p className="text-[#a9b6cd]">{t.steps.length ? `${done} of ${t.steps.length} steps done` : 'No plan was shared for this task'}</p>
      <p className="text-[#a9b6cd]">{TASK_LABEL[t.status]}</p>
    </div>
  );
  return (
    <div className="grid h-full content-start gap-5 overflow-y-auto p-5">
      <div className="grid gap-2">
        <h3 className="text-[22px] text-white">{t.title}</h3>
        <Steps t={t} dark />
        <p className="text-[#a9b6cd]">
          {TASK_LABEL[t.status]}. {t.steps.length ? `${done} of ${t.steps.length} steps done, ${left} left.` : 'The agent has not shared a plan, so there are no steps to count.'}
          {t.startedAt && ` ${t.finishedAt ? 'Took' : 'Running for'} ${formatDuration(spent)}.`}
          {t.status === 'running' && done >= 2 && left > 0 && ` At this pace about ${formatDuration((spent / done) * left)} are left. This is an estimate from the finished steps.`}
        </p>
      </div>
      {t.steps.length > 0 && (
        <ol className="grid gap-1.5">
          {t.steps.map((s) => (
            <li key={s.id} className={cx('flex items-start gap-2.5', s.status === 'done' ? 'text-[#a9b6cd]' : s.status === 'active' ? 'text-white' : 'text-[#8492ab]')}>
              <span className={cx('mt-0.5 grid size-5 shrink-0 place-items-center rounded-full', s.status === 'done' ? 'bg-[#5fd6a0] text-[#0f1522]' : s.status === 'active' ? 'is-busy bg-[#6fb3ff] text-[#0f1522]' : 'border-2 border-[#33405c]')}>{s.status === 'done' && <Icon name="check" size={14} strokeWidth={2.6} />}</span>
              {s.title}
            </li>
          ))}
        </ol>
      )}
      <dl className="grid gap-2 border-t border-[#26314a] pt-4 text-[14.5px]">
        {([
          ['Blocker', t.blocker ?? t.error ?? 'None'],
          ['Waits for tasks', t.dependsOn.length ? t.dependsOn.map((d) => `${tasks[d]?.title ?? 'A removed task'} (${tasks[d] ? TASK_LABEL[tasks[d].status].toLowerCase() : 'gone'}${tasks[d]?.employeeId ? `, ${people[tasks[d].employeeId!]?.name ?? 'someone who left'}` : ''})`).join(', ') : 'None'],
          ['Needs your approval', waiting.length ? waiting.map((a) => a.title).join(', ') : 'Nothing'],
          ['Your review at the end', t.requiresReview ? 'Yes' : 'Not required'],
          ['Handed in', files.length ? '' : 'Nothing yet'],
        ] as const).map(([k, v]) => (
          <div key={k} className="grid grid-cols-[11rem_1fr] gap-3"><dt className="text-[#8492ab]">{k}</dt><dd className={cx('min-w-0 break-words', k === 'Blocker' && (t.blocker || t.error) ? 'text-[#ff8b83]' : 'text-[#dbe4f3]')}>{k === 'Handed in' && files.length ? files.map((f) => <button key={f.id} type="button" className="mr-3 text-[#7cc4ff] underline" onClick={() => openArtifact(f.id)}>{f.title}</button>) : v}</dd></div>
        ))}
      </dl>
      {t.result && <div className="rounded-md bg-[#0a0f19] p-4"><Markdown text={t.result} /></div>}
    </div>
  );
}

/* ---------- all five ---------- */

export const SCREEN = { activity: Activity, code: CodeScreen, timeline: Timeline, deliverables: Deliverables, progress: Progress } satisfies Record<MonitorId, (p: { e: Employee; small?: boolean }) => ReactNode>;

/** The desk as a page: five small monitors. Each opens larger, also several at once. */
export function ScreensTab({ e, wide }: { e: Employee; wide: boolean }) {
  return (
    <div className={cx('grid gap-3', wide ? 'grid-cols-3' : '')}>
      {MONITORS.map((m) => {
        const S = SCREEN[m.id];
        return (
          <section key={m.id} aria-label={m.label} className={cx('grid h-52 grid-rows-[auto_1fr] overflow-hidden rounded-md bg-carbon text-[#dbe4f3]', wide && m.id === 'code' && 'col-span-2')}>
            <header className="flex items-center justify-between gap-2 border-b border-[#26314a] py-0.5 pl-3 pr-1">
              <h3 className="text-[15px]">{m.label}</h3>
              <span className="flex">
                <Button small look="quiet" className="text-[#a9b6cd]! hover:bg-[#1a2338]! hover:text-white!" onClick={() => openMonitor(e.id, m.id)}>Open</Button>
                <Button small look="quiet" icon="expand" aria-label={`${m.label}, full screen`} title="Full screen" className="px-1.5! text-[#a9b6cd]! hover:bg-[#1a2338]! hover:text-white!" onClick={() => openMonitor(e.id, m.id, true)} />
              </span>
            </header>
            <div className="min-h-0 overflow-hidden"><S e={e} small /></div>
          </section>
        );
      })}
    </div>
  );
}
