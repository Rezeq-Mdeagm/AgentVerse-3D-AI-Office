import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react';
import { FAMILIES, WAYS, crestFor, familyOf, type Employee, type Family, type ProviderInfo } from '@agentverse/shared';
import { api } from '../net/api.ts';
import { isOwner, list, useCanManage, useOffice } from '../state/office.ts';
import { visit } from '../state/stage.ts';
import { ask, attempt, connectAi, toast, useUi } from '../state/ui.ts';
import { Crest } from './crest.tsx';
import { Icon } from './icons.tsx';
import { Button, Field, Meter, Rich, cx } from './kit.tsx';
import { useModels } from './models.ts';
import { Note } from './parts.tsx';
import { LeadPortrait } from './portrait.tsx';

/* The AIs as people know them: Claude, ChatGPT, Gemini and the others. Here you see which of them
 * are connected, connect more, and choose one for somebody. */

export interface Ai {
  f: Family;
  /** All ways to connect it. */
  ways: ProviderInfo[];
  ready: ProviderInfo[];
}

export function useAis(): Ai[] {
  const all = useOffice((s) => s.providers);
  return useMemo(() => FAMILIES.map((f) => {
    const ways = f.ids.flatMap((id) => (all[id] ? [all[id]] : []));
    return { f, ways, ready: ways.filter((p) => p.state === 'ready') };
  }).filter((a) => a.ways.length), [all]);
}

/** Connections that work, with the AIs in their usual order. */
export const useReady = (): ProviderInfo[] => useAis().flatMap((a) => a.ready);

/** "Claude" for everything that is Claude. Only a connection without a family has its own name. */
export const aiName = (id: string, label = id): string => {
  const f = familyOf(id);
  return f && f.id !== 'other' ? f.name : (WAYS[id]?.name ?? label);
};
/** "Claude Code, with your Claude plan", and just "with an API key" where the name says nothing new. */
export const wayOf = (id: string): string => {
  const w = WAYS[id];
  return !w ? '' : w.name === aiName(id) || w.name === `${aiName(id)} API` ? w.by : `${w.name}, ${w.by}`;
};

const STATE: Record<ProviderInfo['state'], string> = { ready: 'Ready', needs_setup: 'Not connected', unavailable: 'Not available', error: 'Problem', checking: 'Checking…' };
function State({ p, quiet }: { p: ProviderInfo; quiet?: boolean }) {
  const look = p.state === 'ready' ? 'bg-marker-soft text-marker' : p.state === 'error' || p.state === 'unavailable' ? 'bg-stamp-soft text-stamp' : 'bg-well text-ink2';
  if (quiet && p.state !== 'error') return null;
  return <span className={cx('inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 font-head text-[13.5px] font-medium', look)}>{p.state === 'ready' && <Icon name="check" size={14} strokeWidth={2.4} />}{STATE[p.state]}</span>;
}

/* ---------- which AI somebody runs on ---------- */

/** What answers right now: the AI and its model. Pressing it changes either of them. */
export function AiChip({ e, small, className }: { e: Employee; small?: boolean; className?: string }) {
  const p = useOffice((s) => s.providers[e.provider]), now = useOffice((s) => (e.sessionId ? s.sessions[e.sessionId]?.model : null)), all = useModels(e.provider), may = useCanManage();
  const id = e.model ?? now ?? p?.defaultModel, model = all?.find((m) => m.id === id)?.label ?? id ?? '';
  const inner = (
    <>
      <Crest tool={e.provider} size={small ? 18 : 21} />
      <b className="shrink-0 font-head font-semibold">{aiName(e.provider, p?.label)}</b>
      {model && !small && <span className="truncate">{model}</span>}
      {may && <Icon name="swap" size={16} className="shrink-0 opacity-75" />}
    </>
  );
  const look = cx('inline-flex min-w-0 max-w-full items-center gap-1.5 rounded-full border pl-1 pr-2.5 text-[14px]', small ? 'min-h-7.5 border-rule bg-sheet text-ink' : 'min-h-8 border-black/15 bg-white/70 text-[#1d2740]', className);
  if (!may) return <span className={look}>{inner}</span>;
  return <button type="button" title="Switch the AI or the model" aria-label={`Runs on ${aiName(e.provider, p?.label)}${model ? `, ${model}` : ''}. Switch the AI or the model`} className={cx(look, small ? 'hover:border-pen hover:bg-pen-soft' : 'hover:bg-white')} onClick={() => useUi.setState({ dialog: { kind: 'ai', employeeId: e.id } })}>{inner}</button>;
}

/** Every AI that works, as cards. The one that is chosen now is marked. */
export function AiPick({ value, onChange, need, now, label = 'Runs on' }: { value: string; onChange: (id: string) => void; need?: (p: ProviderInfo) => boolean; now?: string; label?: string }) {
  const ais = useAis(), may = useOffice((s) => isOwner(s.user));
  const shown = ais.flatMap((a) => a.ways.filter((p) => p.id === value || (p.state === 'ready' && (!need || need(p)))));
  const chosen = shown.find((p) => p.id === value);
  return (
    <div className="grid gap-2">
      <div role="radiogroup" aria-label={label} className="grid grid-cols-[repeat(auto-fill,minmax(13rem,1fr))]! gap-1.5">
        {shown.map((p) => (
          <label key={p.id} className={cx('relative flex cursor-pointer items-center gap-2.5 rounded-lg border-2 p-2 has-focus-visible:outline-2 has-focus-visible:outline-pen', p.id === value ? 'border-pen bg-pen-soft' : 'border-rule hover:border-ink3')}>
            <input type="radio" name={label} className="sr-only" checked={p.id === value} onChange={() => onChange(p.id)} />
            <LeadPortrait id={p.id} size={46} />
            <span className="min-w-0 flex-1">
              <span className="flex items-center gap-1.5"><b className="truncate font-head text-[16px] font-semibold">{aiName(p.id, p.label)}</b>{now === p.id && <span className="rounded-full bg-well px-1.5 text-[12.5px] text-ink2">now</span>}</span>
              <span className="line-clamp-2 text-[13.5px] leading-4.5 text-ink2">{wayOf(p.id)}</span>
            </span>
          </label>
        ))}
      </div>
      {!shown.length && <Note tone="needs-you">No AI is connected yet.</Note>}
      {chosen && chosen.state !== 'ready' && chosen.state !== 'checking' && <Note tone="trouble"><Rich text={chosen.detail} /></Note>}
      {may && <Button small look="quiet" icon="plus" className="justify-self-start" onClick={() => connectAi(chosen && chosen.state !== 'ready' ? (familyOf(chosen.id)?.id ?? null) : null)}>{shown.length ? 'Connect another AI' : 'Connect an AI'}</Button>}
    </div>
  );
}

/* ---------- connecting them ---------- */

/** All AIs, and behind each of them the ways to connect it. */
export function AiBoard({ family, onFamily }: { family: string | null; onFamily: (id: string | null) => void }) {
  const ais = useAis(), open = ais.find((a) => a.f.id === family), n = ais.filter((a) => a.ready.length).length;
  if (open) return <One a={open} back={() => onFamily(null)} />;
  return (
    <div className="grid content-start gap-4">
      <p className="text-ink2">{n ? 'Each of them has somebody at the front desk, can be hired, and can take over a conversation. Connect as many as you like.' : 'One is enough to start. Take the one you already have an account for, or OpenCode, which brings free models along.'}</p>
      <ul className="grid grid-cols-[repeat(auto-fill,minmax(19rem,1fr))]! gap-2.5">
        {ais.map((a) => <li key={a.f.id} className="grid"><FamilyCard a={a} onClick={() => onFamily(a.f.id)} /></li>)}
      </ul>
      <p className="text-[14px] text-ink2">Sign-ins stay with the programs themselves. Keys are stored encrypted on your own server and never sent to a browser.</p>
    </div>
  );
}

function FamilyCard({ a, onClick }: { a: Ai; onClick: () => void }) {
  const first = a.ready[0] ?? a.ways[0]!, busy = a.ways.some((p) => p.state === 'checking');
  return (
    <button type="button" onClick={onClick} className={cx('group flex items-start gap-3 rounded-lg border-2 bg-sheet p-3 text-left hover:border-pen', a.ready.length ? 'border-marker/45' : 'border-rule')}>
      <LeadPortrait id={first.id} size={60} className={a.ready.length ? '' : 'opacity-80 saturate-50 group-hover:opacity-100 group-hover:saturate-100'} />
      <span className="grid min-w-0 flex-1 gap-1">
        <span className="flex items-center justify-between gap-2">
          <b className="truncate font-head text-[18px] font-semibold leading-6">{a.f.name}</b>
          {a.ready.length ? <State p={a.ready[0]!} /> : busy ? <State p={first} /> : <span className="shrink-0 font-head text-[14px] font-medium text-pen group-hover:underline">Connect</span>}
        </span>
        <span className="text-[14px] leading-4.5 text-ink2">{a.f.line}</span>
        {a.ready.length > 0 && <span className="flex flex-wrap gap-x-3 gap-y-0.5 text-[13.5px]">{a.ready.map((p) => <span key={p.id} className="inline-flex items-center gap-1"><Crest tool={p.id} size={17} />{WAYS[p.id]?.name ?? p.label}</span>)}</span>}
      </span>
    </button>
  );
}

function One({ a, back }: { a: Ai; back: () => void }) {
  const first = a.ready[0] ?? a.ways[0]!;
  return (
    <div className="grid content-start gap-4">
      <button type="button" onClick={back} className="inline-flex items-center gap-1 justify-self-start rounded text-[15px] text-pen hover:underline"><Icon name="back" size={17} />All AIs</button>
      <div className="flex items-center gap-4">
        <LeadPortrait id={first.id} size={84} />
        <div className="min-w-0"><h2 className="text-[24px]">{a.f.name} <span className="text-[16px] font-normal text-ink2">{a.f.id === 'other' ? '' : `from ${a.f.maker}`}</span></h2><p className="text-ink2">{a.f.line}</p></div>
      </div>
      {a.ways.length > 1 && a.f.id !== 'other' && !a.ready.length && <p>There {a.ways.length === 2 ? 'are two ways' : `are ${a.ways.length} ways`} to connect it. The first one suits most people.</p>}
      {a.ways.map((p, i) => <Connection key={p.id} p={p} open={p.state === 'ready' || (!a.ready.length && i === 0) || a.ways.length === 1} />)}
    </div>
  );
}

const CAN: [keyof ProviderInfo['capabilities'], string][] = [['tools', 'Files and commands'], ['approvals', 'Asks for permission'], ['effort', 'Can be told how hard to think'], ['interrupt', 'Can be interrupted'], ['pause', 'Can be paused between steps'], ['asides', 'Answers questions while working'], ['resumeSessions', 'Continues after a restart'], ['attachExisting', 'Brings its sessions into the office'], ['observe', 'Can watch sessions elsewhere'], ['switchModel', 'Changes the model while running'], ['compact', 'Sums up long conversations'], ['webSearch', 'Searches the web']];

/** One way to connect an AI: whether it works, the next thing to do when it does not, and its settings. */
export function Connection({ p, open: first }: { p: ProviderInfo; open: boolean }) {
  const owner = useOffice((s) => isOwner(s.user)), may = useCanManage(), lead = useOffice((s) => list(s.employees).find((e) => e.role === 'lead' && e.provider === p.id));
  const [open, setOpen] = useState(first), ready = p.state === 'ready', label = WAYS[p.id]?.name ?? p.label;
  /** The page where you sign in, when the browser did not let us open it. */
  const [page, setPage] = useState<{ url: string | null; text: string } | null>(null);
  useEffect(() => {
    if (p.state === 'ready') setPage(null);
  }, [p.state]);
  const prepare = async () => {
    // The window has to be opened by the click itself. Later the browser would block it.
    const win = p.action!.kind === 'signIn' ? window.open('about:blank', '_blank') : null;
    const r = await attempt(() => api.prepare(p.id, p.action!.kind));
    if (!r?.url || !win) win?.close();
    else {
      win.opener = null;
      win.location.replace(r.url);
    }
    if (r) setPage(r);
  };
  const leave = () => useUi.setState({ ais: null, dialog: null });
  return (
    <section aria-label={p.label} className={cx('grid gap-3 rounded-lg border bg-sheet p-4', ready ? 'border-marker/45' : 'border-rule')}>
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex items-center gap-3 text-left">
        <Crest tool={p.id} size={34} />
        <span className="min-w-0 flex-1"><b className="block font-head text-[18px] font-semibold leading-6">{label}</b><span className="text-[14.5px] text-ink2">{WAYS[p.id]?.by}</span></span>
        <State p={p} />
        <Icon name="chevron" className={cx('shrink-0 text-ink2 transition-transform', open && 'rotate-180')} />
      </button>
      {open && (
        <>
          <p className="text-[14.5px] text-ink2">{p.description}</p>
          <p className={cx('font-medium', !ready && p.state !== 'checking' && 'text-stamp')}><Rich text={p.detail} /></p>
          {p.limits.length > 0 && (
            <ul className="grid gap-x-6 gap-y-2 sm:grid-cols-2" aria-label="How much of your plan is used">
              {p.limits.map((l) => <li key={l.label} className="grid gap-1 text-[14.5px]"><span className="flex justify-between gap-2"><span>{l.label}</span><span className="tabular-nums text-ink2">{Math.round(l.usedPercent)}% used</span></span><Meter value={l.usedPercent} max={100} label={`${l.label}, used`} />{l.resetsAt && <span className="text-[13.5px] text-ink2">Starts over {new Date(l.resetsAt).toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' })}</span>}</li>)}
            </ul>
          )}
          {!ready && p.setup.length > 0 && <ol className="grid list-decimal gap-1.5 pl-5">{p.setup.map((s) => <li key={s}><Rich text={s} /></li>)}</ol>}
          {!ready && p.action && owner && <div className="flex flex-wrap items-center gap-3"><Button look="primary" icon={p.action.kind === 'install' ? 'download' : 'link'} onClick={prepare}>{p.action.label}</Button><span className="min-w-0 flex-1 text-[14.5px] text-ink2"><Rich text={p.action.note} /></span></div>}
          {page && !ready && <Note icon="link"><Rich text={page.text} />{page.url && <> <a className="break-all text-pen underline" href={page.url} target="_blank" rel="noreferrer">Open the page</a></>}</Note>}
          {!owner && !ready && <Note icon="eye">Only an owner of this office can connect AIs.</Note>}
          {p.fields.length > 0 && owner && (ready ? <details><summary className="cursor-pointer text-[14.5px] text-ink2">{p.fields.some((f) => f.key === 'apiKey') ? 'Key and default model' : 'Default model'}</summary><div className="mt-2"><Settings p={p} label={label} /></div></details> : <Settings p={p} label={label} />)}
          <details>
            <summary className="cursor-pointer text-[14.5px] text-ink2">What it can do</summary>
            <ul className="mt-2 grid gap-x-6 gap-y-0.5 text-[14.5px] sm:grid-cols-2">{CAN.map(([k, text]) => <li key={k} className={cx('flex items-center gap-1.5', !p.capabilities[k] && 'text-ink3')}><Icon name={p.capabilities[k] ? 'check' : 'close'} size={15} className={p.capabilities[k] ? 'text-marker' : ''} /><span>{text}{p.capabilities[k] ? '' : <span className="sr-only">: no</span>}</span></li>)}</ul>
          </details>
          <div className="flex flex-wrap items-center gap-2">
            {ready && lead && <Button small look="primary" icon="chat" onClick={() => (leave(), visit(lead.id))}>Say hello to {lead.name}</Button>}
            {ready && may && <Button small icon="person" onClick={() => useUi.setState({ ais: null, dialog: { kind: 'hire', provider: p.id } })}>Hire someone with it</Button>}
            {may && <Button small look={ready ? 'quiet' : 'plain'} icon="redo" onClick={() => attempt(() => api.checkProvider(p.id), (r) => (r.state === 'ready' ? `${label} is ready` : null))}>Check again</Button>}
            {p.docsUrl && <a className="inline-flex min-h-8 items-center px-1 text-[14.5px] text-pen underline" href={p.docsUrl} target="_blank" rel="noreferrer">Documentation</a>}
          </div>
        </>
      )}
    </section>
  );
}

/** The key, the address and the default model. */
function Settings({ p, label }: { p: ProviderInfo; label: string }) {
  const [v, setV] = useState<Record<string, string>>({});
  const changed = p.fields.filter((f) => v[f.key] !== undefined && v[f.key] !== (f.secret ? '' : (f.value ?? '')));
  const save = async (e: FormEvent) => {
    e.preventDefault();
    const r = await attempt(() => api.setProvider(p.id, Object.fromEntries(changed.map((f) => [f.key, v[f.key]!.trim()]))));
    if (!r) return;
    setV({});
    toast(r.state === 'ready' ? { tone: 'done', title: `${label} is ready` } : { tone: 'trouble', title: `Saved, but ${label} is not ready`, body: r.detail }, 7000);
  };
  const remove = () => ask({ title: `Remove the key of ${label}?`, body: 'Everybody who runs on it stops working until there is a new key.', action: 'Remove key', danger: true, run: () => attempt(() => api.setProvider(p.id, { apiKey: null }), 'The key was removed').then(() => undefined) });
  const hint = (f: ProviderInfo['fields'][number]): ReactNode => (f.secret && f.value ? <>A key is stored: {f.value}. <button type="button" className="underline" onClick={remove}>Remove it</button></> : undefined);
  return (
    <form onSubmit={save} className="grid gap-3">
      {p.fields.map((f) => (
        <Field key={f.key} label={f.label} hint={hint(f)}>
          {(id) => <input id={id} className="field font-mono text-[14px]!" type={f.secret ? 'password' : 'text'} autoComplete="off" spellCheck={false} placeholder={f.secret && f.value ? 'Enter a new key to replace it' : f.placeholder} value={v[f.key] ?? (f.secret ? '' : (f.value ?? ''))} onChange={(e) => setV({ ...v, [f.key]: e.target.value })} />}
        </Field>
      ))}
      {changed.length > 0 && <Button look="primary" type="submit" className="justify-self-start">Save and check</Button>}
    </form>
  );
}

/** The AIs that are there, as a row of faces. */
export function AiFaces({ size = 34 }: { size?: number }) {
  const ready = useReady();
  return <span className="flex flex-wrap items-center gap-1" role="group" aria-label="Your AIs">{ready.map((p) => <span key={p.id} title={p.label} className="rounded-md" style={{ boxShadow: `0 0 0 1.5px ${crestFor(p.id).color}` }}><LeadPortrait id={p.id} size={size} /></span>)}</span>;
}
