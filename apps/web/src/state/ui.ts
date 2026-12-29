import { create } from 'zustand';

export type FileTab = 'talk' | 'screens' | 'work' | 'review' | 'profile';
export type MonitorId = 'activity' | 'code' | 'timeline' | 'deliverables' | 'progress';
export const MONITORS: { id: MonitorId; label: string }[] = [
  { id: 'activity', label: 'Live activity' },
  { id: 'code', label: 'Code and terminal' },
  { id: 'timeline', label: 'Timeline' },
  { id: 'deliverables', label: 'Deliverables' },
  { id: 'progress', label: 'Progress' },
];

export type WindowKind = 'employee' | 'monitor' | 'artifact' | 'meeting';
export interface Win {
  id: string;
  kind: WindowKind;
  /** The employee, artifact or meeting shown. */
  ref: string;
  tab?: FileTab;
  monitor?: MonitorId;
  x: number;
  y: number;
  w: number;
  h: number;
  z: number;
  full: boolean;
  /** Opened large from a screen in the office, so Escape leads straight back there. */
  direct?: boolean;
}

export type DeskPage = 'floor' | 'sessions' | 'tasks' | 'projects' | 'review' | 'activity' | 'meetings' | 'usage' | 'office' | 'settings';
export type Dialog =
  | { kind: 'hire'; roomId?: string; provider?: string }
  | { kind: 'session'; projectId?: string; provider?: string }
  | { kind: 'room'; floorId?: string }
  | { kind: 'task'; employeeId?: string; projectId?: string; taskId?: string; files?: File[] }
  | { kind: 'project'; id?: string }
  | { kind: 'meeting'; ids?: string[]; topic?: string }
  | { kind: 'connect'; employeeId: string }
  | { kind: 'letgo'; employeeId: string };

export interface Toast {
  id: number;
  tone: 'done' | 'needs-you' | 'trouble' | 'plain';
  title: string;
  body?: string;
  employeeId?: string;
  /** Where in the employee's file this is about. */
  tab?: FileTab;
  /** The inbox message behind it. */
  noteId?: string;
}

interface UiState {
  view: 'office' | 'desk';
  page: DeskPage;
  windows: Win[];
  dialog: Dialog | null;
  toasts: Toast[];
  /** Notes that had to make room. They are in the inbox. */
  missed: number;
  menu: boolean;
  /** The panel with the floors, next to the elevator. */
  elevator: boolean;
  inbox: boolean;
  command: { open: boolean; text: string };
  /** The employee whose action wheel is open. */
  wheel: string | null;
  settingsTab: string;
  /** Files you dropped on somebody in the office. Their conversation takes them. */
  handed: { id: string; files: File[] } | null;
  /** What the sessions page should look for when it opens. */
  findSession: string;
  confirm: { title: string; body: string; action: string; danger: boolean; run: () => void | Promise<void> } | null;
}

export const useUi = create<UiState>(() => ({
  view: location.pathname.startsWith('/desk') ? 'desk' : 'office',
  page: (location.pathname.split('/')[2] as DeskPage | undefined) ?? 'floor',
  windows: [],
  dialog: null,
  toasts: [],
  missed: 0,
  menu: false,
  elevator: false,
  inbox: false,
  command: { open: false, text: '' },
  wheel: null,
  settingsTab: 'agents',
  handed: null,
  findSession: '',
  confirm: null,
}));
const set = useUi.setState;
const get = useUi.getState;

/* ---------- places ---------- */

export function go(view: UiState['view'], page?: DeskPage): void {
  const p = page ?? get().page;
  set({ view, page: p, menu: false, elevator: false, inbox: false, wheel: null });
  const path = view === 'office' ? '/' : `/desk/${p}`;
  if (location.pathname !== path) history.pushState(null, '', path);
}
window.addEventListener('popstate', () => {
  const desk = location.pathname.startsWith('/desk');
  set({ view: desk ? 'desk' : 'office', page: ((desk && location.pathname.split('/')[2]) || 'floor') as DeskPage });
});
export const openSettings = (tab: string): void => {
  set({ settingsTab: tab });
  go('desk', 'settings');
};

/* ---------- windows ---------- */

let top = 10;
let seq = 1;
const SIZE: Record<WindowKind, [number, number]> = { employee: [460, 640], monitor: [760, 520], artifact: [860, 640], meeting: [520, 600] };
const same = (a: Win, k: WindowKind, ref: string, m?: MonitorId) => a.kind === k && a.ref === ref && (k !== 'monitor' || a.monitor === m);

/** Opens a window, or brings it to the front when it is open already. */
export function openWindow(kind: WindowKind, ref: string, o: { tab?: FileTab; monitor?: MonitorId; full?: boolean } = {}): void {
  set((s) => {
    const old = s.windows.find((w) => same(w, kind, ref, o.monitor));
    if (old) return { windows: s.windows.map((w) => (w === old ? { ...w, z: ++top, ...(o.tab ? { tab: o.tab } : {}), ...(o.full !== undefined ? { full: o.full, direct: o.full } : {}) } : w)) };
    const [w0, h0] = SIZE[kind];
    const w = Math.min(w0, innerWidth - 24), h = Math.min(h0, innerHeight - 96);
    const n = s.windows.length;
    // New windows start on the right, so the person you talk to stays visible.
    const x = Math.max(12, innerWidth - w - 24 - (n % 5) * 42), y = Math.max(12, Math.min(innerHeight - h - 24, 64 + (n % 5) * 30));
    return { windows: [...s.windows, { id: `w${seq++}`, kind, ref, x, y, w, h, z: ++top, full: o.full ?? false, ...(o.full ? { direct: true } : {}), ...(kind === 'employee' ? { tab: o.tab ?? 'talk' } : {}), ...(o.monitor ? { monitor: o.monitor } : {}) }] };
  });
}
export const closeWindow = (id: string): void => set((s) => ({ windows: s.windows.filter((w) => w.id !== id) }));
export const changeWindow = (id: string, p: Partial<Win>): void => set((s) => ({ windows: s.windows.map((w) => (w.id === id ? { ...w, ...p } : w)) }));
export const focusWindow = (id: string): void => set((s) => ({ windows: s.windows.map((w) => (w.id === id && w.z !== top ? { ...w, z: ++top } : w)) }));
export const openEmployee = (id: string, tab: FileTab = 'talk'): void => openWindow('employee', id, { tab });
/** Puts files into the message you are about to write to somebody. */
export function handFiles(id: string, files: File[]): void {
  if (!files.length) return;
  openEmployee(id);
  useUi.setState({ handed: { id, files } });
}
export const openMonitor = (id: string, monitor: MonitorId, full = false): void => openWindow('monitor', id, { monitor, full });
export const openArtifact = (id: string): void => openWindow('artifact', id);

/* ---------- messages to the person ---------- */

let toastId = 1;
export function toast(t: Omit<Toast, 'id'>, ms = 6000): void {
  const id = toastId++;
  set((s) => {
    const gone = s.toasts.slice(0, Math.max(0, s.toasts.length - 2));
    return { toasts: [...s.toasts.slice(-2), { ...t, id }], missed: s.missed + gone.filter((x) => x.noteId).length };
  });
  if (ms) setTimeout(() => dismissToast(id), ms);
}
export const dismissToast = (id: number): void => set((s) => {
  const toasts = s.toasts.filter((t) => t.id !== id);
  return { toasts, ...(toasts.length ? {} : { missed: 0 }) };
});
export const problem = (e: unknown): void => {
  const x = e as { message?: string; hint?: string };
  toast({ tone: 'trouble', title: x.message ?? 'That did not work.', ...(x.hint ? { body: x.hint } : {}) }, 9000);
};
/** Runs a request and reports the outcome truthfully: success only after the server confirmed it. */
export async function attempt<T>(run: () => Promise<T>, done?: string | ((r: T) => string | null)): Promise<T | undefined> {
  try {
    const r = await run();
    const text = typeof done === 'function' ? done(r) : done;
    if (text) toast({ tone: 'done', title: text }, 3500);
    return r;
  } catch (e) {
    problem(e);
    return undefined;
  }
}
export const ask = (c: NonNullable<UiState['confirm']>): void => set({ confirm: c });

/** True while typing or choosing in an overlay, so the game must not react to keys. */
export const isBusyUi = (): boolean => {
  const s = get();
  return s.menu || s.elevator || s.command.open || !!s.dialog || !!s.confirm || !!s.wheel || s.inbox;
};
