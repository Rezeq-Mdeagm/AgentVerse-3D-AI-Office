import { create } from 'zustand';
import { DEFAULT_SETTINGS, type AgentEvent, type Approval, type CompanySettings, type EntityMap, type EntityName, type LiveDelta, type ServerMessage, type Snapshot, type User } from '@agentverse/shared';

const ENTITIES = ['departments', 'floors', 'rooms', 'projects', 'employees', 'sessions', 'tasks', 'approvals', 'artifacts', 'notifications', 'meetings', 'providers'] as const satisfies readonly EntityName[];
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

/* A busy office sends many small messages. They are collected and applied together, and never
 * more often than this browser can draw them, so a hundred working agents do not freeze the page. */
let waiting: ServerMessage[] = [];
let timer = 0, pause = 0;
const LONGEST_PAUSE = 700;

export function receive(m: ServerMessage): void {
  if (m.t === 'hello') return useOffice.setState({ user: m.user });
  if (m.t === 'snapshot') return fill(m.snapshot);
  if (m.t !== 'upsert' && m.t !== 'remove' && m.t !== 'events' && m.t !== 'delta' && m.t !== 'settings') return;
  waiting.push(m);
  timer ||= window.setTimeout(applyWaiting, pause);
}
function applyWaiting(): void {
  timer = 0;
  const batch = waiting, began = performance.now();
  waiting = [];
  apply(batch);
  // React draws right after this. The longer that took, the longer the next batch waits.
  setTimeout(() => (pause = Math.min(LONGEST_PAUSE, Math.max(0, (performance.now() - began) * 2 - 20))));
}

function fill(s: Snapshot): void {
  // Whatever still waited is older than this picture of the office.
  waiting = [];
  const next = Object.fromEntries(ENTITIES.map((e) => [e, byId(s[e] as { id: string }[])])) as unknown as Collections;
  const events = [...s.events].sort((a, b) => a.seq - b.seq);
  const eventsOf: Record<string, AgentEvent[]> = {};
  for (const e of events) if (e.employeeId) (eventsOf[e.employeeId] ??= []).push(e);
  useOffice.setState({ ...next, settings: s.settings, events, eventsOf, ready: true, link: 'open' });
  useLive.setState({ streams: {} });
}

function apply(batch: ServerMessage[]): void {
  const next: Partial<OfficeState> = {}, events: AgentEvent[] = [], deltas: LiveDelta[] = [], now = useOffice.getState();
  const changed = (k: EntityName): Record<string, unknown> => ((next as Record<string, unknown>)[k] ??= { ...now[k] }) as Record<string, unknown>;
  for (const m of batch) {
    if (m.t === 'settings') next.settings = m.settings;
    else if (m.t === 'upsert') Object.assign(changed(m.entity), byId(m.items as { id: string }[]));
    else if (m.t === 'remove') for (const id of m.ids) delete changed(m.entity)[id];
    else if (m.t === 'events') events.push(...m.items);
    else if (m.t === 'delta') deltas.push(...m.items);
  }
  if (events.length) Object.assign(next, addEvents(now, events));
  if (Object.keys(next).length) useOffice.setState(next);
  if (deltas.length) takeDeltas(deltas);
  if (events.length) for (const fn of listeners) fn(events);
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
