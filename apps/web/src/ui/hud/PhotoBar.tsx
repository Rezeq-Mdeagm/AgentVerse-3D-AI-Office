import type { MouseEvent } from 'react';
import { LOOKS, sayCheese, takePhoto, togglePhoto, usePhoto, type Look } from '../../game/engine/photo.ts';
import { cuts } from '../../game/scene/Building.tsx';
import { keyName, usePrefs } from '../../state/prefs.ts';
import { Icon } from '../icons.tsx';
import { Key, cx } from '../kit.tsx';

/** What you see through the camera in your hands, and its buttons. Nothing of this is on the photo. */
export function PhotoBar() {
  const { look, walls, busy } = usePhoto(), keys = usePrefs((s) => s.keys);
  const up = walls ? walls === 'up' : !cuts.now.some((x) => x > 0.5);
  // After a click with the mouse the keys belong to the camera again. Otherwise Space would press the same button once more.
  const letGo = (e: MouseEvent) => e.detail > 0 && (document.activeElement as HTMLElement | null)?.blur();
  const side = 'inline-flex min-h-10 items-center justify-center gap-2 whitespace-nowrap rounded-lg px-2 sm:px-3 font-head text-[15px] font-medium text-white hover:bg-white/15';
  return (
    <>
      <div aria-hidden className={cx('absolute inset-5 transition-opacity sm:inset-8', busy && 'opacity-0')}>
        {['left-0 top-0 border-l-2 border-t-2', 'right-0 top-0 border-r-2 border-t-2', 'bottom-0 left-0 border-b-2 border-l-2', 'bottom-0 right-0 border-b-2 border-r-2'].map((c) => <span key={c} className={cx('absolute size-9 border-white/85 drop-shadow-[0_0_2px_rgb(15_21_34/0.8)]', c)} />)}
      </div>
      {busy && <div aria-hidden className="photo-flash absolute inset-0 bg-white" />}
      <p className="absolute inset-x-0 top-9 mx-auto w-fit max-w-[calc(100%-7rem)] rounded-lg bg-[#0f1522]/80 px-3.5 py-1.5 text-center text-[14.5px] text-white [@media(pointer:coarse)]:hidden">{[keys.forward, keys.left, keys.back, keys.right].map(keyName).join(' ')} flies the camera, {keyName(keys.run)} makes it faster. Drag to look around, scroll to zoom.</p>
      <button type="button" aria-label="Put the camera away" title={`Put the camera away (${keyName(keys.menu)})`} onClick={togglePhoto} className="pointer-events-auto absolute right-8 top-8 grid size-11 place-items-center rounded-full bg-[#0f1522]/80 text-white hover:bg-[#0f1522] sm:right-11 sm:top-11"><Icon name="close" /></button>
      <div onClick={letGo} className="absolute inset-x-0 bottom-9 grid justify-items-center gap-2.5 px-3 sm:bottom-11">
        <div role="radiogroup" aria-label="Look" className="pointer-events-auto flex flex-wrap justify-center gap-0.5 rounded-xl bg-[#0f1522]/80 p-1">
          {(Object.keys(LOOKS) as Look[]).map((id) => <button key={id} type="button" role="radio" aria-checked={look === id} onClick={() => usePhoto.setState({ look: id })} className={cx('min-h-8 rounded-lg px-3 font-head text-[14px] font-medium', look === id ? 'bg-white text-[#1d2740]' : 'text-white hover:bg-white/15')}>{LOOKS[id].label}</button>)}
        </div>
        <div className="pointer-events-auto grid grid-cols-[1fr_auto_1fr]! items-center gap-2 rounded-2xl bg-[#0f1522]/80 px-3 py-2">
          <button type="button" onClick={sayCheese} className={side}><Icon name="people" />Say cheese</button>
          <button type="button" aria-label="Take the photo" title={`Take the photo (${keyName(keys.jump)})`} disabled={busy} onClick={() => void takePhoto()} className="group mx-2 grid size-16 place-items-center rounded-full border-[3px] border-white"><span className="size-12 rounded-full bg-white transition-transform group-hover:scale-105 group-active:scale-90 group-disabled:scale-75" /></button>
          <button type="button" aria-pressed={up} onClick={() => usePhoto.setState({ walls: up ? 'down' : 'up' })} className={side}><Icon name="building" />{up ? 'Walls down' : 'Walls up'}</button>
        </div>
        <p className="text-[14px] text-white [text-shadow:0_1px_4px_rgb(15_21_34/0.95)] [@media(pointer:coarse)]:hidden"><Key>{keyName(keys.jump)}</Key> takes the photo</p>
      </div>
    </>
  );
}
