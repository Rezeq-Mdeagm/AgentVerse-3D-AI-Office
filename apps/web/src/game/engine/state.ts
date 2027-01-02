import type * as THREE from 'three';
import { create } from 'zustand';
import { useOffice } from '../../state/office.ts';
import { groundFloor } from '../../state/where.ts';
import type { Usable, WorldPlan } from '../world/plan.ts';
import type { Actor } from './actors.ts';
import type { Prank } from './fun.ts';
import type { Player } from './player.ts';
import type { Guest } from './teamwork.ts';
import type { ToolCategory } from '@agentverse/shared';

export type CameraMode = 'third' | 'first' | 'overview' | 'focus' | 'photo';

export type Target = { kind: 'employee'; id: string } | { kind: 'usable'; usable: Usable };

export interface Gadget {
  cat: ToolCategory;
  call: string;
  text: string;
  at: number;
  until: number;
}

interface GameUi {
  mode: CameraMode;
  /** The floor you are on. Null stands for the ground floor. */
  floorId: string | null;
  /** Shown for a moment after you came somewhere at once: by elevator or from a list. */
  arrival: { title: string; note: string; at: number } | null;
  /** The desk whose screens fill the view, as `room:desk`, or `room:ceo` for your own. */
  focus: string | null;
  target: Target | null;
  locked: boolean;
  /** The screen under the mouse while looking at a desk. */
  hover: number | null;
  sitting: string | null;
  /** The last gesture you made. One key repeats it. */
  gesture: Prank;
}
export const useGame = create<GameUi>(() => ({ mode: 'third', floorId: null, arrival: null, focus: null, target: null, locked: false, hover: null, sitting: null, gesture: 'highfive' }));

/** The floor that is drawn. A floor that was removed leads back to the ground. */
export function shownFloor(): string | null {
  const { floors } = useOffice.getState(), id = useGame.getState().floorId;
  return id && floors[id] ? id : (groundFloor({ floors })?.id ?? null);
}

/** Things that change every frame. They live outside React on purpose. */
export const game = {
  world: null as WorldPlan | null,
  player: null as Player | null,
  actors: new Map<string, Actor>(),
  /** Subagents who stand with whoever called them, by `person:subagent`. */
  guests: new Map<string, Guest>(),
  /** The tool that somebody uses at this moment. */
  tools: new Map<string, Gadget>(),
  /** When you last pressed something on your phone. */
  tapped: -9,
  camera: null as THREE.PerspectiveCamera | null,
  /** Where the camera in your hands is, while you take photos. People look into it. */
  lens: null as THREE.Vector3 | null,
  /** You are about to step out of the elevator of another floor. */
  outOfElevator: false,
  /** Where you have just appeared, for a ring on the floor. */
  landing: null as { at: THREE.Vector3; born: number } | null,
  /** Who would get the files that you are holding over the office. */
  gift: null as string | null,
  /** Seconds since the office was opened. */
  time: 0,
  /** How many of them the picture that is being drawn takes in. */
  step: 0,
  /** 1 is real time. Development tools slow it down to look closely at a movement. */
  pace: 1,
  /** Things that happen a moment later. Counted in the time of the game, so they stay in step with the picture. */
  due: [] as { at: number; run: () => void }[],
  /** Name tags and bubbles, moved by the frame loop. */
  labels: new Map<string, HTMLElement>(),
  /** Who is being heard right now, and how loudly (0..1). */
  speaking: new Map<string, number>(),
  listeners: new Set<(name: GameSound, at: THREE.Vector3Like, who?: string) => void>(),
};

/** How much time one picture takes in. A single long one among short ones is a hiccup, and the world waits for it. Where every picture takes long, people move in bigger steps instead of getting slower. */
export const stepFor = (took: number, before: number): number => Math.min(took, Math.max(0.08, Math.min(0.3, before * 1.5)));
/** Whatever falls or bumps into things moves in short parts, so that it does the same at every speed of the picture. */
export function inParts(dt: number, move: (dt: number) => void): void {
  const n = Math.max(1, Math.ceil(dt / 0.05));
  for (let i = 0; i < n; i++) move(dt / n);
}

export function later(seconds: number, run: () => void): void {
  game.due.push({ at: game.time + seconds, run });
}
export function runDue(): void {
  for (let i = 0; i < game.due.length; ) {
    if (game.due[i]!.at > game.time) i++;
    else game.due.splice(i, 1)[0]!.run();
  }
}

export type GameSound = 'step' | 'jump' | 'land' | 'door-open' | 'door-close' | 'coffee' | 'water' | 'slap' | 'highfive' | 'bump' | 'spin' | 'elevator' | 'arrive' | 'throw' | 'paper' | 'arcade' | 'pingpong' | 'cheer' | 'sit' | 'fridge' | 'pop' | 'shutter' | 'meow' | 'purr' | 'key' | 'click' | 'buzz' | 'sent';
export function sound(name: GameSound, at: THREE.Vector3Like, who?: string): void {
  for (const fn of game.listeners) fn(name, at, who);
}
