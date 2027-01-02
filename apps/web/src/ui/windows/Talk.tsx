import { useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { describeEvent, isBusy, isQuestion, oneLine, type AgentEvent, type Employee, type EventOf, type MessageMode } from '@agentverse/shared';
import { browserCanListen, hush, say, startListening, stopListening, tell, useVoice } from '../../audio/voice.ts';
import { ApiFailure, api } from '../../net/api.ts';
import { list, mergeHistory, useCanManage, useLive, useOffice } from '../../state/office.ts';
import { usePrefs } from '../../state/prefs.ts';
import { attempt, openArtifact, openEmployee, problem, useUi } from '../../state/ui.ts';
import { AttachButton, AttachList, DropZone, FileChips, onPasteFiles, useAttachments, type Attachments } from '../attach.tsx';
import { QuickPicks } from '../forms.tsx';
import { Icon, type IconName } from '../icons.tsx';
import { Ago, Button, Empty, Markdown, NOTE_COLORS, cx } from '../kit.tsx';
import { Note, PersonLink, useEmployee, useHistory } from '../parts.tsx';
import { Portrait } from '../portrait.tsx';
import { ApprovalCard } from './ApprovalCard.tsx';
import { SuggestionList, commandsFor, readCommand, runCommand, useSuggestions, type Suggestion } from './commands.tsx';
import { SessionBar } from './SessionBar.tsx';

type Item =
  | { kind: 'said'; key: number; e: EventOf<'message.sent'> | EventOf<'message.reply'> | EventOf<'meeting.spoke'> }
  | { kind: 'work'; key: number; events: AgentEvent[] }
  | { kind: 'line'; key: number; e: AgentEvent }
  | { kind: 'request'; key: number; id: string };

/** Events that belong to the work between two messages. They are folded into one line. */
const WORK = new Set<AgentEvent['type']>(['turn.started', 'reasoning.summary', 'tool.started', 'tool.ended', 'file.changed', 'plan.updated', 'artifact.saved', 'colleague.asked']);

function conversation(events: AgentEvent[]): Item[] {
  const out: Item[] = [];
  for (const e of events) {
    const last = out[out.length - 1];
    if (e.type === 'tool.ended' && last?.kind !== 'work') {
      // Something else happened in between. The result belongs to where the work began.
      const began = out.findLast((i) => i.kind === 'work' && i.events.some((x) => x.type === 'tool.started' && x.callId === e.callId));
      if (began?.kind === 'work') began.events.push(e);
      continue;
    }
    if (e.type === 'message.sent' || e.type === 'meeting.spoke' || (e.type === 'message.reply' && !e.subagent)) out.push({ kind: 'said', key: e.seq, e });
    else if (WORK.has(e.type) || (e.type === 'message.reply' && e.subagent)) {
      if (last?.kind === 'work') last.events.push(e);
      else out.push({ kind: 'work', key: e.seq, events: [e] });
    } else if (e.type === 'approval.requested') out.push({ kind: 'request', key: e.seq, id: e.approvalId });
    else if (e.type === 'turn.ended' && e.outcome === 'success') continue;
    else if (e.type === 'approval.decided' || e.type === 'employee.changed' || e.type === 'artifact.reviewed') continue;
    else out.push({ kind: 'line', key: e.seq, e });
  }
  return out.filter((i) => i.kind !== 'work' || i.events.some((e) => e.type !== 'turn.started'));
}

/** "Edited 2 files, ran 3 commands". Counted from the events, never guessed. */
function sumUp(events: AgentEvent[]): string {
  const n = { files: new Set<string>(), commands: 0, tests: 0, reads: 0, web: 0, team: 0, other: 0, thoughts: 0 };
  for (const e of events) {
    if (e.type === 'file.changed') n.files.add(e.path);
    else if (e.type === 'reasoning.summary') n.thoughts++;
    else if (e.type === 'tool.started') {
      if (e.category === 'command') n.commands++;
      else if (e.category === 'test') n.tests++;
      else if (e.category === 'read' || e.category === 'search') n.reads++;
      else if (e.category === 'web') n.web++;
      else if (e.category === 'team' || e.category === 'agent') n.team++;
      else if (e.category !== 'write' && e.category !== 'plan') n.other++;
    }
  }
  const s = (k: number, one: string, many: string) => (k ? `${k === 1 ? one : many.replace('#', String(k))}` : '');
  const parts = [s(n.files.size, 'edited a file', 'edited # files'), s(n.commands, 'ran a command', 'ran # commands'), s(n.tests, 'ran the tests', 'ran the tests # times'), s(n.reads, 'looked something up', 'looked up # things'), s(n.web, 'searched the web', 'searched the web # times'), s(n.team, 'worked with the team', 'worked with the team'), s(n.other, 'used a tool', 'used # tools')].filter(Boolean);
  if (!parts.length) return n.thoughts ? 'Thought about it' : 'Updated the plan';
  const text = parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}` : parts[0]!;
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** When a turn broke off, the one thing to press: say it again, or let them go on. Null when neither fits. */
function nextAfter(items: Item[], events: AgentEvent[]): { label: string; message: Parameters<typeof api.message>[1] } | null {
  const last = items[items.length - 1];
  if (last?.kind !== 'line' || last.e.type !== 'turn.ended') return null;
  if (last.e.outcome === 'limit') return { label: 'Let them go on', message: { text: 'Continue.', mode: 'instruction' } };
  if (last.e.outcome !== 'error') return null;
  const sent = events.findLast((x): x is EventOf<'message.sent'> => x.type === 'message.sent' && x.from.kind === 'ceo' && x.seq < last.e.seq);
  // A task that failed has its own button on the task.
  if (!sent || (sent.mode !== 'instruction' && sent.mode !== 'question' && sent.mode !== 'feedback')) return null;
  return { label: 'Try again', message: { text: sent.text, mode: sent.mode, attachments: sent.attachments?.map((a) => a.id) ?? [] } };
}

/** Brings in what was said in a session before it came into this office, for example in a terminal. */
function usePast(e: Employee): boolean {
  const [loading, setLoading] = useState(!!e.sessionId);
  useEffect(() => {
    if (!e.sessionId) return setLoading(false);
    let on = true;
    setLoading(true);
    api.loadPast(e.id).then(async (r) => {
      if (r.imported) mergeHistory(e.id, await api.events({ employeeId: e.id, limit: 400 }));
    }).catch(() => undefined).finally(() => on && setLoading(false));
    return () => void (on = false);
  }, [e.id, e.sessionId]);
  return loading;
}

const none: AgentEvent[] = [];
/** One conversation per person. The key keeps a half-written message, its files and its buttons with whoever they were meant for. */
export const Talk = ({ e }: { e: Employee }) => <Conversation key={e.id} e={e} />;

/** What you were writing to each person when you looked away. It comes back with them. */
const drafts = new Map<string, string>();

function Conversation({ e }: { e: Employee }) {
  const events = useOffice((s) => s.eventsOf[e.id]) ?? none;
  const sessions = useOffice((s) => s.sessions);
  /** This conversation, and the ones it goes on from after the AI was switched. */
  const chain = useMemo(() => {
    const ids = new Set<string>();
    for (let id = e.sessionId; id && !ids.has(id) && sessions[id]?.employeeId !== undefined; id = sessions[id]!.continues) if (sessions[id]!.employeeId === e.id) ids.add(id);
    return ids;
  }, [e.id, e.sessionId, sessions]);
  const items = useMemo(() => {
    // One conversation at a time. The others are in the list above.
    const several = new Set(events.flatMap((x) => (x.sessionId ? [x.sessionId] : []))).size > 1;
    return conversation(several && e.sessionId ? events.filter((x) => !x.sessionId || x.sessionId === e.sessionId || chain.has(x.sessionId)) : events);
  }, [events, e.sessionId, chain]);
  const { more, end, loading } = useHistory(e.id), reading = usePast(e), files = useAttachments();
  const may = useCanManage(), next = useMemo(() => nextAfter(items, events), [items, events]);
  const box = useRef<HTMLDivElement>(null), stuck = useRef(true), height = useRef(0);
  const typing = useLive((s) => s.streams[e.id]?.text?.text);
  const asks = useOffice(useShallow((s) => list(s.approvals).filter((a) => a.employeeId === e.id && a.status === 'pending').map((a) => a.id)));
  // Files that were dropped on this person in the office.
  const handed = useUi((s) => (s.handed?.id === e.id ? s.handed.files : null));
  useEffect(() => {
    if (!handed) return;
    files.add(handed);
    useUi.setState({ handed: null });
  }, [handed]);

  // Stay at the newest message, unless the reader scrolled up. Older ones load above without a jump.
  useLayoutEffect(() => {
    const b = box.current;
    if (!b) return;
    if (!items.length) b.scrollTop = 0;
    else if (stuck.current) b.scrollTop = b.scrollHeight;
    else if (loading) height.current = b.scrollHeight;
    else if (height.current) {
      b.scrollTop += b.scrollHeight - height.current;
      height.current = 0;
    }
  }, [items, typing, loading, reading]);

  return (
    <DropZone a={files} text={`Drop files for ${e.name}`} className="flex h-full flex-col">
      <SessionBar e={e} />
      <Subagents e={e} />
      <div ref={box} onScroll={(x) => {
        const b = x.currentTarget;
        stuck.current = b.scrollHeight - b.scrollTop - b.clientHeight < 60;
      }} className="grid min-h-0 flex-1 content-start gap-3 overflow-y-auto px-4 py-4" role="log" aria-label={`Conversation with ${e.name}`}>
        {!end && items.length > 20 && <Button small look="quiet" className="justify-self-center" disabled={loading} onClick={more}>{loading ? 'Loading…' : 'Show earlier messages'}</Button>}
        <Before e={e} />
        {!items.length && (loading || reading ? <p className="py-8 text-center text-ink2" role="status">Reading the conversation…</p> : <Beginning e={e} />)}
        {items.map((i) => (i.kind === 'request' && asks.includes(i.id) ? null : <Row key={i.key} i={i} e={e} />))}
        {next && may && !isBusy(e.status) && <Button small icon="redo" className="justify-self-center" onClick={() => attempt(() => api.message(e.id, next.message))}>{next.label}</Button>}
        {/* What waits for you stays at the end, whatever subagents do in the meantime. */}
        {asks.map((id) => <Request key={id} id={id} />)}
        <Now e={e} />
      </div>
      <Composer e={e} files={files} />
    </DropZone>
  );
}

/** When this began somewhere else: with whom, and the way back there. */
function Before({ e }: { e: Employee }) {
  const from = useOffice((s) => {
    const before = e.sessionId ? s.sessions[e.sessionId]?.continues : null, other = before ? s.sessions[before]?.employeeId : null;
    return other && other !== e.id ? other : null;
  });
  const other = useEmployee(from);
  return other ? <button type="button" onClick={() => openEmployee(other.id)} className="flex items-center gap-2 justify-self-center rounded-full border border-rule bg-well py-1 pl-1.5 pr-3.5 text-[14px] hover:border-pen"><Portrait look={other.appearance} tool={other.provider} size={28} className="rounded-full!" />Read what was said with {other.name}</button> : null;
}

/** Who works for them right now. */
function Subagents({ e }: { e: Employee }) {
  if (!e.helpers?.length) return null;
  return (
    <ul aria-label="Subagents at work" className="flex shrink-0 gap-2 overflow-x-auto border-b border-rule bg-well px-3 py-2">
      {e.helpers.map((h) => (
        <li key={h.id} title={h.doing ? `${h.name}: ${h.doing}` : h.name} className="w-48 shrink-0 rounded-xs px-2.5 py-1.5 text-[#1d2740] shadow-[0_1px_3px_rgb(29_39_64/0.25)]" style={{ background: NOTE_COLORS[h.n % NOTE_COLORS.length] }}>
          <b className="block truncate font-head text-[14.5px] font-medium leading-5">{h.name}</b>
          <span className="block truncate text-[13px] leading-4.5">{h.doing || 'Getting started'}</span>
        </li>
      ))}
    </ul>
  );
}

/** What to say first. A lead can do more than people expect, so there are examples. */
function Beginning({ e }: { e: Employee }) {
  const may = useCanManage(), folder = useOffice((s) => list(s.rooms).find((r) => r.kind === 'project')?.name), who = useOffice((s) => list(s.employees).find((x) => x.role === 'staff')?.name);
  if (e.role !== 'lead') return <Empty title={e.role === 'session' ? 'This session has no messages yet' : `You have not talked with ${e.name} yet`}>Say what you need. {e.status === 'offline' ? 'The session starts by itself with your first message.' : ''}</Empty>;
  const ideas = ['What is going on in my folders?', folder ? `Start a session in ${folder} that looks for bugs` : 'Start a session in one of my folders', who ? `Ask ${who} to check the latest changes` : 'Hire someone who reviews my code'];
  return (
    <Empty title={`${e.name} is all ears`} tight>
      <p>Chat about anything. {e.name} can also look at your sessions, start new ones, hire people and hand work to them.</p>
      {may && <div className="mt-3 grid gap-1.5">{ideas.map((x) => <button key={x} type="button" onClick={() => window.dispatchEvent(new CustomEvent('agentverse:write', { detail: { id: e.id, text: x } }))} className="rounded-full border border-rule bg-sheet px-4 py-1.5 text-ink hover:border-pen hover:bg-pen-soft">{x}</button>)}</div>}
    </Empty>
  );
}

function Row({ i, e }: { i: Item; e: Employee }) {
  if (i.kind === 'said') return <Bubble x={i.e} e={e} />;
  if (i.kind === 'work') return <Work events={i.events} />;
  if (i.kind === 'request') return <Request id={i.id} />;
  return <Line x={i.e} />;
}

const FROM: Partial<Record<MessageMode, string>> = { question: 'asked', feedback: 'gave feedback', report: 'asked for a report', task: 'gave a task', handoff: 'handed over', meeting: 'in a meeting' };

function Bubble({ x, e }: { x: Extract<Item, { kind: 'said' }>['e']; e: Employee }) {
  const mine = x.type === 'message.sent' && x.from.kind !== 'employee';
  const long = x.text.length > 1400;
  const [all, setAll] = useState(false);
  const text = long && !all ? `${x.text.slice(0, 1200)}…` : x.text;
  const other = x.type === 'message.sent' && x.from.kind === 'employee' ? x.from : null;
  return (
    <div className={cx('group grid max-w-[88%] gap-0.5', mine ? 'justify-self-end' : 'justify-self-start')}>
      <div className={cx('rounded-xl px-3.5 py-2.5', mine ? 'rounded-br-sm bg-pen-soft' : 'rounded-bl-sm border border-rule bg-sheet')}>
        {x.type === 'message.reply' || x.type === 'meeting.spoke' ? <Markdown text={text} /> : <p className="whitespace-pre-wrap break-words">{text}</p>}
        {long && <button type="button" className="mt-1 text-[14px] text-pen underline" onClick={() => setAll(!all)}>{all ? 'Show less' : 'Show all'}</button>}
        {x.type === 'message.sent' && x.attachments && <FileChips files={x.attachments} className={text ? 'mt-2' : ''} />}
      </div>
      <p className={cx('flex flex-wrap items-center gap-x-2 text-[13px] text-ink3', mine && 'justify-end')}>
        {other ? <span><PersonLink id={other.id} /> {FROM[(x as EventOf<'message.sent'>).mode] ?? 'wrote'}</span> : mine ? <span>{x.type === 'message.sent' && x.voice ? 'You said this' : x.type === 'message.sent' && x.from.kind === 'system' ? x.from.name : 'You'}{x.type === 'message.sent' && FROM[x.mode] && x.from.kind === 'ceo' ? ` (${FROM[x.mode]})` : ''}</span> : <span>{e.name}</span>}
        {x.type === 'message.sent' && x.delivery === 'queued' && <span>added to the running work</span>}
        {(x.type === 'message.sent' && x.delivery === 'aside') || (x.type === 'message.reply' && x.aside) ? <span>on the side, the work went on</span> : null}
        <Ago at={x.at} />
        {!mine && !other && <button type="button" className="opacity-0 underline focus-visible:opacity-100 group-hover:opacity-100" onClick={() => say(e.id, x.text)}>Read aloud</button>}
      </p>
    </div>
  );
}

const ICONS: Partial<Record<AgentEvent['type'], IconName>> = { 'reasoning.summary': 'dots', 'tool.started': 'terminal', 'file.changed': 'file', 'plan.updated': 'board', 'artifact.saved': 'folder', 'colleague.asked': 'people', 'message.reply': 'chat' };
function Work({ events }: { events: AgentEvent[] }) {
  const [open, setOpen] = useState(false);
  const failed = events.filter((e) => e.type === 'tool.ended' && !e.ok).length;
  return (
    <div className="text-[14.5px] text-ink2">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex items-center gap-1 rounded hover:text-ink">
        <Icon name="chevron" size={16} className={cx('transition-transform', !open && '-rotate-90')} />
        {sumUp(events)}{failed ? `, ${failed} did not succeed` : ''}
      </button>
      {open && (
        <ul className="mt-1.5 grid gap-1 border-l-2 border-rule pl-3">
          {events.filter((e) => e.type !== 'turn.started' && !(e.type === 'tool.ended' && e.ok)).map((e) => (
            <li key={e.seq} className="flex items-start gap-2">
              <Icon name={e.type === 'tool.ended' ? 'warn' : (ICONS[e.type] ?? 'dots')} size={16} className={cx('mt-0.5 shrink-0', e.type === 'tool.ended' && 'text-stamp')} />
              {e.type === 'artifact.saved' ? <button type="button" className="break-all text-left text-pen underline" onClick={() => openArtifact(e.artifactId)}>{describeEvent(e)}</button> : <span className={cx('min-w-0 break-words', e.type === 'reasoning.summary' && 'italic')}>{e.type === 'tool.ended' ? `${describeEvent(e)}: ${oneLine(e.output, 200)}` : oneLine(describeEvent(e), 600)}</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Request({ id }: { id: string }) {
  const a = useOffice((s) => s.approvals[id]);
  return a ? <ApprovalCard a={a} /> : null;
}

function Line({ x }: { x: AgentEvent }) {
  const bad = x.type === 'session.failed' || x.type === 'blocker.reported' || (x.type === 'notice' && x.level === 'error') || (x.type === 'turn.ended' && x.outcome !== 'interrupted') || (x.type === 'task.finished' && (x.status === 'failed' || x.status === 'blocked'));
  const good = x.type === 'task.finished' && (x.status === 'done' || x.status === 'review');
  return (
    <p className={cx('flex items-center gap-2 text-[14px]', bad ? 'text-stamp' : good ? 'text-marker' : 'text-ink3')}>
      <span className="h-px flex-1 bg-rule" />
      <span className="max-w-[78%] text-center">{describeEvent(x)}{x.type === 'session.failed' && x.hint ? ` ${x.hint}` : ''}{x.type === 'blocker.reported' && x.needs ? ` Needs: ${x.needs}` : ''}</span>
      <span className="h-px flex-1 bg-rule" />
    </p>
  );
}

/** What is being written at this moment. It disappears when the finished message arrives. */
function Now({ e }: { e: Employee }) {
  const s = useLive((x) => x.streams[e.id]);
  if (s?.text?.text) return <div className="max-w-[88%] justify-self-start rounded-xl rounded-bl-sm border border-rule bg-sheet px-3.5 py-2.5"><Markdown text={s.text.text} /></div>;
  if (!isBusy(e.status)) return null;
  return (
    <p className="flex items-center gap-2 text-[14.5px] text-ink2" aria-live="polite">
      <span className="is-busy size-2 shrink-0 rounded-full bg-pen" />
      <span className="truncate">{s?.reasoning?.text ? oneLine(s.reasoning.text.slice(-160), 160) : e.statusDetail || 'Working'}</span>
    </p>
  );
}

/* ---------- writing and speaking ---------- */

type Mode = 'instruction' | 'question' | 'feedback';
function Composer({ e, files }: { e: Employee; files: Attachments }) {
  const may = useCanManage();
  const session = useOffice((s) => (e.sessionId ? s.sessions[e.sessionId] : undefined));
  const can = useOffice((s) => s.providers[e.provider]?.capabilities);
  const observed = session?.origin === 'observed' && e.status !== 'offline';
  const working = useOffice((s) => list(s.tasks).some((t) => t.employeeId === e.id && (t.status === 'running' || t.status === 'review')));
  const [text, setDraft] = useState(() => drafts.get(e.id) ?? ''), [mode, setMode] = useState<Mode | null>(null), [cut, setCut] = useState(false), [busy, setBusy] = useState(false);
  const setText = (t: string) => {
    if (t) drafts.set(e.id, t);
    else drafts.delete(e.id);
    setDraft(t);
  };
  /** What could not be sent, because another program has the session open. */
  const [held, setHeld] = useState<{ text: string; as: Mode } | null>(null);
  const v = useVoice();
  const speak = usePrefs((s) => s.speak);
  const input = useRef<HTMLTextAreaElement>(null);
  const asking = useOffice((s) => list(s.approvals).some((a) => a.employeeId === e.id && a.status === 'pending'));
  const active = isBusy(e.status), staff = e.role === 'staff';
  // Until you choose, a question is asked on the side and everything else is an instruction.
  const now: Mode = observed ? 'question' : (mode ?? (isQuestion(text) ? 'question' : 'instruction'));
  /* Suggestions for "/" and "@", at the cursor. */
  const [caret, setCaret] = useState(text.length), [picked, setPicked] = useState(0), [dismissed, setDismissed] = useState<string | null>(null);
  const suggestions = useSuggestions(e, may ? text : '', caret);
  const shown = dismissed === text ? [] : suggestions;
  const active_ = Math.min(picked, Math.max(0, shown.length - 1));
  useEffect(() => setPicked(0), [text]);
  const listId = `suggest-${e.id}`;

  useEffect(() => {
    if (matchMedia('(pointer: fine)').matches) input.current?.focus({ preventScroll: true });
  }, [e.id]);
  useEffect(() => {
    // Examples are written into the field. You send them yourself.
    const f = (x: Event) => {
      const d = (x as CustomEvent<{ id: string; text: string }>).detail;
      if (d.id !== e.id) return;
      setText(d.text);
      input.current?.focus({ preventScroll: true });
    };
    window.addEventListener('agentverse:write', f);
    return () => window.removeEventListener('agentverse:write', f);
  }, [e.id]);

  if (!may) return <div className="border-t border-rule p-3"><Note icon="eye">Your account can read along. Ask the owner if you want to give instructions.</Note></div>;

  const send = async (said: string, as: Mode | 'report', takeOver = false) => {
    if (busy) return;
    setBusy(true);
    try {
      await tell(e.id, said, { mode: as, interrupt: cut && as !== 'question' && as !== 'report', ...(as === 'report' ? {} : { attachments: files.ids }), takeOver });
      if (as !== 'report') {
        setText('');
        files.clear();
      }
      setCut(false);
      setMode(null);
      setHeld(null);
    } catch (x) {
      if (x instanceof ApiFailure && x.code === 'elsewhere' && as !== 'report') setHeld({ text: said, as });
      else problem(x);
    }
    setBusy(false);
    input.current?.focus({ preventScroll: true });
  };
  const ready = (!!text.trim() || files.ids.length > 0) && !files.busy;
  const command = async (said: string): Promise<boolean> => {
    const c = readCommand(said, commandsFor(e, { compact: !!can?.compact, model: !!can?.switchModel, effort: !!can?.effort }));
    if (!c) return false;
    if (c.name === 'report') {
      setText('');
      await send('Give me a short status report.', 'report');
    } else if (await runCommand(e, c.name, c.argument)) setText('');
    return true;
  };
  const pick = (s: Suggestion) => {
    if (s.run && s.insert) return void command(s.insert);
    const after = text.slice(caret), next = `${text.slice(0, s.from)}${s.insert ?? ''}${after}`;
    setText(next);
    const at = next.length - after.length;
    setCaret(at);
    requestAnimationFrame(() => {
      input.current?.focus({ preventScroll: true });
      input.current?.setSelectionRange(at, at);
    });
  };
  const submit = (x: FormEvent) => {
    x.preventDefault();
    if (!ready) return;
    void command(text).then((was) => {
      if (!was) void send(text.trim(), now);
    });
  };
  const keys = (k: KeyboardEvent<HTMLTextAreaElement>) => {
    if (shown.length && !k.nativeEvent.isComposing) {
      const step = k.key === 'ArrowDown' ? 1 : k.key === 'ArrowUp' ? -1 : 0;
      if (step) {
        k.preventDefault();
        return setPicked((active_ + step + shown.length) % shown.length);
      }
      if (k.key === 'Tab' || (k.key === 'Enter' && !k.shiftKey)) {
        k.preventDefault();
        return pick(shown[active_]!);
      }
      if (k.key === 'Escape') {
        k.preventDefault();
        k.stopPropagation();
        return setDismissed(text);
      }
    }
    if (k.key === 'Enter' && !k.shiftKey && !k.nativeEvent.isComposing) {
      k.preventDefault();
      k.currentTarget.form?.requestSubmit();
    }
    if (k.key === 'Escape' && text) {
      k.preventDefault();
      k.stopPropagation();
      k.currentTarget.blur();
    }
  };
  const hint = asking && now !== 'question' && cut ? 'The open request is dropped and the current work stops first.' : asking ? `Or answer with a message. It replaces the open request.` : now === 'question' ? (active && can?.asides && !files.items.length ? `${e.name} answers on the side. The work goes on.` : '') : active ? (cut ? 'The current work stops first.' : `${e.name} gets this with the next step.`) : working && now === 'instruction' ? 'This belongs to the open task.' : '';
  const wish = e.role === 'lead' ? `Ask ${e.name} anything` : now === 'question' ? `Ask ${e.name} something` : now === 'feedback' ? `Tell ${e.name} what was good or should change` : `Tell ${e.name} what to do`;
  // A chat needs no buttons for what kind of sentence it is. They matter when somebody is at work.
  const kinds = !observed && (staff || active);

  return (
    <form onSubmit={submit} className="grid gap-2 border-t border-rule bg-well p-3">
      {observed && <Note icon="eye">This session runs in another program right now, and you see it live. You can ask about it on the side. To give instructions, continue it here.</Note>}
      {held && (
        <Note tone="needs-you">
          <p>Another program still has this session open, for example a terminal. Close it there first. When two programs write to one session, its history gets mixed up.</p>
          <div className="mt-2 flex flex-wrap gap-1.5"><Button small look="primary" disabled={busy} onClick={() => send(held.text, held.as)}>I closed it, try again</Button><Button small disabled={busy} onClick={() => send(held.text, held.as, true)}>Continue here anyway</Button><Button small look="quiet" onClick={() => setHeld(null)}>Cancel</Button></div>
        </Note>
      )}
      {(kinds || (active && can?.interrupt)) && (
        <div className="flex flex-wrap items-center gap-1.5 text-[14px]">
          {kinds && (['instruction', 'question', 'feedback'] as const).map((m) => (
            <button key={m} type="button" aria-pressed={now === m} onClick={() => setMode(m)} className={cx('min-h-7 rounded-full border px-2.5 font-head', now === m ? 'border-pen bg-pen text-on-pen' : 'border-rule bg-sheet text-ink2 hover:text-ink')}>{{ instruction: 'Instruction', question: 'Question', feedback: 'Feedback' }[m]}</button>
          ))}
          {kinds && <button type="button" disabled={busy} onClick={() => void send('Give me a short status report.', 'report')} className="min-h-7 rounded-full border border-rule bg-sheet px-2.5 font-head text-ink2 hover:text-ink disabled:opacity-50">Ask for a report</button>}
          {active && can?.interrupt && now !== 'question' && (
            <label className="ml-auto flex items-center gap-1.5 text-ink2"><input type="checkbox" className="accent-pen" checked={cut} onChange={(x) => setCut(x.target.checked)} />Interrupt first</label>
          )}
        </div>
      )}
      <AttachList a={files} />
      <div className="relative flex items-end gap-2">
        <SuggestionList id={listId} items={shown} active={active_} onPick={pick} />
        <textarea ref={input} rows={Math.min(8, Math.max(2, text.split('\n').length))} className="field resize-none" value={v.listening && v.heard ? v.heard : text} readOnly={v.listening} aria-label={`Message to ${e.name}`} placeholder={v.listening ? 'Listening…' : `${wish}. / for commands, @ for files`} aria-autocomplete="list" aria-controls={shown.length ? listId : undefined} aria-activedescendant={shown.length ? `${listId}-${active_}` : undefined} maxLength={20_000} onChange={(x) => {
          setText(x.target.value);
          setCaret(x.target.selectionStart);
        }} onSelect={(x) => setCaret(x.currentTarget.selectionStart)} onKeyDown={keys} onPaste={onPasteFiles(files)} />
        <div className="grid shrink-0 grid-cols-[auto_auto] gap-1.5">
          <AttachButton a={files} />
          <HoldToTalk name={e.name} />
          <Button look="primary" type="submit" icon="send" aria-label="Send" title="Send (Enter)" disabled={busy || !ready} className="col-span-2 px-0!" />
        </div>
      </div>
      <div className="flex min-h-7 flex-wrap items-center justify-between gap-x-3 gap-y-0.5 text-[13.5px] text-ink2">
        {observed ? <span /> : <QuickPicks e={e} />}
        <span className="ml-auto text-right">{busy ? 'Sending…' : files.busy ? 'Uploading…' : v.working ? 'Turning your words into text…' : v.speaking === e.id ? <button type="button" className="underline" onClick={hush}>Stop speaking</button> : hint || (!speak && 'Answers are not read aloud')}</span>
      </div>
    </form>
  );
}

/** Press and hold, like a walkie-talkie. A short press also works for people who cannot hold. */
export function HoldToTalk({ name, big }: { name: string; big?: boolean }) {
  const listening = useVoice((s) => s.listening), server = usePrefs((s) => s.hearWith === 'server');
  const at = useRef(0);
  if (!browserCanListen && !server) return null;
  const down = () => {
    if (listening) return stopListening();
    at.current = Date.now();
    void startListening();
  };
  const up = () => {
    if (at.current && Date.now() - at.current > 350) stopListening();
    at.current = 0;
  };
  return (
    <button type="button" aria-label={listening ? 'Stop and send' : `Hold to talk to ${name}`} title={listening ? 'Let go to send' : 'Hold and speak'} aria-pressed={listening} onPointerDown={(e) => {
      e.currentTarget.setPointerCapture(e.pointerId);
      down();
    }} onPointerUp={up} onPointerCancel={up} onContextMenu={(e) => e.preventDefault()} onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && !e.repeat && (e.preventDefault(), down())} className={cx('grid touch-none place-items-center', big ? 'size-12 rounded-lg' : 'size-9.5 rounded-md border', listening ? 'border-stamp bg-stamp text-white dark:text-carbon' : 'border-rule bg-sheet text-ink2 hover:text-ink')}>
      <Icon name="mic" size={big ? 24 : 20} className={listening ? 'is-busy' : ''} />
    </button>
  );
}
