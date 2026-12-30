import { useEffect, useRef } from 'react';
import type { Meeting } from '@agentverse/shared';
import { live } from '../../net/live.ts';
import { api } from '../../net/api.ts';
import { useCanManage, useLive, useOffice } from '../../state/office.ts';
import { attempt, closeWindow, type Win } from '../../state/ui.ts';
import { Ago, Button, Markdown } from '../kit.tsx';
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
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!m) closeWindow(w.id);
    else live.watch(w.id, m.participantIds);
    return () => live.watch(w.id, []);
  }, [m?.id, w.id]);
  useEffect(() => {
    const b = box.current;
    if (b && b.scrollHeight - b.scrollTop - b.clientHeight < 260) b.scrollTop = b.scrollHeight;
  }, [m?.turns.length, typing]);
  if (!m) return null;
  const on = m.status === 'active' || m.status === 'gathering';
  const speaker = m.speakingId ? people[m.speakingId] : undefined;
  return (
    <Frame w={w} narrow={narrow} title={`Meeting: ${m.topic}`} barClass="border-b border-rule bg-well py-2" bar={
      <div className="pl-3">
        <h2 className="truncate text-[17px]">{m.topic}</h2>
        <p className="truncate text-[14px] text-ink2">{MEETING_STATE[m.status]}{room ? ` in ${room.name}` : ''}, started <Ago at={m.createdAt} /></p>
      </div>
    }>
      <div ref={box} className="grid min-h-0 flex-1 content-start gap-4 overflow-y-auto p-4">
        {m.error && <Note tone={m.status === 'failed' ? 'trouble' : 'plain'}>{m.error}</Note>}
        {m.turns.map((t, i) => {
          const e = t.employeeId ? people[t.employeeId] : undefined;
          return (
            <div key={i} className="flex gap-3">
              {e ? <Portrait tool={e.provider} look={e.appearance} size={36} /> : <span className="size-9 shrink-0 rounded-md bg-well" />}
              <div className="min-w-0 flex-1"><p className="text-[14px]">{t.employeeId ? <PersonLink id={t.employeeId} /> : <b className="font-head font-medium">You</b>}</p><Markdown text={t.text} /></div>
            </div>
          );
        })}
        {on && speaker && (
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
