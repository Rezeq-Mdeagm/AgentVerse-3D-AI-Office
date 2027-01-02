import { create } from 'zustand';
import { DEFAULT_APPEARANCE, type Appearance } from '@agentverse/shared';

export type Quality = 'low' | 'medium' | 'high' | 'ultra';
export type ActionKey = 'forward' | 'back' | 'left' | 'right' | 'run' | 'jump' | 'interact' | 'screens' | 'camera' | 'gesture' | 'talk' | 'command' | 'overview' | 'phone' | 'photo' | 'menu';

export const KEY_LABEL: Record<ActionKey, string> = {
  forward: 'Walk forward', back: 'Walk back', left: 'Walk left', right: 'Walk right', run: 'Run', jump: 'Jump', interact: 'Interact', screens: 'Look at screens',
  camera: 'First person on or off', gesture: 'Same gesture again', talk: 'Hold to talk', command: 'Give a command', overview: 'Look from above', phone: 'Take out your phone', photo: 'Take out the camera', menu: 'Main menu',
};
export const DEFAULT_KEYS: Record<ActionKey, string> = {
  forward: 'KeyW', back: 'KeyS', left: 'KeyA', right: 'KeyD', run: 'ShiftLeft', jump: 'Space', interact: 'KeyE', screens: 'KeyF', camera: 'KeyV', gesture: 'KeyG', talk: 'KeyT', command: 'Slash', overview: 'KeyM', phone: 'KeyP', photo: 'KeyC', menu: 'Escape',
};

export interface Prefs {
  quality: Quality;
  /** Lowers the resolution, then the quality, when the frame rate stays low. */
  adaptive: boolean;
  /** The level this computer can keep up with, when that is less than what you chose. */
  eased: Quality | null;
  /** Levels that were too much for it: how often, and when last. */
  heavy: Partial<Record<Quality, { times: number; at: number }>>;
  walls: 'cutaway' | 'up' | 'down';
  camera: 'third' | 'first';
  /** The view turns with you when you walk to the side without the mouse. */
  follow: boolean;
  daylight: 'clock' | 'day' | 'evening' | 'night';
  /** 'work' shows how the work goes: rain when something went wrong, clouds when somebody waits for you. */
  weather: 'work' | 'clear' | 'rain' | 'snow';
  /** Whether a cat lives in the office. */
  cat: boolean;
  sensitivity: number;
  invertY: boolean;
  names: boolean;
  keys: Record<ActionKey, string>;
  theme: 'system' | 'light' | 'dark';
  muted: boolean;
  volume: { master: number; ambient: number; effects: number; music: number; voice: number };
  music: boolean;
  /** Employees read their answers aloud. */
  speak: boolean;
  /** 'browser' voices need no account; 'server' voices come from OpenAI and are heard from where the person sits. */
  speechFrom: 'browser' | 'server';
  hearWith: 'browser' | 'server';
  micMode: 'push' | 'open';
  language: string;
  me: Appearance;
  /** Which version of the tips somebody has read. They come back when there is something new to know. */
  introSeen: number;
  /** System messages while the tab is in the background. */
  alerts: boolean;
  /** Badges you have, with the time you got them. */
  badges: Record<string, string>;
  /** The list of first steps was put away. */
  stepsDone: boolean;
  /** The list of everybody at the top left is open. */
  roster: boolean;
  /** Bug hunt: the AI whose badge you play with, and the most bugs you caught with each of them. */
  arcade: { who: string | null; best: Record<string, number> };
}

const KEY = 'agentverse.prefs';
export const INTRO = 4;
const defaults: Prefs = {
  quality: 'high',
  adaptive: true,
  eased: null,
  heavy: {},
  walls: 'cutaway',
  camera: 'third',
  follow: true,
  daylight: 'day',
  weather: 'work',
  cat: true,
  sensitivity: 1,
  invertY: false,
  names: true,
  keys: DEFAULT_KEYS,
  theme: 'system',
  muted: false,
  volume: { master: 0.8, ambient: 0.6, effects: 0.8, music: 0.35, voice: 1 },
  music: false,
  speak: true,
  speechFrom: 'browser',
  hearWith: 'browser',
  micMode: 'push',
  language: typeof navigator === 'undefined' ? 'en-US' : navigator.language,
  me: { ...DEFAULT_APPEARANCE, outfit: 'suit', outfitColor: '#24324d', accentColor: '#c94f4a', trousers: '#24324d', hair: 'side-part' },
  introSeen: 0,
  alerts: false,
  badges: {},
  stepsDone: false,
  roster: true,
  arcade: { who: null, best: {} },
};

/** Your keys, and the standard ones for what is new. A new one that you already use for something else stays empty. */
function withNewKeys(yours: Partial<Record<ActionKey, string>> = {}): Record<ActionKey, string> {
  const taken = new Set(Object.values(yours));
  return Object.fromEntries(Object.entries(DEFAULT_KEYS).map(([a, code]) => [a, yours[a as ActionKey] ?? (taken.has(code) ? '' : code)])) as Record<ActionKey, string>;
}

function load(): Prefs {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Prefs>;
    return { ...defaults, ...saved, keys: withNewKeys(saved.keys), volume: { ...defaults.volume, ...saved.volume }, me: { ...defaults.me, ...saved.me } };
  } catch {
    return defaults;
  }
}

export const usePrefs = create<Prefs>(() => load());
usePrefs.subscribe((s) => {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    /* Private windows may refuse. The settings then last until the tab closes. */
  }
});
export const setPref = <K extends keyof Prefs>(k: K, v: Prefs[K]): void => usePrefs.setState({ [k]: v } as Partial<Prefs>);

/** A key code as people read it on their keyboard. */
export function keyName(code: string): string {
  const special: Record<string, string> = { Space: 'Space', ShiftLeft: 'Shift', ShiftRight: 'Right Shift', ControlLeft: 'Ctrl', AltLeft: 'Alt', Escape: 'Esc', Slash: '/', Backslash: '\\', Comma: ',', Period: '.', Enter: 'Enter', Tab: 'Tab', ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right', Backquote: '`' };
  return special[code] ?? code.replace(/^Key|^Digit/, '');
}
