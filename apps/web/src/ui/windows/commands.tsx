import { useEffect, useState } from 'react';
import { effortLabel, providerNamed, type Employee } from '@agentverse/shared';
import { api } from '../../net/api.ts';
import { useOffice } from '../../state/office.ts';
import { attempt, useUi } from '../../state/ui.ts';
import { aiName, useReady, wayOf } from '../ais.tsx';
import { cx } from '../kit.tsx';
import { effortsFor, useModels } from '../models.ts';

/* What you can type in a message box: "/" for things to do, as in a terminal, and "@" for a file of
 * their folder. Commands the office does not know are sent to the agent, which may know them itself. */

export interface Suggestion {
  key: string;
  label: string;
  hint?: string;
  /** Replaces what was typed from `from` to the cursor. */
  insert?: string;
  from: number;
  /** Done right away instead. */
  run?: boolean;
}

interface Command {
  name: string;
  hint: string;
  /** Waits for words after it. */
  argument?: boolean;
}

export function commandsFor(e: Employee, can: { compact: boolean; model: boolean; effort: boolean }): Command[] {
  return [
    { name: 'report', hint: 'Ask for a short status report' },
    { name: 'stop', hint: `Stop what ${e.name} is doing` },
    ...(can.compact ? [{ name: 'compact', hint: 'Sum up the conversation to make room' }] : []),
    { name: 'ai', hint: 'Go on with another AI, such as Claude or Gemini', argument: true },
    ...(can.model ? [{ name: 'model', hint: 'Change the model', argument: true }] : []),
    ...(can.effort ? [{ name: 'effort', hint: 'Change how hard they think', argument: true }] : []),
    { name: 'council', hint: 'Ask several AIs the same question, side by side', argument: true },
    { name: 'meeting', hint: `Start a meeting with ${e.name}`, argument: true },
  ];
}

/** Reads a command of the office. Null means the words go to the agent as they are. */
export function readCommand(text: string, known: Command[]): { name: string; argument: string } | null {
  const m = /^\/([a-z]+)(?:\s+([\s\S]*))?$/.exec(text.trim());
  return m && known.some((c) => c.name === m[1]) ? { name: m[1]!, argument: m[2]?.trim() ?? '' } : null;
}

/** Carries a command out. `report` is left to whoever sends messages. False keeps the words in the box. */
export async function runCommand(e: Employee, name: string, argument: string): Promise<boolean> {
  const value = argument && argument !== 'default' ? argument : null;
  switch (name) {
    case 'stop':
      await attempt(() => api.interrupt(e.id));
      return true;
    case 'compact':
      await attempt(() => api.compact(e.id), 'Summing up the conversation');
      return true;
    case 'ai': {
      const all = useOffice.getState().providers, to = argument ? providerNamed(argument, (id) => all[id]?.state === 'ready') : null;
      useUi.setState({ dialog: { kind: 'ai', employeeId: e.id, ...(to ? { to } : {}) } });
      return true;
    }
    case 'model':
      if (!argument) return false;
      return (await attempt(() => api.editEmployee(e.id, { model: value }), value ? `The model is now ${value}` : 'Back to the default model')) !== undefined;
    case 'effort':
      if (!argument) return false;
      return (await attempt(() => api.editEmployee(e.id, { effort: value }), value ? `Effort: ${effortLabel(value)}` : 'Back to the default effort')) !== undefined;
    case 'council':
      useUi.setState({ dialog: { kind: 'meeting', council: true, topic: argument } });
      return true;
    case 'meeting':
      useUi.setState({ dialog: { kind: 'meeting', ids: [e.id], topic: argument } });
      return true;
    default:
      return false;
  }
}

/** What fits what is being typed at the cursor. */
export function useSuggestions(e: Employee, text: string, caret: number): Suggestion[] {
  const p = useOffice((s) => s.providers[e.provider]), models = useModels(e.provider), ais = useReady();
  const head = text.slice(0, caret);
  const file = /(?:^|\s)@([^\s@]{0,120})$/.exec(head)?.[1];
  const [files, setFiles] = useState<{ q: string; found: string[] } | null>(null);
  useEffect(() => {
    if (file === undefined) return setFiles(null);
    let on = true;
    // Waits a moment, so that typing does not ask for every letter.
    const t = setTimeout(() => api.files(e.id, file).then((found) => on && setFiles({ q: file, found }), () => on && setFiles(null)), 150);
    return () => {
      on = false;
      clearTimeout(t);
    };
  }, [e.id, file]);

  if (file !== undefined) return (files?.found ?? []).map((f) => ({ key: f, label: f, insert: `@${f} `, from: caret - file.length - 1 }));
  const known = commandsFor(e, { compact: !!p?.capabilities.compact, model: !!p?.capabilities.switchModel, effort: !!p?.capabilities.effort });
  const typed = /^\/([a-z]*)$/.exec(head)?.[1];
  if (typed !== undefined && text === head) {
    return known.filter((c) => c.name.startsWith(typed)).map((c) => (c.argument ? { key: c.name, label: `/${c.name}`, hint: c.hint, insert: `/${c.name} `, from: 0 } : { key: c.name, label: `/${c.name}`, hint: c.hint, insert: `/${c.name}`, from: 0, run: true }));
  }
  const value = /^\/(ai|model|effort) (\S*)$/.exec(head);
  if (value && text === head) {
    const all = value[1] === 'ai' ? ais.filter((a) => a.id !== e.provider).map((a) => ({ id: a.id, label: `${aiName(a.id, a.label)}: ${wayOf(a.id)}` })) : value[1] === 'model' ? [{ id: 'default', label: 'Default model' }, ...(models ?? [])] : [{ id: 'default', label: 'Default effort' }, ...effortsFor(p, models, e.model).map((l) => ({ id: l, label: effortLabel(l) }))];
    const q = value[2]!.toLowerCase();
    return all.filter((o) => o.id.toLowerCase().includes(q) || o.label.toLowerCase().includes(q)).slice(0, 20).map((o) => ({ key: o.id, label: o.id, hint: o.label, insert: `/${value[1]} ${o.id}`, from: 0, run: true }));
  }
  return [];
}

export function SuggestionList({ items, active, onPick, id }: { items: Suggestion[]; active: number; onPick: (s: Suggestion) => void; id: string }) {
  if (!items.length) return null;
  return (
    <ul id={id} role="listbox" aria-label="Suggestions" className="absolute inset-x-0 bottom-full z-10 mb-1 max-h-56 overflow-y-auto rounded-md border border-rule bg-sheet py-1 shadow-win">
      {items.map((s, i) => (
        <li key={s.key} id={`${id}-${i}`} role="option" aria-selected={i === active}>
          <button type="button" tabIndex={-1} onPointerDown={(x) => (x.preventDefault(), onPick(s))} className={cx('flex w-full items-baseline gap-3 px-3 py-1 text-left', i === active ? 'bg-pen-soft' : 'hover:bg-well')}>
            <span className="min-w-0 truncate font-mono text-[13.5px]">{s.label}</span>
            {s.hint && <span className="ml-auto truncate text-[13px] text-ink2">{s.hint}</span>}
          </button>
        </li>
      ))}
    </ul>
  );
}
