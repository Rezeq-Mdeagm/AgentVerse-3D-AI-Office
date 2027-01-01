import { useState } from 'react';
import { input } from '../../game/engine/input.ts';
import { api } from '../../net/api.ts';
import { useCanManage, useOffice } from '../../state/office.ts';
import { KEY_LABEL, keyName, setPref, usePrefs, type ActionKey } from '../../state/prefs.ts';
import { photograph } from '../../state/stage.ts';
import { attempt, connectAi, go, openPhone, openSettings, useUi } from '../../state/ui.ts';
import { FoundList, openSessions, useFinder } from '../finder.tsx';
import { Icon, type IconName } from '../icons.tsx';
import { Key, Slider } from '../kit.tsx';
import { Modal } from '../dialogs/Modal.tsx';
import { Wordmark } from '../wordmark.tsx';

/** What Escape opens. The office goes on while it is here: agents do not pause when you do. */
export function Menu() {
  return useUi((s) => s.menu) ? <Open /> : null;
}

function Open() {
  const first = usePrefs((s) => s.camera === 'first');
  const view = useUi((s) => s.view), keys = usePrefs((s) => s.keys), volume = usePrefs((s) => s.volume), user = useOffice((s) => s.user), may = useCanManage();
  const [find, setFind] = useState(''), found = useFinder(find, find.trim() ? 40 : 400);
  const close = () => useUi.setState({ menu: false });
  const items: { icon: IconName; label: string; run: () => void }[] = [
    view === 'office' ? { icon: 'play', label: 'Back to the office', run: () => (close(), input.capture()) } : { icon: 'close', label: 'Close the menu', run: close },
    view === 'office' ? { icon: 'board', label: 'Dashboard', run: () => go('desk') } : { icon: 'building', label: 'Walk through the office', run: () => go('office') },
    ...(view === 'office' ? [{ icon: 'eye' as const, label: first ? 'Leave first person' : 'First person', run: () => (setPref('camera', first ? 'third' : 'first'), close(), input.capture()) }] : []),
    { icon: 'camera', label: 'Take photos', run: () => (close(), photograph()) },
    { icon: 'phone', label: 'Phone', run: () => (close(), openPhone()) },
    { icon: 'terminal', label: 'All sessions', run: () => openSessions() },
    ...(may ? [{ icon: 'person' as const, label: 'Hire someone', run: () => (close(), useUi.setState({ dialog: { kind: 'hire' } })) }] : []),
    ...(may ? [{ icon: 'people' as const, label: 'Ask a council', run: () => (close(), useUi.setState({ dialog: { kind: 'meeting', council: true } })) }] : []),
    { icon: 'link', label: 'Your AIs', run: () => connectAi() },
    { icon: 'map', label: 'Rooms and floors', run: () => go('desk', 'office') },
    { icon: 'star', label: 'Badges', run: () => (close(), useUi.setState({ dialog: { kind: 'badges' } })) },
    { icon: 'gear', label: 'Settings', run: () => openSettings('agents') },
    { icon: 'leave', label: 'Sign out', run: () => void attempt(() => api.logout()).then(() => location.assign('/')) },
  ];
  return (
    <Modal title="Menu" onClose={close} wide>
      <div className="grid min-h-0 gap-6 overflow-y-auto p-5 sm:grid-cols-[1fr_1.35fr]">
        <div className="grid content-start gap-1">
          <Wordmark className="mb-3 text-[24px]" />
          {items.map((i, k) => <button key={i.label} type="button" data-first={k ? undefined : ''} onClick={i.run} className="flex min-h-11 items-center gap-3 rounded-md px-3 text-left font-head text-[18px] font-medium hover:bg-pen hover:text-on-pen"><Icon name={i.icon} />{i.label}</button>)}
          <p className="mt-3 px-3 text-[14px] text-ink2">{user?.displayName} is signed in. Your agents keep working after you leave.</p>
        </div>
        <div className="grid min-w-0 content-start gap-5">
          <section className="grid gap-2">
            <h3 className="text-[17px]">Go to</h3>
            <input type="search" className="field" aria-label="Find a person, room or floor" placeholder="Find a person, room or floor" value={find} onChange={(e) => setFind(e.target.value)} onKeyDown={(e) => {
              if (e.key !== 'Enter' || !found[0]) return;
              close();
              found[0].run();
            }} />
            <div className="max-h-[17.5rem] overflow-y-auto rounded-md border border-rule p-1">
              <FoundList items={found} onPick={close} />
              {!found.length && <p className="px-2 py-1.5 text-ink2">Nobody and nothing by that name.</p>}
            </div>
          </section>
          <details>
            <summary className="cursor-pointer font-head text-[17px] font-medium">Keys and sound</summary>
            <div className="mt-3 grid gap-4">
              <div className="grid gap-2"><Slider label="Sound" value={volume.master} onChange={(v) => setPref('volume', { ...volume, master: v })} /><Slider label="Office sounds" value={volume.ambient} onChange={(v) => setPref('volume', { ...volume, ambient: v })} /></div>
              <dl className="grid gap-1.5">
                {(Object.keys(KEY_LABEL) as ActionKey[]).map((k) => <div key={k} className="flex items-center justify-between gap-3"><dt className="text-ink2">{KEY_LABEL[k]}</dt><dd><Key>{keyName(keys[k])}</Key></dd></div>)}
              </dl>
            </div>
          </details>
        </div>
      </div>
    </Modal>
  );
}
