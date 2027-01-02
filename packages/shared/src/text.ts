/** Shortens text for labels and database fields without splitting a surrogate pair. */
export function clip(s: string, max: number): string {
  if (s.length <= max) return s;
  let end = max - 1;
  const c = s.charCodeAt(end - 1);
  if (c >= 0xd800 && c <= 0xdbff) end--;
  return s.slice(0, end) + '…';
}

export const oneLine = (s: string, max = 160): string => clip(s.replace(/\s+/g, ' ').trim(), max);

export function baseName(p: string): string {
  const parts = p.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] ?? p;
}

const EXT_LANG: Record<string, string> = {
  ts: 'typescript', tsx: 'typescript', mts: 'typescript', js: 'javascript', jsx: 'javascript', mjs: 'javascript', cjs: 'javascript',
  py: 'python', rb: 'ruby', go: 'go', rs: 'rust', java: 'java', kt: 'kotlin', cs: 'csharp', cpp: 'cpp', cc: 'cpp', c: 'c', h: 'c', hpp: 'cpp',
  php: 'php', swift: 'swift', sh: 'bash', bash: 'bash', ps1: 'powershell', sql: 'sql', html: 'xml', xml: 'xml', svg: 'xml', vue: 'xml',
  css: 'css', scss: 'scss', json: 'json', yml: 'yaml', yaml: 'yaml', toml: 'ini', ini: 'ini', md: 'markdown', dockerfile: 'dockerfile',
};
export function languageOf(path: string): string {
  const name = baseName(path).toLowerCase();
  if (name === 'dockerfile') return 'dockerfile';
  return EXT_LANG[name.split('.').pop() ?? ''] ?? 'plaintext';
}

export function formatDuration(ms: number): string {
  if (ms < 1000) return `${Math.max(0, Math.round(ms))} ms`;
  const s = Math.floor(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ${s % 60}s`;
  const h = Math.floor(m / 60);
  if (h < 48) return `${h}h ${m % 60}m`;
  return `${Math.floor(h / 24)}d ${h % 24}h`;
}

export const formatBytes = (n: number): string => (n < 1024 ? `${n} bytes` : n < 1_048_576 ? `${Math.round(n / 1024)} KB` : `${(n / 1_048_576).toFixed(1)} MB`);

export function formatTokens(n: number): string {
  if (n < 1000) return String(n);
  if (n < 1_000_000) return `${(n / 1000).toFixed(n < 10_000 ? 1 : 0)}k`;
  return `${(n / 1_000_000).toFixed(2)}M`;
}

export function formatUsd(n: number): string {
  if (n === 0) return '$0.00';
  if (n < 0.01) return '<$0.01';
  return `$${n.toFixed(2)}`;
}

/** A folder name made from any name, in any alphabet. */
export function slugify(s: string): string {
  const plain = s.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').normalize('NFC').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, '-');
  const slug = [...plain.replace(/^-+/, '')].slice(0, 48).join('').replace(/-+$/, '') || 'untitled';
  // Windows keeps these names for devices.
  return /^(con|prn|aux|nul|com\d|lpt\d)$/.test(slug) ? `${slug}-folder` : slug;
}

/** Tells a question from an instruction, in the way people speak at work. */
export function isQuestion(s: string): boolean {
  const t = s.trim().replace(/^[\p{L}'’-]+[,:]\s*/u, '');
  return /[?؟？]\s*$/.test(t) || /^(what|what's|how|how's|when|why|where|who|which|is|are|was|were|do|does|did|have you|has|any news|any progress|status)\b/i.test(t);
}

/** Turns written text into something that sounds right when read aloud. */
export function forSpeech(s: string, max = 900): string {
  const t = s
    .replace(/```[\s\S]*?(```|$)/g, ' I put the code on my screen. ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/https?:\/\/\S+/g, ' a link ')
    .replace(/^\s*[#>|-]+\s*/gm, '')
    .replace(/^\s*\d+\.\s+/gm, '')
    .replace(/[*_~|]+/g, '')
    .replace(/\n+/g, '. ')
    .replace(/([.!?:;,])\s*\./g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max), end = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('! '), cut.lastIndexOf('? '));
  return `${end > max * 0.4 ? cut.slice(0, end + 1) : cut} The rest is on my screen.`;
}

/** What somebody wrote in Markdown, in plain words on one line: for feeds, lists and speech bubbles. */
export const inWords = (s: string): string =>
  s
    .replace(/```[\s\S]*?(```|$)/g, ' (code) ')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^\s*(?:#{1,6}|[>*+-])\s+/gm, '')
    .replace(/\*\*|__|~~|`/g, '')
    .replace(/\s+/g, ' ')
    .trim();

/** As much of it as fits into a speech bubble. While somebody is still talking it is the end of what they said so far, afterwards the beginning. */
export function inBubble(s: string, talking: boolean, max = 150): string {
  const t = inWords(s);
  if (!talking || t.length <= max) return clip(t, max);
  // Never starts in the middle of a word, unless the language does without spaces.
  const end = t.slice(1 - max), word = end.search(/\s/);
  return `…${end.slice(word >= 0 && word < 30 ? word + 1 : 0)}`;
}

/** Cuts text into sentences for reading aloud. Numbers such as 2.5 stay whole. */
export function sentences(s: string): string[] {
  return s.split(/(?<=[.!?؟]["'”’»)]*)\s+|(?<=[。！？])/u).filter((x) => /[\p{L}\p{N}]/u.test(x));
}

/** The version of AgentVerse. A test makes sure that it is the one in package.json. */
export const VERSION = '0.4.0';
