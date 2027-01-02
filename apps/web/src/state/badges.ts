import type { IconName } from '../ui/icons.tsx';
import { list, onLiveEvents, useOffice, type OfficeState } from './office.ts';
import { usePrefs } from './prefs.ts';
import { toast } from './ui.ts';

/* Little badges for things you did in the office. The first six double as a tour: they are the
 * things worth trying first. They live in this browser and no agent ever hears of them. */

export interface Badge {
  id: string;
  title: string;
  /** How you get it. */
  how: string;
  icon: IconName;
  /** One of the first steps, in this order. */
  step?: true;
  /** Seen from what is in the office. All others are given at the moment they happen. */
  when?: (s: OfficeState) => boolean;
}

const ready = (s: OfficeState): number => new Set(list(s.providers).filter((p) => p.state === 'ready').map((p) => p.id)).size;

export const BADGES: Badge[] = [
  { id: 'connect', title: 'Open for business', how: 'Connect your first AI', icon: 'link', step: true, when: (s) => ready(s) > 0 },
  { id: 'hello', title: 'First words', how: 'Say hello at the front desk', icon: 'chat', step: true },
  { id: 'switch', title: 'Second opinion', how: 'Switch to another AI or model', icon: 'swap', step: true },
  { id: 'task', title: 'Good delegation', how: 'Give somebody a task', icon: 'flag', step: true, when: (s) => list(s.tasks).some((t) => !!t.employeeId) },
  { id: 'council', title: 'Round table', how: 'Ask several AIs the same question', icon: 'people', step: true, when: (s) => list(s.meetings).some((m) => m.kind === 'council') },
  { id: 'highfive', title: 'High five!', how: 'Give somebody a high five', icon: 'hand', step: true },
  { id: 'hire', title: 'Head hunter', how: 'Hire somebody', icon: 'person', when: (s) => list(s.employees).some((e) => e.role === 'staff') },
  { id: 'done', title: 'Done and dusted', how: 'See a task through to the end', icon: 'check', when: (s) => list(s.tasks).some((t) => t.status === 'done') },
  { id: 'three', title: 'All star team', how: 'Connect three AIs', icon: 'star', when: (s) => ready(s) >= 3 },
  { id: 'judge', title: 'The judge', how: 'Choose the best answer of a council', icon: 'target' },
  { id: 'coffee', title: 'Kind boss', how: 'Bring somebody a coffee', icon: 'cup' },
  { id: 'cat', title: 'Cat person', how: 'Pet the office cat', icon: 'pat' },
  { id: 'arcade', title: 'High score', how: 'Catch 20 bugs in one round of Bug hunt', icon: 'bug' },
  { id: 'photo', title: 'Say cheese', how: 'Take a photo in the office', icon: 'camera' },
  { id: 'hoop', title: 'Nothing but net', how: 'Hit somebody with a paper ball', icon: 'file' },
  { id: 'owl', title: 'Night owl', how: 'Be here after midnight', icon: 'moon' },
];

/** Gives a badge, once. */
export function earn(id: string): void {
  const have = usePrefs.getState().badges;
  if (have[id]) return;
  const b = BADGES.find((x) => x.id === id);
  if (!b) return;
  usePrefs.setState({ badges: { ...have, [id]: new Date().toISOString() } });
  window.dispatchEvent(new CustomEvent('agentverse:badge', { detail: id }));
  toast({ tone: 'done', title: `New badge: ${b.title}`, body: b.how, badge: b.icon }, 5000);
}

/** Watches the office for badges that come from what is in it. What was there before you first came counts quietly. */
export function watchBadges(): () => void {
  const look = (quiet: boolean) => {
    const s = useOffice.getState(), have = usePrefs.getState().badges;
    const now = BADGES.filter((b) => !have[b.id] && b.when?.(s)).map((b) => b.id);
    if (quiet && now.length) usePrefs.setState({ badges: { ...have, ...Object.fromEntries(now.map((id) => [id, new Date().toISOString()])) } });
    else now.forEach(earn);
  };
  look(true);
  let timer = 0;
  const offState = useOffice.subscribe((s, old) => {
    if (timer || (s.providers === old.providers && s.tasks === old.tasks && s.meetings === old.meetings && s.employees === old.employees)) return;
    timer = window.setTimeout(() => ((timer = 0), look(false)), 1500);
  });
  const offEvents = onLiveEvents((items) => {
    if (items.some((e) => e.type === 'message.sent' && e.from.kind === 'ceo')) earn('hello');
  });
  const clock = window.setInterval(() => new Date().getHours() < 5 && !document.hidden && earn('owl'), 60_000);
  return () => {
    offState();
    offEvents();
    clearTimeout(timer);
    clearInterval(clock);
  };
}
