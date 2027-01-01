import { useEffect, useState } from 'react';
import {
  AUTONOMY_LABEL, CLOTH_COLORS, FACIAL_HAIR, GLASSES, HAIR_COLORS, HAIR_STYLES, OUTFITS, SKIN_TONES, effortLabel, randomAppearance,
  type Appearance, type Autonomy, type Employee, type VoiceProfile,
} from '@agentverse/shared';
import { loadVoiceOptions, useVoice } from '../audio/voice.ts';
import { api } from '../net/api.ts';
import { useOffice } from '../state/office.ts';
import { usePrefs } from '../state/prefs.ts';
import { attempt } from '../state/ui.ts';
import { AiChip } from './ais.tsx';
import { Button, Choice, Field, Slider, Switch, cx } from './kit.tsx';
import { effortsFor, useModels } from './models.ts';
import { Note } from './parts.tsx';
import { Portrait } from './portrait.tsx';

/* ---------- how someone looks ---------- */

const NICE: Record<string, string> = { 'side-part': 'Side part', tee: 'T-shirt', bun: 'Bun', none: 'None' };
const nice = (s: string): string => NICE[s] ?? s.charAt(0).toUpperCase() + s.slice(1);
const COLOR_NAME: Record<string, string> = Object.fromEntries([...SKIN_TONES.map((c, i) => [c, `Skin tone ${i + 1}`]), ...HAIR_COLORS.map((c, i) => [c, ['Black', 'Dark brown', 'Brown', 'Light brown', 'Blond', 'Red', 'Grey', 'White', 'Blue', 'Violet'][i]]), ...CLOTH_COLORS.map((c, i) => [c, ['Blue', 'Navy', 'Green', 'Red', 'Yellow', 'Violet', 'Cream', 'Grey', 'Pink', 'Teal', 'Brown', 'Black'][i]])]);

export function Swatches({ label, colors, value, onChange }: { label: string; colors: readonly string[]; value: string; onChange: (c: string) => void }) {
  return (
    <div className="grid gap-1">
      <span className="font-head text-[15px] font-medium">{label}</span>
      <div role="radiogroup" aria-label={label} className="flex flex-wrap gap-1.5">
        {colors.map((c) => <button key={c} type="button" role="radio" aria-checked={c === value} aria-label={COLOR_NAME[c] ?? c} title={COLOR_NAME[c] ?? c} onClick={() => onChange(c)} className={cx('size-7 rounded-full border border-black/20', c === value && 'outline-2 outline-offset-2 outline-pen')} style={{ background: c }} />)}
        <label className={cx('relative grid size-7 cursor-pointer place-items-center overflow-hidden rounded-full border border-dashed border-ink3 text-[15px] leading-none text-ink2', !colors.includes(value) && 'outline-2 outline-offset-2 outline-pen')} title="Another colour" style={colors.includes(value) ? undefined : { background: value }}>
          {colors.includes(value) && '+'}
          <input type="color" aria-label={`${label}: another colour`} className="absolute inset-0 cursor-pointer opacity-0" value={value} onChange={(e) => onChange(e.target.value)} />
        </label>
      </div>
    </div>
  );
}

export function LookEditor({ value: a, onChange }: { value: Appearance; onChange: (a: Appearance) => void }) {
  const set = <K extends keyof Appearance>(k: K) => (v: Appearance[K]) => onChange({ ...a, [k]: v });
  // The leads of the front desk keep the sign of their tool on their shoulders.
  const thing = !!a.head && a.head !== 'person';
  const Select = <K extends 'hair' | 'outfit' | 'glasses' | 'facialHair'>({ k, label, all }: { k: K; label: string; all: readonly Appearance[K][] }) => (
    <Field label={label}>{(id) => <select id={id} className="field" value={a[k]} onChange={(e) => set(k)(e.target.value as Appearance[K])}>{all.map((x) => <option key={x} value={x}>{nice(x)}</option>)}</select>}</Field>
  );
  return (
    <div className="grid gap-4">
      <div className="flex items-end gap-4">
        <Portrait look={a} size={112} className="border border-rule" />
        {!thing && <Button small icon="redo" onClick={() => onChange(randomAppearance(crypto.randomUUID()))}>Surprise me</Button>}
      </div>
      <div className="grid grid-cols-2 gap-3">
        {!thing && Select({ k: 'hair', label: 'Hair', all: HAIR_STYLES })}
        {Select({ k: 'outfit', label: 'Clothes', all: OUTFITS })}
        {!thing && Select({ k: 'glasses', label: 'Glasses', all: GLASSES })}
        {!thing && Select({ k: 'facialHair', label: 'Beard', all: FACIAL_HAIR })}
      </div>
      <Swatches label="Skin" colors={SKIN_TONES} value={a.skin} onChange={set('skin')} />
      {!thing && <Swatches label={a.hair === 'hijab' ? 'Scarf' : 'Hair colour'} colors={HAIR_COLORS} value={a.hairColor} onChange={set('hairColor')} />}
      <Swatches label="Main colour" colors={CLOTH_COLORS} value={a.outfitColor} onChange={set('outfitColor')} />
      <Swatches label="Second colour" colors={CLOTH_COLORS} value={a.accentColor} onChange={set('accentColor')} />
      <Swatches label="Trousers" colors={CLOTH_COLORS} value={a.trousers} onChange={set('trousers')} />
      <Slider label="Height" min={0.88} max={1.12} step={0.01} value={a.height} onChange={set('height')} show={(v) => `${Math.round(v * 172)} cm`} />
      <Slider label="Build" min={0.85} max={1.2} step={0.01} value={a.build} onChange={set('build')} show={(v) => (v < 0.95 ? 'Slim' : v > 1.07 ? 'Broad' : 'Medium')} />
      {!thing && <Switch label="Headphones" checked={a.headphones} onChange={set('headphones')} />}
    </div>
  );
}

/* ---------- which model somebody uses ---------- */

/** A list this long is looked through by typing, not by scrolling. */
const LONG = 30;
export function ModelPick({ provider, value, onChange }: { provider: string; value: string | null; onChange: (m: string | null) => void }) {
  const p = useOffice((s) => s.providers[provider]), all = useModels(provider), [own, setOwn] = useState(false), [find, setFind] = useState('');
  useEffect(() => (setOwn(false), setFind('')), [provider]);
  const known = !value || !all || all.some((m) => m.id === value), chosen = all?.find((m) => m.id === value);
  const standard = p?.defaultModel ? `Default (${all?.find((m) => m.id === p.defaultModel)?.label ?? p.defaultModel})` : 'Default';
  const back = <Button small onClick={() => (setOwn(false), onChange(null))}>Back to the list</Button>;
  return (
    <Field label="Model" hint={chosen?.note ?? (p?.state === 'ready' ? undefined : 'The list appears once the AI is connected.')}>
      {(id) => (own || !known) ? (
        <div className="flex gap-2">
          <input id={id} className="field font-mono text-[14px]!" value={value ?? ''} placeholder="Model name, as the provider writes it" maxLength={120} onChange={(e) => onChange(e.target.value.trim() || null)} />
          {back}
        </div>
      ) : all && all.length > LONG ? (
        <div className="grid gap-1.5">
          <p className="flex items-center gap-2 text-[15px]"><b className="min-w-0 truncate font-medium">{chosen?.label ?? standard}</b>{value && <button type="button" className="shrink-0 text-[14px] text-pen underline" onClick={() => onChange(null)}>Use the default</button>}</p>
          <input id={id} type="search" className="field py-1.5!" placeholder={`Search in ${all.length} models`} value={find} onChange={(e) => setFind(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && e.preventDefault()} />
          <ul className="max-h-44 overflow-y-auto rounded-md border border-rule py-1">
            {all.filter((m) => find.toLowerCase().split(/\s+/).every((w) => `${m.label} ${m.id} ${m.note ?? ''}`.toLowerCase().includes(w))).slice(0, 120).map((m) => <li key={m.id}><button type="button" aria-pressed={m.id === value} className={cx('flex w-full items-baseline gap-3 px-3 py-1 text-left', m.id === value ? 'bg-pen-soft' : 'hover:bg-well')} onClick={() => onChange(m.id)}><span className="min-w-0 truncate">{m.label}</span>{m.note && <span className="ml-auto shrink-0 text-[13px] text-ink2">{m.note.length > 42 ? `${m.note.slice(0, 40)}…` : m.note}</span>}</button></li>)}
          </ul>
          <button type="button" className="justify-self-start text-[14px] text-pen underline" onClick={() => setOwn(true)}>Type the name of another model</button>
        </div>
      ) : (
        <select id={id} className="field" value={value ?? ''} onChange={(e) => (e.target.value === '…' ? setOwn(true) : onChange(e.target.value || null))}>
          <option value="">{standard}</option>
          {value && !all?.some((m) => m.id === value) && <option value={value}>{value}</option>}
          {all?.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
          <option value="…">Another model…</option>
        </select>
      )}
    </Field>
  );
}

const EFFORT_HINT: Record<string, string> = { none: 'Answers at once, without thinking first.', minimal: 'Barely thinks. For very simple things.', low: 'Quick, and uses the fewest tokens.', medium: 'A balance of speed and care.', high: 'Thinks longer. Good for most real work.', xhigh: 'Takes its time with hard problems.', max: 'As thorough as the model can be. Slow, and uses many tokens.' };
export function EffortPick({ provider, model, value, onChange, none = 'Default', label = 'Effort' }: { provider: string; model: string | null; value: string | null; onChange: (e: string | null) => void; none?: string; label?: string }) {
  const p = useOffice((s) => s.providers[provider]), levels = effortsFor(p, useModels(provider), model);
  if (!levels.length) return null;
  const shown = value && !levels.includes(value) ? [...levels, value] : levels;
  return (
    <div className="grid content-start gap-1">
      <span className="font-head text-[15px] font-medium">{label}</span>
      <Choice label={label} value={value ?? ''} options={[{ id: '', label: none }, ...shown.map((l) => ({ id: l, label: effortLabel(l) }))]} onChange={(v) => onChange(v || null)} />
      <p className="text-[14px] text-ink2">{value ? (EFFORT_HINT[value] ?? 'How hard the model thinks before it answers.') : 'How hard the model thinks is left to the tool.'}</p>
    </div>
  );
}

const SHORT: Record<Autonomy, string> = { plan: 'Plan only', ask: 'Ask first', edits: 'Edit freely', full: 'No questions' };
/** Model, effort and permission in one line, right where you write. A change counts from the next step on. */
export function QuickPicks({ e }: { e: Employee }) {
  const p = useOffice((s) => s.providers[e.provider]), all = useModels(e.provider), levels = effortsFor(p, all, e.model);
  const save = (b: Partial<Pick<Employee, 'model' | 'effort' | 'autonomy'>>) => void attempt(() => api.editEmployee(e.id, b));
  const look = 'h-7.5 min-w-0 max-w-40 cursor-pointer truncate rounded-md border border-transparent bg-transparent pl-1.5 pr-1 font-head text-[14px] text-ink2 hover:border-rule hover:bg-sheet hover:text-ink';
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-1 gap-y-0.5" role="group" aria-label="How this conversation runs">
      <AiChip e={e} small />
      {p?.capabilities.switchModel && (all?.length ?? 0) <= LONG && (
        <select className={look} aria-label="Model" title="Model" value={e.model ?? ''} onChange={(x) => save({ model: x.target.value || null })}>
          <option value="">{p.defaultModel ? `Default model (${p.defaultModel})` : 'Default model'}</option>
          {e.model && !all?.some((m) => m.id === e.model) && <option value={e.model}>{e.model}</option>}
          {all?.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
        </select>
      )}
      {levels.length > 0 && (
        <select className={look} aria-label="Effort" title="How hard the model thinks" value={e.effort ?? ''} onChange={(x) => save({ effort: x.target.value || null })}>
          <option value="">Default effort</option>
          {(e.effort && !levels.includes(e.effort) ? [...levels, e.effort] : levels).map((l) => <option key={l} value={l}>{effortLabel(l)} effort</option>)}
        </select>
      )}
      <select className={look} aria-label="Permissions" title={AUTONOMY_LABEL[e.autonomy]} value={e.autonomy} onChange={(x) => save({ autonomy: x.target.value as Autonomy })}>
        {(Object.keys(AUTONOMY_LABEL) as Autonomy[]).map((a) => <option key={a} value={a}>{SHORT[a]}</option>)}
      </select>
    </div>
  );
}

const AUTONOMY_HINT: Record<Autonomy, string> = {
  plan: 'Reads files and proposes. Nothing is changed.',
  ask: 'You approve each file change and each command.',
  edits: 'File changes in the project folder just happen. Commands still need your yes.',
  full: 'Files and commands just happen. Commands can reach everything your own account can reach on this computer.',
};
export function AutonomyPick({ value, onChange }: { value: Autonomy; onChange: (a: Autonomy) => void }) {
  return (
    <div role="radiogroup" aria-label="What needs your permission" className="grid gap-1.5">
      {(Object.keys(AUTONOMY_LABEL) as Autonomy[]).map((a) => (
        <label key={a} className={cx('flex cursor-pointer items-start gap-3 rounded-md border px-3 py-2', a === value ? 'border-pen bg-pen-soft' : 'border-rule hover:bg-well')}>
          <input type="radio" name="autonomy" className="mt-1.5 accent-pen" checked={a === value} onChange={() => onChange(a)} />
          <span><b className="font-head text-[15.5px] font-medium">{AUTONOMY_LABEL[a]}</b><span className="block text-[14px] text-ink2">{AUTONOMY_HINT[a]}</span></span>
        </label>
      ))}
    </div>
  );
}

/* ---------- voice ---------- */

export function VoicePick({ value: v, onChange, onTry }: { value: VoiceProfile; onChange: (v: VoiceProfile) => void; onTry?: (() => void) | undefined }) {
  const from = usePrefs((s) => s.speechFrom), lang = usePrefs((s) => s.language);
  const browser = useVoice((s) => s.browserVoices), server = useVoice((s) => s.server);
  useEffect(() => {
    if (!server) void loadVoiceOptions();
  }, [server]);
  const set = <K extends keyof VoiceProfile>(k: K) => (x: VoiceProfile[K]) => onChange({ ...v, [k]: x });
  const own = [...browser].sort((a, b) => +b.lang.startsWith(lang.slice(0, 2)) - +a.lang.startsWith(lang.slice(0, 2)) || a.name.localeCompare(b.name));
  return (
    <div className="grid gap-3">
      <Switch label="Speaks out loud" checked={v.enabled} onChange={set('enabled')} />
      <Field label="Voice" hint={from === 'server' ? 'Voices from OpenAI, heard from where the person sits.' : 'Voices of your browser. They cost nothing and need no account.'}>
        {(id) => (
          <select id={id} className="field" value={v.voice} disabled={!v.enabled} onChange={(e) => set('voice')(e.target.value)}>
            <option value="">Pick one automatically</option>
            {from === 'server' ? server?.voices.map((x) => <option key={x} value={x}>{nice(x)}</option>) : own.map((x) => <option key={x.voiceURI} value={x.voiceURI}>{x.name} ({x.lang})</option>)}
          </select>
        )}
      </Field>
      {from === 'browser' && !browser.length && <Note icon="sound">This browser offers no voices. Chrome and Edge do.</Note>}
      {from === 'browser' && (
        <>
          <Slider label="Pitch" min={0.5} max={2} step={0.05} value={v.pitch} onChange={set('pitch')} show={(x) => x.toFixed(2)} />
          <Slider label="Speed" min={0.5} max={2} step={0.05} value={v.rate} onChange={set('rate')} show={(x) => `${x.toFixed(2)}x`} />
        </>
      )}
      <Slider label="Volume" value={v.volume} onChange={set('volume')} />
      {onTry && <Button small icon="sound" className="justify-self-start" disabled={!v.enabled} onClick={onTry}>Hear it</Button>}
    </div>
  );
}
