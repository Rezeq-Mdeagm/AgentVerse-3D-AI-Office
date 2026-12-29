import { useMemo } from 'react';
import { STATUS_TONE, type Employee } from '@agentverse/shared';
import { useGame } from '../../game/engine/state.ts';
import { list, useCanManage, useOffice } from '../../state/office.ts';
import { keyName, setPref, usePrefs } from '../../state/prefs.ts';
import { withStage } from '../../state/stage.ts';
import { go, togglePhone, useUi } from '../../state/ui.ts';
import { Icon } from '../icons.tsx';
import { IconButton, Key, cx } from '../kit.tsx';

export const tone = (e: Employee) => STATUS_TONE[e.status];

export function useCounts() {
  const all = useOffice((s) => s.employees);
  return useMemo(() => {
    const n = { busy: 0, 'needs-you': 0, trouble: 0, done: 0, quiet: 0 };
    for (const e of list(all)) n[tone(e)]++;
    return { ...n, total: list(all).length };
  }, [all]);
}
export function countText(n: ReturnType<typeof useCounts>): string {
  if (!n.total) return 'Nobody works here yet';
  const parts = [n['needs-you'] ? `${n['needs-you']} ${n['needs-you'] === 1 ? 'needs' : 'need'} you` : '', n.trouble ? `${n.trouble} in trouble` : '', n.busy ? `${n.busy} working` : ''].filter(Boolean);
  return parts.length ? parts.join(', ') : n.done ? 'All work is done' : 'Everyone is free';
}

/** The bar with everything that is always at hand, in the office and in the dashboard. */
export function TopBar({ desk }: { desk?: boolean }) {
  const unread = useOffice((s) => list(s.notifications).filter((n) => !n.readAt).length);
  const phone = useUi((s) => s.phone.open), first = usePrefs((s) => s.camera === 'first'), muted = usePrefs((s) => s.muted), keys = usePrefs((s) => s.keys), link = useOffice((s) => s.link);
  const may = useCanManage();
  const mode = useGame((s) => s.mode);
  return (
    <div className={cx('pointer-events-auto flex items-center gap-1 rounded-lg bg-sheet p-1', desk ? 'border border-rule' : 'shadow-win')}>
      {link === 'lost' && <span role="status" className="is-busy whitespace-nowrap px-2 text-[14px] text-stamp">Connecting again…</span>}
      {may && <button type="button" onClick={() => useUi.setState({ command: { open: true, text: '' } })} className="flex min-h-9 items-center gap-2 rounded-md px-2.5 font-head text-[15px] text-ink2 hover:bg-well hover:text-ink"><Icon name="flag" /><span className="hidden sm:inline">Give a command</span><span className="hidden md:inline"><Key>{keyName(keys.command)}</Key></span></button>}
      <span className="h-6 w-px bg-rule" />
      {desk ? <IconButton icon="building" label="Walk through the office" onClick={() => go('office')} /> : (
        <>
          <IconButton icon="eye" label={`${first ? 'Leave first person' : 'First person'} (${keyName(keys.camera)})`} active={first} onClick={() => setPref('camera', first ? 'third' : 'first')} />
          <IconButton icon="map" label={`Look from above (${keyName(keys.overview)})`} active={mode === 'overview'} onClick={() => withStage((s) => s.toggleOverview())} />
          <IconButton icon="board" label="Open the dashboard" onClick={() => go('desk')} />
        </>
      )}
      <IconButton icon="phone" label={unread ? `Phone, ${unread} new (${keyName(keys.phone)})` : `Phone (${keyName(keys.phone)})`} badge={unread} active={phone} onClick={togglePhone} />
      <IconButton icon={muted ? 'mute' : 'sound'} label={muted ? 'Turn the sound on' : 'Turn all sound off'} onClick={() => setPref('muted', !muted)} />
      <IconButton icon="menu" label={`Menu (${keyName(keys.menu)})`} onClick={() => useUi.setState({ menu: true })} />
    </div>
  );
}
