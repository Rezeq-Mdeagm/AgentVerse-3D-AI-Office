import { useState } from 'react';
import type { Approval } from '@agentverse/shared';
import { api } from '../../net/api.ts';
import { useCanManage } from '../../state/office.ts';
import { attempt } from '../../state/ui.ts';
import { Code, Diff } from '../code.tsx';
import { Icon } from '../icons.tsx';
import { Ago, Button, Markdown, cx } from '../kit.tsx';
import { PersonLink, useEmployee } from '../parts.tsx';

const WHAT: Record<Approval['kind'], string> = { tool: 'asks for permission', question: 'has a question', plan: 'wants to start with this plan', handoff: 'wants to hand over work' };

const SETTLED: Record<Approval['status'], string> = { approved: 'Approved', denied: 'Denied', answered: 'Answered', expired: 'Skipped', pending: '' };

/** A settled request needs no attention any more, so one quiet line is left of it. */
function Closed({ a }: { a: Approval }) {
  return (
    <p className="flex min-w-0 items-center gap-1.5 text-[14.5px] text-ink3" title={a.title}>
      <Icon name={a.status === 'approved' || a.status === 'answered' ? 'check' : 'close'} size={16} className="shrink-0" />
      <span className="truncate">{SETTLED[a.status]}: {a.title}{a.note ? ` (${a.note})` : ''}</span>
    </p>
  );
}

/** One open request. The agent waits until somebody answers here. */
export function ApprovalCard({ a, named = false }: { a: Approval; named?: boolean }) {
  const may = useCanManage();
  const to = useEmployee(a.detail.toEmployeeId);
  const [deny, setDeny] = useState(false), [note, setNote] = useState('');
  const open = a.status === 'pending';
  const send = (b: Parameters<typeof api.decide>[1], done: string) => attempt(() => api.decide(a.id, b), done);
  const d = a.detail;
  if (!open) return <Closed a={a} />;
  return (
    <article className={cx('grid grid-cols-1 gap-3 rounded-lg border p-3.5', 'border-[#e2b51f] bg-hilite-soft')}>
      <header className="grid gap-0.5">
        <p className="flex flex-wrap items-baseline justify-between gap-x-3 text-[14px] text-ink2">
          <span className={named ? '' : 'inline-block first-letter:uppercase'}>{named && <><PersonLink id={a.employeeId} />{' '}</>}{WHAT[a.kind]}{to && <> to <PersonLink id={to.id} /></>}</span>
          <Ago at={a.createdAt} />
        </p>
        <h4 className="break-words text-[17px]">{a.title}</h4>
        {d.reason && <p className="text-[14.5px] text-ink2">{d.reason}</p>}
      </header>

      {d.command && <div className="max-h-48 overflow-auto rounded-md bg-carbon p-3"><Code text={d.command} path="command.sh" /></div>}
      {d.path && !d.command && <p className="break-all font-mono text-[13px]">{d.path}</p>}
      {d.diff && <div className="max-h-72 overflow-auto rounded-md bg-carbon py-2"><Diff diff={d.diff} max={200} /></div>}
      {d.plan && <div className="max-h-80 overflow-auto rounded-md border border-rule bg-sheet p-3"><Markdown text={d.plan} /></div>}
      {!d.command && !d.diff && !d.plan && !d.path && !d.questions && d.input && Object.keys(d.input).length > 0 && <div className="max-h-56 overflow-auto rounded-md bg-carbon p-3"><Code text={JSON.stringify(d.input, null, 2)} path="input.json" /></div>}

      {!may ? (
        <p className="text-[14.5px] text-ink2">Your account can look, but not answer.</p>
      ) : a.kind === 'question' ? (
        <Answer a={a} send={send} />
      ) : deny ? (
        <form className="grid gap-2" onSubmit={(e) => {
          e.preventDefault();
          void send({ decision: 'deny', ...(note.trim() ? { note: note.trim() } : {}) }, 'Denied');
        }}>
          <label className="grid gap-1 text-[14px]">What should happen instead? You can leave this empty.
            <textarea className="field min-h-18" autoFocus maxLength={4000} value={note} onChange={(e) => setNote(e.target.value)} />
          </label>
          <div className="flex gap-2">
            <Button small look="danger" type="submit">Deny</Button>
            <Button small look="quiet" onClick={() => setDeny(false)}>Back</Button>
          </div>
        </form>
      ) : (
        <div className="flex flex-wrap gap-2">
          <Button small look="yes" icon="check" onClick={() => send({ decision: 'approve' }, 'Approved')}>{a.kind === 'plan' ? 'Approve the plan' : 'Approve'}</Button>
          {a.canAlwaysAllow && <Button small onClick={() => send({ decision: 'approve', always: true }, 'Approved for the rest of this session')}>Approve, and stop asking for this</Button>}
          <Button small look="danger" onClick={() => setDeny(true)}>Deny</Button>
        </div>
      )}
    </article>
  );
}

function Answer({ a, send }: { a: Approval; send: (b: Parameters<typeof api.decide>[1], done: string) => Promise<unknown> }) {
  const qs = a.detail.questions?.length ? a.detail.questions : [{ question: a.title, options: [] }];
  const [picked, setPicked] = useState<Record<string, string[]>>({}), [own, setOwn] = useState<Record<string, string>>({});
  const answerOf = (q: string) => [...(picked[q] ?? []), ...(own[q]?.trim() ? [own[q].trim()] : [])].join(', ');
  const ready = qs.every((q) => answerOf(q.question));
  return (
    <form className="grid gap-4" onSubmit={(e) => {
      e.preventDefault();
      void send({ decision: 'answer', answers: Object.fromEntries(qs.map((q) => [q.question, answerOf(q.question)])) }, 'Your answer was sent');
    }}>
      {qs.map((q, i) => (
        <fieldset key={q.question} className="grid gap-1.5">
          {(qs.length > 1 || q.question !== a.title) && <legend className="mb-1 font-head font-medium">{q.question}</legend>}
          {q.options.map((o) => {
            const on = (picked[q.question] ?? []).includes(o.label);
            return (
              <label key={o.label} className={cx('flex cursor-pointer items-start gap-2.5 rounded-md border bg-sheet px-3 py-2', on ? 'border-pen' : 'border-rule')}>
                <input type={q.multiSelect ? 'checkbox' : 'radio'} name={`${a.id}-${i}`} className="mt-1 accent-pen" checked={on} onChange={() => {
                  setPicked((p) => ({ ...p, [q.question]: q.multiSelect ? (on ? (p[q.question] ?? []).filter((x) => x !== o.label) : [...(p[q.question] ?? []), o.label]) : [o.label] }));
                  if (!q.multiSelect) setOwn((s) => ({ ...s, [q.question]: '' }));
                }} />
                <span><b className="font-medium">{o.label}</b>{o.description && <span className="block text-[14px] text-ink2">{o.description}</span>}</span>
              </label>
            );
          })}
          <input className="field" aria-label={q.options.length ? 'Or write your own answer' : 'Your answer'} placeholder={q.options.length ? 'Or write your own answer' : 'Write your answer'} maxLength={4000} value={own[q.question] ?? ''} onChange={(e) => {
            const v = e.target.value;
            setOwn((s) => ({ ...s, [q.question]: v }));
            if (v && !q.multiSelect) setPicked((p) => ({ ...p, [q.question]: [] }));
          }} />
        </fieldset>
      ))}
      <div className="flex flex-wrap gap-2">
        <Button small look="primary" type="submit" disabled={!ready}>Send answer</Button>
        <Button small look="quiet" onClick={() => send({ decision: 'deny' }, 'Left unanswered')}>Do not answer</Button>
      </div>
    </form>
  );
}
