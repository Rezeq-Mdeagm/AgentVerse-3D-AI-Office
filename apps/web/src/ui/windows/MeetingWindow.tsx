import { useEffect, useRef } from 'react';
import type { Employee, Meeting } from '@agentverse/shared';
import { tell } from '../../audio/voice.ts';
import { live } from '../../net/live.ts';
import { api } from '../../net/api.ts';
import { useCanManage, useLive, useOffice } from '../../state/office.ts';
import { attempt, closeWindow, openEmployee, toast, type Win } from '../../state/ui.ts';
import { Ago, Button, Markdown, copyText } from '../kit.tsx';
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
        <p className="truncate text-[14px] text-ink2">{council ? 'Council, ' : ''}{MEETING_STATE[m.status].toLowerCase().replace(/^./, (c) => c.toUpperCase())}{room ? ` in ${room.name}` : ''}, started <Ago at={m.createdAt} /></p>
      </div>
    }>
      <div ref={box} className="grid min-h-0 flex-1 content-start gap-4 overflow-y-auto p-4">
        {m.error && <Note tone={m.status === 'failed' ? 'trouble' : 'plain'}>{m.error}</Note>}
        {council && <Answers m={m} may={may} />}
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

/** What everybody in a council said, side by side. */
function Answers({ m, may }: { m: Meeting; may: boolean }) {
  return (
    <div className="grid grid-cols-[repeat(auto-fit,minmax(min(16rem,100%),1fr))] items-start gap-3">
      {m.participantIds.map((id) => <Answer key={id} m={m} id={id} may={may} />)}
    </div>
  );
}

function Answer({ m, id, may }: { m: Meeting; id: string; may: boolean }) {
  const e = useOffice((s) => s.employees[id]), tool = useOffice((s) => (e ? s.providers[e.provider]?.label : undefined));
  const typing = useLive((s) => s.streams[id]?.text?.text);
  const said = m.turns.find((t) => t.employeeId === id)?.text;
  const on = m.status === 'active' || m.status === 'gathering';
  if (!e) return null;
  return (
    <article aria-label={`Answer of ${e.name}`} className="grid min-w-0 content-start gap-2 rounded-lg border border-rule bg-sheet p-3">
      <header className="flex items-center gap-2.5">
        <Portrait tool={e.provider} look={e.appearance} size={34} />
        <span className="min-w-0 flex-1"><p className="truncate text-[15px]"><PersonLink id={id} /></p><p className="truncate text-[13px] text-ink2">{tool}</p></span>
      </header>
      <div className="min-w-0 break-words" aria-live="polite">
        {said ? <Markdown text={said} /> : on ? (typing ? <Markdown text={typing} /> : <p className="is-busy text-ink2">{m.status === 'gathering' ? 'On the way…' : 'Thinking about it…'}</p>) : <p className="text-ink2">No answer.</p>}
      </div>
      {said && !on && <footer className="flex flex-wrap gap-1.5 border-t border-rule pt-2">
        {may && <Button small look="primary" icon="play" onClick={() => goAhead(e, m)}>Let {e.name} do it</Button>}
        <Button small icon="file" onClick={() => void copyText(said).then((done) => done && toast({ tone: 'done', title: 'Copied' }, 2500))}>Copy</Button>
      </footer>}
    </article>
  );
}

/** Their session already knows the question and their answer, so a short go-ahead is enough. */
function goAhead(e: Employee, m: Meeting): void {
  void attempt(() => tell(e.id, `Go ahead with your answer to "${m.topic}". Do the work now.`, { mode: 'instruction' })).then(() => openEmployee(e.id));
}
