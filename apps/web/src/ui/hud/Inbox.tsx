import { useEffect, useMemo, useRef, useState } from 'react';
import type { Notification, NotificationKind } from '@agentverse/shared';
import { visit } from '../../state/stage.ts';
import { api } from '../../net/api.ts';
import { list, useOffice } from '../../state/office.ts';
import { usePrefs } from '../../state/prefs.ts';
import { attempt, dismissToast, openEmployee, toast, useUi, type FileTab, type Toast } from '../../state/ui.ts';
import { Icon, type IconName } from '../icons.tsx';
import { Ago, Button, Empty, IconButton, cx } from '../kit.tsx';
import { useEmployee } from '../parts.tsx';
import { Portrait } from '../portrait.tsx';

const KIND: Record<NotificationKind, { icon: IconName; tone: Toast['tone']; tab: FileTab }> = {
  task_done: { icon: 'check', tone: 'done', tab: 'work' },
  milestone: { icon: 'flag', tone: 'done', tab: 'work' },
  review: { icon: 'eye', tone: 'needs-you', tab: 'review' },
  approval: { icon: 'hand', tone: 'needs-you', tab: 'talk' },
  input_needed: { icon: 'ask', tone: 'needs-you', tab: 'talk' },
  blocked: { icon: 'barrier', tone: 'trouble', tab: 'work' },
  error: { icon: 'warn', tone: 'trouble', tab: 'talk' },
  idle: { icon: 'cup', tone: 'plain', tab: 'work' },
  system: { icon: 'bell', tone: 'plain', tab: 'talk' },
};
const BADGE: Record<Toast['tone'], string> = { done: 'bg-marker text-white dark:text-carbon', 'needs-you': 'bg-hilite text-[#1d2740]', trouble: 'bg-stamp text-white dark:text-carbon', plain: 'bg-ink3 text-white' };

/** Goes to the person a message is about, in the way you are looking at the office right now. */
function follow(employeeId: string | null, tab: FileTab): void {
  if (!employeeId || !useOffice.getState().employees[employeeId]) return;
  useUi.setState({ inbox: false });
  if (useUi.getState().view === 'office') visit(employeeId, false);
  openEmployee(employeeId, tab);
}

export function Inbox() {
  const open = useUi((s) => s.inbox), all = useOffice((s) => s.notifications), people = useOffice((s) => s.employees);
  const [only, setOnly] = useState<'all' | 'open'>('all'), box = useRef<HTMLDivElement>(null);
  const items = useMemo(() => list(all).sort((a, b) => b.createdAt.localeCompare(a.createdAt)), [all]);
  useEffect(() => {
    if (open) box.current?.focus();
  }, [open]);
  if (!open) return null;
  const shown = only === 'open' ? items.filter((n) => !n.readAt) : items, unread = items.filter((n) => !n.readAt).length;
  return (
    <aside ref={box} tabIndex={-1} aria-label="Inbox" className="fixed bottom-3 right-3 top-17 z-35 flex w-[min(25rem,calc(100vw-1.5rem))] flex-col overflow-hidden rounded-lg bg-sheet shadow-win outline-none">
      <header className="flex items-center gap-2 border-b border-rule py-2 pl-4 pr-1.5">
        <h2 className="flex-1 text-[19px]">Inbox</h2>
        {unread > 0 && <Button small look="quiet" icon="check" onClick={() => attempt(() => api.markRead('all'))}>Mark all as read</Button>}
        <IconButton icon="close" label="Close the inbox" onClick={() => useUi.setState({ inbox: false })} />
      </header>
      <div className="flex gap-1 border-b border-rule px-3 py-1.5" role="group" aria-label="Show">
        {(['all', 'open'] as const).map((k) => <button key={k} type="button" aria-pressed={only === k} onClick={() => setOnly(k)} className={cx('min-h-7 rounded-full px-3 font-head text-[14px]', only === k ? 'bg-pen text-on-pen' : 'text-ink2 hover:bg-well')}>{k === 'all' ? 'Everything' : `New (${unread})`}</button>)}
      </div>
      <ul className="min-h-0 flex-1 overflow-y-auto">
        {shown.map((n) => <Line key={n.id} n={n} here={!!n.employeeId && !!people[n.employeeId]} />)}
        {!shown.length && <Empty title={only === 'open' ? 'Nothing new' : 'No messages yet'}>Finished tasks, questions, errors and requests for approval arrive here.</Empty>}
      </ul>
    </aside>
  );
}

function Line({ n, here }: { n: Notification; here: boolean }) {
  const k = KIND[n.kind];
  return (
    <li className={cx('border-b border-rule', !n.readAt && 'bg-pen-soft/60')}>
      <button type="button" className="flex w-full items-start gap-3 px-4 py-2.5 text-left hover:bg-well" onClick={() => {
        if (!n.readAt) void api.markRead([n.id]).catch(() => undefined);
        if (here) follow(n.employeeId, k.tab);
      }}>
        <span className={cx('mt-0.5 grid size-6.5 shrink-0 place-items-center rounded-full', BADGE[k.tone])}><Icon name={k.icon} size={16} strokeWidth={2} /></span>
        <span className="min-w-0 flex-1"><span className={cx('block font-head leading-5', n.readAt ? '' : 'font-semibold')}>{n.title}</span>{n.body && <span className="mt-0.5 line-clamp-2 text-[14px] text-ink2">{n.body}</span>}</span>
        <span className="shrink-0 text-[13px] text-ink3"><Ago at={n.createdAt} /></span>
      </button>
    </li>
  );
}

/* ---------- sticky notes for what just happened ---------- */

/** Turns new messages from the server into sticky notes, and into system messages when the tab is hidden. */
export function useNews(): void {
  useEffect(() => {
    const known = new Set(Object.keys(useOffice.getState().notifications));
    const off = useOffice.subscribe((s, old) => {
      if (s.notifications === old.notifications) return;
      for (const n of list(s.notifications)) {
        if (known.has(n.id)) continue;
        known.add(n.id);
        // After a lost connection old ones arrive as well. Those are only listed in the inbox.
        if (n.readAt || Date.now() - Date.parse(n.createdAt) > 60_000) continue;
        const k = KIND[n.kind];
        // Whoever has the file open already sees it there.
        if (n.employeeId && useUi.getState().windows.some((w) => w.kind === 'employee' && w.ref === n.employeeId) && !document.hidden) continue;
        toast({ tone: k.tone, title: n.title, ...(n.body ? { body: n.body } : {}), ...(n.employeeId ? { employeeId: n.employeeId } : {}), tab: k.tab, noteId: n.id }, k.tone === 'needs-you' || k.tone === 'trouble' ? 14_000 : 6000);
        if (document.hidden && usePrefs.getState().alerts && 'Notification' in window && Notification.permission === 'granted') {
          const m = new window.Notification(n.title, { body: n.body, icon: '/icon.svg', tag: n.id });
          m.onclick = () => {
            window.focus();
            follow(n.employeeId, k.tab);
          };
        }
      }
    });
    return off;
  }, []);
  const unread = useOffice((s) => list(s.notifications).filter((n) => !n.readAt).length);
  useEffect(() => {
    document.title = unread ? `(${unread}) AgentVerse` : 'AgentVerse';
  }, [unread]);
}

export function Toasts() {
  const all = useUi((s) => s.toasts), missed = useUi((s) => s.missed), inbox = useUi((s) => s.inbox);
  return (
    <div className={cx('pointer-events-none fixed bottom-4 right-4 z-50 grid w-[min(21rem,calc(100vw-2rem))] justify-items-end gap-2', inbox && 'sm:right-[26.5rem]')} role="status" aria-live="polite">
      {missed > 0 && !inbox && <button type="button" className="pointer-events-auto rounded-md bg-sheet px-3 py-1.5 font-head text-[14.5px] font-medium shadow-win hover:bg-well" onClick={() => useUi.setState({ inbox: true, toasts: [], missed: 0 })}>{missed} more in the inbox</button>}
      {all.map((t) => <Sticky key={t.id} t={t} />)}
    </div>
  );
}

const PAPER: Record<Toast['tone'], string> = { done: 'bg-[#d3f1df] text-[#123c29]', 'needs-you': 'bg-[#ffd23f] text-[#1d2740]', trouble: 'bg-[#ffd3cf] text-[#5c1713]', plain: 'bg-[#dfe8f7] text-[#1d2740]' };
function Sticky({ t }: { t: Toast }) {
  const e = useEmployee(t.employeeId);
  return (
    <div className={cx('pointer-events-auto flex w-full items-start gap-2.5 rounded-sm px-3.5 py-3 shadow-[0_1px_1px_rgb(15_21_34/0.18),0_10px_18px_-10px_rgb(15_21_34/0.6)]', PAPER[t.tone])}>
      {e && <Portrait look={e.appearance} size={34} />}
      <div className="min-w-0 flex-1">
        <p className="break-words font-head text-[15.5px] font-semibold leading-5">{t.title}</p>
        {t.body && <p className="mt-0.5 line-clamp-3 break-words text-[14px] leading-4.5">{t.body}</p>}
        {e && <button type="button" className="mt-1 font-head text-[14.5px] font-medium underline" onClick={() => {
          dismissToast(t.id);
          if (t.noteId) void api.markRead([t.noteId]).catch(() => undefined);
          follow(e.id, t.tab ?? 'talk');
        }}>Go to {e.name}</button>}
      </div>
      <button type="button" aria-label="Remove this note" className="-mr-1.5 -mt-1 grid size-7 place-items-center rounded hover:bg-black/10" onClick={() => dismissToast(t.id)}><Icon name="close" size={16} /></button>
    </div>
  );
}
