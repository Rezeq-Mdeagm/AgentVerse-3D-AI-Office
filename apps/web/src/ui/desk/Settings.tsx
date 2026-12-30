import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import type { CompanySettings, ProviderInfo, Role, User } from '@agentverse/shared';
import { browserCanListen, loadVoiceOptions, useVoice } from '../../audio/voice.ts';
import { api } from '../../net/api.ts';
import { isOwner, list, useCanManage, useOffice } from '../../state/office.ts';
import { DEFAULT_KEYS, KEY_LABEL, keyName, setPref, usePrefs, type ActionKey, type Quality } from '../../state/prefs.ts';
import { ask, attempt, toast, useUi } from '../../state/ui.ts';
import { visit } from '../../state/stage.ts';
import { LookEditor, PROVIDER_STATE, stateColor, useTools } from '../forms.tsx';
import { Button, Choice, Field, IconButton, Meter, Slider, Switch, cx } from '../kit.tsx';
import { Note, Section } from '../parts.tsx';
import { LeadPortrait } from '../portrait.tsx';

const TABS = [['agents', 'Tools and keys'], ['sessions', 'Sessions'], ['company', 'Company'], ['graphics', 'Graphics'], ['sound', 'Sound and voice'], ['controls', 'Controls'], ['people', 'Accounts'], ['me', 'You']] as const;

export default function SettingsPage() {
  const tab = useUi((s) => s.settingsTab), owner = useOffice((s) => isOwner(s.user));
  const now = TABS.some(([id]) => id === tab) ? tab : 'agents';
  return (
    <div className="grid max-w-[58rem] items-start gap-6 md:grid-cols-[11rem_minmax(0,1fr)]">
      <div role="tablist" aria-label="Settings" className="flex gap-1 overflow-x-auto md:sticky md:top-0 md:grid">
        {TABS.filter(([id]) => id !== 'people' || owner).map(([id, label]) => <button key={id} type="button" role="tab" aria-selected={id === now} onClick={() => useUi.setState({ settingsTab: id })} className={cx('min-h-9 shrink-0 whitespace-nowrap rounded-md px-3 text-left font-head text-[15.5px] font-medium', id === now ? 'bg-sheet text-ink shadow-[0_1px_2px_rgb(29_39_64/0.2)]' : 'text-ink2 hover:text-ink')}>{label}</button>)}
      </div>
      <div role="tabpanel" className="grid gap-7">
        {now === 'agents' ? <Agents owner={owner} /> : now === 'sessions' ? <Sessions owner={owner} /> : now === 'company' ? <Company owner={owner} /> : now === 'graphics' ? <Graphics /> : now === 'sound' ? <Sounds /> : now === 'controls' ? <Controls /> : now === 'people' ? <People /> : <Me />}
      </div>
    </div>
  );
}

/* ---------- providers ---------- */

function Agents({ owner }: { owner: boolean }) {
  const all = useTools();
  return (
    <>
      <p className="text-ink2">Every tool you connect gets its own lead at the front desk. You chat with them there, and they can call your employees. Sign-ins stay with the tools themselves. Keys are stored encrypted on your server and never sent to the browser.</p>
      {all.map((p) => <Provider key={p.id} p={p} owner={owner} />)}
    </>
  );
}

const CAN: [keyof ProviderInfo['capabilities'], string][] = [['tools', 'Files and commands'], ['approvals', 'Asks for permission'], ['effort', 'Can be told how hard to think'], ['interrupt', 'Can be interrupted'], ['pause', 'Can be paused between steps'], ['asides', 'Answers questions while working'], ['resumeSessions', 'Continues after a restart'], ['attachExisting', 'Brings its sessions into the office'], ['observe', 'Can watch sessions elsewhere'], ['switchModel', 'Changes the model while running'], ['compact', 'Sums up long conversations'], ['webSearch', 'Searches the web']];

function Provider({ p, owner }: { p: ProviderInfo; owner: boolean }) {
  const [v, setV] = useState<Record<string, string>>({}), may = useCanManage(), lead = useOffice((s) => list(s.employees).find((e) => e.role === 'lead' && e.provider === p.id));
  /** The page where you sign in, when the browser did not let us open it. */
  const [page, setPage] = useState<{ url: string | null; text: string } | null>(null);
  useEffect(() => {
    if (p.state === 'ready') setPage(null);
  }, [p.state]);
  const changed = p.fields.filter((f) => v[f.key] !== undefined && v[f.key] !== (f.secret ? '' : (f.value ?? '')));
  const save = async (e: FormEvent) => {
    e.preventDefault();
    const r = await attempt(() => api.setProvider(p.id, Object.fromEntries(changed.map((f) => [f.key, v[f.key]!.trim()]))));
    if (!r) return;
    setV({});
    toast(r.state === 'ready' ? { tone: 'done', title: `${r.label} is ready` } : { tone: 'trouble', title: `Saved, but ${r.label} is not ready`, body: r.detail }, 7000);
  };
  const prepare = async () => {
    // The window has to be opened by the click itself. Later the browser would block it.
    const win = p.action!.kind === 'signIn' ? window.open('about:blank', '_blank') : null;
    const r = await attempt(() => api.prepare(p.id, p.action!.kind));
    if (!r?.url || !win) win?.close();
    else {
      win.opener = null;
      win.location.replace(r.url);
    }
    if (r) setPage(r);
  };
  const ready = p.state === 'ready';
  return (
    <section aria-label={p.label} className="grid gap-3 rounded-lg border border-rule bg-sheet p-4">
      <header className="flex items-start gap-3">
        <LeadPortrait id={p.id} size={52} />
        <div className="min-w-0 flex-1"><h2 className="text-[19px]">{p.label}</h2><p className="text-ink2">{p.description}</p></div>
        <span className={cx('font-head font-medium', stateColor(p))}>{PROVIDER_STATE[p.state]}</span>
      </header>
      <p className={ready || p.state === 'checking' ? '' : 'text-stamp'}>{p.detail}</p>
      {p.limits.length > 0 && (
        <ul className="grid gap-x-6 gap-y-2 sm:grid-cols-2" aria-label="How much of your plan is used">
          {p.limits.map((l) => <li key={l.label} className="grid gap-1 text-[14.5px]"><span className="flex justify-between gap-2"><span>{l.label}</span><span className="tabular-nums text-ink2">{Math.round(l.usedPercent)}% used</span></span><Meter value={l.usedPercent} max={100} label={`${l.label}, used`} />{l.resetsAt && <span className="text-[13.5px] text-ink2">Starts over {new Date(l.resetsAt).toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' })}</span>}</li>)}
        </ul>
      )}
      {!ready && p.setup.length > 0 && <ol className="grid list-decimal gap-1 pl-5">{p.setup.map((s) => <li key={s}><Linked text={s} /></li>)}</ol>}
      {!ready && p.action && owner && <div className="flex flex-wrap items-center gap-3"><Button look="primary" icon={p.action.kind === 'install' ? 'download' : 'link'} onClick={prepare}>{p.action.label}</Button><span className="min-w-0 flex-1 text-[14.5px] text-ink2">{p.action.note}</span></div>}
      {page && !ready && <Note icon="link">{page.text}{page.url && <> <a className="break-all text-pen underline" href={page.url} target="_blank" rel="noreferrer">Open the page</a></>}</Note>}
      {p.fields.length > 0 && owner && (
        <form onSubmit={save} className="grid gap-3">
          {p.fields.map((f) => (
            <Field key={f.key} label={f.label} hint={f.secret && f.value ? <>A key is stored: {f.value}. <button type="button" className="underline" onClick={() => ask({ title: `Remove the key of ${p.label}?`, body: 'Employees on this tool stop working until there is a new key.', action: 'Remove key', danger: true, run: () => attempt(() => api.setProvider(p.id, { apiKey: null }), 'The key was removed').then(() => undefined) })}>Remove it</button></> : undefined}>
              {(id) => <input id={id} className="field font-mono text-[14px]!" type={f.secret ? 'password' : 'text'} autoComplete="off" spellCheck={false} placeholder={f.secret && f.value ? 'Enter a new key to replace it' : f.placeholder} value={v[f.key] ?? (f.secret ? '' : (f.value ?? ''))} onChange={(e) => setV({ ...v, [f.key]: e.target.value })} />}
            </Field>
          ))}
          {changed.length > 0 && <Button look="primary" type="submit" className="justify-self-start">Save and check</Button>}
        </form>
      )}
      <details>
        <summary className="cursor-pointer text-[14.5px] text-ink2">What it can do</summary>
        <ul className="mt-2 grid gap-x-6 gap-y-0.5 text-[14.5px] sm:grid-cols-2">{CAN.map(([k, label]) => <li key={k} className={p.capabilities[k] ? '' : 'text-ink3 line-through'}>{label}</li>)}</ul>
      </details>
      <div className="flex flex-wrap gap-2">
        {lead && <Button small icon="walk" onClick={() => visit(lead.id)}>Go to {lead.name}</Button>}
        {may && <Button small icon="redo" onClick={() => attempt(() => api.checkProvider(p.id), (r) => (r.state === 'ready' ? `${r.label} is ready` : null))}>Check again</Button>}
        {p.docsUrl && <a className="inline-flex min-h-8 items-center px-1 text-[14.5px] text-pen underline" href={p.docsUrl} target="_blank" rel="noreferrer">Documentation</a>}
      </div>
    </section>
  );
}
const Linked = ({ text }: { text: string }): ReactNode => text.split(/(https?:\/\/[^\s,)]+)/).map((x, i) => (i % 2 ? <a key={i} className="break-all text-pen underline" href={x} target="_blank" rel="noreferrer">{x}</a> : x));

/* ---------- sessions ---------- */

function Sessions({ owner }: { owner: boolean }) {
  const s = useOffice((x) => x.settings), save = (p: Partial<CompanySettings>) => void attempt(() => api.settings(p), 'Saved');
  const [days, setDays] = useState(String(s.sessionDays));
  if (!owner) return <Note icon="eye">Only an owner can change these settings.</Note>;
  return (
    <>
      <Section title="Sessions on this computer">
        <Switch label="Bring them into the office" hint="Every folder with sessions of Claude Code or Codex becomes a room, and its latest sessions sit in it. AgentVerse only reads them. Nothing is sent before you write to somebody." checked={s.showSessions} onChange={(v) => save({ showSessions: v })} />
      </Section>
      {s.showSessions && (
        <Section title="Who gets a desk">
          <Slider label="Per folder" min={1} max={12} step={1} value={s.sessionsPerRoom} onChange={(v) => save({ sessionsPerRoom: v })} show={(v) => `${v}`} />
          <form className="flex max-w-md flex-wrap items-center gap-2" onSubmit={(e) => {
            e.preventDefault();
            save({ sessionDays: Math.max(1, Math.min(3650, Math.round(+days || 30))) });
          }}><span>Not older than</span><input className="field w-24!" type="number" min={1} max={3650} aria-label="Days" value={days} onChange={(e) => setDays(e.target.value)} /><span>days</span>{+days !== s.sessionDays && <Button type="submit">Save</Button>}</form>
          <p className="text-[14.5px] text-ink2">Sessions you worked with here always keep their desk. All others stay on the page "Sessions" and can get one with a click.</p>
        </Section>
      )}
    </>
  );
}

/* ---------- company ---------- */

function Company({ owner }: { owner: boolean }) {
  const s = useOffice((x) => x.settings);
  const save = (p: Partial<CompanySettings>, text = 'Saved') => void attempt(() => api.settings(p), text);
  const [name, setName] = useState(s.companyName), [budget, setBudget] = useState(s.monthlyBudgetUsd === null ? '' : String(s.monthlyBudgetUsd)), [idle, setIdle] = useState(String(s.idleAlertMinutes));
  if (!owner) return <Note icon="eye">Only an owner can change these settings.</Note>;
  return (
    <>
      <Section title="Name"><div className="flex max-w-md gap-2"><input className="field" aria-label="Company name" maxLength={60} value={name} onChange={(e) => setName(e.target.value)} />{name.trim() && name !== s.companyName && <Button look="primary" onClick={() => save({ companyName: name.trim() })}>Save</Button>}</div></Section>
      <Section title="Teamwork">
        <Switch label="Ask me before agents hand work to each other" checked={s.handoffPolicy === 'ask'} onChange={(v) => save({ handoffPolicy: v ? 'ask' : 'auto' })} />
        <Switch label="Agents share only files I approved" hint="Otherwise a colleague can get every file that was handed in and not rejected." checked={s.shareOnlyApproved} onChange={(v) => save({ shareOnlyApproved: v })} />
      </Section>
      <Section title="After a restart of the server">
        <Switch label="Connect everyone again" hint="Opens the sessions that were open before. Nothing is sent to the agents, so it costs no tokens." checked={s.reconnectOnStart} onChange={(v) => save({ reconnectOnStart: v })} />
        <Switch label="Continue interrupted tasks" hint="Off means: they wait as blocked until you press Continue." checked={s.resumeAfterRestart} onChange={(v) => save({ resumeAfterRestart: v })} />
      </Section>
      <Section title="Monthly budget">
        <form className="flex max-w-md items-center gap-2" onSubmit={(e) => {
          e.preventDefault();
          save({ monthlyBudgetUsd: budget.trim() === '' ? null : Math.max(0, +budget) });
        }}><span>$</span><input className="field" type="number" min={0} step="1" aria-label="Monthly budget in US dollars" placeholder="No limit" value={budget} onChange={(e) => setBudget(e.target.value)} /><Button type="submit">Save</Button></form>
        <p className="text-[14.5px] text-ink2">When the estimate reaches it, waiting tasks no longer start. Running work goes on, and you can still talk to everyone. It counts estimates, so also set a limit with your provider.</p>
      </Section>
      <Section title="Tell me when someone has nothing to do">
        <form className="flex max-w-md items-center gap-2" onSubmit={(e) => {
          e.preventDefault();
          save({ idleAlertMinutes: Math.max(1, Math.min(1440, Math.round(+idle || 30))) });
        }}><input className="field w-24!" type="number" min={1} max={1440} aria-label="Minutes" value={idle} onChange={(e) => setIdle(e.target.value)} /><span>minutes without work</span><Button type="submit">Save</Button></form>
      </Section>
    </>
  );
}

/* ---------- graphics ---------- */

function Graphics() {
  const p = usePrefs();
  const NOTE: Record<Quality, string> = { low: 'No shadows, fewer live screens. For older laptops.', medium: 'Shadows and live screens nearby.', high: 'Soft light in corners, glow and sharper pictures.', ultra: 'Everything, also far away. Needs a strong graphics card.' };
  return (
    <>
      <Section title="Quality"><Choice label="Quality" value={p.quality} options={[{ id: 'low', label: 'Low' }, { id: 'medium', label: 'Medium' }, { id: 'high', label: 'High' }, { id: 'ultra', label: 'Ultra' }]} onChange={(v) => setPref('quality', v)} /><p className="text-ink2">{NOTE[p.quality]}</p><Switch label="Lower it by itself when the picture stutters" checked={p.adaptive} onChange={(v) => setPref('adaptive', v)} /></Section>
      <Section title="Walls"><Choice label="Walls" value={p.walls} options={[{ id: 'cutaway', label: 'Sink when in the way' }, { id: 'up', label: 'Always up' }, { id: 'down', label: 'Always down' }]} onChange={(v) => setPref('walls', v)} /></Section>
      <Section title="Time of day"><Choice label="Time of day" value={p.daylight} options={[{ id: 'day', label: 'Day' }, { id: 'evening', label: 'Evening' }, { id: 'night', label: 'Night' }, { id: 'clock', label: 'Like outside' }]} onChange={(v) => setPref('daylight', v)} /></Section>
      <Section title="Names"><Switch label="Show names and speech above people" checked={p.names} onChange={(v) => setPref('names', v)} /></Section>
      <Section title="Colours of the interface"><Choice label="Colours" value={p.theme} options={[{ id: 'system', label: 'Like the computer' }, { id: 'light', label: 'Light' }, { id: 'dark', label: 'Dark' }]} onChange={(v) => setPref('theme', v)} /></Section>
    </>
  );
}

/* ---------- sound ---------- */

const LANGUAGES = [['en-US', 'English (US)'], ['en-GB', 'English (UK)'], ['de-DE', 'German'], ['fr-FR', 'French'], ['es-ES', 'Spanish'], ['it-IT', 'Italian'], ['pt-BR', 'Portuguese (Brazil)'], ['nl-NL', 'Dutch'], ['pl-PL', 'Polish'], ['tr-TR', 'Turkish'], ['ar-SA', 'Arabic'], ['he-IL', 'Hebrew'], ['ru-RU', 'Russian'], ['uk-UA', 'Ukrainian'], ['hi-IN', 'Hindi'], ['ja-JP', 'Japanese'], ['ko-KR', 'Korean'], ['zh-CN', 'Chinese (simplified)']] as const;

function Sounds() {
  const p = usePrefs(), v = useVoice(), people = useOffice((s) => s.employees), may = useCanManage();
  useEffect(() => void loadVoiceOptions(), []);
  const vol = (k: keyof typeof p.volume) => (x: number) => setPref('volume', { ...p.volume, [k]: x });
  const langs = LANGUAGES.some(([id]) => id === p.language) ? LANGUAGES : ([[p.language, p.language], ...LANGUAGES] as const);
  return (
    <>
      <Section title="Volume">
        <Switch label="Mute everything" checked={p.muted} onChange={(x) => setPref('muted', x)} />
        <Slider label="All sound" value={p.volume.master} onChange={vol('master')} />
        <Slider label="Office sounds" value={p.volume.ambient} onChange={vol('ambient')} />
        <Slider label="Effects" value={p.volume.effects} onChange={vol('effects')} />
        <Slider label="Voices" value={p.volume.voice} onChange={vol('voice')} />
        <Switch label="Music" hint="A slow tune, made on the spot." checked={p.music} onChange={(x) => setPref('music', x)} />
        {p.music && <Slider label="Music volume" value={p.volume.music} onChange={vol('music')} />}
      </Section>
      <Section title="Talking">
        <Switch label="Employees read their answers aloud" checked={p.speak} onChange={(x) => setPref('speak', x)} />
        <div className="grid gap-1"><span className="font-head text-[15px] font-medium">Voices come from</span><Choice label="Voices" value={p.speechFrom} options={[{ id: 'browser', label: 'This browser' }, { id: 'server', label: 'OpenAI, through your server' }]} onChange={(x) => setPref('speechFrom', x)} />{p.speechFrom === 'server' && <p className={cx('text-[14.5px]', v.server?.speech ? 'text-ink2' : 'text-stamp')}>{v.server?.detail ?? 'Checking…'}</p>}</div>
        <div className="grid gap-1"><span className="font-head text-[15px] font-medium">Your voice is understood by</span><Choice label="Speech recognition" value={p.hearWith} options={[{ id: 'browser', label: 'This browser' }, { id: 'server', label: 'OpenAI, through your server' }]} onChange={(x) => setPref('hearWith', x)} /><p className="text-[14.5px] text-ink2">{p.hearWith === 'browser' ? (browserCanListen ? 'Chrome and Edge send your speech to their maker to turn it into text.' : 'This browser cannot do that. Use Chrome or Edge, or let your server do it.') : (v.server?.transcription ? 'Your recording goes to your server, and from there to OpenAI.' : (v.server?.detail ?? 'Checking…'))}</p></div>
        <div className="grid gap-1"><span className="font-head text-[15px] font-medium">Microphone</span><Choice label="Microphone" value={p.micMode} options={[{ id: 'push', label: `Hold ${keyName(p.keys.talk)} to talk` }, { id: 'open', label: 'Stay on' }]} onChange={(x) => setPref('micMode', x)} />{p.micMode === 'open' && <p className="text-[14.5px] text-ink2">Turn it on with the microphone button in the office. It pauses while an employee speaks, so they do not hear themselves.</p>}</div>
        {v.mic === 'denied' && <Note tone="trouble" icon="micOff">Your browser blocks the microphone for this page. Allow it with the icon next to the address bar.</Note>}
        <Field label="Language you speak">{(id) => <select id={id} className="field max-w-xs" value={p.language} onChange={(e) => setPref('language', e.target.value)}>{langs.map(([k, n]) => <option key={k} value={k}>{n}</option>)}</select>}</Field>
      </Section>
      {may && list(people).length > 0 && (
        <Section title="How loud each person speaks">
          {list(people).sort((a, b) => a.name.localeCompare(b.name)).map((e) => <Loudness key={e.id} id={e.id} name={e.name} />)}
        </Section>
      )}
    </>
  );
}
function Loudness({ id, name }: { id: string; name: string }) {
  const voice = useOffice((s) => s.employees[id]!.voice), [v, setV] = useState(voice.volume);
  useEffect(() => setV(voice.volume), [voice.volume]);
  useEffect(() => {
    if (v === voice.volume) return;
    const t = setTimeout(() => void attempt(() => api.editEmployee(id, { voice: { ...voice, volume: v } })), 500);
    return () => clearTimeout(t);
  }, [v]);
  return <Slider label={name} value={v} onChange={setV} />;
}

/* ---------- controls ---------- */

function Controls() {
  const p = usePrefs(), [wait, setWait] = useState<ActionKey | null>(null);
  useEffect(() => {
    if (!wait) return;
    const f = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.code === 'Escape' && wait !== 'menu') return setWait(null);
      const other = (Object.keys(p.keys) as ActionKey[]).find((k) => k !== wait && p.keys[k] === e.code);
      // Two actions on one key would both happen, so they swap.
      setPref('keys', { ...p.keys, [wait]: e.code, ...(other ? { [other]: p.keys[wait] } : {}) });
      if (other) toast({ tone: 'plain', title: `${KEY_LABEL[other]} is now on ${keyName(p.keys[wait])}` }, 4000);
      setWait(null);
    };
    window.addEventListener('keydown', f, true);
    return () => window.removeEventListener('keydown', f, true);
  }, [wait, p.keys]);
  return (
    <>
      <Section title="Keys" right={<Button small look="quiet" onClick={() => setPref('keys', DEFAULT_KEYS)}>Standard keys</Button>}>
        <ul className="grid gap-1">{(Object.keys(KEY_LABEL) as ActionKey[]).map((k) => <li key={k} className="flex items-center justify-between gap-3 rounded-md px-2 py-1 hover:bg-sheet"><span>{KEY_LABEL[k]}</span><button type="button" onClick={() => setWait(k)} className={cx('min-h-8 min-w-24 rounded-md border px-3 font-head font-medium', wait === k ? 'is-busy border-pen bg-pen text-on-pen' : 'border-rule bg-sheet')}>{wait === k ? 'Press a key' : keyName(p.keys[k])}</button></li>)}</ul>
        <p className="text-[14.5px] text-ink2">The arrow keys always walk too.</p>
      </Section>
      <Section title="Mouse and camera">
        <Slider label="Speed" min={0.3} max={2.5} step={0.1} value={p.sensitivity} onChange={(x) => setPref('sensitivity', x)} show={(x) => `${x.toFixed(1)}x`} />
        <Switch label="Up is down" checked={p.invertY} onChange={(x) => setPref('invertY', x)} />
        <Choice label="View while walking" value={p.camera} options={[{ id: 'third', label: 'Third person' }, { id: 'first', label: 'First person' }]} onChange={(x) => setPref('camera', x)} />
        <Button small className="justify-self-start" onClick={() => (setPref('introSeen', 0), toast({ tone: 'done', title: 'The tips show up in the office again' }, 3000))}>Show the tips again</Button>
      </Section>
    </>
  );
}

/* ---------- accounts ---------- */

const ROLE: Record<Role, string> = { owner: 'Owner, may do everything', manager: 'Manager, may direct agents', viewer: 'Viewer, may only look' };
function People() {
  const me = useOffice((s) => s.user), [all, setAll] = useState<User[]>([]), [v, setV] = useState({ displayName: '', username: '', password: '', role: 'manager' as Role });
  const load = () => void attempt(() => api.users()).then((r) => r && setAll(r));
  useEffect(load, []);
  return (
    <>
      <Section title="Who can sign in">
        <ul className="grid gap-1.5">{all.map((u) => <li key={u.id} className="flex items-center justify-between gap-3 rounded-md border border-rule bg-sheet px-3 py-2"><span><b className="font-head font-medium">{u.displayName}</b> <span className="text-ink2">{u.username}</span><span className="block text-[14px] text-ink2">{ROLE[u.role]}</span></span>{u.id !== me?.id && <IconButton icon="trash" label={`Remove ${u.displayName}`} onClick={() => ask({ title: `Remove the account of ${u.displayName}?`, body: 'They are signed out everywhere at once.', action: 'Remove account', danger: true, run: () => attempt(() => api.removeUser(u.id), 'The account was removed').then(load) })} />}</li>)}</ul>
      </Section>
      <Section title="Add an account">
        <form className="grid max-w-md gap-3" onSubmit={(e) => {
          e.preventDefault();
          void attempt(() => api.addUser(v), `${v.displayName} can sign in now`).then((r) => {
            if (!r) return;
            setV({ displayName: '', username: '', password: '', role: 'manager' });
            load();
          });
        }}>
          <Field label="Name">{(id) => <input id={id} className="field" required maxLength={60} value={v.displayName} onChange={(e) => setV({ ...v, displayName: e.target.value })} />}</Field>
          <Field label="User name">{(id) => <input id={id} className="field" required autoComplete="off" autoCapitalize="none" value={v.username} onChange={(e) => setV({ ...v, username: e.target.value })} />}</Field>
          <Field label="First password" hint="At least 10 characters. They can change it later.">{(id) => <input id={id} className="field" type="password" required minLength={10} autoComplete="new-password" value={v.password} onChange={(e) => setV({ ...v, password: e.target.value })} />}</Field>
          <Field label="Role">{(id) => <select id={id} className="field" value={v.role} onChange={(e) => setV({ ...v, role: e.target.value as Role })}>{(Object.keys(ROLE) as Role[]).map((r) => <option key={r} value={r}>{ROLE[r]}</option>)}</select>}</Field>
          <Button look="primary" type="submit" className="justify-self-start">Add account</Button>
        </form>
      </Section>
    </>
  );
}

function Me() {
  const p = usePrefs(), user = useOffice((s) => s.user), [current, setCurrent] = useState(''), [next, setNext] = useState('');
  return (
    <>
      <Section title="How you look in the office"><LookEditor value={p.me} onChange={(a) => setPref('me', a)} /></Section>
      <Section title="Messages from the browser"><Switch label="Tell me when this tab is in the background" hint="For questions, approvals, errors and finished tasks." checked={p.alerts} onChange={async (x) => {
        if (x && 'Notification' in window && (await Notification.requestPermission()) !== 'granted') return toast({ tone: 'trouble', title: 'Your browser does not allow messages from this page', body: 'Change it with the icon next to the address bar.' }, 8000);
        setPref('alerts', x);
      }} /></Section>
      <Section title="Password">
        <form className="grid max-w-md gap-3" onSubmit={(e) => {
          e.preventDefault();
          void attempt(() => api.password(current, next), 'Your password is changed. Other devices were signed out.').then((r) => r && (setCurrent(''), setNext('')));
        }}>
          <input type="text" hidden autoComplete="username" readOnly value={user?.username ?? ''} />
          <Field label="Current password">{(id) => <input id={id} className="field" type="password" required autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} />}</Field>
          <Field label="New password" hint="At least 10 characters.">{(id) => <input id={id} className="field" type="password" required minLength={10} autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} />}</Field>
          <Button type="submit" className="justify-self-start">Change password</Button>
        </form>
      </Section>
    </>
  );
}
