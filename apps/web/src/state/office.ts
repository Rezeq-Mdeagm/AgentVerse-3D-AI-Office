import { create } from 'zustand';
import { DEFAULT_SETTINGS, type AgentEvent, type Approval, type CompanySettings, type EntityMap, type EntityName, type LiveDelta, type ServerMessage, type User } from '@agentverse/shared';

const ENTITIES = ['departments', 'rooms', 'projects', 'employees', 'sessions', 'tasks', 'approvals', 'artifacts', 'notifications', 'meetings', 'providers'] as const satisfies readonly EntityName[];
const KEEP_EVENTS = 600;
const KEEP_PER_PERSON = 300;

type Collections = { [K in EntityName]: Record<string, EntityMap[K]> };

export interface OfficeState extends Collections {
  user: User | null;
  settings: CompanySettings;
  /** True once the first full picture of the office has arrived. */
  ready: boolean;
  link: 'connecting' | 'open' | 'lost';
  events: AgentEvent[];
  eventsOf: Record<string, AgentEvent[]>;
}

const empty = Object.fromEntries(ENTITIES.map((e) => [e, {}])) as unknown as Collections;

/** Everything the server says about the office. Only server messages change it. */
export const useOffice = create<OfficeState>(() => ({ ...empty, user: null, settings: DEFAULT_SETTINGS, ready: false, link: 'connecting', events: [], eventsOf: {} }));

const byId = <T extends { id: string }>(items: T[]): Record<string, T> => Object.fromEntries(items.map((i) => [i.id, i]));

function addEvents(s: OfficeState, items: AgentEvent[]): Partial<OfficeState> {
  const eventsOf = { ...s.eventsOf };
  for (const e of items) {
    if (!e.employeeId) continue;
    const list = eventsOf[e.employeeId] ?? [];
    if (list.length && list[list.length - 1]!.seq >= e.seq) continue;
    eventsOf[e.employeeId] = [...list.slice(-KEEP_PER_PERSON + 1), e];
  }
  const last = s.events[s.events.length - 1]?.seq ?? 0;
  return { events: [...s.events, ...items.filter((e) => e.seq > last)].slice(-KEEP_EVENTS), eventsOf };
}

type Listener = (items: AgentEvent[]) => void;
const listeners = new Set<Listener>();
/** Called for events as they happen, not for history. Drives sounds, reactions and toasts. */
export function onLiveEvents(fn: Listener): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function receive(m: ServerMessage): void {
  const set = useOffice.setState;
  switch (m.t) {
    case 'hello':
      set({ user: m.user });
      return;
    case 'snapshot': {
      const { snapshot: s } = m;
      const next = Object.fromEntries(ENTITIES.map((e) => [e, byId(s[e] as { id: string }[])])) as unknown as Collections;
      const events = [...s.events].sort((a, b) => a.seq - b.seq);
      const eventsOf: Record<string, AgentEvent[]> = {};
      for (const e of events) if (e.employeeId) (eventsOf[e.employeeId] ??= []).push(e);
      set({ ...next, settings: s.settings, events, eventsOf, ready: true, link: 'open' });
      useLive.setState({ streams: {} });
      return;
    }
    case 'settings':
      set({ settings: m.settings });
      return;
    case 'upsert':
      set((s) => ({ [m.entity]: { ...s[m.entity], ...byId(m.items as { id: string }[]) } }) as Partial<OfficeState>);
      return;
    case 'remove':
      set((s) => {
        const c = { ...s[m.entity] } as Record<string, unknown>;
        for (const id of m.ids) delete c[id];
        return { [m.entity]: c } as Partial<OfficeState>;
      });
      return;
    case 'events':
      set((s) => addEvents(s, m.items));
      for (const fn of listeners) fn(m.items);
      return;
    case 'delta':
      takeDeltas(m.items);
      return;
    default:
      return;
  }
}

/** Older events of one person, loaded on demand. */
export function mergeHistory(employeeId: string, items: AgentEvent[]): void {
  useOffice.setState((s) => {
    const all = new Map([...items, ...(s.eventsOf[employeeId] ?? [])].map((e) => [e.seq, e]));
    return { eventsOf: { ...s.eventsOf, [employeeId]: [...all.values()].sort((a, b) => a.seq - b.seq) } };
  });
}

/* ---------- what is being typed right now ---------- */

export interface Stream {
  text: { id: string; text: string } | null;
  reasoning: { id: string; text: string } | null;
  code: { id: string; path: string | null; text: string } | null;
  command: { id: string; text: string } | null;
  output: { id: string; text: string } | null;
}
const NONE: Stream = { text: null, reasoning: null, code: null, command: null, output: null };
export const useLive = create<{ streams: Record<string, Stream> }>(() => ({ streams: {} }));
/** A change or command that waits for your permission. It belongs on their screen, marked as not done yet. */
export function proposalOf(approvals: Record<string, Approval>, employeeId: string): Approval | null {
  return Object.values(approvals).filter((a) => a.employeeId === employeeId && a.status === 'pending' && (a.detail.diff || a.detail.command)).sort((a, b) => a.createdAt.localeCompare(b.createdAt))[0] ?? null;
}

export const streamOf = (id: string): Stream => useLive.getState().streams[id] ?? NONE;

const MAX_STREAM = 60_000;
function takeDeltas(items: LiveDelta[]): void {
  useLive.setState((s) => {
    const streams = { ...s.streams };
    for (const d of items) {
      const now = { ...(streams[d.employeeId] ?? NONE) };
      if (d.kind === 'end') {
        for (const k of ['text', 'reasoning', 'code', 'command', 'output'] as const) if (now[k]?.id === d.id) now[k] = null;
      } else if (d.kind === 'code') now.code = now.code?.id === d.id ? { id: d.id, path: d.path ?? now.code.path, text: (now.code.text + d.text).slice(-MAX_STREAM) } : { id: d.id, path: d.path, text: d.text };
      else now[d.kind] = now[d.kind]?.id === d.id ? { id: d.id, text: (now[d.kind]!.text + d.text).slice(-MAX_STREAM) } : { id: d.id, text: d.text };
      streams[d.employeeId] = now;
    }
    return { streams };
  });
}

/* ---------- handy selections ---------- */

export const list = <T,>(r: Record<string, T>): T[] => Object.values(r);
export const canManage = (u: User | null): boolean => !!u && u.role !== 'viewer';
export const isOwner = (u: User | null): boolean => u?.role === 'owner';
export const useCanManage = (): boolean => useOffice((s) => canManage(s.user));
