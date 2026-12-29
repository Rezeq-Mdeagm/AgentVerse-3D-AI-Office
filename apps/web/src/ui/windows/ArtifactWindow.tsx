import { useEffect, useMemo, useState } from 'react';
import { formatBytes, type Artifact, type ArtifactVersion } from '@agentverse/shared';
import { ApiFailure, api } from '../../net/api.ts';
import { useCanManage, useOffice } from '../../state/office.ts';
import { attempt, closeWindow, type Win } from '../../state/ui.ts';
import { Code } from '../code.tsx';
import { Icon } from '../icons.tsx';
import { Button, Choice, Markdown, cx } from '../kit.tsx';
import { Note, PersonLink } from '../parts.tsx';
import { KIND_ICON, REVIEW_LABEL } from './Monitors.tsx';
import { Frame } from './Windows.tsx';


/** A finished file: look at it, then approve it, reject it or ask for changes. */
export function ArtifactWindow({ w, narrow }: { w: Win; narrow: boolean }) {
  const a = useOffice((s) => s.artifacts[w.ref]);
  useEffect(() => {
    if (!a) closeWindow(w.id);
  }, [a, w.id]);
  if (!a) return null;
  return (
    <Frame w={w} narrow={narrow} title={a.title} barClass="border-b border-rule bg-well py-1.5" bar={
      <div className="flex min-w-0 items-center gap-2.5 pl-3">
        <Icon name={KIND_ICON[a.kind]} className="shrink-0 text-ink2" />
        <div className="min-w-0">
          <h2 className="truncate text-[17px]">{a.title}</h2>
          <p className="truncate text-[13.5px] text-ink2" title={a.path}>{a.path}, {formatBytes(a.size)}</p>
        </div>
      </div>
    }>
      <ArtifactView a={a} />
    </Frame>
  );
}

/** Its versions, the file itself, and your decision. In a window or on the phone. */
export function ArtifactView({ a }: { a: Artifact }) {
  const [version, setVersion] = useState<number | null>(null), [versions, setVersions] = useState<ArtifactVersion[]>([]);
  useEffect(() => {
    void api.versions(a.id).then(setVersions, () => undefined);
  }, [a.id, a.version]);
  const v = version ?? a.version;
  return (
    <>
      <div className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2 border-b border-rule px-3 py-2 text-[14.5px]">
        <span>By <PersonLink id={a.employeeId} /></span>
        {versions.length > 1 && (
          <label className="flex items-center gap-1.5">Version
            <select className="rounded border border-rule bg-sheet px-1.5 py-0.5" value={v} onChange={(e) => setVersion(+e.target.value === a.version ? null : +e.target.value)}>
              {[...versions].sort((p, q) => q.version - p.version).map((x) => <option key={x.version} value={x.version}>{x.version}{x.version === a.version ? ' (newest)' : ''}, {new Date(x.createdAt).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' })}</option>)}
            </select>
          </label>
        )}
        <a className="ml-auto inline-flex items-center gap-1 text-pen underline" href={api.contentUrl(a.id, v, true)} download><Icon name="download" size={16} />Download</a>
      </div>
      <div className="min-h-0 flex-1 overflow-auto"><Preview key={`${a.id}:${v}`} a={a} v={v} /></div>
      <ReviewBar a={a} />
    </>
  );
}

function ReviewBar({ a }: { a: Artifact }) {
  const may = useCanManage();
  const [mode, setMode] = useState<'changes_requested' | 'rejected' | null>(null), [note, setNote] = useState('');
  const send = (status: Artifact['reviewStatus'], text: string, n?: string) => attempt(() => api.review(a.id, status, n), text).then((r) => {
    if (r) {
      setMode(null);
      setNote('');
    }
  });
  return (
    <footer className="grid shrink-0 gap-2 border-t border-rule bg-well px-3 py-2.5">
      {a.summary && <p className="text-[14.5px]">{a.summary}</p>}
      {a.reviewStatus !== 'unreviewed' && <p className={cx('text-[14.5px]', a.reviewStatus === 'approved' ? 'text-marker' : 'text-stamp')}>{REVIEW_LABEL[a.reviewStatus]}{a.reviewNote ? `: ${a.reviewNote}` : ''}</p>}
      {may && (mode ? (
        <form className="grid gap-2" onSubmit={(e) => {
          e.preventDefault();
          void send(mode, mode === 'rejected' ? 'Rejected' : 'Your changes were sent', note.trim() || undefined);
        }}>
          <label className="grid gap-1 text-[14.5px]">{mode === 'rejected' ? 'Why? The agent reads this with its next message.' : 'What should change? This is sent to the agent now.'}
            <textarea className="field min-h-18" autoFocus maxLength={4000} required={mode === 'changes_requested'} value={note} onChange={(e) => setNote(e.target.value)} />
          </label>
          <div className="flex gap-2">
            <Button small look={mode === 'rejected' ? 'danger' : 'primary'} type="submit" disabled={mode === 'changes_requested' && !note.trim()}>{mode === 'rejected' ? 'Reject' : 'Send changes'}</Button>
            <Button small look="quiet" onClick={() => setMode(null)}>Back</Button>
          </div>
        </form>
      ) : (
        <div className="flex flex-wrap gap-2">
          {a.reviewStatus !== 'approved' && <Button small look="yes" icon="check" onClick={() => send('approved', `"${a.title}" is approved`)}>Approve</Button>}
          <Button small icon="pen" onClick={() => setMode('changes_requested')}>Ask for changes</Button>
          {a.reviewStatus !== 'rejected' && <Button small look="danger" onClick={() => setMode('rejected')}>Reject</Button>}
          {a.reviewStatus !== 'unreviewed' && <Button small look="quiet" onClick={() => send('unreviewed', 'The review was removed')}>Remove review</Button>}
        </div>
      ))}
    </footer>
  );
}

/* ---------- previews ---------- */

const MAX_TEXT = 2_000_000;

function Preview({ a, v }: { a: Artifact; v: number }) {
  if (a.kind === 'image') return <Picture a={a} v={v} />;
  if (a.kind === 'video') return <video controls className="mx-auto max-h-full" src={api.contentUrl(a.id, v)} />;
  if (a.kind === 'audio') return <div className="grid h-full place-items-center p-6"><audio controls src={api.contentUrl(a.id, v)} /></div>;
  if (a.mime === 'application/pdf') return <Note icon="file">PDF files open after you download them.</Note>;
  if (a.kind === 'web') return <Page a={a} v={v} />;
  if (a.kind === 'file' && !/^text\/|json|xml|javascript/.test(a.mime)) return <div className="p-4"><Note icon="file">This kind of file cannot be shown here. Download it to open it.</Note></div>;
  if (a.size > MAX_TEXT) return <div className="p-4"><Note icon="file">This file is too large to show here. Download it to open it.</Note></div>;
  return <Text a={a} v={v} />;
}

function Picture({ a, v }: { a: Artifact; v: number }) {
  const [real, setReal] = useState(false), [broken, setBroken] = useState(false);
  if (broken) return <div className="p-4"><Note tone="trouble">This picture could not be shown. Try downloading it.</Note></div>;
  return (
    <button type="button" onClick={() => setReal(!real)} title={real ? 'Fit into the window' : 'Show at full size'} className={cx('grid min-h-full w-full place-items-center bg-[repeating-conic-gradient(#e8edf4_0_25%,#ffffff_0_50%)] bg-[length:20px_20px]', real ? 'cursor-zoom-out' : 'cursor-zoom-in')}>
      <img src={api.contentUrl(a.id, v)} alt={a.title} onError={() => setBroken(true)} className={real ? 'max-w-none' : 'max-h-[calc(100vh-17rem)] max-w-full object-contain'} />
    </button>
  );
}

function useText(a: Artifact, v: number): { text: string | null; error: ApiFailure | null } {
  const [r, set] = useState<{ text: string | null; error: ApiFailure | null }>({ text: null, error: null });
  useEffect(() => {
    let alive = true;
    api.text(a.id, v).then((text) => alive && set({ text, error: null }), (error) => alive && set({ text: null, error }));
    return () => void (alive = false);
  }, [a.id, v]);
  return r;
}

function Text({ a, v }: { a: Artifact; v: number }) {
  const { text, error } = useText(a, v);
  const md = /\.(md|markdown)$/i.test(a.path), table = /\.(csv|tsv)$/i.test(a.path);
  const [raw, setRaw] = useState(false);
  if (error) return <div className="p-4"><Note tone="trouble">{error.message} {error.hint}</Note></div>;
  if (text === null) return <p className="p-4 text-ink2">Loading…</p>;
  return (
    <>
      {(md || table) && <div className="sticky top-0 z-10 border-b border-rule bg-sheet px-3 py-2"><Choice label="View" value={raw ? 'raw' : 'nice'} options={[{ id: 'nice', label: md ? 'Document' : 'Table' }, { id: 'raw', label: 'Text' }]} onChange={(x) => setRaw(x === 'raw')} /></div>}
      {md && !raw ? <Markdown text={text} className="mx-auto max-w-[72ch] p-5" /> : table && !raw ? <Table text={text} tab={/\.tsv$/i.test(a.path)} /> : <div className="min-h-full bg-carbon py-3 pl-2"><Code text={text} path={a.path} /></div>}
    </>
  );
}

/** Reads quoted fields too, which a plain split on commas would break. */
function readCsv(text: string, sep: string): string[][] {
  const rows: string[][] = [[]];
  let cell = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') cell += text[++i];
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === sep || c === '\n') {
      rows[rows.length - 1]!.push(cell.replace(/\r$/, ''));
      cell = '';
      if (c === '\n') rows.push([]);
    } else cell += c;
  }
  if (cell || rows[rows.length - 1]!.length) rows[rows.length - 1]!.push(cell);
  return rows.filter((r) => r.length);
}
function Table({ text, tab }: { text: string; tab: boolean }) {
  const rows = useMemo(() => readCsv(text, tab ? '\t' : ','), [text, tab]);
  const [head, ...body] = rows;
  return (
    <div className="p-3">
      <table className="text-[14.5px]">
        <thead><tr>{head?.map((c, i) => <th key={i} className="sticky top-0 whitespace-nowrap border-b-2 border-rule bg-sheet px-2.5 py-1.5 text-left font-head font-medium">{c}</th>)}</tr></thead>
        <tbody>{body.slice(0, 500).map((r, i) => <tr key={i} className="even:bg-well">{r.map((c, k) => <td key={k} className={cx('px-2.5 py-1', /^-?[\d.,]+%?$/.test(c) && 'text-right tabular-nums')}>{c}</td>)}</tr>)}</tbody>
      </table>
      {body.length > 500 && <p className="p-2 text-ink2">The first 500 of {body.length} rows. Download the file to see all of them.</p>}
    </div>
  );
}

/** A page made by an agent. It runs in a sandbox without cookies, without network and without access to the office. */
function Page({ a, v }: { a: Artifact; v: number }) {
  const newest = v === a.version;
  const [show, setShow] = useState<'page' | 'source'>(newest ? 'page' : 'source'), [url, setUrl] = useState<string | null>(null), [phone, setPhone] = useState(false);
  useEffect(() => {
    if (newest) void attempt(() => api.preview(a.id)).then((r) => r && setUrl(r.url));
  }, [a.id, v, newest]);
  return (
    <div className="flex h-full flex-col">
      <div className="flex flex-wrap items-center gap-3 border-b border-rule px-3 py-2">
        <Choice label="View" value={show} options={[{ id: 'page', label: 'Page' }, { id: 'source', label: 'Source' }]} onChange={setShow} />
        {show === 'page' && newest && <Choice label="Width" value={phone ? 'phone' : 'desk'} options={[{ id: 'desk', label: 'Desktop' }, { id: 'phone', label: 'Phone' }]} onChange={(x) => setPhone(x === 'phone')} />}
      </div>
      {show === 'source' ? <div className="min-h-0 flex-1 overflow-auto"><Text a={a} v={v} /></div> : !newest ? <div className="p-4"><Note icon="clock">Only the newest version can be shown as a page. The source of this version is available.</Note></div> : url ? <div className="grid min-h-0 flex-1 bg-well"><iframe key={url} title={a.title} src={url} sandbox="allow-scripts" referrerPolicy="no-referrer" className={cx('size-full border-0 bg-white', phone && 'mx-auto max-w-[390px]')} /></div> : <p className="p-4 text-ink2">Loading…</p>}
    </div>
  );
}
