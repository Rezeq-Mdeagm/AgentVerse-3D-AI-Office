import type * as THREE from 'three';
import { create } from 'zustand';
import type { Usable, WorldPlan } from '../world/plan.ts';
import type { Actor } from './actors.ts';
import type { Player } from './player.ts';

export type CameraMode = 'third' | 'first' | 'overview' | 'focus';

export type Target = { kind: 'employee'; id: string } | { kind: 'usable'; usable: Usable };

interface GameUi {
  mode: CameraMode;
  /** The desk whose screens fill the view, as `room:desk`, or `room:ceo` for your own. */
  focus: string | null;
  target: Target | null;
  locked: boolean;
  /** The screen under the mouse while looking at a desk. */
  hover: number | null;
  sitting: string | null;
  fps: number;
}
export const useGame = create<GameUi>(() => ({ mode: 'third', focus: null, target: null, locked: false, hover: null, sitting: null, fps: 60 }));

/** Things that change every frame. They live outside React on purpose. */
export const game = {
  world: null as WorldPlan | null,
  player: null as Player | null,
  actors: new Map<string, Actor>(),
  camera: null as THREE.PerspectiveCamera | null,
  /** Seconds since the office was opened. */
  time: 0,
  /** Name tags and bubbles, moved by the frame loop. */
  labels: new Map<string, HTMLElement>(),
  /** Who is being heard right now, and how loudly (0..1). */
  speaking: new Map<string, number>(),
  listeners: new Set<(name: GameSound, at: THREE.Vector3, who?: string) => void>(),
};

export type GameSound = 'step' | 'jump' | 'land' | 'door-open' | 'door-close' | 'coffee' | 'water' | 'slap' | 'highfive' | 'throw' | 'paper' | 'arcade' | 'pingpong' | 'cheer' | 'sit' | 'fridge' | 'pop' | 'key' | 'click';
export function sound(name: GameSound, at: THREE.Vector3, who?: string): void {
  for (const fn of game.listeners) fn(name, at, who);
}
