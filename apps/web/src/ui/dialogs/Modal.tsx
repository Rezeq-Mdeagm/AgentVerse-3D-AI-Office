import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { ApiFailure } from '../../net/api.ts';
import { useUi } from '../../state/ui.ts';
import { Button, IconButton, Rich, cx } from '../kit.tsx';

/** A modal built on the browser's own dialog, so focus stays inside and Escape closes it. */
export function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current!;
    if (d.open) return;
    d.showModal();
    // The browser would pick the close button. The first thing to fill in or to press is more useful.
    d.querySelector<HTMLElement>('form input:not([type=hidden], [type=checkbox], [type=radio]), form textarea, [data-first], input[type=search]')?.focus();
  }, []);
  return (
    <dialog ref={ref} aria-label={title} onCancel={(e) => {
      e.preventDefault();
      onClose();
    }} onKeyDown={(e) => e.stopPropagation()} onPointerDown={(e) => e.target === ref.current && onClose()} className={cx('m-auto max-h-[92dvh] w-[calc(100vw-1.5rem)] overflow-hidden rounded-lg bg-sheet p-0 text-ink shadow-win backdrop:bg-[#0f1522]/55', wide ? 'max-w-[760px]' : 'max-w-[520px]')}>
      <div className="flex max-h-[92dvh] flex-col">
        <header className="flex items-center justify-between gap-3 border-b border-rule py-2.5 pl-5 pr-2.5"><h2 className="text-[20px]">{title}</h2><IconButton icon="close" label="Close" onClick={onClose} /></header>
        {children}
      </div>
    </dialog>
  );
}

export const closeDialog = (): void => useUi.setState({ dialog: null });

/** A form in a modal. It stays open with the reason when the server refuses. */
export function DialogForm({ title, action, busyText, onSubmit, children, wide, extra, look = 'primary', disabled }: { title: string; action: string; busyText?: string; onSubmit: () => Promise<unknown>; children: ReactNode; wide?: boolean; extra?: ReactNode; look?: 'primary' | 'danger'; disabled?: boolean }) {
  const [busy, setBusy] = useState(false), [error, setError] = useState<ApiFailure | null>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await onSubmit();
      closeDialog();
    } catch (x) {
      setError(x as ApiFailure);
      setBusy(false);
    }
  };
  return (
    <Modal title={title} onClose={closeDialog} wide={wide ?? false}>
      <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col">
        <div className="grid min-h-0 flex-1 content-start gap-4 overflow-y-auto px-5 py-4">{children}</div>
        <footer className="grid gap-2 border-t border-rule bg-well px-5 py-3">
          {error && <p role="alert" className="text-stamp"><Rich text={error.message} />{error.hint && <span className="block text-ink2"><Rich text={error.hint} /></span>}</p>}
          <div className="flex flex-wrap items-center justify-end gap-2">
            {extra && <div className="mr-auto">{extra}</div>}
            <Button look="quiet" onClick={closeDialog}>Cancel</Button>
            <Button look={look} type="submit" disabled={busy || disabled}>{busy ? (busyText ?? 'One moment…') : action}</Button>
          </div>
        </footer>
      </form>
    </Modal>
  );
}
