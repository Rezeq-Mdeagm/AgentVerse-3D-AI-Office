/** The head of a markdown file: `key: value` lines between two lines of dashes. Enough for agent files, not a full YAML reader. */
export function frontmatter(text: string): { data: Record<string, string>; body: string } {
  const m = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(text);
  if (!m) return { data: {}, body: text.trim() };
  const data: Record<string, string> = {};
  const lines = m[1]!.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const kv = /^([A-Za-z][\w-]*):\s*(.*)$/.exec(lines[i]!);
    if (!kv) continue;
    let value = kv[2]!.trim();
    if (/^[|>][+-]?$/.test(value) || value === '') {
      // A block of indented lines belongs to this key.
      const fold = value.startsWith('>') || value === '', part: string[] = [];
      while (i + 1 < lines.length && (/^\s+/.test(lines[i + 1]!) || lines[i + 1] === '')) part.push(lines[++i]!.trim());
      value = part.join(fold ? ' ' : '\n').trim();
    } else if (/^(["']).*\1$/.test(value)) value = value.slice(1, -1).replace(/\\"/g, '"').replace(/\\n/g, '\n');
    data[kv[1]!] = value;
  }
  return { data, body: text.slice(m[0].length).trim() };
}
