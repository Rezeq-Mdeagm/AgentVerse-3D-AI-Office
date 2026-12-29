import { useCallback, useEffect, useRef, useState, type ClipboardEvent, type HTMLAttributes, type ReactNode } from 'react';
import { formatBytes, type Attachment } from '@agentverse/shared';
import { api } from '../net/api.ts';
import { useCanManage } from '../state/office.ts';
import { handFiles, problem, toast } from '../state/ui.ts';
import { Icon } from './icons.tsx';
import { cx } from './kit.tsx';

const MOST = 20, LARGEST = 30 * 1024 * 1024;

export interface Pending {
  key: number;
  name: string;
  size: number;
  /** A small picture of it, for images. */
  picture: string | null;
  done: Attachment | null;
}
export interface Attachments {
  items: Pending[];
  ids: string[];
  /** Something is still on its way to the server. */
  busy: boolean;
  add(files: Iterable<File>): void;
  remove(key: number): void;
  clear(): void;
}

let next = 1;
/** Files for a message or a task. They travel to the server as soon as you add them. */
export function useAttachments(first: Attachment[] = []): Attachments {
  const [items, set] = useState<Pending[]>(() => first.map((a) => ({ key: next++, name: a.name, size: a.size, picture: a.mime.startsWith('image/') ? api.attachmentUrl(a.id) : null, done: a })));
  const now = useRef(items);
  now.current = items;
  const add = useCallback((files: Iterable<File>) => {
    const all = [...files];
    if (now.current.length + all.length > MOST) return toast({ tone: 'trouble', title: `At most ${MOST} files at once` });
    for (const f of all) {
      if (f.size > LARGEST) {
        toast({ tone: 'trouble', title: `${f.name} is larger than ${formatBytes(LARGEST)}`, body: 'Put it into the project folder instead. Agents can read it there.' }, 9000);
        continue;
      }
      const key = next++, name = f.name || 'Picture.png';
      set((s) => [...s, { key, name, size: f.size, picture: f.type.startsWith('image/') ? URL.createObjectURL(f) : null, done: null }]);
      api.attach(f).then((done) => set((s) => s.map((x) => (x.key === key ? { ...x, done } : x))), (e) => {
        problem(e);
        set((s) => s.filter((x) => x.key !== key));
      });
    }
  }, []);
  const drop = (p: Pending) => void (p.picture?.startsWith('blob:') && URL.revokeObjectURL(p.picture));
  useEffect(() => () => now.current.forEach(drop), []);
  return {
    items, add, ids: items.flatMap((i) => (i.done ? [i.done.id] : [])), busy: items.some((i) => !i.done),
    remove: (key) => set((s) => s.filter((x) => (x.key === key ? (drop(x), false) : true))),
    clear: () => set((s) => (s.forEach(drop), [])),
  };
}

/** Files that are pasted go along, whether they come from a folder or as a picture of the screen. */
export const onPasteFiles = (a: Attachments) => (e: ClipboardEvent): void => {
  if (!e.clipboardData.files.length) return;
  e.preventDefault();
  a.add(e.clipboardData.files);
};
export const holdsFiles = (e: { dataTransfer: DataTransfer | null }): boolean => !!e.dataTransfer?.types.includes('Files');
/** A file that misses its target would make the browser leave the office and show the file instead. */
export function useNoStrayFiles(): void {
  useEffect(() => {
    const stop = (e: DragEvent) => {
      if (e.defaultPrevented || !holdsFiles(e)) return;
      e.preventDefault();
      e.dataTransfer!.dropEffect = 'none';
    };
    window.addEventListener('dragover', stop);
    window.addEventListener('drop', stop);
    return () => {
      window.removeEventListener('dragover', stop);
      window.removeEventListener('drop', stop);
    };
  }, []);
}
/** Lets files fall on somebody, for example on a name in a list. */
export function useDropFor(id: string): { over: boolean; on: Pick<HTMLAttributes<HTMLElement>, 'onDragOver' | 'onDragLeave' | 'onDrop'> } {
  const [over, setOver] = useState(false), may = useCanManage();
  return {
    over,
    on: may ? {
      onDragOver: (e) => {
        if (!holdsFiles(e)) return;
        e.preventDefault();
        e.stopPropagation();
        e.dataTransfer.dropEffect = 'copy';
        setOver(true);
      },
      onDragLeave: (e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setOver(false),
      onDrop: (e) => {
        if (!holdsFiles(e)) return;
        e.preventDefault();
        e.stopPropagation();
        setOver(false);
        handFiles(id, [...e.dataTransfer.files]);
      },
    } : {},
  };
}

/** Takes files that are dropped anywhere on what it surrounds. */
export function DropZone({ a, children, className, text }: { a: Attachments; children: ReactNode; className?: string; text: string }) {
  const [over, setOver] = useState(false);
  return (
    <div
      className={cx('relative', className)}
      onDragOver={(e) => {
        if (!holdsFiles(e)) return;
        e.preventDefault();
        e.stopPropagation();
        setOver(true);
      }}
      onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setOver(false)}
      onDrop={(e) => {
        if (!holdsFiles(e)) return;
        e.preventDefault();
        e.stopPropagation();
        setOver(false);
        a.add(e.dataTransfer.files);
      }}
    >
      {children}
      {over && <div className="pointer-events-none absolute inset-1.5 z-10 grid place-items-center rounded-lg border-2 border-dashed border-pen bg-pen-soft/90 font-head text-[18px] font-medium text-pen">{text}</div>}
    </div>
  );
}

export function AttachButton({ a, className, label }: { a: Attachments; className?: string; label?: string }) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <button type="button" aria-label={label ? undefined : 'Attach files'} title="Attach files. You can also paste or drop them here." onClick={() => input.current?.click()} className={cx('inline-flex items-center justify-center gap-1.5 rounded-md border border-rule bg-sheet font-head text-[14px] font-medium text-ink2 hover:text-ink', label ? 'min-h-8 px-2.5' : 'size-9.5', className)}><Icon name="clip" size={label ? 16 : 20} />{label}</button>
      <input ref={input} type="file" multiple hidden aria-label="Files to attach" onChange={(e) => {
        a.add(e.target.files ?? []);
        e.target.value = '';
      }} />
    </>
  );
}

export function AttachList({ a }: { a: Attachments }) {
  if (!a.items.length) return null;
  return (
    <ul className="flex flex-wrap gap-1.5" aria-label="Attached files">
      {a.items.map((i) => (
        <li key={i.key} className={cx('flex max-w-full items-center gap-2 rounded-md border border-rule bg-sheet py-1 pl-1.5 pr-1', !i.done && 'is-busy')}>
          {i.picture ? <img src={i.picture} alt="" className="size-8 rounded object-cover" /> : <Icon name="file" size={18} className="shrink-0 text-ink2" />}
          <span className="min-w-0"><span className="block max-w-44 truncate text-[14px] leading-4.5">{i.name}</span><span className="block text-[12.5px] leading-4 text-ink2">{i.done ? formatBytes(i.size) : 'Uploading…'}</span></span>
          <button type="button" aria-label={`Remove ${i.name}`} title="Remove" onClick={() => a.remove(i.key)} className="grid size-7 shrink-0 place-items-center rounded text-ink2 hover:bg-well hover:text-ink"><Icon name="close" size={15} /></button>
        </li>
      ))}
    </ul>
  );
}

/** Files that already went along with a message or a task. */
export function FileChips({ files, className }: { files: Attachment[]; className?: string }) {
  if (!files.length) return null;
  return (
    <ul className={cx('flex flex-wrap gap-1.5', className)}>
      {files.map((f) => (
        <li key={f.id}>
          <a href={api.attachmentUrl(f.id)} target="_blank" rel="noreferrer" title={`${f.name}, ${formatBytes(f.size)}`} className="flex max-w-60 items-center gap-1.5 overflow-hidden rounded-md border border-rule bg-sheet text-[14px] hover:border-pen">
            {f.mime.startsWith('image/') && f.mime !== 'image/svg+xml' ? <img src={api.attachmentUrl(f.id)} alt={f.name} loading="lazy" className="h-24 max-w-60 object-cover" /> : <span className="flex min-w-0 items-center gap-1.5 px-2 py-1"><Icon name="file" size={16} className="shrink-0 text-ink2" /><span className="truncate">{f.name}</span></span>}
          </a>
        </li>
      ))}
    </ul>
  );
}
