import { create } from 'zustand';
import { SPEECH_SAMPLE_RATE, forSpeech, hashString, isQuestion, looksOf, sentences, type AgentEvent, type Employee, type VoiceOptions } from '@agentverse/shared';
import { ApiFailure, api } from '../net/api.ts';
import { onLiveEvents, useOffice } from '../state/office.ts';
import { usePrefs } from '../state/prefs.ts';
import { reach } from '../state/stage.ts';
import { problem, toast, useUi } from '../state/ui.ts';
import { game, useGame } from '../game/engine/state.ts';
import { audio } from './engine.ts';

/* Talking with employees. Their words always come from their own session; this
 * file only turns text into sound and sound into text. */

interface VoiceState {
  /** The employee who is talking right now. */
  speaking: string | null;
  listening: boolean;
  /** What has been understood so far. */
  heard: string;
  /** The recording is being turned into text. */
  working: boolean;
  mic: 'unknown' | 'granted' | 'denied' | 'missing';
  server: VoiceOptions | null;
  browserVoices: SpeechSynthesisVoice[];
}
export const useVoice = create<VoiceState>(() => ({ speaking: null, listening: false, heard: '', working: false, mic: 'unknown', server: null, browserVoices: [] }));
const set = useVoice.setState;

/* ---------- speaking ---------- */

if ('speechSynthesis' in window) {
  const load = () => set({ browserVoices: speechSynthesis.getVoices() });
  load();
  speechSynthesis.addEventListener?.('voiceschanged', load);
}

// What common voices in Windows, macOS and Chrome are called. Browsers do not tell more about them.
const MEN = /\b(male|aaron|albert|alex|andrew|arthur|brian|christopher|connor|daniel|david|eddy|eric|fred|george|gordon|guy|james|liam|luke|mark|mitchell|prabhat|ralph|reed|rishi|rocko|roger|ryan|sam|steffan|thomas|wayne|william)\b/i;
const WOMEN = /\b(female|ana|aria|asilia|ava|catherine|clara|emily|emma|ezinne|flo|hazel|heera|imani|jenny|karen|kathy|leah|libby|linda|luna|maisie|michelle|moira|molly|natasha|neerja|nicky|rosa|samantha|sandy|shelley|sonia|susan|tessa|victoria|yan|zira)\b/i;
/** Everyone gets their own voice, even when nobody chose one. */
export function voiceFor(e: Employee): SpeechSynthesisVoice | null {
  const all = useVoice.getState().browserVoices;
  const own = all.find((v) => v.voiceURI === e.voice.voice);
  if (own) return own;
  const lang = usePrefs.getState().language.slice(0, 2);
  const fit = all.filter((v) => v.lang.startsWith(lang));
  const looks = looksOf(e.name), like = looks === 'his' ? MEN : looks === 'hers' ? WOMEN : null, same = like ? fit.filter((v) => like.test(v.name)) : [];
  const pool = same.length ? same : fit.length ? fit : all;
  return pool.length ? pool[hashString(e.id) % pool.length]! : null;
}

let current: { id: string; stop: () => void } | null = null;
const queue: { id: string; text: string }[] = [];

export function say(id: string, text: string): void {
  const e = useOffice.getState().employees[id], p = usePrefs.getState();
  if (!e || !e.voice.enabled || !p.speak || p.muted) return;
  const words = forSpeech(text);
  if (!words) return;
  queue.push({ id, text: words });
  if (queue.length > 4) queue.shift();
  void next();
}

async function next(): Promise<void> {
  if (current || !queue.length) return;
  const { id, text } = queue.shift()!;
  const e = useOffice.getState().employees[id];
  if (!e) return next();
  set({ speaking: id });
  game.speaking.set(id, 0.5);
  pauseEars(true);
  try {
    if (usePrefs.getState().speechFrom === 'server') await serverSpeech(e, text);
    else await browserSpeech(e, text);
  } catch (err) {
    if (!(err instanceof DOMException && err.name === 'AbortError')) problem(err);
  } finally {
    current = null;
    game.speaking.delete(id);
    set({ speaking: null });
    pauseEars(false);
    void next();
  }
}

/** Lets someone say a sentence with settings that are not saved yet. */
export async function preview(e: Employee, text: string): Promise<void> {
  hush();
  try {
    if (usePrefs.getState().speechFrom === 'server') await serverSpeech(e, text);
    else await browserSpeech(e, text);
  } catch (err) {
    if (!(err instanceof DOMException && err.name === 'AbortError')) problem(err);
  } finally {
    current = null;
  }
}

/** Stops whoever is talking. Used when you start to speak, and by the stop button. */
export function hush(): void {
  queue.length = 0;
  current?.stop();
}

const loudness = (id: string): number => {
  const a = game.actors.get(id), c = game.camera;
  if (!a || !c || useUi.getState().view !== 'office') return 1;
  const d = Math.hypot(a.pos.x - c.position.x, a.pos.z - c.position.z);
  return Math.max(0.22, Math.min(1, 5 / Math.max(d, 1)));
};

function browserSpeech(e: Employee, text: string): Promise<void> {
  if (!('speechSynthesis' in window)) throw new Error('This browser has no voices. Choose server voices in the settings, or read the answer.');
  // Long texts are cut off by some browsers, so they are read sentence by sentence.
  const parts = sentences(text);
  const p = usePrefs.getState();
  let stopped = false;
  return new Promise((resolve) => {
    current = {
      id: e.id,
      stop: () => {
        stopped = true;
        speechSynthesis.cancel();
        resolve();
      },
    };
    const voice = voiceFor(e);
    const read = (i: number) => {
      if (stopped || i >= parts.length) return resolve();
      const u = new SpeechSynthesisUtterance(parts[i]);
      if (voice) {
        u.voice = voice;
        u.lang = voice.lang;
      }
      u.pitch = e.voice.pitch;
      u.rate = e.voice.rate;
      u.volume = Math.min(1, e.voice.volume * p.volume.voice * p.volume.master * loudness(e.id));
      u.onboundary = () => game.speaking.set(e.id, 0.4 + Math.random() * 0.6);
      u.onend = () => read(i + 1);
      u.onerror = (ev) => {
        if (ev.error === 'not-allowed') toast({ tone: 'plain', title: 'Click once in the window so employees may speak.', body: 'Browsers only allow sound after a click.' });
        resolve();
      };
      speechSynthesis.speak(u);
    };
    read(0);
  });
}

/** Plays speech while it is still arriving, from where the person is. */
async function serverSpeech(e: Employee, text: string): Promise<void> {
  audio.wake();
  const ctx = audio.ctx;
  if (!ctx) throw new Error('This browser cannot play sound.');
  const abort = new AbortController(), playing = new Set<AudioBufferSourceNode>();
  current = {
    id: e.id,
    stop: () => {
      abort.abort();
      for (const s of playing) s.stop();
    },
  };
  const r = await fetch('/api/voice/speak', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text, voice: e.voice.voice }), signal: abort.signal });
  if (!r.ok || !r.body) {
    const err = (await r.json().catch(() => null)) as { error?: string; hint?: string } | null;
    throw new ApiFailure(r.status, err?.error ?? 'The voice could not be loaded.', err?.hint);
  }
  const a = game.actors.get(e.id), gain = ctx.createGain();
  gain.gain.value = e.voice.volume * 1.4;
  const here = useUi.getState().view === 'office' && a;
  const pan = here ? audio.panner({ x: a.pos.x, y: a.headY, z: a.pos.z }, 2.6) : null;
  if (pan) gain.connect(pan).connect(audio.bus('voice'));
  else gain.connect(audio.bus('voice'));
  const reader = r.body.getReader();
  let rest = new Uint8Array(0), at = ctx.currentTime + 0.12, level = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    const all = new Uint8Array(rest.length + value.length);
    all.set(rest);
    all.set(value, rest.length);
    const n = all.length >> 1;
    rest = all.slice(n * 2);
    if (!n) continue;
    const pcm = new DataView(all.buffer, 0, n * 2), buf = ctx.createBuffer(1, n, SPEECH_SAMPLE_RATE), ch = buf.getChannelData(0);
    let sum = 0;
    for (let i = 0; i < n; i++) {
      ch[i] = pcm.getInt16(i * 2, true) / 32768;
      sum += ch[i]! * ch[i]!;
    }
    level = Math.min(1, Math.sqrt(sum / n) * 5);
    const s = ctx.createBufferSource();
    s.buffer = buf;
    s.connect(gain);
    at = Math.max(at, ctx.currentTime + 0.02);
    s.start(at);
    playing.add(s);
    s.onended = () => playing.delete(s);
    const when = (at - ctx.currentTime) * 1000, l = level;
    setTimeout(() => game.speaking.has(e.id) && game.speaking.set(e.id, 0.2 + l), when);
    at += buf.duration;
  }
  await new Promise((resolve) => setTimeout(resolve, Math.max(0, (at - ctx.currentTime) * 1000)));
}

/* ---------- answers are read aloud ---------- */

interface Waiting {
  first: boolean;
  last: string;
  since: number;
}
const waiting = new Map<string, Waiting>();
/** Call this after sending something: the next real answer from this person is spoken. */
export const expectAnswer = (id: string): void => void waiting.set(id, { first: true, last: '', since: Date.now() });

onLiveEvents((items: AgentEvent[]) => {
  for (const e of items) {
    const w = e.employeeId ? waiting.get(e.employeeId) : undefined;
    if (e.type === 'meeting.spoke' && e.employeeId && nearby(e.employeeId, 9)) say(e.employeeId, e.text);
    if (!w || !e.employeeId) continue;
    if (e.type === 'message.reply' && !e.subagent && !e.aside) {
      // The first answer at once, the result at the end. Not every remark in between.
      if (w.first) say(e.employeeId, e.text);
      w.last = w.first ? '' : e.text;
      w.first = false;
    } else if (e.type === 'turn.ended') {
      if (w.last && nearby(e.employeeId, 12)) say(e.employeeId, w.last);
      waiting.delete(e.employeeId);
    }
  }
});
function nearby(id: string, reach: number): boolean {
  if (useUi.getState().windows.some((x) => x.kind === 'employee' && x.ref === id)) return true;
  const a = game.actors.get(id), p = game.player;
  return useUi.getState().view === 'office' && !!a && !!p && Math.hypot(a.pos.x - p.pos.x, a.pos.z - p.pos.z) < reach;
}

/* ---------- sending what was said ---------- */

/** Sends words to one employee and reads the answer aloud. Resolves when the server took it. */
export async function tell(id: string, text: string, o: { spoken?: boolean; interrupt?: boolean; mode?: 'instruction' | 'question' | 'feedback' | 'report'; attachments?: string[]; takeOver?: boolean } = {}): Promise<void> {
  const mode = o.mode ?? (isQuestion(text) ? 'question' : 'instruction');
  expectAnswer(id);
  try {
    const r = await api.message(id, { text, mode, voice: !!o.spoken, interrupt: !!o.interrupt, ...(o.attachments?.length ? { attachments: o.attachments } : {}), ...(o.takeOver ? { takeOver: true } : {}) });
    if (r.reply !== undefined) {
      waiting.delete(id);
      say(id, r.reply);
    }
  } catch (e) {
    waiting.delete(id);
    throw e;
  }
}

/** Decides who was meant: a name at the start, the person you are with, or the whole office. */
export function addressee(text: string): { id: string | null; text: string } {
  const people = Object.values(useOffice.getState().employees);
  const m = /^(?:hey |hi |ok(?:ay)? )?([\p{L}'’-]+)[,:.!]?\s+(.+)$/iu.exec(text.trim());
  const named = m ? people.find((e) => e.name.toLowerCase() === m[1]!.toLowerCase() || e.name.toLowerCase().split(' ')[0] === m[1]!.toLowerCase()) : undefined;
  if (named) return { id: named.id, text: m![2]!.charAt(0).toUpperCase() + m![2]!.slice(1) };
  const ui = useUi.getState();
  const win = [...ui.windows].filter((w) => w.kind === 'employee').sort((a, b) => b.z - a.z)[0];
  const t = useGame.getState().target;
  const near = ui.view === 'office' && t?.kind === 'employee' ? t.id : null;
  return { id: (ui.phone.open && ui.phone.app === 'chat' ? ui.phone.ref : null) ?? near ?? win?.ref ?? null, text };
}

async function spoken(text: string): Promise<void> {
  const clean = text.trim();
  set({ heard: '' });
  if (!clean) return;
  if (useUi.getState().command.open) {
    useUi.setState({ command: { open: true, text: clean } });
    return;
  }
  const to = addressee(clean);
  if (!to.id) {
    useUi.setState({ command: { open: true, text: clean } });
    return;
  }
  reach(to.id);
  try {
    await tell(to.id, to.text, { spoken: true });
  } catch (e) {
    problem(e);
  }
}

/* ---------- listening ---------- */

interface Recognition extends EventTarget {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  start(): void;
  stop(): void;
  abort(): void;
  onresult: ((e: { resultIndex: number; results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
}
type RecognitionClass = new () => Recognition;
const Recognizer = (window as unknown as { SpeechRecognition?: RecognitionClass; webkitSpeechRecognition?: RecognitionClass }).SpeechRecognition ?? (window as unknown as { webkitSpeechRecognition?: RecognitionClass }).webkitSpeechRecognition;
export const browserCanListen = !!Recognizer;

let rec: Recognition | null = null;
let recorder: MediaRecorder | null = null;
let open = false;
let muffled = false;

function micProblem(name: string): void {
  if (name === 'not-allowed' || name === 'NotAllowedError' || name === 'service-not-allowed') {
    set({ mic: 'denied' });
    toast({ tone: 'trouble', title: 'The microphone is blocked', body: 'Allow it with the icon next to the address bar, then try again. You can always type instead.' }, 10_000);
  } else if (name === 'NotFoundError' || name === 'audio-capture') {
    set({ mic: 'missing' });
    toast({ tone: 'trouble', title: 'No microphone was found', body: 'Connect one, or type instead.' }, 8000);
  } else if (name === 'network') toast({ tone: 'trouble', title: 'Speech recognition is not reachable', body: 'Your browser sends speech to its maker to be understood. Switch to server recognition in the settings, or type.' }, 10_000);
  else if (name !== 'no-speech' && name !== 'aborted') toast({ tone: 'trouble', title: `Listening stopped: ${name}` });
}

/** Starts to listen. With push-to-talk this lasts until stopListening. */
export async function startListening(): Promise<void> {
  if (useVoice.getState().listening) return;
  hush();
  if (!window.isSecureContext) {
    toast({ tone: 'trouble', title: 'The microphone needs a secure address', body: 'Open AgentVerse through localhost or https.' }, 9000);
    return;
  }
  const p = usePrefs.getState();
  if (p.hearWith === 'server') return record();
  if (!Recognizer) {
    toast({ tone: 'trouble', title: 'This browser cannot understand speech', body: 'Use Chrome or Edge, or add an OpenAI key and choose server recognition in the settings.' }, 9000);
    return;
  }
  const r = (rec = new Recognizer());
  r.lang = p.language;
  r.interimResults = true;
  r.continuous = true;
  let done = '';
  r.onresult = (e) => {
    set({ mic: 'granted' });
    let live = '';
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const x = e.results[i]!;
      if (!x.isFinal) live += x[0].transcript;
      else if (open) void spoken(x[0].transcript);
      else done += x[0].transcript;
    }
    set({ heard: (done + live).trim() });
  };
  r.onerror = (e) => {
    if (['not-allowed', 'service-not-allowed', 'audio-capture'].includes(e.error)) open = false;
    micProblem(e.error);
  };
  r.onend = () => {
    if (rec !== r) return;
    rec = null;
    if (open && !muffled) {
      set({ listening: false });
      void startListening();
      return;
    }
    set({ listening: false });
    if (!open) void spoken(done || useVoice.getState().heard);
  };
  try {
    r.start();
    set({ listening: true, heard: '' });
    audio.chime('listen');
  } catch (e) {
    micProblem((e as Error).name);
  }
}

async function record(): Promise<void> {
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
  } catch (e) {
    return micProblem((e as Error).name);
  }
  set({ mic: 'granted', listening: true, heard: '' });
  audio.chime('listen');
  const type = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/ogg'].find((t) => MediaRecorder.isTypeSupported(t));
  const m = (recorder = new MediaRecorder(stream, type ? { mimeType: type } : {})), parts: Blob[] = [], from = Date.now();
  let quiet = 0;
  if (open && audio.ctx) quiet = untilQuiet(stream, () => m.state === 'recording' && m.stop());
  m.ondataavailable = (e) => e.data.size && parts.push(e.data);
  m.onstop = async () => {
    clearInterval(quiet);
    stream.getTracks().forEach((t) => t.stop());
    recorder = null;
    set({ listening: false });
    if (Date.now() - from > 350 && parts.length) {
      set({ working: true });
      try {
        const { text } = await api.transcribe(new Blob(parts, { type: m.mimeType }));
        await spoken(text);
      } catch (e) {
        open = false;
        problem(e);
      } finally {
        set({ working: false });
      }
    }
    if (open && !muffled) void record();
  };
  m.start();
}

/** In open mode a pause of a second ends the sentence. */
function untilQuiet(stream: MediaStream, done: () => void): number {
  const c = audio.ctx!, src = c.createMediaStreamSource(stream), an = c.createAnalyser(), data = new Float32Array(1024);
  an.fftSize = 1024;
  src.connect(an);
  let spoke = false, still = 0;
  return window.setInterval(() => {
    an.getFloatTimeDomainData(data);
    const level = Math.sqrt(data.reduce((n, v) => n + v * v, 0) / data.length);
    if (level > 0.022) {
      spoke = true;
      still = 0;
    } else if (spoke && ++still > 11) done();
  }, 90);
}

export function stopListening(): void {
  if (rec) rec.stop();
  else if (recorder?.state === 'recording') recorder.stop();
}
export function setOpenMic(on: boolean): void {
  open = on;
  if (on) void startListening();
  else {
    rec?.abort();
    stopListening();
    set({ listening: false, heard: '' });
  }
}
export const isOpenMic = (): boolean => open;

/** With an open microphone, employees would hear themselves. So the ear closes while someone speaks. */
function pauseEars(on: boolean): void {
  if (!open) return;
  muffled = on;
  if (on) {
    rec?.abort();
    if (recorder?.state === 'recording') recorder.stop();
    set({ listening: false });
  } else void startListening();
}

export async function loadVoiceOptions(): Promise<void> {
  try {
    set({ server: await api.voice() });
  } catch {
    /* shown as unavailable */
  }
}
