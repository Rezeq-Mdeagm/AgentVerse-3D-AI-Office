import { BADGES } from '../state/badges.ts';
import { usePrefs } from '../state/prefs.ts';
import { Modal, closeDialog } from './dialogs/Modal.tsx';
import { Icon, type IconName } from './icons.tsx';
import { Meter, cx } from './kit.tsx';

/** A round medal with a ribbon. Grey while you do not have it yet. */
export function BadgeMark({ icon, size = 44, off }: { icon: IconName; size?: number; off?: boolean }) {
  return (
    <span className={cx('relative grid shrink-0 place-items-center', off && 'opacity-45 grayscale')} style={{ width: size, height: size }} aria-hidden>
      <svg viewBox="0 0 44 44" width={size} height={size} className="absolute inset-0">
        <path d="M13 25L8 42l7.500-3L19 44l5-15zM31 25l5 17-7.500-3L25 44l-5-15z" fill="#2b59c3" />
        <circle cx="22" cy="18" r="17" fill="#c98b2c" /><circle cx="22" cy="18" r="14" fill="#fff4d6" stroke="#e3b257" strokeWidth="1.500" />
      </svg>
      <span className="relative text-[#6b4a12]" style={{ marginTop: -size * 0.18 }}><Icon name={icon} size={size * 0.42} strokeWidth={2} /></span>
    </span>
  );
}

/** All badges, with how to get the ones that are missing. */
export function Badges() {
  const have = usePrefs((s) => s.badges), n = BADGES.filter((b) => have[b.id]).length;
  return (
    <Modal wide title="Your badges" onClose={closeDialog}>
      <div className="grid min-h-0 gap-4 overflow-y-auto px-5 py-4">
        <div className="grid gap-1.5"><p className="text-ink2">{n === BADGES.length ? 'You have them all. Take a bow.' : `${n} of ${BADGES.length}. Only for fun: no agent hears of them.`}</p><Meter value={n} max={BADGES.length} label="Badges you have" warn={2} /></div>
        <ul className="grid grid-cols-[repeat(auto-fill,minmax(14rem,1fr))]! gap-2">
          {BADGES.map((b) => (
            <li key={b.id} className={cx('flex items-center gap-3 rounded-lg border p-2.5', have[b.id] ? 'border-marker/45 bg-marker-soft/40' : 'border-rule')}>
              <BadgeMark icon={b.icon} size={46} off={!have[b.id]} />
              <span className="min-w-0"><b className={cx('block font-head text-[16px] font-semibold leading-5', !have[b.id] && 'text-ink2')}>{b.title}</b><span className="block text-[13.5px] leading-4.5 text-ink2">{have[b.id] ? `${b.how}. ${new Date(have[b.id]!).toLocaleDateString([], { day: 'numeric', month: 'short' })}` : b.how}</span></span>
            </li>
          ))}
        </ul>
      </div>
    </Modal>
  );
}
