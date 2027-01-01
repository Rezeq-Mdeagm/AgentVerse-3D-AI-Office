import * as THREE from 'three';
import { create } from 'zustand';
import { crestFor } from '@agentverse/shared';
import { earn } from '../../state/badges.ts';
import { useUi } from '../../state/ui.ts';
import type { Action } from '../character/pose.ts';
import { drawCrest } from '../kit/crest-canvas.ts';
import { confetti } from './fun.ts';
import { game, sound, useGame } from './state.ts';

/* The camera in your hands. While it is out you stay where you are, and the view flies. */

/** A look is a few layers of colour over the picture. The browser lays them over the office, and the same ones over the photo, so you get what you saw. */
type Layer = [how: 'saturation' | 'soft-light' | 'multiply' | 'screen', color: string, strength: number];
export const LOOKS = {
  plain: { label: 'Natural', layers: [] as Layer[] },
  gold: { label: 'Golden hour', layers: [['soft-light', '#ff9a4a', 0.55], ['multiply', '#fff1de', 1]] as Layer[] },
  fresh: { label: 'Fresh', layers: [['soft-light', '#58a8ff', 0.5], ['screen', '#0d1d3c', 0.55]] as Layer[] },
  mono: { label: 'Black and white', layers: [['saturation', '#808080', 1], ['soft-light', '#d2d2d2', 0.45]] as Layer[] },
  old: { label: 'Old film', layers: [['saturation', '#808080', 0.72], ['multiply', '#f4d9ae', 0.9], ['screen', '#2c180a', 0.75]] as Layer[] },
} as const;
export type Look = keyof typeof LOOKS;

interface PhotoState {
  look: Look;
  /** With a white border, the name of your company, the date and your AIs. */
  card: boolean;
  /** Walls up or down for the picture. Null leaves them the way they were when you took the camera out. */
  walls: 'up' | 'down' | null;
  /** What the camera saw, before any look. */
  shot: HTMLCanvasElement | null;
  /** Takes the picture. Only there while the 3D office is. */
  press: (() => Promise<HTMLCanvasElement>) | null;
  busy: boolean;
}
export const usePhoto = create<PhotoState>(() => ({ look: 'plain', card: true, walls: null, shot: null, press: null, busy: false }));

let before: 'third' | 'first' | 'overview' = 'third';
/** Takes the camera out, or puts it away again. */
export function togglePhoto(): void {
  const { mode } = useGame.getState();
  if (mode === 'photo') return useGame.setState({ mode: before });
  before = mode === 'focus' ? 'third' : mode;
  usePhoto.setState({ walls: null });
  useGame.setState({ mode: 'photo', focus: null, target: null, hover: null });
}
export async function takePhoto(): Promise<void> {
  const { press, busy } = usePhoto.getState();
  if (!press || busy || !game.lens) return;
  sound('shutter', game.lens);
  usePhoto.setState({ busy: true });
  try {
    usePhoto.setState({ shot: await press() });
    useUi.setState({ dialog: { kind: 'photo' } });
    earn('photo');
  } finally {
    usePhoto.setState({ busy: false });
  }
}

const POSES: Action[] = ['wave', 'cheer', 'clap', 'wave', 'dance', 'cheer'];
const pick = <T,>(a: readonly T[]): T => a[Math.floor(Math.random() * a.length)] as T;
/** Everybody nearby turns to the camera and strikes a pose. Agents at work do not notice: only their figure in the office does. */
export function sayCheese(): void {
  const at = game.lens;
  if (!at) return;
  const near = [...game.actors.values()].filter((a) => Math.hypot(a.pos.x - at.x, a.pos.z - at.z) < 15);
  // One of them says it, or the picture would be full of speech.
  const speaker = pick(near);
  for (const a of near) a.react(pick(POSES), 7, a === speaker ? 'Cheeeese!' : undefined, { toward: at.clone() });
  const p = game.player;
  if (p && !p.seat) p.play(pick(['wave', 'cheer', 'dance'] as const), 7, { yaw: Math.atan2(at.x - p.pos.x, at.z - p.pos.z) });
  if (p) confetti(new THREE.Vector3(p.pos.x, p.pos.y + 2.1, p.pos.z), 50, 0.9);
  sound('cheer', at);
}

/** One copy of a canvas is enough for a frame. */
export function copyOf(from: HTMLCanvasElement): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = from.width;
  c.height = from.height;
  c.getContext('2d')!.drawImage(from, 0, 0);
  return c;
}

export interface Postcard {
  company: string;
  date: string;
  /** The AIs whose badges go on it. */
  ais: string[];
}
/** Puts the look on a picture, and the border around it. */
export function develop(shot: HTMLCanvasElement, look: Look, card: Postcard | null): HTMLCanvasElement {
  const W = shot.width, H = shot.height, unit = Math.min(W, H * 1.6) / 100;
  const pad = card ? Math.round(unit * 2.4) : 0, foot = card ? Math.round(unit * 9) : 0;
  const c = document.createElement('canvas'), g = c.getContext('2d')!;
  c.width = W + pad * 2;
  c.height = H + pad + foot;
  if (card) {
    g.fillStyle = '#fffdf8';
    g.fillRect(0, 0, c.width, c.height);
  }
  g.save();
  g.translate(pad, pad);
  if (card) {
    g.beginPath();
    g.roundRect(0, 0, W, H, unit * 0.7);
    g.clip();
  }
  g.drawImage(shot, 0, 0);
  for (const [how, color, strength] of LOOKS[look].layers) {
    g.globalCompositeOperation = how;
    g.globalAlpha = strength;
    g.fillStyle = color;
    g.fillRect(0, 0, W, H);
  }
  g.restore();
  if (!card) return c;

  const mid = pad + H + foot / 2, size = unit * 4.3;
  g.textBaseline = 'middle';
  let right = c.width - pad * 1.2;
  for (const id of [...card.ais].reverse()) {
    right -= size;
    drawCrest(g, crestFor(id), right, mid - size / 2, size);
    right -= size * 0.28;
  }
  // The name gets whatever room the badges leave.
  const room = right - pad * 2.4, font = (px: number) => `700 ${px}px "Gabarito Variable", sans-serif`;
  let big = unit * 3.6;
  g.font = font(big);
  const wide = g.measureText(card.company).width;
  if (wide > room) g.font = font((big *= room / wide));
  g.fillStyle = '#1d2740';
  g.fillText(card.company, pad * 1.2, mid - unit * 1.15);
  g.font = `500 ${unit * 1.75}px "Atkinson Hyperlegible Next Variable", sans-serif`;
  g.fillStyle = '#4f5e7b';
  g.fillText(`${card.date}, AgentVerse`, pad * 1.2, mid + unit * 2.1);
  return c;
}
export const asFile = (c: HTMLCanvasElement): Promise<Blob> => new Promise((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error('The browser could not save the picture'))), 'image/png'));
