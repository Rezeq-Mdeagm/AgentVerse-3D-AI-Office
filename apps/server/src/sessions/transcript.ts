import type { AgentEvent } from '@agentverse/shared';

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

/** A little of a long text, around the first place where the word stands. */
export function snippetAround(text: string, word: string, before = 60, after = 120): string {
  const flat = oneRow(text), at = Math.max(0, flat.toLowerCase().indexOf(word.toLowerCase()));
  const from = Math.max(0, at - before), to = Math.min(flat.length, at + word.length + after);
  return `${from > 0 ? '…' : ''}${flat.slice(from, to)}${to < flat.length ? '…' : ''}`;
}
