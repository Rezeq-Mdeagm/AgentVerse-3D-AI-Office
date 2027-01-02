import { useEffect, useMemo, useRef } from 'react';
import { hashString, wayName, type Employee, type Meeting } from '@agentverse/shared';
import { tell } from '../../audio/voice.ts';
import { live } from '../../net/live.ts';
import { api } from '../../net/api.ts';
import { earn } from '../../state/badges.ts';
import { useCanManage, useLive, useOffice } from '../../state/office.ts';
import { celebrate } from '../../state/scores.ts';
import { attempt, closeWindow, go, openEmployee, toast, type Win } from '../../state/ui.ts';
import { Crest } from '../crest.tsx';
import { Icon } from '../icons.tsx';
import { Ago, Button, Markdown, copyText, cx } from '../kit.tsx';
import { Note, PersonLink } from '../parts.tsx';
import { Portrait } from '../portrait.tsx';
import { Frame } from './Windows.tsx';

export const MEETING_STATE: Record<Meeting['status'], string> = { gathering: 'Everyone is on the way', active: 'Running', ended: 'Ended', failed: 'Stopped with a problem' };

/** What was really said, turn by turn. Every line is an answer from that agent's own session. */
export function MeetingWindow({ w, narrow }: { w: Win; narrow: boolean }) {
  const m = useOffice((s) => s.meetings[w.ref]);
  const people = useOffice((s) => s.employees), room = useOffice((s) => (m?.roomId ? s.rooms[m.roomId] : undefined));
  const may = useCanManage();
  const typing = useLive((s) => (m?.speakingId ? s.streams[m.speakingId]?.text?.text : undefined));
  const box = useRef<HTMLDivElement>(null), known = useRef(false);
  if (m) known.current = true;
  useEffect(() => {
    if (m) {
      live.watch(w.id, m.participantIds);
      return () => live.watch(w.id, []);
    }
    // The news about a meeting that was just called can arrive a moment after its window was opened.
    const t = setTimeout(() => closeWindow(w.id), known.current ? 0 : 5000);
    return () => clearTimeout(t);
  }, [m?.id, w.id]);
  useEffect(() => {
    const b = box.current;
    if (b && b.scrollHeight - b.scrollTop - b.clientHeight < 260) b.scrollTop = b.scrollHeight;
  }, [m?.turns.length, typing]);
  if (!m) return null;
  const on = m.status === 'active' || m.status === 'gathering';
  const speaker = m.speakingId ? people[m.speakingId] : undefined;
  const council = m.kind === 'council';
  return (
    <Frame w={w} narrow={narrow} title={`${council ? 'Council' : 'Meeting'}: ${m.topic}`} barClass="border-b border-rule bg-well py-2" bar={
      <div className="pl-3">
        <h2 className="truncate text-[17px]">{m.topic}</h2>
        <p className="truncate text-[14px] text-ink2">{council ? `Council, ${MEETING_STATE[m.status].toLowerCase()}` : MEETING_STATE[m.status]}{room ? ` in ${room.name}` : ''}, started <Ago at={m.createdAt} /></p>
      </div>
    }>
      <div ref={box} className="grid min-h-0 flex-1 content-start gap-4 overflow-y-auto p-4">
        {m.error && <Note tone={m.status === 'failed' ? 'trouble' : 'plain'}>{m.error}</Note>}
        {council && <Answers m={m} may={may} win={w.id} />}
        {!council && m.turns.map((t, i) => {
          const e = t.employeeId ? people[t.employeeId] : undefined;
          return (
            <div key={i} className="flex gap-3">
              {e ? <Portrait tool={e.provider} look={e.appearance} size={36} /> : <span className="size-9 shrink-0 rounded-md bg-well" />}
              <div className="min-w-0 flex-1"><p className="text-[14px]">{t.employeeId ? <PersonLink id={t.employeeId} /> : <b className="font-head font-medium">You</b>}</p><Markdown text={t.text} /></div>
            </div>
          );
        })}
        {!council && on && speaker && (
          <div className="flex gap-3" aria-live="polite">
            <Portrait tool={speaker.provider} look={speaker.appearance} size={36} />
            <div className="min-w-0 flex-1"><p className="text-[14px]"><PersonLink id={speaker.id} /></p>{typing ? <Markdown text={typing} /> : <p className="is-busy text-ink2">Thinking about it…</p>}</div>
          </div>
        )}
        {m.summary && <section className="grid gap-1.5 rounded-lg border border-rule bg-well p-3.5"><h3 className="text-[16px]">What was decided</h3><Markdown text={m.summary} /></section>}
      </div>
      {on && may && <footer className="shrink-0 border-t border-rule bg-well p-3"><Button small icon="stop" onClick={() => attempt(() => api.endMeeting(m.id), 'The meeting is over')}>End the meeting</Button></footer>}
    </Frame>
  );
}

/** What everybody in a council said, side by side. In a blind one you choose the best answer first, and then learn who wrote it. */
function Answers({ m, may, win }: { m: Meeting; may: boolean; win: string }) {
  const on = m.status === 'active' || m.status === 'gathering', answers = m.turns.filter((t) => t.employeeId).length;
  // In an order that gives nothing away, but the same one every time.
  const ids = useMemo(() => (m.blind ? [...m.participantIds].sort((a, b) => hashString(m.id + a) - hashString(m.id + b)) : m.participantIds), [m.id, m.blind]);
  const hidden = m.blind && !m.best && (on || answers > 1);
  return (
    <>
      {m.best ? <Winner m={m} may={may} win={win} /> : hidden && on ? <p className="text-ink2">A blind comparison. Choose the best answer when everybody is done, and then you see who wrote which one.</p> : !on && may && answers > 1 && <p><b className="font-head font-medium">Which answer is the best one?</b> {m.blind ? 'Choose, and you see who wrote which one.' : 'Your choice counts on the scoreboard.'}</p>}
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(16rem,100%),1fr))] items-start gap-3">
        {ids.map((id, i) => <Answer key={id} m={m} id={id} may={may} hidden={hidden} letter={m.blind ? String.fromCharCode(65 + i) : null} compare={!on && answers > 1} />)}
      </div>
    </>
  );
}

function Winner({ m, may, win }: { m: Meeting; may: boolean; win: string }) {
  const e = useOffice((s) => s.employees[m.best!.employeeId]);
  return (
    <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
      <Crest tool={m.best!.provider} size={22} />
      <span>{m.blind ? 'You chose without knowing, and it was ' : 'The best answer came from '}<b className="font-head font-medium">{wayName(m.best!.provider)}</b>{e && e.role !== 'lead' ? ` (${e.name})` : ''}.</span>
      <button type="button" className="text-pen underline" onClick={() => (closeWindow(win), go('desk', 'meetings'))}>Scoreboard</button>
      {may && <button type="button" className="text-pen underline" onClick={() => void attempt(() => api.bestAnswer(m.id, null))}>Take it back</button>}
    </p>
  );
}

function choose(m: Meeting, id: string): void {
  void attempt(() => api.bestAnswer(m.id, id)).then((done) => {
    if (!done) return;
    earn('judge');
    celebrate(id);
  });
}

function Answer({ m, id, may, hidden, letter, compare }: { m: Meeting; id: string; may: boolean; hidden: boolean; letter: string | null; compare: boolean }) {
  const e = useOffice((s) => s.employees[id]);
  const typing = useLive((s) => s.streams[id]?.text?.text);
  const turn = m.turns.find((t) => t.employeeId === id), said = turn?.text, tool = turn?.provider ?? e?.provider;
  const on = m.status === 'active' || m.status === 'gathering', best = m.best?.employeeId === id;
  // Whoever has left is gone, but what they said still counts.
  if (!e && !said) return null;
  return (
    <article aria-label={hidden ? `Answer ${letter}` : `Answer of ${e?.name ?? 'someone who left'}`} className={cx('grid min-w-0 content-start gap-2 rounded-lg border bg-sheet p-3', best ? 'border-pen ring-2 ring-pen' : 'border-rule', m.best && !best && 'opacity-75 transition-opacity hover:opacity-100 focus-within:opacity-100')}>
      <header className="flex items-center gap-2.5">
        {hidden ? <span aria-hidden className="grid size-[34px] shrink-0 place-items-center rounded-md bg-well font-head text-[19px] font-semibold">{letter}</span> : e ? <Portrait tool={tool} look={e.appearance} size={34} /> : tool && <Crest tool={tool} size={30} />}
        {hidden ? <span className="min-w-0 flex-1"><p className="text-[15px]">Answer {letter}</p><p className="text-[13px] text-ink2">Who could this be?</p></span> : (
          <span className="min-w-0 flex-1"><p className="truncate text-[15px]"><PersonLink id={id} /></p><p className="truncate text-[13px] text-ink2">{letter && `Answer ${letter}, `}{tool && wayName(tool)}</p></span>
        )}
        {best && <span className="flex shrink-0 items-center gap-1 rounded bg-pen-soft px-1.5 text-[13px] font-medium"><Icon name="star" size={15} />Best</span>}
      </header>
      <div className="min-w-0 break-words" aria-live="polite">
        {said ? <Markdown text={said} /> : on ? (typing ? <Markdown text={typing} /> : <p className="is-busy text-ink2">{m.status === 'gathering' ? 'On the way…' : 'Thinking about it…'}</p>) : <p className="text-ink2">No answer.</p>}
      </div>
      {said && !on && <footer className="flex flex-wrap gap-1.5 border-t border-rule pt-2">
        {may && compare && !best && <Button small look={m.best ? 'plain' : 'primary'} icon="star" onClick={() => choose(m, id)}>{m.best ? 'This one is better' : 'Best answer'}</Button>}
        {may && e && !hidden && <Button small look={best ? 'primary' : 'plain'} icon="play" onClick={() => goAhead(e, m)}>Let {e.name} do it</Button>}
        <Button small icon="file" onClick={() => void copyText(said).then((done) => done && toast({ tone: 'done', title: 'Copied' }, 2500))}>Copy</Button>
      </footer>}
    </article>
  );
}

/** Their session already knows the question and their answer, so a short go-ahead is enough. */
function goAhead(e: Employee, m: Meeting): void {
  void attempt(() => tell(e.id, `Go ahead with your answer to "${m.topic}". Do the work now.`, { mode: 'instruction' })).then(() => openEmployee(e.id));
}
