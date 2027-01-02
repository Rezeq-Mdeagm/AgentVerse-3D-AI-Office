import { promises as fs } from 'node:fs';
import { formatBytes, oneLine } from '@agentverse/shared';
import type { AgentInput, GivenFile } from './types.ts';

const SHOWN = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);
const MAX_BYTES = 4_500_000;

export interface Picture {
  name: string;
  mime: string;
  /** Base64. */
  data: string;
}
/** One message from the CEO, ready for a model. */
export interface Said {
  text: string;
  pictures: Picture[];
}

export const isPicture = (f: Pick<GivenFile, 'mime' | 'size'>): boolean => SHOWN.has(f.mime) && f.size <= MAX_BYTES;

/** Pictures are shown to the model right away. It reads every other file from where it is stored. */
export async function pictures(files: GivenFile[]): Promise<Picture[]> {
  const out: Picture[] = [];
  for (const f of files) if (isPicture(f)) out.push({ name: f.name, mime: f.mime, data: (await fs.readFile(f.path)).toString('base64') });
  return out;
}
export const said = async (i: Pick<AgentInput, 'text' | 'files'>): Promise<Said> => ({ text: i.text, pictures: await pictures(i.files) });

/** Where the files are that came with a message. */
export const filesNote = (files: GivenFile[]): string =>
  files.length ? `[Attached ${files.length === 1 ? 'file' : 'files'}:\n${files.map((f) => `- ${f.name} (${f.mime}, ${formatBytes(f.size)})${isPicture(f) ? ', which you can see' : ''}: ${f.path}`).join('\n')}]` : '';
/** A title made from a message leaves out what the office wrote around it. A session that began in a meeting is named after what the meeting was about. */
export function titleFrom(text: string): string {
  const t = text.replace(/^(\s*\[(?:Office note|The CEO)\b[^\]]*\])+/, '').replace(/\s*\[Attached files?:[\s\S]*$/, '');
  const topic = /^\s*(?:You are in a meeting with|The CEO asks several colleagues the same question)\b[\s\S]*?\s(?:Topic|Question): (.+?)(?=\n|$|\s+(?:You speak first|Said so far|Answer it yourself)\b)/.exec(t)?.[1];
  return oneLine(topic ? `Meeting: ${topic}` : t || 'Attached files', 120);
}
