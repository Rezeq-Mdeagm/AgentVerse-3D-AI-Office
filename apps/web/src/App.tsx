import { useEffect, useState } from 'react';
import { audio } from './audio/engine.ts';
import { useGame } from './game/engine/state.ts';
import { watchBadges } from './state/badges.ts';
import { usePrefs } from './state/prefs.ts';
import { watchScores } from './state/scores.ts';
import { useUi } from './state/ui.ts';
import { useNoStrayFiles } from './ui/attach.tsx';
import { Desk } from './ui/desk/Desk.tsx';
import { Gate } from './ui/gate.tsx';
import { Command } from './ui/hud/Command.tsx';
import { Toasts, useNews } from './ui/hud/Inbox.tsx';
import { Phone } from './ui/hud/Phone.tsx';
import { Elevator } from './ui/hud/Elevator.tsx';
import { Menu } from './ui/hud/Menu.tsx';
import { TopBar } from './ui/hud/TopBar.tsx';
import { useGlobalKeys } from './ui/keys.ts';
import { soon } from './ui/soon.tsx';
import { Windows } from './ui/windows/Windows.tsx';

const Office3D = soon(() => import('./game/Office3D.tsx'));
const Hud = soon(() => import('./ui/hud/Hud.tsx'));
const Dialogs = soon(() => import('./ui/dialogs/Dialogs.tsx'));

function useTheme(): void {
  const theme = usePrefs((s) => s.theme);
  useEffect(() => {
    const m = matchMedia('(prefers-color-scheme: dark)');
    const f = () => void (document.documentElement.dataset.theme = theme === 'system' ? (m.matches ? 'dark' : 'light') : theme);
    f();
    m.addEventListener('change', f);
    return () => m.removeEventListener('change', f);
  }, [theme]);
}

export function App() {
  useTheme();
  return <Gate><Inside /></Gate>;
}

function Inside() {
  const view = useUi((s) => s.view), dialog = useUi((s) => !!s.dialog || !!s.ais || !!s.confirm);
  // Through the camera you see the office and nothing else. Windows stay as they are until you put it away.
  const photo = useGame((s) => s.mode === 'photo') && view === 'office';
  // The 3D office is only loaded when somebody goes there, and then kept for quick returns.
  const [visited, setVisited] = useState(view === 'office');
  useEffect(() => {
    if (view === 'office') setVisited(true);
    audio.setInOffice(view === 'office');
  }, [view]);
  // Fetched while nothing else is going on, so the first dialog opens at once.
  useEffect(() => {
    const t = setTimeout(() => void Dialogs.ready(), 2500);
    return () => clearTimeout(t);
  }, []);
  useGlobalKeys();
  useNoStrayFiles();
  useNews();
  useEffect(() => watchBadges(), []);
  useEffect(() => watchScores(), []);
  return (
    <>
      {visited && (
        <div className={view === 'office' ? 'fixed inset-0' : 'invisible fixed inset-0'} inert={view !== 'office'}>
          <Office3D meanwhile={<div className="grid h-full place-items-center bg-paper text-ink2" role="status">Turning on the lights…</div>} />
        </div>
      )}
      {view === 'office' ? <><Hud />{!photo && <div className="pointer-events-none fixed right-3 top-3 z-20"><TopBar /></div>}</> : <Desk />}
      <div className={photo ? 'invisible' : undefined} inert={photo}>
        <Windows />
        <Phone />
      </div>
      <Command />
      <Menu />
      <Elevator />
      <Toasts />
      {dialog && <Dialogs />}
    </>
  );
}
