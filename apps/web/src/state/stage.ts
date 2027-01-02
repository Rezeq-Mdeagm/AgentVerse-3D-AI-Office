import { go, openEmployee, openPhone, useUi } from './ui.ts';

/* The line between the 3D office and everything else. The dashboard works without
 * the game: it only asks for things here, and the office answers once it is loaded. */

export interface Stage {
  /** Both return false while the office is not built yet. */
  goToPerson(id: string): boolean;
  goToRoom(id: string): boolean;
  rideTo(floorId: string): void;
  leaveScreens(): void;
  toggleOverview(): void;
  /** Takes the camera out, or puts it away. */
  togglePhoto(): void;
  /** Whether you stand close enough to talk without a phone. */
  isNear(id: string): boolean;
}
let stage: Stage | null = null;
export const setStage = (s: Stage | null): void => void (stage = s);
export const withStage = (f: (s: Stage) => void): void => void (stage && f(stage));

let timer = 0;
function whenReady(f: (s: Stage) => boolean): void {
  clearInterval(timer);
  if (stage && f(stage)) return;
  const until = Date.now() + 20_000;
  timer = window.setInterval(() => {
    if ((stage && f(stage)) || Date.now() > until) clearInterval(timer);
  }, 120);
}

/** Puts you next to someone, on whatever floor they are. Used by lists, messages and commands. */
export function visit(id: string, open = true): void {
  go('office');
  whenReady((s) => s.goToPerson(id));
  if (open) openEmployee(id);
}
/** Opens a conversation the way it would happen: face to face, or on the phone with somebody who is not here. */
export function reach(id: string): void {
  if (useUi.getState().view === 'office' && stage && !stage.isNear(id)) openPhone('chat', id);
  else openEmployee(id);
}
/** Takes the elevator to a floor. */
export function ride(floorId: string): void {
  go('office');
  whenReady((s) => (s.rideTo(floorId), true));
}
/** Takes the camera out, from wherever you are. */
export function photograph(): void {
  go('office');
  whenReady((s) => (s.togglePhoto(), true));
}
export function visitRoom(id: string): void {
  go('office');
  whenReady((s) => s.goToRoom(id));
}
