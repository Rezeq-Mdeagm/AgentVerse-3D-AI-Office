import { useEffect, useMemo, useRef } from 'react';
import { LOOKS, asFile, develop, usePhoto, type Look } from '../../game/engine/photo.ts';
import { useOffice } from '../../state/office.ts';
import { toast } from '../../state/ui.ts';
import { useReady } from '../ais.tsx';
import { Button, Choice, Switch } from '../kit.tsx';
import { Modal, closeDialog } from './Modal.tsx';

const two = (n: number): string => String(n).padStart(2, '0');
const fileName = (d = new Date()): string => `office-${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}-${two(d.getHours())}${two(d.getMinutes())}${two(d.getSeconds())}.png`;

/** The photo you have just taken. It never leaves this computer, unless you take it somewhere. */
export default function Photo() {
  const { shot, look, card } = usePhoto(), company = useOffice((s) => s.settings.companyName), ready = useReady();
  const ais = ready.map((a) => a.id).join(' '), frame = useRef<HTMLDivElement>(null);
  const picture = useMemo(() => shot && develop(shot, look, card ? { company, date: new Date().toLocaleDateString([], { day: 'numeric', month: 'long', year: 'numeric' }), ais: ais ? ais.split(' ').slice(0, 9) : [] } : null), [shot, look, card, company, ais]);
  useEffect(() => {
    if (!picture) return;
    picture.className = 'max-h-[50dvh] max-w-full';
    frame.current?.replaceChildren(picture);
  }, [picture]);
  // A picture takes a lot of memory.
  useEffect(() => () => usePhoto.setState({ shot: null }), []);
  if (!picture) return null;
  const save = async () => {
    const a = document.createElement('a'), url = URL.createObjectURL(await asFile(picture));
    a.href = url;
    a.download = fileName();
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  };
  const copy = async () => {
    try {
      // The picture is made while the browser still knows that you pressed the button.
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': asFile(picture) })]);
      toast({ tone: 'done', title: 'The photo is copied', body: 'Paste it into a message or a document.' }, 4000);
    } catch {
      toast({ tone: 'trouble', title: 'Your browser did not let me copy it', body: 'Save the photo instead.' }, 5000);
    }
  };
  const share = async () => {
    const file = new File([await asFile(picture)], fileName(), { type: 'image/png' });
    await navigator.share({ files: [file] }).catch(() => undefined);
  };
  const canCopy = typeof ClipboardItem !== 'undefined' && !!navigator.clipboard, canShare = matchMedia('(pointer: coarse)').matches && !!navigator.canShare?.({ files: [new File([], 'a.png', { type: 'image/png' })] });
  return (
    <Modal wide title="Your photo" onClose={closeDialog}>
      <div className="grid min-h-0 auto-rows-max gap-4 overflow-y-auto px-5 py-4">
        <div ref={frame} role="img" aria-label="The photo you have taken" className="grid justify-items-center rounded-md bg-well p-3 [&>canvas]:shadow-win" />
        <div className="grid gap-3">
          <Choice label="Look" value={look} options={(Object.keys(LOOKS) as Look[]).map((id) => ({ id, label: LOOKS[id].label }))} onChange={(v) => usePhoto.setState({ look: v })} />
          <Switch label="As a postcard" hint="With the name of your company, the date and your AIs." checked={card} onChange={(v) => usePhoto.setState({ card: v })} />
        </div>
      </div>
      <footer className="flex flex-wrap items-center justify-end gap-2 border-t border-rule bg-well px-5 py-3">
        <Button look="quiet" icon="camera" className="mr-auto" onClick={closeDialog}>Take another</Button>
        {canShare && <Button icon="send" onClick={share}>Share</Button>}
        {canCopy && <Button icon="file" onClick={copy}>Copy</Button>}
        <Button look="primary" icon="download" data-first onClick={save}>Save the photo</Button>
      </footer>
    </Modal>
  );
}
