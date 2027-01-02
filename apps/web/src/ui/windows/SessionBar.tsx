import { useEffect, useState } from 'react';
import { baseName, formatTokens, type Employee, type SessionRecord } from '@agentverse/shared';
import { api } from '../../net/api.ts';
import { useCanManage, useOffice } from '../../state/office.ts';
import { attempt, useUi } from '../../state/ui.ts';
import { Icon } from '../icons.tsx';
import { Ago, Button, Meter, cx } from '../kit.tsx';
import { ToolIcon } from '../portrait.tsx';

/** Which conversation this is, how full its memory is, and the way to the other ones. */
export function SessionBar({ e }: { e: Employee }) {
  const s = useOffice((x) => (e.sessionId ? x.sessions[e.sessionId] : undefined)), can = useOffice((x) => x.providers[e.provider]?.capabilities), may = useCanManage();
  const [open, setOpen] = useState(false);
  useEffect(() => setOpen(false), [e.id, e.sessionId]);
  const used = s?.context && s.context.max > 0 ? s.context.used / s.context.max : null;
  const sumUp = () => attempt(() => api.compact(e.id), 'The conversation is being summed up');
  return (
    <div className="shrink-0 border-b border-rule bg-well">
      <div className="flex min-h-9 items-center gap-2 py-1 pl-3 pr-2">
        <button type="button" aria-expanded={open} title="This conversation and the others" onClick={() => setOpen(!open)} className="flex min-w-0 flex-1 items-center gap-1.5 rounded text-left text-[14.5px] hover:text-pen">
          <Icon name="past" size={17} className="shrink-0 text-ink2" />
          <span className="truncate">{s ? s.title || (e.role === 'lead' ? 'This chat' : 'Without a title') : 'No conversation yet'}</span>
          {s?.gitBranch && <span className="shrink-0 rounded bg-sheet px-1.5 font-mono text-[12.5px] text-ink2 max-sm:hidden">{s.gitBranch}</span>}
          <Icon name="chevron" size={16} className={cx('shrink-0 text-ink2 transition-transform', open && 'rotate-180')} />
        </button>
        {s?.elsewhere && <span className="shrink-0 rounded bg-hilite-soft px-1.5 text-[13.5px]">Open elsewhere</span>}
        {used !== null && (
          <span className="flex shrink-0 items-center gap-1.5 text-[13.5px] tabular-nums text-ink2" title={`${formatTokens(s!.context!.used)} of ${formatTokens(s!.context!.max)} tokens. When it is full, older parts are summed up.`}>
            <Meter className="w-14" value={s!.context!.used} max={s!.context!.max} label="Memory of this conversation" />
            {Math.round(used * 100)}% full
          </span>
        )}
        {may && can?.compact && used !== null && used >= 0.65 && s?.origin !== 'observed' && <Button small icon="squeeze" title="Sums up the conversation, so there is room again" onClick={sumUp}>Sum up</Button>}
      </div>
      {open && <Conversations e={e} s={s} may={may} sumUp={may && !!can?.compact && !!s && s.origin !== 'observed' ? sumUp : null} />}
    </div>
  );
}

function Conversations({ e, s, may, sumUp }: { e: Employee; s: SessionRecord | undefined; may: boolean; sumUp: (() => Promise<unknown>) | null }) {
  const [all, setAll] = useState<SessionRecord[] | null>(null), [title, setTitle] = useState(s?.title ?? ''), providers = useOffice((x) => x.providers), can = providers[e.provider]?.capabilities, several = new Set(all?.map((x) => x.provider)).size > 1;
  useEffect(() => {
    let on = true;
    if (e.role !== 'session') void api.sessionsOf(e.id).then((r) => on && setAll(r), () => undefined);
    return () => void (on = false);
  }, [e.id, e.role, e.sessionId]);
  const others = all?.filter((x) => x.id !== e.sessionId && (x.provider === e.provider || providers[x.provider]?.state === 'ready')) ?? [];
  const rename = () => {
    const v = title.trim();
    if (!s || !v || v === s.title) return setTitle(s?.title ?? '');
    void attempt(() => api.renameSession(e.id, v), 'Renamed');
  };
  return (
    <div className="grid max-h-[46vh] gap-3 overflow-y-auto border-t border-rule px-3 py-3">
      {s && (
        <div className="grid gap-1">
          <input className="field py-1.5!" aria-label="Title of this conversation" disabled={!may} maxLength={120} value={title} placeholder="Give it a title" onChange={(x) => setTitle(x.target.value)} onBlur={rename} onKeyDown={(x) => x.key === 'Enter' && x.currentTarget.blur()} />
          <p className="text-[13.5px] text-ink2"><span title={s.cwd}>Folder {baseName(s.cwd)}</span>{s.gitBranch ? `, branch ${s.gitBranch}` : ''}, last active <Ago at={s.lastActiveAt} /></p>
        </div>
      )}
      {may && (
        <div className="flex flex-wrap gap-1.5">
          {e.role === 'session' ? <Button small icon="plus" onClick={() => useUi.setState({ dialog: { kind: 'session', provider: e.provider, ...(e.projectId ? { projectId: e.projectId } : {}) } })}>New session in this folder</Button> : <Button small icon="plus" onClick={() => attempt(() => api.startSession(e.id, { mode: 'launch' }), 'A new conversation. The old one is kept.')}>New conversation</Button>}
          {e.role === 'staff' && can?.attachExisting && <Button small icon="link" onClick={() => useUi.setState({ dialog: { kind: 'connect', employeeId: e.id } })}>Connect an existing session</Button>}
          {sumUp && <Button small icon="squeeze" title="Sums up the conversation, so there is room again" onClick={sumUp}>Sum up</Button>}
        </div>
      )}
      {s && <a className="inline-flex items-center gap-1 justify-self-start text-[14px] text-pen underline" href={api.exportUrl(e.id, s.id)} download><Icon name="download" size={16} />Save this conversation as a file</a>}
      {others.length > 0 && (
        <div className="grid gap-1">
          <h3 className="text-[15px]">Earlier conversations</h3>
          <ul className="grid gap-0.5">
            {others.map((x) => (
              <li key={x.id}>
                <button type="button" disabled={!may} onClick={() => attempt(() => api.startSession(e.id, { mode: 'open', sessionId: x.id }), 'Back in that conversation')} className="flex w-full items-center gap-2 rounded-md px-2 py-1 text-left enabled:hover:bg-sheet">
                  {several && <ToolIcon id={x.provider} size={19} />}
                  <span className="min-w-0 flex-1 truncate">{x.title || 'Without a title'}</span>
                  <span className="shrink-0 text-[13.5px] text-ink2"><Ago at={x.lastActiveAt} /></span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
