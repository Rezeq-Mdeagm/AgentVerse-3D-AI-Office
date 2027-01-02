import type { Employee, Meeting, MeetingTurn, Score } from '@agentverse/shared';
import type { Store } from '../db/store.ts';
import type { Live } from '../events/live.ts';
import type { Log } from '../lib/log.ts';
import { sleep } from '../lib/async.ts';
import { badRequest, conflict, errorMessage, notFound } from '../lib/errors.ts';
import type { SessionManager } from '../sessions/manager.ts';
import type { People } from './people.ts';

const GATHER_LIMIT_MS = 30 * 60_000;

/**
 * Real meetings: each participant's own session gets the topic and what was said
 * so far, and its answer is what the others hear. Nobody sits in the meeting room
 * unless one of these is running.
 */
export class Meetings {
  private readonly running = new Map<string, AbortController>();
  private readonly store: Store;
  private readonly bus: Live;
  private readonly sessions: SessionManager;
  private readonly people: People;
  private readonly onEnd: (employeeId: string) => void;
  private readonly log: Log;
  constructor(store: Store, bus: Live, sessions: SessionManager, people: People, onEnd: (employeeId: string) => void, log: Log) {
    this.store = store;
    this.bus = bus;
    this.sessions = sessions;
    this.people = people;
    this.onEnd = onEnd;
    this.log = log;
  }

  async start(m: { topic: string; participantIds: string[]; projectId: string | null; rounds: number; kind?: Meeting['kind']; blind?: boolean }): Promise<Meeting> {
    const ids = [...new Set(m.participantIds)];
    if (ids.length < 2) throw badRequest('A meeting needs at least two people.');
    const people = await Promise.all(ids.map((id) => this.people.employee(id)));
    for (const p of people) {
      if (this.sessions.isObserved(p.id)) throw conflict(`${p.name}'s session is only being watched, so they cannot join.`, 'Take the session over first.');
      if (this.sessions.meetingOf(p.id)) throw conflict(`${p.name} is already in a meeting.`);
    }
    const rooms = await this.store.rooms.where(`WHERE kind = 'meeting' ORDER BY created_at`);
    const busy = new Set((await this.store.meetings.where(`WHERE status IN ('gathering','active')`)).map((x) => x.roomId));
    const room = rooms.find((r) => !busy.has(r.id)) ?? null;
    const meeting = await this.store.meetings.insert({ kind: m.kind ?? 'talk', topic: m.topic, participantIds: ids, projectId: m.projectId, roomId: room?.id ?? null, status: 'gathering', blind: m.kind === 'council' && !!m.blind });
    this.bus.upsert('meetings', meeting);
    const abort = new AbortController();
    this.running.set(meeting.id, abort);
    void this.run(meeting, people, m.rounds, abort.signal).catch((e) => this.log.error({ err: errorMessage(e) }, 'meeting failed'));
    return meeting;
  }

  async end(id: string): Promise<void> {
    const c = this.running.get(id);
    if (!c) {
      if (!(await this.store.meetings.get(id))) throw notFound('That meeting');
      throw conflict('This meeting is already over.');
    }
    c.abort();
  }

  /** Remembers which answer of a council was the best one, or takes that back. */
  async choose(id: string, employeeId: string | null): Promise<Meeting> {
    const m = await this.store.meetings.get(id);
    if (!m) throw notFound('That meeting');
    if (m.kind !== 'council') throw badRequest('Only the answers of a council can be compared.');
    if (this.running.has(id)) throw conflict('Not everybody has answered yet.');
    // Councils from before this was written down know only who spoke, so the AI that person has today counts.
    const by = async (t: MeetingTurn) => t.provider ?? (t.employeeId ? (await this.store.employees.get(t.employeeId))?.provider : undefined);
    const said = (await Promise.all(m.turns.map(async (t) => ({ id: t.employeeId, provider: await by(t) })))).flatMap((x) => (x.provider ? [{ id: x.id, provider: x.provider }] : []));
    const winner = said.find((x) => x.id === employeeId);
    if (employeeId && !winner) throw badRequest('They did not answer in this council.');
    await this.save(id, { best: winner ? { employeeId: employeeId!, provider: winner.provider, among: [...new Set(said.map((x) => x.provider))] } : null });
    return (await this.store.meetings.get(id))!;
  }

  /** How every AI has done so far. Two people with the same AI count once per council. */
  async scores(): Promise<Score[]> {
    const all = new Map<string, Score>();
    const of = (provider: string) => all.get(provider) ?? all.set(provider, { provider, wins: 0, councils: 0 }).get(provider)!;
    for (const m of await this.store.meetings.where('WHERE best IS NOT NULL')) {
      for (const p of m.best!.among) of(p).councils++;
      of(m.best!.provider).wins++;
    }
    return [...all.values()].sort((a, b) => b.wins - a.wins || a.councils - b.councils || a.provider.localeCompare(b.provider));
  }

  private async save(id: string, patch: Partial<Meeting>): Promise<void> {
    const m = await this.store.meetings.update(id, patch);
    if (m) this.bus.upsert('meetings', m);
  }

  private async run(m: Meeting, people: Employee[], rounds: number, signal: AbortSignal): Promise<void> {
    const turns: MeetingTurn[] = [];
    const joined = new Set<string>();
    let summary: string | null = null;
    let error: string | null = null;
    try {
      // Everyone finishes what they are doing first. Whoever is free walks over and waits.
      const start = Date.now();
      while (joined.size < people.length) {
        for (const p of people) {
          if (joined.has(p.id) || this.sessions.isBusy(p.id)) continue;
          if (!this.sessions.isLive(p.id)) await this.sessions.reconnect(p.id);
          this.sessions.setMeeting(p.id, m.id);
          joined.add(p.id);
        }
        if (joined.size < people.length) {
          if (Date.now() - start > GATHER_LIMIT_MS) throw new Error(`Waited 30 minutes, but ${people.filter((p) => !joined.has(p.id)).map((p) => p.name).join(' and ')} stayed busy.`);
          await sleep(500, signal);
        }
      }
      await this.save(m.id, { status: 'active' });
      for (const p of people) void this.bus.record({ type: 'meeting.started', meetingId: m.id, topic: m.topic, participantIds: m.participantIds }, { employeeId: p.id, sessionId: p.sessionId });

      // In a council several finish at once, so what was said is written down one after the other.
      let written: Promise<void> = Promise.resolve();
      const ask = async (p: Employee, prompt: string): Promise<string> => {
        signal.throwIfAborted();
        const { result } = await this.sessions.deliver(p.id, { text: prompt, mode: 'meeting', from: { kind: 'system', name: m.kind === 'council' ? 'Council' : 'Meeting' } });
        const stop = () => void this.sessions.interrupt(p.id).catch(() => undefined);
        signal.addEventListener('abort', stop, { once: true });
        // It may have been ended while the message was on its way.
        if (signal.aborted) stop();
        const r = await result;
        signal.removeEventListener('abort', stop);
        signal.throwIfAborted();
        if (r.outcome !== 'success') throw new Error(`${p.name} could not take part: ${r.error ?? r.outcome}`);
        return r.text;
      };
      const wrote = (p: Employee, text: string): Promise<void> => {
        turns.push({ employeeId: p.id, provider: p.provider, text, at: new Date().toISOString() });
        void this.bus.record({ type: 'meeting.spoke', meetingId: m.id, text }, { employeeId: p.id, sessionId: p.sessionId });
        const now = [...turns];
        return (written = written.then(() => this.save(m.id, { turns: now })));
      };
      const speak = async (p: Employee, prompt: string): Promise<string> => {
        await this.save(m.id, { speakingId: p.id });
        const text = await ask(p, prompt);
        await wrote(p, text);
        return text;
      };
      const heard = () => (turns.length ? `Said so far:\n${turns.map((t) => `${people.find((p) => p.id === t.employeeId)?.name}: ${t.text}`).join('\n\n')}` : 'You speak first.');
      const roster = people.map((p) => `${p.name} (${p.title})`).join(', ');
      if (m.kind === 'council') {
        // Everyone at once, and nobody hears the others. One who fails does not stop the rest.
        const prompt = `The CEO asks several colleagues the same question, to compare what each of you says. You do not see the answers of the others.\nQuestion: ${m.topic}\n\nAnswer it yourself, as well and as clearly as you can. Look at files if you need to, but do not change anything.`;
        const answers = await Promise.allSettled(people.map(async (p) => wrote(p, await ask(p, prompt))));
        signal.throwIfAborted();
        const failed = answers.flatMap((a) => (a.status === 'rejected' ? [errorMessage(a.reason)] : []));
        if (failed.length === people.length) throw new Error(failed.join(' '));
        if (failed.length) error = failed.join(' ');
      } else {
        for (let r = 0; r < rounds; r++) {
          for (const p of people) {
            await speak(p, `You are in a meeting with ${roster}.\nTopic: ${m.topic}\n\n${heard()}\n\nIt is your turn. Speak to your colleagues in at most five sentences: what you know from your own work, what you think, and what you need from them. Do not start new work during the meeting.`);
          }
        }
        const chair = people[0]!;
        summary = await speak(chair, `The meeting about "${m.topic}" is ending.\n\n${heard()}\n\nSum it up for the CEO: the decisions, who does what next, and open questions. Only include what was said.`);
        turns.pop();
      }
    } catch (e) {
      error = signal.aborted ? 'You ended the meeting early.' : errorMessage(e);
    } finally {
      this.running.delete(m.id);
      // A council where some could answer and others not has still done its job.
      const ok = error === null || (m.kind === 'council' && turns.length > 0);
      await this.save(m.id, { status: ok || signal.aborted ? 'ended' : 'failed', speakingId: null, turns, summary, error, endedAt: new Date().toISOString() });
      for (const p of people) {
        if (!joined.has(p.id)) continue;
        this.sessions.setMeeting(p.id, null);
        this.onEnd(p.id);
      }
      await this.bus.record({ type: 'meeting.ended', meetingId: m.id, topic: m.topic, summary: summary ?? error }, { employeeId: people[0]!.id });
    }
  }

  async recover(): Promise<void> {
    await this.store.db.query(`UPDATE meetings SET status = 'failed', speaking_id = NULL, error = 'The server restarted during the meeting.', ended_at = now() WHERE status IN ('gathering','active')`);
  }
  shutdown(): void {
    for (const c of this.running.values()) c.abort();
  }
}
