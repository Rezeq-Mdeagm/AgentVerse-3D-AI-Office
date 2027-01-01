import type { Score } from '@agentverse/shared';
import { create } from 'zustand';
import { api } from '../net/api.ts';
import { list, useOffice } from './office.ts';

/** How often you liked the answer of each AI best. Counted by the server, because this browser does not know older councils. */
export const useScores = create<{ scores: Score[] }>(() => ({ scores: [] }));

const choices = (): string => list(useOffice.getState().meetings).map((m) => (m.best ? `${m.id}${m.best.employeeId}` : '')).sort().join('');

/** Asks again whenever somebody chose an answer. */
export function watchScores(): () => void {
  let known: string | null = null;
  const look = () => {
    const now = choices();
    if (now === known) return;
    known = now;
    void api.scores().then((scores) => useScores.setState({ scores }), () => (known = null));
  };
  look();
  return useOffice.subscribe((s, old) => s.meetings !== old.meetings && look());
}

/** Lets the 3D office celebrate with somebody, if it is open. */
export const celebrate = (employeeId: string): boolean => window.dispatchEvent(new CustomEvent('agentverse:party', { detail: employeeId }));
