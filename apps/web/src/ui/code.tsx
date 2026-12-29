import DOMPurify from 'dompurify';
import { memo, useEffect, useMemo, useState } from 'react';
import { languageOf } from '@agentverse/shared';
import { cx } from './kit.tsx';

/* Code, diffs and terminal text. All of it comes from agents, so it is only ever shown, never run. */

type Hljs = typeof import('highlight.js/lib/common').default;
let loaded: Hljs | null = null;
function useHighlighter(): Hljs | null {
  const [h, set] = useState(loaded);
  useEffect(() => {
    if (!loaded) void import('highlight.js/lib/common').then((m) => set(() => (loaded = m.default)));
  }, []);
  return h;
}

const MAX_COLOURED = 150_000;

export const Code = memo(function Code({ text, path, from = 1, className }: { text: string; path: string; from?: number; className?: string }) {
  const h = useHighlighter();
  const lang = languageOf(path);
  const html = useMemo(() => {
    if (!h || text.length > MAX_COLOURED || !h.getLanguage(lang)) return null;
    return DOMPurify.sanitize(h.highlight(text, { language: lang, ignoreIllegals: true }).value, { ALLOWED_TAGS: ['span'], ALLOWED_ATTR: ['class'] });
  }, [h, text, lang]);
  const lines = text.split('\n').length;
  return (
    <div className={cx('code flex min-w-max', className)}>
      <pre aria-hidden className="sticky left-0 select-none bg-inherit pr-3 text-right text-[#56637e]">{Array.from({ length: lines }, (_, i) => i + from).join('\n')}</pre>
      {html ? <pre className="flex-1 pr-4"><code dangerouslySetInnerHTML={{ __html: html }} /></pre> : <pre className="flex-1 pr-4"><code>{text}</code></pre>}
    </div>
  );
});

/** A unified diff. Colour and sign both say what changed. */
export const Diff = memo(function Diff({ diff, max = 600 }: { diff: string; max?: number }) {
  const [all, setAll] = useState(false);
  const lines = useMemo(() => diff.split('\n').filter((l) => !/^(---|\+\+\+|diff |index )/.test(l)), [diff]);
  const shown = all ? lines : lines.slice(0, max);
  return (
    <div className="code min-w-max">
      {shown.map((l, i) => {
        const k = l[0];
        if (l.startsWith('@@')) return <div key={i} className="border-y border-[#26314a] bg-[#141c2e] px-3 text-[#7d8ba6]">{l.replace(/^@@ -\d+(?:,\d+)? \+(\d+).*$/, (_, n: string) => `from line ${Math.max(1, +n)}`)}</div>;
        return (
          <div key={i} className={cx('flex pr-4', k === '+' ? 'bg-[#5fd6a0]/13' : k === '-' ? 'bg-[#ff7a70]/14' : '')}>
            <span className={cx('w-7 shrink-0 select-none text-center', k === '+' ? 'text-[#5fd6a0]' : k === '-' ? 'text-[#ff7a70]' : 'text-[#56637e]')}>{k === '+' || k === '-' ? k : ' '}</span>
            <span className="whitespace-pre">{l.slice(1) || ' '}</span>
          </div>
        );
      })}
      {!all && lines.length > max && <button type="button" className="sticky left-0 px-3 py-2 text-[#7cc4ff] underline" onClick={() => setAll(true)}>Show all {lines.length} lines</button>}
    </div>
  );
});

const strip = (s: string): string => s.replace(/\u001b\[[0-9;?]*[A-Za-z]/g, '').replace(/\u001b\][^\u0007]*\u0007/g, '');
/** Terminal output. Colour codes are removed; lines that report a pass or a failure stand out. */
export function Terminal({ text, ok }: { text: string; ok?: boolean }) {
  const clean = useMemo(() => strip(text).trimEnd(), [text]);
  return (
    <pre className="code whitespace-pre-wrap break-words">
      {clean.split('\n').map((l, i) => (
        <span key={i} className={cx('block min-h-[1.55em]', /(^|\s)(✓|✔|pass(ed)?|ok)\b/i.test(l) && !/\bnot ok\b/i.test(l) ? 'text-[#7fdcb0]' : ok === false && /(✖|✗|×|\bfail(ed|ure)?\b|\berror\b|\bnot ok\b)/i.test(l) ? 'text-[#ff9b94]' : 'text-[#c3cde0]')}>{l}</span>
      ))}
    </pre>
  );
}
