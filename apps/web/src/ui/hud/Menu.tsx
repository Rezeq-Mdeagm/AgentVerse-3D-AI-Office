import { input } from '../../game/engine/input.ts';
import { api } from '../../net/api.ts';
import { useOffice } from '../../state/office.ts';
import { KEY_LABEL, keyName, setPref, usePrefs, type ActionKey } from '../../state/prefs.ts';
import { attempt, go, openSettings, useUi } from '../../state/ui.ts';
import { Icon, type IconName } from '../icons.tsx';
import { Key, Slider } from '../kit.tsx';
import { Modal } from '../dialogs/Modal.tsx';
import { Wordmark } from '../wordmark.tsx';

/** What Escape opens. The office goes on while it is here: agents do not pause when you do. */
export function Menu() {
  const open = useUi((s) => s.menu), view = useUi((s) => s.view), keys = usePrefs((s) => s.keys), volume = usePrefs((s) => s.volume), user = useOffice((s) => s.user);
  if (!open) return null;
  const close = () => useUi.setState({ menu: false });
  const items: { icon: IconName; label: string; run: () => void }[] = [
    view === 'office' ? { icon: 'play', label: 'Back to the office', run: () => (close(), input.capture()) } : { icon: 'close', label: 'Close the menu', run: close },
    view === 'office' ? { icon: 'board', label: 'Dashboard', run: () => go('desk') } : { icon: 'building', label: 'Walk through the office', run: () => go('office') },
    { icon: 'map', label: 'Change the office', run: () => go('desk', 'office') },
    { icon: 'gear', label: 'Settings', run: () => openSettings('agents') },
    { icon: 'leave', label: 'Sign out', run: () => void attempt(() => api.logout()).then(() => location.assign('/')) },
  ];
  return (
    <Modal title="Menu" onClose={close} wide>
      <div className="grid gap-6 overflow-y-auto p-5 sm:grid-cols-[1fr_1.15fr]">
        <div className="grid content-start gap-1">
          <Wordmark className="mb-3 text-[24px]" />
          {items.map((i, k) => <button key={i.label} type="button" data-first={k ? undefined : ''} onClick={i.run} className="flex min-h-11 items-center gap-3 rounded-md px-3 text-left font-head text-[18px] font-medium hover:bg-pen hover:text-on-pen"><Icon name={i.icon} />{i.label}</button>)}
          <p className="mt-3 px-3 text-[14px] text-ink2">{user?.displayName} is signed in. Your agents keep working after you leave.</p>
        </div>
        <div className="grid content-start gap-4">
          <div className="grid gap-2"><Slider label="Sound" value={volume.master} onChange={(v) => setPref('volume', { ...volume, master: v })} /><Slider label="Office sounds" value={volume.ambient} onChange={(v) => setPref('volume', { ...volume, ambient: v })} /></div>
          <dl className="grid gap-1.5">
            {(Object.keys(KEY_LABEL) as ActionKey[]).map((k) => <div key={k} className="flex items-center justify-between gap-3"><dt className="text-ink2">{KEY_LABEL[k]}</dt><dd><Key>{keyName(keys[k])}</Key></dd></div>)}
          </dl>
        </div>
      </div>
    </Modal>
  );
}
