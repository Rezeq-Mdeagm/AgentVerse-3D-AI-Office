import { useCallback, useEffect, useMemo, useState } from 'react';
import { oneLine, type Employee, type FolderSessions, type FoundSession, type Library, type SaidFound } from '@agentverse/shared';
import { api } from '../../net/api.ts';
import { useCanManage, useOffice } from '../../state/office.ts';
import { visit, visitRoom } from '../../state/stage.ts';
import { attempt, openEmployee, openSettings, problem, toast, useUi } from '../../state/ui.ts';
import { Ago, Button, Empty, IconButton, StatusIcon, cx, useNow } from '../kit.tsx';
import { Portrait, ToolIcon } from '../portrait.tsx';

/** What the tools on this computer have stored. Asked again when somebody moves, and every few seconds. */
export function useLibrary(): { lib: Library | null; load: () => Promise<void> } {
  const [lib, setLib] = useState<Library | null>(null);
  // Desks and rooms change through the office itself, so the list follows.
  const moves = useOffice((s) => `${Object.keys(s.employees).length}|${Object.keys(s.rooms).length}`);
  const load = useCallback(() => api.library().then(setLib, problem), []);
  useEffect(() => {
    void load();
    const t = setInterval(() => document.visibilityState === 'visible' && void api.library().then(setLib, () => undefined), 6000);
    return () => clearInterval(t);
  }, [load, moves]);
  return { lib, load };
}

const FEW = 6;

export default function SessionsPage() {
  const { lib, load } = useLibrary(), may = useCanManage(), first = useUi((s) => s.findSession), settings = useOffice((s) => s.settings);
  const [find, setFind] = useState(first), [tool, setTool] = useState(''), providers = useOffice((s) => s.providers);
  useEffect(() => {
    if (!first) return;
    setFind(first);
    useUi.setState({ findSession: '' });
  }, [first]);
  const q = find.trim().toLowerCase();
  const folders = useMemo(() => (lib?.folders ?? []).map((f) => ({ f, shown: f.sessions.filter((s) => (!tool || s.provider === tool) && (!q || q.split(/\s+/).every((w) => `${s.title} ${s.cwd ?? ''} ${s.gitBranch ?? ''} ${s.id}`.toLowerCase().includes(w)))) })).filter((x) => x.shown.length || (!q && !tool && x.f.roomId)), [lib, q, tool]);
  const said = useSaid(q);
  const total = lib?.folders.reduce((n, f) => n + f.sessions.length, 0) ?? 0, tools = [...new Set(lib?.folders.flatMap((f) => f.sessions.map((s) => s.provider)) ?? [])];
  return (
    <div className="grid max-w-[74rem] gap-4">
      <div className="flex flex-wrap items-center gap-2" role="search">
        <input type="search" aria-label="Find a session" placeholder="Title, folder, branch, ID or words said" className="field w-80! max-w-full!" value={find} onChange={(e) => setFind(e.target.value)} />
        {tools.length > 1 && <select aria-label="Tool" className={cx('field w-auto!', tool && 'border-pen!')} value={tool} onChange={(e) => setTool(e.target.value)}><option value="">All tools</option>{tools.map((t) => <option key={t} value={t}>{providers[t]?.label ?? t}</option>)}</select>}
        <span className="text-ink2">{lib ? `${total} ${total === 1 ? 'session' : 'sessions'} in ${lib.folders.length} ${lib.folders.length === 1 ? 'folder' : 'folders'}` : ''}</span>
        {may && (
          <span className="ml-auto flex gap-2">
            <Button small icon="redo" onClick={() => attempt(() => api.scan(), (r) => `Looked again: ${r.folders.reduce((n, f) => n + f.sessions.length, 0)} sessions`).then(load)}>Look again</Button>
            <Button small look="primary" icon="plus" onClick={() => useUi.setState({ dialog: { kind: 'session' } })}>New session</Button>
          </span>
        )}
      </div>
      <p className="text-[14.5px] text-ink2">{settings.showSessions ? `The latest ${settings.sessionsPerRoom} sessions of every folder sit at a desk in its room, when they are not older than ${settings.sessionDays} days. The others are here, one click away from a desk. ` : 'Sessions only get a desk when you give them one. '}{may && <button type="button" className="text-pen underline" onClick={() => openSettings('sessions')}>Change that</button>}</p>
      {!lib && <p className="text-ink2" role="status">Looking for sessions…</p>}
      {lib && !lib.folders.length && <Empty title="No sessions on this computer yet">Work with Claude Code or Codex in a folder, or start a session here. It appears by itself.</Empty>}
      {lib && lib.folders.length > 0 && !folders.length && !said.length && <Empty title="No session fits"><Button small onClick={() => (setFind(''), setTool(''))}>Show all</Button></Empty>}
      {said.length > 0 && <Said found={said} />}
      {folders.map(({ f, shown }) => <Folder key={f.path ?? 'none'} f={f} shown={shown} all={!!q} may={may} />)}
    </div>
  );
}

/** What was said with these words, in any conversation. Asked a moment after you stop typing. */
function useSaid(q: string): SaidFound[] {
  const [found, setFound] = useState<SaidFound[]>([]);
  useEffect(() => {
    if (q.length < 3) return setFound([]);
    let on = true;
    const t = setTimeout(() => void api.search(q).then((r) => on && setFound(r), () => on && setFound([])), 250);
    return () => {
      on = false;
      clearTimeout(t);
    };
  }, [q]);
  return found;
}

function Said({ found }: { found: SaidFound[] }) {
  const people = useOffice((s) => s.employees);
  const open = (f: SaidFound, e: Employee) => {
    openEmployee(e.id, 'talk');
    if (f.sessionId && f.sessionId !== e.sessionId) toast({ tone: 'plain', title: 'That was in an earlier conversation', body: `${f.title || 'Without a title'}. Open the line above the chat to go back to it.`, employeeId: e.id }, 8000);
  };
  return (
    <section aria-label="Said in conversations" className="overflow-hidden rounded-lg border border-rule bg-sheet">
      <h2 className="border-b border-rule bg-well px-4 py-2 text-[17px]">Said in conversations</h2>
      <ul className="divide-y divide-rule">
        {found.map((f) => {
          const e = people[f.employeeId];
          return (
            <li key={f.seq}>
              <button type="button" disabled={!e} onClick={() => e && open(f, e)} className="flex w-full items-start gap-3 px-4 py-2 text-left enabled:hover:bg-pen-soft">
                {e ? <Portrait tool={e.provider} look={e.appearance} size={30} /> : <span className="size-[30px] shrink-0" />}
                <span className="min-w-0 flex-1">
                  <span className="flex items-baseline justify-between gap-3 text-[13.5px] text-ink2"><span className="truncate">{f.mine ? `You, to ${e?.name ?? 'someone who left'}` : (e?.name ?? 'Someone who left')}{f.title ? ` in ${f.title}` : ''}</span><Ago at={f.at} /></span>
                  <span className="line-clamp-2 break-words">{f.snippet}</span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function Folder({ f, shown, all, may }: { f: FolderSessions; shown: FoundSession[]; all: boolean; may: boolean }) {
  const [open, setOpen] = useState(false), room = useOffice((s) => (f.roomId ? s.rooms[f.roomId] : undefined)), floor = useOffice((s) => (room && Object.keys(s.floors).length > 1 ? s.floors[room.floorId]?.name : undefined));
  const list = open || all ? shown : shown.slice(0, FEW);
  return (
    <section aria-label={f.name} className="overflow-hidden rounded-lg border border-rule bg-sheet">
      <header className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-rule bg-well px-4 py-2">
        <span className="size-3.5 shrink-0 rounded-sm" style={{ background: room?.color ?? 'var(--c-ink3)' }} />
        <div className="min-w-0 flex-1">
          <h2 className="flex flex-wrap items-baseline gap-x-2 text-[17px]">{f.name}{floor && <span className="font-sans text-[13.5px] font-normal text-ink2">{floor}</span>}{f.hidden && <span className="font-sans text-[13.5px] font-normal text-ink2">not in the office</span>}{!f.exists && f.path && <span className="font-sans text-[13.5px] font-normal text-stamp">the folder is gone</span>}</h2>
          <p className="truncate font-mono text-[12.5px] text-ink2" title={f.path ?? undefined}>{f.path ?? 'These sessions do not say in which folder they worked'}</p>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {room && <Button small icon="walk" onClick={() => visitRoom(room.id)}>Go to the room</Button>}
          {may && f.exists && f.path && <Button small icon="plus" onClick={() => useUi.setState({ dialog: { kind: 'session', ...(f.projectId ? { projectId: f.projectId } : {}) } })}>New session</Button>}
          {may && f.path && f.exists && (f.hidden ? <Button small icon="eye" onClick={() => attempt(() => api.showFolder(f.path!, true), `${f.name} has its room again`)}>Show in the office</Button> : <Button small look="quiet" icon="leave" title="Takes the room and the sessions in it out of the office. Nothing is deleted." onClick={() => attempt(() => api.showFolder(f.path!, false), `${f.name} is out of the office. Its sessions stay here.`)}>Hide</Button>)}
        </div>
      </header>
      {shown.length ? <ul>{list.map((s) => <Row key={`${s.provider}${s.id}`} s={s} folder={f} may={may} />)}</ul> : <p className="px-4 py-2.5 text-ink2">No sessions yet.</p>}
      {shown.length > list.length && <button type="button" className="w-full border-t border-rule px-4 py-1.5 text-left text-[14.5px] text-pen hover:bg-well" onClick={() => setOpen(true)}>Show {shown.length - list.length} more</button>}
    </section>
  );
}

function Row({ s, folder, may }: { s: FoundSession; folder: FolderSessions; may: boolean }) {
  const e = useOffice((x) => (s.employeeId ? x.employees[s.employeeId] : undefined));
  useNow(60_000);
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-rule px-4 py-2 last:border-0">
      <ToolIcon id={s.provider} size={22} />
      <div className="min-w-0 flex-[1_1_18rem]">
        <p className="truncate font-head text-[15.5px] font-medium" title={s.title}>{s.title || 'Without a title'}</p>
        <p className="truncate text-[13.5px] text-ink2"><Ago at={s.lastModified} />{s.gitBranch ? `, branch ${s.gitBranch}` : ''}{s.archived ? ', archived' : ''}{s.open && <span className="ml-1.5 rounded bg-hilite-soft px-1.5 text-ink">{s.open === 'busy' ? 'working in another program' : 'open in another program'}</span>}{!e && s.formerly ? `, was ${s.formerly}'s` : ''}</p>
      </div>
      {e ? <Who e={e} /> : may && folder.exists && <Button small icon="person" onClick={() => attempt(() => api.giveDesk(s)).then((p) => p && openEmployee(p.id))}>Give it a desk</Button>}
    </li>
  );
}

function Who({ e }: { e: Employee }) {
  return (
    <div className="flex items-center gap-1">
      <button type="button" onClick={() => openEmployee(e.id)} title={oneLine(e.statusDetail || e.title, 160)} className="flex items-center gap-2 rounded-md px-1.5 py-1 hover:bg-well">
        <span className="relative"><Portrait tool={e.provider} look={e.appearance} size={30} /><span className="absolute -right-1 -top-1 rounded-full ring-2 ring-sheet"><StatusIcon status={e.status} size={16} /></span></span>
        <b className="font-head font-medium">{e.name}</b>
      </button>
      <IconButton icon="walk" label={`Go to ${e.name}`} onClick={() => visit(e.id)} />
    </div>
  );
}
