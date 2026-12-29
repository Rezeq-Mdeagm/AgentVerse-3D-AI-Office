import { useEffect, useState } from 'react';
import {
  AUTONOMY_LABEL, CLOTH_COLORS, FACIAL_HAIR, GLASSES, HAIR_COLORS, HAIR_STYLES, OUTFITS, SKIN_TONES, randomAppearance,
  type Appearance, type Autonomy, type ModelOption, type ProviderInfo, type VoiceProfile,
} from '@agentverse/shared';
import { loadVoiceOptions, useVoice } from '../audio/voice.ts';
import { api } from '../net/api.ts';
import { list, useOffice } from '../state/office.ts';
import { usePrefs } from '../state/prefs.ts';
import { openSettings, problem } from '../state/ui.ts';
import { Button, Field, Slider, Switch, cx } from './kit.tsx';
import { Portrait } from './portrait.tsx';
import { Note } from './parts.tsx';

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
  const Select = <K extends 'hair' | 'outfit' | 'glasses' | 'facialHair'>({ k, label, all }: { k: K; label: string; all: readonly Appearance[K][] }) => (
    <Field label={label}>{(id) => <select id={id} className="field" value={a[k]} onChange={(e) => set(k)(e.target.value as Appearance[K])}>{all.map((x) => <option key={x} value={x}>{nice(x)}</option>)}</select>}</Field>
  );
  return (
    <div className="grid gap-4">
      <div className="flex items-end gap-4">
        <Portrait look={a} size={112} className="border border-rule" />
        <Button small icon="redo" onClick={() => onChange(randomAppearance(crypto.randomUUID()))}>Surprise me</Button>
      </div>
      <div className="grid grid-cols-2 gap-3">
        {Select({ k: 'hair', label: 'Hair', all: HAIR_STYLES })}
        {Select({ k: 'outfit', label: 'Clothes', all: OUTFITS })}
        {Select({ k: 'glasses', label: 'Glasses', all: GLASSES })}
        {Select({ k: 'facialHair', label: 'Beard', all: FACIAL_HAIR })}
      </div>
      <Swatches label="Skin" colors={SKIN_TONES} value={a.skin} onChange={set('skin')} />
      <Swatches label={a.hair === 'hijab' ? 'Scarf' : 'Hair colour'} colors={HAIR_COLORS} value={a.hairColor} onChange={set('hairColor')} />
      <Swatches label="Main colour" colors={CLOTH_COLORS} value={a.outfitColor} onChange={set('outfitColor')} />
      <Swatches label="Second colour" colors={CLOTH_COLORS} value={a.accentColor} onChange={set('accentColor')} />
      <Swatches label="Trousers" colors={CLOTH_COLORS} value={a.trousers} onChange={set('trousers')} />
      <Slider label="Height" min={0.88} max={1.12} step={0.01} value={a.height} onChange={set('height')} show={(v) => `${Math.round(v * 172)} cm`} />
      <Slider label="Build" min={0.85} max={1.2} step={0.01} value={a.build} onChange={set('build')} show={(v) => (v < 0.95 ? 'Slim' : v > 1.07 ? 'Broad' : 'Medium')} />
      <Switch label="Headphones" checked={a.headphones} onChange={set('headphones')} />
    </div>
  );
}

/* ---------- which agent is behind someone ---------- */

export const PROVIDER_STATE: Record<ProviderInfo['state'], string> = { ready: 'Ready', needs_setup: 'Needs setup', unavailable: 'Not available', error: 'Problem', checking: 'Checking' };
export const stateColor = (p: ProviderInfo): string => (p.state === 'ready' ? 'text-marker' : p.state === 'checking' ? 'text-ink2' : 'text-stamp');

export function ProviderPick({ value, onChange }: { value: string; onChange: (id: string) => void }) {
  const all = useOffice((s) => s.providers);
  return (
    <div role="radiogroup" aria-label="Runs on" className="grid gap-1.5">
      {list(all).map((p) => (
        <label key={p.id} className={cx('flex cursor-pointer items-start gap-3 rounded-md border px-3 py-2', p.id === value ? 'border-pen bg-pen-soft' : 'border-rule hover:bg-well')}>
          <input type="radio" name="provider" className="mt-1.5 accent-pen" checked={p.id === value} onChange={() => onChange(p.id)} />
          <span className="min-w-0 flex-1">
            <span className="flex flex-wrap items-baseline justify-between gap-x-3"><b className="font-head text-[15.5px] font-medium">{p.label}</b><span className={cx('text-[13.5px]', stateColor(p))}>{PROVIDER_STATE[p.state]}</span></span>
            <span className="block text-[14px] text-ink2">{p.description}</span>
            {p.id === value && p.state !== 'ready' && p.state !== 'checking' && <span className="mt-1 block text-[14px]">{p.detail} <button type="button" className="text-pen underline" onClick={() => openSettings('agents')}>Set it up</button></span>}
          </span>
        </label>
      ))}
    </div>
  );
}

const models = new Map<string, ModelOption[]>();
export function ModelPick({ provider, value, onChange }: { provider: string; value: string | null; onChange: (m: string | null) => void }) {
  const p = useOffice((s) => s.providers[provider]);
  const [all, setAll] = useState<ModelOption[] | null>(models.get(provider) ?? null), [own, setOwn] = useState(false);
  useEffect(() => {
    setAll(models.get(provider) ?? null);
    setOwn(false);
    if (p?.state === 'ready') api.models(provider).then((m) => (models.set(provider, m), setAll(m)), problem);
  }, [provider, p?.state]);
  if (p?.demo) return null;
  const known = !value || all?.some((m) => m.id === value);
  const note = all?.find((m) => m.id === value)?.note;
  return (
    <Field label="Model" hint={note ?? (p?.state === 'ready' ? undefined : 'The list appears once the provider is set up.')}>
      {(id) => (own || !known) ? (
        <div className="flex gap-2">
          <input id={id} className="field font-mono text-[14px]!" value={value ?? ''} placeholder="Model name, as the provider writes it" maxLength={120} onChange={(e) => onChange(e.target.value.trim() || null)} />
          <Button small onClick={() => (setOwn(false), onChange(null))}>Back to the list</Button>
        </div>
      ) : (
        <select id={id} className="field" value={value ?? ''} onChange={(e) => (e.target.value === '…' ? setOwn(true) : onChange(e.target.value || null))}>
          <option value="">{p?.defaultModel ? `Default (${p.defaultModel})` : 'Default'}</option>
          {all?.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
          <option value="…">Another model…</option>
        </select>
      )}
    </Field>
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
