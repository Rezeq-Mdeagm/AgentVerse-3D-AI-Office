import DOMPurify from 'dompurify';
import { marked } from 'marked';
import { useEffect, useId, useMemo, useRef, useState, type ButtonHTMLAttributes, type MouseEvent as ReactMouseEvent, type ReactNode } from 'react';
import { STATUS_TONE, statusLabel, type Employee, type EmployeeStatus, type StatusTone } from '@agentverse/shared';
import { Icon, type IconName } from './icons.tsx';

export const cx = (...c: (string | false | null | undefined)[]): string => c.filter(Boolean).join(' ');

/* ---------- buttons ---------- */

type Look = 'primary' | 'plain' | 'quiet' | 'danger' | 'yes';
const LOOK: Record<Look, string> = {
  primary: 'bg-pen text-on-pen hover:bg-pen2',
  plain: 'border border-rule bg-sheet text-ink hover:bg-well',
  quiet: 'text-ink2 hover:bg-well hover:text-ink',
  danger: 'border border-stamp/50 bg-sheet text-stamp hover:bg-stamp-soft',
  yes: 'bg-marker text-white hover:brightness-110 dark:text-carbon',
};

/** A button that shows it is busy while its action runs, and cannot be pressed twice. */
export function Button({ look = 'plain', icon, small, children, onClick, className, ...p }: { look?: Look; icon?: IconName; small?: boolean; onClick?: () => unknown } & Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'onClick'>) {
  const [busy, set] = useState(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => void (alive.current = false);
  }, []);
  return (
    <button
      type="button"
      {...p}
      disabled={p.disabled || busy}
      aria-busy={busy}
      onClick={() => {
        const r = onClick?.();
        if (r instanceof Promise) {
          set(true);
          void r.finally(() => alive.current && set(false));
        }
      }}
      className={cx('inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-md font-head font-medium transition-colors disabled:opacity-50', small ? 'min-h-8 px-2.5 text-[14px]' : 'min-h-9.5 px-3.5 text-[15px]', LOOK[look], className)}
    >
      {icon && <Icon name={icon} size={small ? 16 : 18} className={busy ? 'is-busy' : ''} />}
      {children}
    </button>
  );
}

export function IconButton({ icon, label, active, onClick, className, badge }: { icon: IconName; label: string; active?: boolean; onClick?: () => void; className?: string; badge?: number }) {
  return (
    <button type="button" onClick={onClick} aria-label={label} title={label} aria-pressed={active} className={cx('relative grid size-9 shrink-0 place-items-center rounded-md transition-colors', active ? 'bg-pen text-on-pen' : 'text-ink2 hover:bg-well hover:text-ink', className)}>
      <Icon name={icon} />
      {!!badge && <span className="absolute -right-1 -top-1 min-w-4.5 rounded-full bg-hilite px-1 text-center font-head text-[12px] font-semibold leading-4.5 text-[#1d2740]">{badge > 99 ? '99+' : badge}</span>}
    </button>
  );
}

/* ---------- form parts ---------- */

export function Field({ label, hint, error, children }: { label: string; hint?: ReactNode; error?: string | null; children: (id: string) => ReactNode }) {
  const id = useId();
  return (
    <div className="grid content-start gap-1">
      <label htmlFor={id} className="font-head text-[15px] font-medium">{label}</label>
      {children(id)}
      {error ? <p className="text-[14px] text-stamp" role="alert">{error}</p> : hint ? <p className="text-[14px] text-ink2">{hint}</p> : null}
    </div>
  );
}

export function Switch({ checked, onChange, label, hint, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: string; hint?: string; disabled?: boolean }) {
  return (
    <label className={cx('flex cursor-pointer items-start justify-between gap-4', disabled && 'opacity-50')}>
      <span>
        <span className="font-head text-[15px] font-medium">{label}</span>
        {hint && <span className="block text-[14px] text-ink2">{hint}</span>}
      </span>
      <input type="checkbox" role="switch" className="peer sr-only" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      <span aria-hidden className="mt-0.5 h-6 w-10.5 shrink-0 rounded-full bg-ink3/50 p-0.5 transition-colors after:block after:size-5 after:rounded-full after:bg-white after:transition-transform peer-checked:bg-pen peer-checked:after:translate-x-4.5 peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-pen" />
    </label>
  );
}

export function Choice<T extends string>({ value, options, onChange, label }: { value: T; options: { id: T; label: string; icon?: IconName }[]; onChange: (v: T) => void; label: string }) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex max-w-full flex-wrap gap-0.5 rounded-lg border border-rule bg-well p-0.5">
      {options.map((o) => (
        <button key={o.id} type="button" role="radio" aria-checked={o.id === value} onClick={() => onChange(o.id)} className={cx('inline-flex min-h-8 items-center gap-1.5 rounded-md px-3 font-head text-[14px] font-medium', o.id === value ? 'bg-sheet text-ink shadow-[0_1px_2px_rgb(29_39_64/0.2)]' : 'text-ink2 hover:text-ink')}>
          {o.icon && <Icon name={o.icon} size={16} />}
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Slider({ label, value, onChange, min = 0, max = 1, step = 0.05, show }: { label: string; value: number; onChange: (v: number) => void; min?: number; max?: number; step?: number; show?: (v: number) => string }) {
  const id = useId();
  return (
    <div className="grid grid-cols-[9rem_1fr_3.5rem] items-center gap-3">
      <label htmlFor={id} className="font-head text-[15px] font-medium">{label}</label>
      <input id={id} type="range" className="w-full accent-pen" min={min} max={max} step={step} value={value} onChange={(e) => onChange(+e.target.value)} />
      <output htmlFor={id} className="text-right text-[14px] tabular-nums text-ink2">{show ? show(value) : `${Math.round(value * 100)}%`}</output>
    </div>
  );
}

/* ---------- status ---------- */

const ICON: Record<EmployeeStatus, IconName> = {
  offline: 'moon', idle: 'cup', thinking: 'dots', generating: 'chat', working: 'keyboard', executing: 'terminal', waiting_input: 'ask', waiting_approval: 'hand', blocked: 'barrier', error: 'warn', completed: 'check', paused: 'pause', meeting: 'people',
};
export const TONE_BG: Record<StatusTone, string> = { busy: 'bg-[#2b59c3] text-white', 'needs-you': 'bg-hilite text-[#1d2740]', trouble: 'bg-[#c23a34] text-white', done: 'bg-[#187a50] text-white', quiet: 'bg-[#8a97ae] text-white' };

/** Shape and colour both carry the meaning, so it also works without seeing colour. */
export function StatusIcon({ status, size = 20, lead }: { status: EmployeeStatus; size?: number; /** Whoever leads the front desk is not asleep, but waits for you. */ lead?: boolean }) {
  const waits = lead && (status === 'offline' || status === 'idle'), tone = waits ? 'done' : STATUS_TONE[status];
  return (
    <span className={cx('grid shrink-0 place-items-center rounded-full', TONE_BG[tone])} style={{ width: size, height: size }}>
      <Icon name={waits ? 'chat' : ICON[status]} size={size * 0.72} strokeWidth={2.2} className={tone === 'busy' ? 'is-busy' : ''} />
    </span>
  );
}
export function StatusText({ e, className }: { e: Pick<Employee, 'status' | 'role' | 'sessionId'>; className?: string }) {
  return (
    <span className={cx('inline-flex items-center gap-1.5 whitespace-nowrap', className)}>
      <StatusIcon status={e.status} size={18} lead={e.role === 'lead'} />
      {statusLabel(e)}
    </span>
  );
}

/* ---------- time ---------- */

/** Re-renders on a beat, for texts such as "3 minutes ago". */
export function useNow(every = 1000): number {
  const [now, set] = useState(Date.now);
  useEffect(() => {
    const t = setInterval(() => set(Date.now()), every);
    return () => clearInterval(t);
  }, [every]);
  return now;
}
export function agoText(at: string, now = Date.now()): string {
  const s = Math.max(0, (now - Date.parse(at)) / 1000);
  if (s < 10) return 'just now';
  if (s < 60) return `${Math.floor(s)} s ago`;
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return new Date(at).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}
export function Ago({ at }: { at: string }) {
  const now = useNow(10_000);
  return <time dateTime={at} className="whitespace-nowrap" title={new Date(at).toLocaleString()}>{agoText(at, now)}</time>;
}

/* ---------- other ---------- */

export function Empty({ title, children, tight }: { title: string; children?: ReactNode; tight?: boolean }) {
  return (
    <div className={cx('grid justify-items-center gap-2 text-center', tight ? 'px-2 py-3' : 'px-6 py-10')}>
      <p className="font-head text-[17px] font-medium">{title}</p>
      {children && <div className="max-w-[46ch] text-ink2">{children}</div>}
    </div>
  );
}

marked.setOptions({ gfm: true, breaks: true });
DOMPurify.addHook('afterSanitizeAttributes', (n) => {
  if (n.tagName === 'A') {
    n.setAttribute('target', '_blank');
    n.setAttribute('rel', 'noopener noreferrer nofollow');
  }
});
/** Shows an agent's markdown. Scripts, styles, forms and remote pictures are removed first. */
export function Markdown({ text, className }: { text: string; className?: string }) {
  const html = useMemo(() => withCopy(DOMPurify.sanitize(marked.parse(text, { async: false }), { FORBID_TAGS: ['style', 'form', 'input', 'button', 'iframe', 'img', 'video', 'audio', 'svg', 'math'], FORBID_ATTR: ['style', 'class', 'id'] })), [text]);
  return <div className={cx('prose-agent', className)} onClick={copyCode} dangerouslySetInnerHTML={{ __html: html }} />;
}

/** A button on every block of code. It is added after the agent's text was cleaned, so only the office's own buttons are in it. */
const withCopy = (html: string): string => html.replaceAll('<pre>', '<div class="code-box"><button type="button" class="code-copy" data-copy="">Copy</button><pre>').replaceAll('</pre>', '</pre></div>');
function copyCode(e: ReactMouseEvent): void {
  const button = (e.target as Element).closest<HTMLButtonElement>('button[data-copy]');
  const code = button?.nextElementSibling?.textContent;
  if (!button || code === undefined || code === null) return;
  e.stopPropagation();
  void copyText(code).then((done) => {
    button.textContent = done ? 'Copied' : 'Select and copy';
    setTimeout(() => (button.textContent = 'Copy'), 2000);
  });
}
/** Also works where the page is served without HTTPS, for example to a phone on the same network. */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const box = Object.assign(document.createElement('textarea'), { value: text });
    box.style.position = 'fixed';
    box.style.opacity = '0';
    document.body.append(box);
    box.select();
    const done = document.execCommand('copy');
    box.remove();
    return done;
  }
}

/** A command to type somewhere else. One click copies it. */
export function Code({ text }: { text: string }) {
  const [copied, set] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => set(false), 1800);
    return () => clearTimeout(t);
  }, [copied]);
  return (
    <button type="button" title="Copy" aria-label={`Copy: ${text}`} onClick={(e) => (e.preventDefault(), e.stopPropagation(), void copyText(text).then(set))} className="inline-flex max-w-full items-center gap-1.5 rounded border border-rule bg-well px-1.5 py-px align-baseline font-mono text-[13px] leading-5 text-ink hover:border-pen">
      <span className="min-w-0 break-all text-left">{text}</span>
      <span className="shrink-0 font-head text-[12.5px] text-pen" aria-live="polite">{copied ? 'Copied' : 'Copy'}</span>
    </button>
  );
}
/** A line of help. Commands between `backticks` can be copied, and addresses can be opened. */
export const Rich = ({ text }: { text: string }): ReactNode =>
  text.split(/(`[^`]+`|https?:\/\/[^\s,)`]+)/).map((x, i) => (i % 2 === 0 ? x : x.startsWith('`') ? <Code key={i} text={x.slice(1, -1)} /> : <a key={i} className="break-all text-pen underline" href={x} target="_blank" rel="noreferrer">{x}</a>));

export const Key = ({ children }: { children: ReactNode }) => <kbd className="inline-grid min-w-6 place-items-center align-middle rounded border border-b-2 border-rule bg-sheet px-1.5 font-head text-[13px] font-medium leading-5 text-ink">{children}</kbd>;

/** How much of something is used up. Past `warn` it asks for attention. */
/** Sticky notes stand for subagents, in the office and in the lists. Yellow is not among them: it means that somebody waits for you. */
export const NOTE_COLORS = ['#a9e3c6', '#f6b6c8', '#abcdf6', '#d2bff2'];

export function Meter({ value, max, label, warn = 0.8, className }: { value: number; max: number; label: string; warn?: number; className?: string }) {
  const k = max > 0 ? Math.min(1, value / max) : 0;
  return (
    <span role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(k * 100)} className={cx('block h-1.5 overflow-hidden rounded-full bg-rule', className)}>
      <span className={cx('block h-full rounded-full', k >= warn ? 'bg-stamp' : 'bg-pen')} style={{ width: `${Math.max(2, k * 100)}%` }} />
    </span>
  );
}
