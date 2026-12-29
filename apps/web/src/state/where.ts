import type { Employee, Floor, Room } from '@agentverse/shared';
import { useOffice, type OfficeState } from './office.ts';

type Places = Pick<OfficeState, 'rooms' | 'floors' | 'meetings'>;

export const floorsOf = (s: Pick<OfficeState, 'floors'>): Floor[] => Object.values(s.floors).sort((a, b) => a.level - b.level);
export const groundFloor = (s: Pick<OfficeState, 'floors'>): Floor | undefined => floorsOf(s)[0];

/** The room somebody is in right now: that of their desk, or that of their meeting. */
export function roomOf(e: Pick<Employee, 'id' | 'roomId' | 'status'>, s: Places): Room | undefined {
  if (e.status === 'meeting') {
    const m = Object.values(s.meetings).find((x) => (x.status === 'active' || x.status === 'gathering') && x.roomId && x.participantIds.includes(e.id));
    if (m && s.rooms[m.roomId!]) return s.rooms[m.roomId!];
  }
  return e.roomId ? s.rooms[e.roomId] : undefined;
}
/** Whoever has no desk yet waits on the ground floor. */
export const floorIdOf = (e: Pick<Employee, 'id' | 'roomId' | 'status'>, s: Places): string | null => roomOf(e, s)?.floorId ?? groundFloor(s)?.id ?? null;

/** For a line of text: "shop, Floor 1". The floor is left out when there is only one. */
export function placeText(e: Employee, s: Places): string {
  const r = roomOf(e, s), many = Object.keys(s.floors).length > 1, f = r ? s.floors[r.floorId] : undefined;
  return r ? `${r.name}${many && f ? `, ${f.name}` : ''}` : 'No desk yet';
}
export const usePlace = (e: Employee | undefined): string => useOffice((s) => (e ? placeText(e, s) : ''));
