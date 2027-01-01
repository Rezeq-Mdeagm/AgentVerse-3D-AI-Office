import { useEffect } from 'react';
import { startListening, stopListening } from '../audio/voice.ts';
import { input, typing } from '../game/engine/input.ts';
import { useGame } from '../game/engine/state.ts';
import { canManage, useOffice } from '../state/office.ts';
import { usePrefs } from '../state/prefs.ts';
import { withStage } from '../state/stage.ts';
import { closePhone, closeWindow, isBusyUi, togglePhone, useUi } from '../state/ui.ts';

/** Closes the topmost thing, one at a time. When nothing is open, it opens the menu. */
export function escape(): void {
  const ui = useUi.getState(), mode = useGame.getState().mode;
  if (ui.menu || ui.elevator) return useUi.setState({ menu: false, elevator: false });
  if (ui.view === 'office' && mode === 'photo') return withStage((s) => s.togglePhoto());
  // The phone lies on top of the windows.
  if (ui.phone.open) return closePhone();
  const top = [...ui.windows].sort((a, b) => b.z - a.z)[0];
  if (top) return closeWindow(top.id);
  if (ui.view === 'office' && mode === 'focus') return withStage((s) => s.leaveScreens());
  if (ui.view === 'office' && mode === 'overview') return withStage((s) => s.toggleOverview());
  useUi.setState({ menu: true });
}

/** Keys that work everywhere, with or without the 3D office. */
export function useGlobalKeys(): void {
  useEffect(() => {
    let talking = false;
    const down = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
      const { keys } = usePrefs.getState(), ui = useUi.getState();
      if (e.key === 'Escape' || e.code === keys.menu) {
        if (ui.dialog || ui.confirm || ui.menu || ui.elevator || ui.wheel || ui.command.open || (typing() && e.key !== 'Escape')) return;
        // Otherwise the same key press would close the menu it has just opened.
        e.preventDefault();
        return escape();
      }
      if (e.code === keys.phone && !typing() && !isBusyUi()) {
        e.preventDefault();
        input.release();
        return togglePhone();
      }
      if (typing() || isBusyUi() || !canManage(useOffice.getState().user)) return;
      if (e.code === keys.command) {
        e.preventDefault();
        input.release();
        useUi.setState({ command: { open: true, text: '' } });
      } else if (e.code === keys.talk) {
        talking = true;
        void startListening();
      }
    };
    const up = (e: KeyboardEvent) => {
      if (talking && e.code === usePrefs.getState().keys.talk) {
        talking = false;
        stopListening();
      }
    };
    const blur = () => {
      if (talking) stopListening();
      talking = false;
    };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    window.addEventListener('blur', blur);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      window.removeEventListener('blur', blur);
    };
  }, []);
}
