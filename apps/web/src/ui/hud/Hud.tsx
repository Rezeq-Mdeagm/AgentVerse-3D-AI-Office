import { memo, useEffect, useMemo, useState } from 'react';
import type { Employee } from '@agentverse/shared';
import { setOpenMic, useVoice } from '../../audio/voice.ts';
import { leaveScreens, lookAtScreens, toggleOverview } from '../../game/engine/interact.ts';
import { visit } from '../../state/stage.ts';
import { input } from '../../game/engine/input.ts';
import { game, useGame } from '../../game/engine/state.ts';
import { list, useCanManage, useOffice } from '../../state/office.ts';
import { keyName, setPref, usePrefs } from '../../state/prefs.ts';
import { useUi } from '../../state/ui.ts';
import { Icon } from '../icons.tsx';
import { Button, IconButton, Key, cx } from '../kit.tsx';
import { PersonLine, byNeed, useNarrow } from '../parts.tsx';
import { HoldToTalk } from '../windows/Talk.tsx';
import { countText, tone, useCounts } from './TopBar.tsx';
import { Touch } from './Touch.tsx';
import { Wheel } from './Wheel.tsx';

/** Everything that lies over the 3D office. */
export default function Hud() {
  const wheel = useUi((s) => s.wheel);
  const coarse = useMemo(() => matchMedia('(pointer: coarse)').matches, []);
  return (
    <div className="pointer-events-none fixed inset-0 z-20">
      {coarse && <Touch />}
      <Board />
      <Prompt />
      <Ears />
      <Intro />
      {wheel && <Wheel id={wheel} />}
    </div>
  );
}

/* ---------- the in and out board ---------- */

/** Who is here and what they are doing, like the board next to an office door. */
function Board() {
  const all = useOffice((s) => s.employees), company = useOffice((s) => s.settings.companyName);
  const narrow = useNarrow(900), may = useCanManage();
  const [open, setOpen] = useState(!narrow), [find, setFind] = useState('');
  // While you read somebody's screens, the list makes room for them.
  const reading = useGame((s) => s.mode === 'focus');
  useEffect(() => setOpen(!narrow && !reading), [narrow, reading]);
  const n = useCounts();
  const people = useMemo(() => list(all).filter((e) => `${e.name} ${e.title}`.toLowerCase().includes(find.trim().toLowerCase())).sort(byNeed(tone)), [all, find]);
  return (
    <section aria-label="Employees" className={cx('pointer-events-auto absolute left-3 top-3 flex max-h-[min(66vh,38rem)] max-sm:top-17 max-sm:max-h-[44vh] flex-col overflow-hidden rounded-lg bg-sheet shadow-win', open ? 'w-[264px]' : '')}>
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex items-center gap-3 px-3 py-2 text-left hover:bg-well">
        <span className="min-w-0 flex-1"><b className="block truncate font-head text-[17px] font-semibold leading-5.5">{company}</b><span className={cx('block text-[13.5px] leading-4.5', n['needs-you'] ? 'font-medium' : 'text-ink2')}>{countText(n)}</span></span>
        <Icon name="chevron" className={cx('shrink-0 text-ink2 transition-transform', open && 'rotate-180')} />
      </button>
      {open && (
        <>
          {n.total > 12 && <input type="search" aria-label="Find someone" placeholder="Find someone" className="field mx-2 mb-1 w-auto! py-1!" value={find} onChange={(e) => setFind(e.target.value)} />}
          <ul className="min-h-0 overflow-y-auto border-t border-rule px-1 py-1">
            {people.slice(0, 60).map((e) => <Colleague key={e.id} e={e} />)}
            {people.length > 60 && <li className="px-2 py-1.5 text-[14px] text-ink2">and {people.length - 60} more. The dashboard lists everyone.</li>}
            {!people.length && n.total > 0 && <li className="px-2 py-1.5 text-ink2">Nobody with that name</li>}
          </ul>
          {may && <div className="border-t border-rule p-1.5"><Button small look="quiet" icon="plus" className="w-full justify-start!" onClick={() => useUi.setState({ dialog: { kind: 'hire' } })}>Hire someone</Button></div>}
        </>
      )}
    </section>
  );
}

const Colleague = memo(function Colleague({ e }: { e: Employee }) {
  return <li><PersonLine e={e} onClick={() => visit(e.id)} className={tone(e) === 'needs-you' ? 'bg-hilite-soft hover:bg-hilite/45!' : ''} /></li>;
});

/* ---------- what you can do here ---------- */

function Prompt() {
  const { target, mode, sitting, focus } = useGame(), may = useCanManage();
  const keys = usePrefs((s) => s.keys), busy = useUi((s) => s.menu || s.command.open || !!s.wheel || !!s.dialog);
  const e = useOffice((s) => (target?.kind === 'employee' ? s.employees[target.id] : undefined));
  if (busy) return null;
  const row: { key: string; label: string; run: () => void }[] = [];
  const up = { key: keyName(keys.interact), label: 'Stand up', run: () => input.press('interact') };
  if (mode === 'focus' && focus?.endsWith(':ceo')) {
    if (may) row.push({ key: keyName(keys.command), label: 'Give a command', run: () => useUi.setState({ command: { open: true, text: '' } }) }, { key: '', label: 'New task', run: () => useUi.setState({ dialog: { kind: 'task' } }) });
    row.push(up);
  } else if (mode === 'focus') row.push({ key: keyName(keys.screens), label: 'Step back', run: leaveScreens });
  else if (mode === 'overview') row.push({ key: keyName(keys.overview), label: 'Back to walking', run: toggleOverview });
  else if (sitting) row.push(up, ...(sitting.endsWith(':ceo') ? [{ key: keyName(keys.screens), label: 'Look at your screens', run: () => lookAtScreens() }] : []));
  else if (e) row.push({ key: keyName(keys.interact), label: `Interact with ${e.name}`, run: () => input.press('interact') }, { key: keyName(keys.screens), label: 'Look at the screens', run: () => lookAtScreens(e.id) });
  else if (target?.kind === 'usable') row.push({ key: keyName(target.usable.key === 'F' ? keys.screens : keys.interact), label: target.usable.label, run: () => input.press(target.usable.key === 'F' ? 'screens' : 'interact') });
  if (!row.length) return null;
  return (
    <div className="absolute inset-x-0 bottom-6 grid justify-items-center gap-2 max-sm:pl-17 max-sm:pr-3">
      {mode === 'focus' && <p className="rounded-md bg-[#0f1522]/80 px-3 py-1 text-[14.5px] text-white">Click a screen to open it large</p>}
      {mode === 'overview' && <p className="rounded-md bg-[#0f1522]/80 px-3 py-1 text-[14.5px] text-white">Click a person or a room to go there</p>}
      <div className="pointer-events-auto flex flex-wrap justify-center gap-2">
        {row.map((r) => <button key={r.label} type="button" onClick={r.run} className="flex min-h-10 items-center gap-2 rounded-lg bg-sheet px-3.5 py-1 has-[kbd]:pl-2 font-head text-[16px] font-medium shadow-win hover:bg-well [@media(pointer:coarse)]:px-3.5">{r.key && <span className="[@media(pointer:coarse)]:hidden"><Key>{r.key}</Key></span>}{r.label}</button>)}
      </div>
    </div>
  );
}

/* ---------- the microphone ---------- */

function Ears() {
  const v = useVoice(), mode = usePrefs((s) => s.micMode), keys = usePrefs((s) => s.keys), may = useCanManage();
  const speaker = useOffice((s) => (v.speaking ? s.employees[v.speaking] : undefined));
  const near = useGame((s) => (s.target?.kind === 'employee' ? s.target.id : null)), e = useOffice((s) => (near ? s.employees[near] : undefined));
  const open = mode === 'open';
  useEffect(() => () => setOpenMic(false), [mode]);
  if (!may) return null;
  return (
    <div className="absolute bottom-6 left-3 flex max-w-[min(26rem,calc(100vw-1.5rem))] items-end gap-2">
      <div className="pointer-events-auto rounded-lg bg-sheet shadow-win">
        {open ? <IconButton className="size-12!" icon={v.listening ? 'mic' : 'micOff'} label={v.listening ? 'Turn the microphone off' : 'Turn the microphone on'} active={v.listening} onClick={() => setOpenMic(!v.listening)} /> : <HoldToTalk big name={e?.name ?? 'the office'} />}
      </div>
      {(v.listening || v.working || speaker) && (
        <p className="rounded-lg bg-[#0f1522]/88 px-3 py-2 text-[15px] text-white" aria-live="polite">
          {v.listening ? v.heard || `Listening${e ? ` for ${e.name}` : ''}…` : v.working ? 'Turning your words into text…' : `${speaker!.name} is speaking`}
        </p>
      )}
      {!v.listening && !v.working && !speaker && e && !open && <p className="hidden rounded-lg bg-[#0f1522]/70 px-2.5 py-1.5 text-[14px] text-white lg:block">Hold {keyName(keys.talk)} and speak to {e.name}</p>}
    </div>
  );
}

/* ---------- the first minute ---------- */

function Intro() {
  const done = usePrefs((s) => s.introDone), keys = usePrefs((s) => s.keys), menu = useUi((s) => s.menu);
  const coarse = matchMedia('(pointer: coarse)').matches;
  if (done || menu) return null;
  const k = (c: string) => <Key>{keyName(c)}</Key>;
  return (
    <section aria-label="How to move" className="pointer-events-auto absolute bottom-24 left-1/2 grid w-[min(30rem,calc(100vw-1.5rem))] -translate-x-1/2 gap-3 rounded-lg bg-sheet p-4 shadow-win">
      <h2 className="text-[20px]">Welcome to your office</h2>
      {coarse ? <p>Walk with the stick on the left and drag anywhere else to look around. Tap a person to talk.</p> : (
        <ul className="grid gap-1.5 leading-7">
          <li>{k(keys.forward)} {k(keys.left)} {k(keys.back)} {k(keys.right)} walk, {k(keys.run)} runs, {k(keys.jump)} jumps</li>
          <li>Click into the office to look around with the mouse. {k(keys.menu)} gives the mouse back.</li>
          <li>Next to someone, {k(keys.interact)} shows what you can do and {k(keys.screens)} shows their screens.</li>
          <li>{k(keys.overview)} shows the office from above, {k(keys.camera)} changes the camera.</li>
        </ul>
      )}
      <Button look="primary" className="justify-self-start" onClick={() => {
        setPref('introDone', true);
        if (game.player) input.capture();
      }}>Look around</Button>
    </section>
  );
}
