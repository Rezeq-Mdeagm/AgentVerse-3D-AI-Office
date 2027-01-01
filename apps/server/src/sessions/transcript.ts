import type { AgentEvent } from '@agentverse/shared';
import type { Db } from '../db/db.ts';
import { eventFromRow } from '../events/live.ts';

export interface Heading {
  title: string;
  /** Who was spoken to. */
  name: string;
  tool: string;
  model: string | null;
}

/** A conversation as a file you can keep or pass on: what was said, and what was done in between. */
export function transcriptOf(events: AgentEvent[], head: Heading): string {
  const out = [`# ${oneRow(head.title)}`, '', `${head.name}, on ${head.tool}${head.model ? ` (${head.model})` : ''}`];
  // Steps are collected into one list between the things that were said.
  let list = false;
  const step = (text: string) => {
    if (!list) out.push('');
    list = true;
    out.push(`- ${text}`);
  };
  const block = (...rows: string[]) => {
    list = false;
    out.push('', ...rows);
  };
  for (const e of events) {
    if (e.type === 'message.sent') block(`## ${e.from.name}, ${when(e.at)}`, '', e.text, ...(e.attachments?.length ? ['', `Attached: ${e.attachments.map((a) => a.name).join(', ')}`] : []));
    else if (e.type === 'message.reply') block(`## ${e.subagent ? `${e.subagent}, working for ${head.name}` : head.name}, ${when(e.at)}`, '', e.text);
    else if (e.type === 'tool.started') step(oneRow(e.summary));
    else if (e.type === 'tool.ended' && !e.ok) step(`${e.name} failed`);
    else if (e.type === 'file.changed') step(`${e.op === 'create' ? 'Created' : e.op === 'delete' ? 'Deleted' : 'Edited'} \`${e.path}\` (+${e.added} −${e.removed})`);
    else if (e.type === 'approval.decided') step(`${oneRow(e.title)}: ${e.decision}`);
    else if (e.type === 'turn.ended' && e.outcome !== 'success') block(`> ${e.outcome === 'interrupted' ? 'Interrupted.' : e.outcome === 'limit' ? 'Stopped at a limit.' : `Stopped with an error: ${oneRow(e.error ?? 'unknown')}`}`);
    else if (e.type === 'notice' && e.level === 'error') block(`> ${oneRow(e.text)}`);
  }
  return `${out.join('\n')}\n`;
}

const oneRow = (s: string): string => s.replace(/\s+/g, ' ').trim();
const when = (at: string): string => `${new Date(at).toISOString().slice(0, 16).replace('T', ' ')} UTC`;

/** Everything that was said and done in these sessions, in order. The newest count if it is more than this. */
export async function eventsIn(db: Db, sessionIds: string[]): Promise<AgentEvent[]> {
  const rows = await db.query(`SELECT * FROM events WHERE session_id = ANY($1::uuid[]) AND type IN ('message.sent','message.reply','tool.started','tool.ended','file.changed','approval.decided','turn.ended','notice') ORDER BY seq DESC LIMIT 20000`, [sessionIds]);
  return rows.map(eventFromRow).reverse();
}

/** What a tool is told when it goes on with a conversation that another one had. The middle of a long one is left out. */
export function handoverNote(events: AgentEvent[], head: Heading, room = 40_000): string {
  const all = transcriptOf(events, head), start = Math.round(room * 0.2);
  const story = all.length <= room ? all : `${all.slice(0, start)}\n\n[… a part in the middle is left out here …]\n\n${all.slice(-(room - start))}`;
  return `[Office note: until now this conversation was with ${head.name}, who runs on ${head.tool}. From here on it is with you. Below is what was said, and in short what was done. Files are as they were left. Go on from there as if you had been here all along: no greeting, and nothing twice.]\n\n<conversation_so_far>\n${story.trim()}\n</conversation_so_far>`;
}

/** A little of a long text, around the first place where the word stands. */
export function snippetAround(text: string, word: string, before = 60, after = 120): string {
  const flat = oneRow(text), at = Math.max(0, flat.toLowerCase().indexOf(word.toLowerCase()));
  const from = Math.max(0, at - before), to = Math.min(flat.length, at + word.length + after);
  return `${from > 0 ? '…' : ''}${flat.slice(from, to)}${to < flat.length ? '…' : ''}`;
}
