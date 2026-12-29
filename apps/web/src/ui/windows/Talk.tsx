import { useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { describeEvent, isBusy, isQuestion, oneLine, type AgentEvent, type Employee, type EventOf, type MessageMode } from '@agentverse/shared';
import { browserCanListen, hush, say, startListening, stopListening, tell, useVoice } from '../../audio/voice.ts';
import { list, useCanManage, useLive, useOffice } from '../../state/office.ts';
import { usePrefs } from '../../state/prefs.ts';
import { openArtifact, problem } from '../../state/ui.ts';
import { Icon, type IconName } from '../icons.tsx';
import { Ago, Button, Empty, Markdown, cx } from '../kit.tsx';
import { Note, PersonLink, useHistory } from '../parts.tsx';
import { ApprovalCard } from './ApprovalCard.tsx';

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

export function Talk({ e }: { e: Employee }) {
  const events = useOffice((s) => s.eventsOf[e.id]);
  const items = useMemo(() => conversation(events ?? []), [events]);
  const { more, end, loading } = useHistory(e.id);
  const box = useRef<HTMLDivElement>(null), stuck = useRef(true), height = useRef(0);
  const typing = useLive((s) => s.streams[e.id]?.text?.text);

  // Stay at the newest message, unless the reader scrolled up. Older ones load above without a jump.
  useLayoutEffect(() => {
    const b = box.current;
    if (!b) return;
    if (stuck.current) b.scrollTop = b.scrollHeight;
    else if (loading) height.current = b.scrollHeight;
    else if (height.current) {
      b.scrollTop += b.scrollHeight - height.current;
      height.current = 0;
    }
  }, [items, typing, loading]);

  return (
    <div className="flex h-full flex-col">
      <div ref={box} onScroll={(x) => {
        const b = x.currentTarget;
        stuck.current = b.scrollHeight - b.scrollTop - b.clientHeight < 60;
      }} className="grid min-h-0 flex-1 content-start gap-3 overflow-y-auto px-4 py-4" role="log" aria-label={`Conversation with ${e.name}`}>
        {!end && items.length > 20 && <Button small look="quiet" className="justify-self-center" disabled={loading} onClick={more}>{loading ? 'Loading…' : 'Show earlier messages'}</Button>}
        {!items.length && !loading && <Empty title={`You have not talked with ${e.name} yet`}>Say what you need. {e.status === 'offline' ? 'A session starts by itself with your first message.' : ''}</Empty>}
        {items.map((i) => <Row key={i.key} i={i} e={e} />)}
        <Now e={e} />
      </div>
      <Composer e={e} />
    </div>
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
function Composer({ e }: { e: Employee }) {
  const may = useCanManage();
  const session = useOffice((s) => (e.sessionId ? s.sessions[e.sessionId] : undefined));
  const can = useOffice((s) => s.providers[e.provider]?.capabilities);
  const observed = session?.origin === 'observed' && e.status !== 'offline';
  const working = useOffice((s) => list(s.tasks).some((t) => t.employeeId === e.id && (t.status === 'running' || t.status === 'review')));
  const [text, setText] = useState(''), [mode, setMode] = useState<Mode | null>(null), [cut, setCut] = useState(false), [busy, setBusy] = useState(false);
  const v = useVoice();
  const speak = usePrefs((s) => s.speak);
  const input = useRef<HTMLTextAreaElement>(null);
  const active = isBusy(e.status);
  // Until you choose, a question is asked on the side and everything else is an instruction.
  const now: Mode = observed ? 'question' : (mode ?? (isQuestion(text) ? 'question' : 'instruction'));

  useEffect(() => {
    if (matchMedia('(pointer: fine)').matches) input.current?.focus({ preventScroll: true });
  }, [e.id]);

  if (!may) return <div className="border-t border-rule p-3"><Note icon="eye">Your account can read along. Ask the owner if you want to give instructions.</Note></div>;

  const send = async (said: string, as: Mode | 'report') => {
    if (busy) return;
    setBusy(true);
    try {
      await tell(e.id, said, { mode: as, interrupt: cut && as !== 'question' && as !== 'report' });
      if (as !== 'report') setText('');
      setCut(false);
      setMode(null);
    } catch (x) {
      problem(x);
    }
    setBusy(false);
    input.current?.focus({ preventScroll: true });
  };
  const submit = (x: FormEvent) => {
    x.preventDefault();
    if (text.trim()) void send(text.trim(), now);
  };
  const keys = (k: KeyboardEvent<HTMLTextAreaElement>) => {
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
  const hint = now === 'question' ? (active && can?.asides ? `${e.name} answers on the side. The work goes on.` : '') : active ? (cut ? 'The current work stops first.' : `${e.name} gets this with the next step.`) : working && now === 'instruction' ? 'This belongs to the open task.' : '';

  return (
    <form onSubmit={submit} className="grid gap-2 border-t border-rule bg-well p-3">
      {observed && <Note icon="eye">You are watching a session that runs somewhere else. You can ask about it. To give instructions, take it over.</Note>}
      <div className="flex flex-wrap items-center gap-1.5 text-[14px]">
        {!observed && (['instruction', 'question', 'feedback'] as const).map((m) => (
          <button key={m} type="button" aria-pressed={now === m} onClick={() => setMode(m)} className={cx('min-h-7 rounded-full border px-2.5 font-head', now === m ? 'border-pen bg-pen text-on-pen' : 'border-rule bg-sheet text-ink2 hover:text-ink')}>{{ instruction: 'Instruction', question: 'Question', feedback: 'Feedback' }[m]}</button>
        ))}
        <button type="button" disabled={busy} onClick={() => void send('Give me a short status report.', 'report')} className="min-h-7 rounded-full border border-rule bg-sheet px-2.5 font-head text-ink2 hover:text-ink disabled:opacity-50">Ask for a report</button>
        {active && can?.interrupt && now !== 'question' && (
          <label className="ml-auto flex items-center gap-1.5 text-ink2"><input type="checkbox" className="accent-pen" checked={cut} onChange={(x) => setCut(x.target.checked)} />Interrupt first</label>
        )}
      </div>
      <div className="flex items-end gap-2">
        <textarea ref={input} rows={Math.min(8, Math.max(2, text.split('\n').length))} className="field resize-none" value={v.listening && v.heard ? v.heard : text} readOnly={v.listening} aria-label={`Message to ${e.name}`} placeholder={v.listening ? 'Listening…' : now === 'question' ? `Ask ${e.name} something` : now === 'feedback' ? `Tell ${e.name} what was good or should change` : `Tell ${e.name} what to do`} maxLength={20_000} onChange={(x) => setText(x.target.value)} onKeyDown={keys} />
        <div className="grid gap-1.5">
          <HoldToTalk name={e.name} />
          <Button look="primary" type="submit" icon="send" aria-label="Send" title="Send (Enter)" disabled={busy || !text.trim()} className="size-9.5 px-0!" />
        </div>
      </div>
      <p className="flex min-h-5 items-center justify-between gap-3 text-[13.5px] text-ink2">
        <span>{busy ? 'Sending…' : v.working ? 'Turning your words into text…' : hint}</span>
        {v.speaking === e.id ? <button type="button" className="shrink-0 underline" onClick={hush}>Stop speaking</button> : !speak && <span className="shrink-0">Answers are not read aloud</span>}
      </p>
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
