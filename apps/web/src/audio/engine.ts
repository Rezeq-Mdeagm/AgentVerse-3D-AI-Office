import { onLiveEvents, useOffice } from '../state/office.ts';
import { usePrefs } from '../state/prefs.ts';
import { game, type GameSound } from '../game/engine/state.ts';
import { moodFor, weather } from '../game/engine/weather.ts';

/* Every sound is made on the spot with the Web Audio API. Nothing is downloaded.
 * What you hear follows what really happens: keys only click at desks where an
 * agent is writing, and computers only hum where one is at work. */

interface Point {
  x: number;
  y: number;
  z: number;
}
type Bus = 'ambient' | 'effects' | 'music' | 'voice';
const rnd = (a: number, b: number): number => a + Math.random() * (b - a);

class Sound {
  ctx: AudioContext | null = null;
  private master!: GainNode;
  private buses = {} as Record<Bus, GainNode>;
  private white!: AudioBuffer;
  private brown!: AudioBuffer;
  private timer = 0;
  private readonly keys = new Map<string, number>();
  private readonly fans = new Map<string, { gain: GainNode; pan: PannerNode; stop: () => void }>();
  private murmur: { gain: GainNode; pan: PannerNode } | null = null;
  private room: GainNode | null = null;
  private rain: GainNode | null = null;
  private chirpAt = 0;
  private music: { stop: () => void } | null = null;
  private inOffice = false;

  /** Browsers only allow sound after a click or key press. */
  wake(): void {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') void this.ctx.resume();
      return;
    }
    const Ctx = window.AudioContext;
    if (!Ctx) return;
    const ctx = (this.ctx = new Ctx({ latencyHint: 'interactive' }));
    const limit = ctx.createDynamicsCompressor();
    limit.threshold.value = -14;
    limit.ratio.value = 5;
    this.master = ctx.createGain();
    this.master.connect(limit).connect(ctx.destination);
    for (const b of ['ambient', 'effects', 'music', 'voice'] as const) {
      this.buses[b] = ctx.createGain();
      this.buses[b].connect(this.master);
    }
    this.white = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    this.brown = ctx.createBuffer(1, ctx.sampleRate * 4, ctx.sampleRate);
    const w = this.white.getChannelData(0), b = this.brown.getChannelData(0);
    for (let i = 0; i < w.length; i++) w[i] = Math.random() * 2 - 1;
    let last = 0;
    for (let i = 0; i < b.length; i++) b[i] = (last = (last + 0.02 * (Math.random() * 2 - 1)) / 1.02) * 3.4;
    this.levels();
    usePrefs.subscribe(() => this.levels());
    game.listeners.add((name, at, who) => this.play(name, at, who));
    onLiveEvents((items) => {
      for (const e of items) {
        if (e.type === 'approval.requested') this.chime('ask');
        else if (e.type === 'task.finished') this.chime(e.status === 'done' || e.status === 'review' ? 'done' : 'trouble');
        else if (e.type === 'turn.ended' && e.outcome === 'error' && !e.taskId) this.chime('trouble');
      }
    });
    this.timer = window.setInterval(() => this.beat(), 90);
  }

  private levels(): void {
    if (!this.ctx) return;
    const p = usePrefs.getState(), t = this.ctx.currentTime;
    this.master.gain.setTargetAtTime(p.muted ? 0 : p.volume.master, t, 0.05);
    for (const b of ['ambient', 'effects', 'music', 'voice'] as const) this.buses[b].gain.setTargetAtTime(p.volume[b], t, 0.05);
    if (p.music && !this.music) this.music = this.startMusic();
    if (!p.music && this.music) {
      this.music.stop();
      this.music = null;
    }
  }
  /** Office sounds stop while you are in the dashboard. */
  setInOffice(v: boolean): void {
    this.inOffice = v;
  }

  /* ---------- building blocks ---------- */

  panner(at: Point, ref = 1.6, max = 26): PannerNode {
    const p = this.ctx!.createPanner();
    p.panningModel = 'equalpower';
    p.distanceModel = 'inverse';
    p.refDistance = ref;
    p.maxDistance = max;
    p.rolloffFactor = 1.5;
    this.move(p, at);
    return p;
  }
  move(p: PannerNode, at: Point): void {
    p.positionX.value = at.x;
    p.positionY.value = at.y;
    p.positionZ.value = at.z;
  }
  bus(b: Bus): GainNode {
    return this.buses[b];
  }

  private env(g: AudioParam, t: number, peak: number, attack: number, decay: number): void {
    g.setValueAtTime(0.0001, t);
    g.exponentialRampToValueAtTime(peak, t + attack);
    g.exponentialRampToValueAtTime(0.0001, t + attack + decay);
  }
  private noise(out: AudioNode, o: { t?: number; peak: number; attack?: number; decay: number; type?: BiquadFilterType; freq: number; to?: number; q?: number; buffer?: AudioBuffer }): void {
    const c = this.ctx!, t = o.t ?? c.currentTime;
    const s = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain();
    s.buffer = o.buffer ?? this.white;
    f.type = o.type ?? 'bandpass';
    f.frequency.setValueAtTime(o.freq, t);
    if (o.to) f.frequency.exponentialRampToValueAtTime(o.to, t + (o.attack ?? 0.002) + o.decay);
    f.Q.value = o.q ?? 0.8;
    // A narrow filter lets little noise through. Made up for here, so `peak` means the same everywhere.
    const band = o.type === 'highpass' ? c.sampleRate / 2 : o.type === 'lowpass' ? o.freq : o.freq / f.Q.value;
    const lift = Math.min(6, Math.max(1, Math.sqrt(c.sampleRate / 2 / band) * 0.75));
    this.env(g.gain, t, o.peak * lift, o.attack ?? 0.002, o.decay);
    s.connect(f).connect(g).connect(out);
    s.start(t, Math.random() * 1.5);
    s.stop(t + (o.attack ?? 0.002) + o.decay + 0.05);
  }
  private tone(out: AudioNode, o: { t?: number; freq: number; to?: number; peak: number; attack?: number; decay: number; type?: OscillatorType }): void {
    const c = this.ctx!, t = o.t ?? c.currentTime, s = c.createOscillator(), g = c.createGain();
    s.type = o.type ?? 'sine';
    s.frequency.setValueAtTime(o.freq, t);
    if (o.to) s.frequency.exponentialRampToValueAtTime(o.to, t + o.decay);
    this.env(g.gain, t, o.peak, o.attack ?? 0.003, o.decay);
    s.connect(g).connect(out);
    s.start(t);
    s.stop(t + (o.attack ?? 0.003) + o.decay + 0.05);
  }
  private at(pos: Point, bus: Bus, ref?: number): AudioNode {
    const p = this.panner(pos, ref);
    p.connect(this.buses[bus]);
    return p;
  }

  /* ---------- single sounds ---------- */

  play(name: GameSound, pos: Point, who?: string): void {
    const c = this.ctx;
    if (!c || c.state !== 'running' || usePrefs.getState().muted) return;
    const t = c.currentTime;
    switch (name) {
      case 'step': {
        const room = game.world?.rooms.find((r) => pos.x > r.x && pos.x < r.x + r.w && pos.z > r.z && pos.z < r.z + r.d);
        const soft = room?.floor === 'carpet', out = this.at(pos, who ? 'ambient' : 'effects', 1.2), k = (who ? 0.32 : 0.5) * (soft ? 0.55 : 1);
        this.noise(out, { peak: 0.62 * k, decay: 0.07, type: 'lowpass', freq: soft ? 260 : rnd(420, 560) });
        if (!soft) this.noise(out, { t: t + 0.008, peak: 0.12 * k, decay: 0.025, freq: rnd(1700, 2300) });
        return;
      }
      case 'jump':
        this.noise(this.at(pos, 'effects'), { peak: 0.16, attack: 0.03, decay: 0.12, freq: 500, to: 1100 });
        return;
      case 'land':
        this.noise(this.at(pos, 'effects'), { peak: 0.6, decay: 0.12, type: 'lowpass', freq: 280 });
        return;
      case 'sit':
        this.noise(this.at(pos, 'effects'), { peak: 0.3, attack: 0.02, decay: 0.25, type: 'lowpass', freq: 420 });
        return;
      case 'door-open':
      case 'door-close': {
        const out = this.at(pos, 'ambient', 1.4), open = name === 'door-open';
        this.noise(out, { peak: 0.24, attack: 0.09, decay: 0.42, freq: open ? 420 : 900, to: open ? 950 : 380, q: 1.4 });
        this.noise(out, { t: t + 0.5, peak: 0.3, decay: 0.09, type: 'lowpass', freq: 200 });
        return;
      }
      case 'coffee': {
        const out = this.at(pos, 'effects', 1.8);
        for (let i = 0; i < 26; i++) this.noise(out, { t: t + i * 0.045, peak: rnd(0.12, 0.3), decay: 0.05, freq: rnd(700, 1500), q: 2 });
        this.tone(out, { t, freq: 92, to: 108, peak: 0.16, attack: 0.05, decay: 1.15, type: 'sawtooth' });
        this.noise(out, { t: t + 1.4, peak: 0.16, attack: 0.25, decay: 1.5, type: 'highpass', freq: 3200 });
        for (let i = 0; i < 16; i++) this.tone(out, { t: t + 1.9 + i * 0.09 + rnd(0, 0.04), freq: rnd(500, 850), to: rnd(900, 1300), peak: 0.045, decay: 0.05 });
        return;
      }
      case 'water': {
        const out = this.at(pos, 'effects');
        for (let i = 0; i < 9; i++) this.tone(out, { t: t + i * 0.13 + rnd(0, 0.06), freq: rnd(220, 380), to: rnd(480, 760), peak: 0.13, decay: 0.09 });
        return;
      }
      case 'fridge': {
        const out = this.at(pos, 'effects');
        this.noise(out, { peak: 0.34, decay: 0.09, type: 'lowpass', freq: 320 });
        this.noise(out, { t: t + 1.1, peak: 0.42, decay: 0.12, type: 'lowpass', freq: 210 });
        return;
      }
      case 'slap':
      case 'highfive': {
        const out = this.at(pos, 'effects', 2.4), bright = name === 'highfive';
        this.noise(out, { peak: 1, attack: 0.001, decay: 0.07, freq: bright ? 1900 : 1250, q: 0.6 });
        this.noise(out, { peak: 0.5, attack: 0.001, decay: 0.16, type: 'lowpass', freq: 700 });
        return;
      }
      case 'bump': {
        const out = this.at(pos, 'effects', 2.4);
        this.noise(out, { peak: 0.9, attack: 0.001, decay: 0.06, type: 'lowpass', freq: 420 });
        this.tone(out, { freq: 150, to: 70, peak: 0.3, decay: 0.09 });
        // The little explosion afterwards.
        this.noise(out, { t: t + 0.13, peak: 0.16, attack: 0.03, decay: 0.42, freq: 900, to: 260, q: 0.7 });
        return;
      }
      case 'spin': {
        const out = this.at(pos, 'effects', 2.2);
        for (let i = 0; i < 5; i++) this.noise(out, { t: t + i * 0.34 * (1 + i * 0.16), peak: 0.2 - i * 0.03, attack: 0.12, decay: 0.24 + i * 0.05, freq: 380, to: 900 - i * 90, q: 1.8 });
        this.tone(out, { t: t + 0.1, freq: 640, to: 820, peak: 0.02, attack: 0.1, decay: 1.4, type: 'triangle' });
        return;
      }
      case 'elevator':
        this.tone(this.at(pos, 'effects', 3), { freq: 988, peak: 0.16, decay: 0.7, type: 'triangle' });
        this.tone(this.at(pos, 'effects', 3), { t: t + 0.2, freq: 784, peak: 0.16, decay: 0.9, type: 'triangle' });
        return;
      case 'arrive':
        this.noise(this.at(pos, 'effects', 3), { peak: 0.13, attack: 0.1, decay: 0.24, freq: 500, to: 2400, q: 1.1 });
        this.tone(this.at(pos, 'effects', 3), { t: t + 0.14, freq: 660, to: 990, peak: 0.07, attack: 0.02, decay: 0.2, type: 'triangle' });
        return;
      case 'throw':
        this.noise(this.at(pos, 'effects'), { peak: 0.2, attack: 0.06, decay: 0.16, freq: 600, to: 1900, q: 1.6 });
        return;
      case 'paper': {
        const out = this.at(pos, 'effects');
        for (let i = 0; i < 5; i++) this.noise(out, { t: t + i * 0.018 + rnd(0, 0.012), peak: rnd(0.05, 0.16), decay: 0.02, type: 'highpass', freq: rnd(2600, 5200) });
        return;
      }
      case 'arcade': {
        const out = this.at(pos, 'effects');
        [392, 523, 659, 784, 659, 988].forEach((f, i) => this.tone(out, { t: t + i * 0.085, freq: f, peak: 0.13, decay: 0.08, type: 'square' }));
        for (let i = 0; i < 12; i++) this.tone(out, { t: t + 0.7 + i * 0.24, freq: rnd(200, 900), to: rnd(200, 900), peak: 0.09, decay: 0.09, type: 'square' });
        return;
      }
      case 'pingpong': {
        const out = this.at(pos, 'effects');
        for (let i = 0; i < 9; i++) this.tone(out, { t: t + i * 0.4 + (i % 2) * 0.05, freq: i % 2 ? 1150 : 860, peak: 0.24, decay: 0.03 });
        return;
      }
      case 'cheer': {
        const out = this.at(pos, 'effects', 3);
        [523, 659, 784, 1047].forEach((f, i) => this.tone(out, { t: t + i * 0.09, freq: f, peak: 0.16, decay: 0.5, type: 'triangle' }));
        for (let i = 0; i < 22; i++) this.noise(out, { t: t + 0.35 + i * rnd(0.03, 0.06), peak: rnd(0.05, 0.16), attack: 0.001, decay: 0.035, freq: rnd(1100, 1900), q: 1 });
        return;
      }
      case 'key': {
        const out = this.at(pos, 'ambient', 1.1);
        const f = rnd(2100, 3600);
        this.noise(out, { peak: rnd(0.1, 0.22), attack: 0.001, decay: 0.016, freq: f, q: 1.2 });
        this.noise(out, { peak: 0.12, attack: 0.001, decay: 0.03, type: 'lowpass', freq: rnd(260, 380) });
        this.noise(out, { t: t + rnd(0.045, 0.08), peak: 0.06, attack: 0.001, decay: 0.012, freq: f * 1.2, q: 1.2 });
        return;
      }
      case 'click': {
        const out = this.at(pos, 'ambient', 1);
        this.noise(out, { peak: 0.18, attack: 0.001, decay: 0.008, freq: 3900, q: 2 });
        this.noise(out, { t: t + 0.07, peak: 0.12, attack: 0.001, decay: 0.008, freq: 4500, q: 2 });
        return;
      }
      case 'buzz': {
        const out = this.at(pos, 'effects');
        for (const d of [0, 0.22]) this.tone(out, { t: t + d, freq: 168, peak: 0.12, decay: 0.15, type: 'square' });
        return;
      }
      case 'sent':
        this.tone(this.at(pos, 'effects'), { freq: 520, to: 1240, peak: 0.12, decay: 0.12 });
        return;
      case 'pop':
        this.tone(this.at(pos, 'effects'), { freq: 420, to: 880, peak: 0.14, decay: 0.07 });
        return;
      case 'shutter': {
        const out = this.at(pos, 'effects', 3);
        for (const [d, f] of [[0, 2900], [0.085, 2100]] as const) this.noise(out, { t: t + d, peak: 0.26, attack: 0.001, decay: 0.028, freq: f, q: 1.4 });
        this.noise(out, { t: t + 0.03, peak: 0.07, attack: 0.02, decay: 0.05, freq: 900, to: 1700, q: 1 });
        return;
      }
      case 'meow': {
        // A voice that opens up and closes again, through a throat of one narrow filter.
        const s = c.createOscillator(), throat = c.createBiquadFilter(), g = c.createGain(), t = c.currentTime, base = rnd(430, 520);
        s.type = 'sawtooth';
        s.frequency.setValueAtTime(base, t);
        s.frequency.linearRampToValueAtTime(base * 1.5, t + 0.14);
        s.frequency.linearRampToValueAtTime(base * 0.86, t + 0.55);
        throat.type = 'bandpass';
        throat.Q.value = 3.2;
        throat.frequency.setValueAtTime(700, t);
        throat.frequency.linearRampToValueAtTime(1750, t + 0.2);
        throat.frequency.linearRampToValueAtTime(820, t + 0.55);
        g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(0.16, t + 0.08);
        g.gain.setValueAtTime(0.16, t + 0.28);
        g.gain.exponentialRampToValueAtTime(0.0001, t + 0.58);
        s.connect(throat).connect(g).connect(this.at(pos, 'effects', 2.4));
        s.start(t);
        s.stop(t + 0.62);
        return;
      }
      case 'purr': {
        // Low noise that comes and goes 25 times a second.
        const s = c.createBufferSource(), low = c.createBiquadFilter(), beat = c.createOscillator(), depth = c.createGain(), g = c.createGain(), all = c.createGain(), t = c.currentTime;
        s.buffer = this.brown;
        s.loop = true;
        low.type = 'lowpass';
        low.frequency.value = 240;
        g.gain.value = 0.5;
        beat.frequency.value = 25;
        depth.gain.value = 0.5;
        beat.connect(depth).connect(g.gain);
        all.gain.setValueAtTime(0.0001, t);
        all.gain.exponentialRampToValueAtTime(0.85, t + 0.35);
        all.gain.setValueAtTime(0.85, t + 2.1);
        all.gain.exponentialRampToValueAtTime(0.0001, t + 3);
        s.connect(low).connect(g).connect(all).connect(this.at(pos, 'effects', 2));
        s.start(t);
        beat.start(t);
        s.stop(t + 3.05);
        beat.stop(t + 3.05);
        return;
      }
    }
  }

  /** Signals for you, not from a place in the room. */
  chime(kind: 'ask' | 'done' | 'trouble' | 'listen' | 'heard'): void {
    const c = this.ctx;
    if (!c || c.state !== 'running') return;
    const t = c.currentTime, out = this.buses.effects;
    const notes = { ask: [[784, 0], [1047, 0.13], [784, 0.3]], done: [[587, 0], [880, 0.11]], trouble: [[330, 0], [262, 0.17]], listen: [[660, 0]], heard: [[880, 0]] }[kind] as [number, number][];
    for (const [f, d] of notes) {
      this.tone(out, { t: t + d, freq: f, peak: 0.13, decay: 0.38, type: 'triangle' });
      this.tone(out, { t: t + d, freq: f * 3, peak: 0.018, decay: 0.12 });
    }
  }

  /* ---------- what comes in through the windows ---------- */

  private outside(t: number): void {
    const c = this.ctx!, wet = this.inOffice ? weather.rain : 0;
    if (!this.rain && wet > 0.02) {
      const s = c.createBufferSource(), low = c.createBiquadFilter(), high = c.createBiquadFilter();
      this.rain = c.createGain();
      this.rain.gain.value = 0;
      s.buffer = this.white;
      s.loop = true;
      high.type = 'highpass';
      high.frequency.value = 700;
      low.type = 'lowpass';
      low.frequency.value = 5200;
      s.connect(high).connect(low).connect(this.rain).connect(this.buses.ambient);
      s.start();
    }
    this.rain?.gain.setTargetAtTime(wet * 0.045, t, 0.6);
    // On a fine day, a bird now and then.
    if (!this.inOffice || t < this.chirpAt) return;
    if (this.chirpAt && weather.cloud < 0.4 && moodFor(usePrefs.getState().daylight) === 'day') {
      const f = game.world?.foot, p = game.camera!.position;
      if (f) {
        const out = this.at({ x: p.x + rnd(-12, 12), y: 5, z: p.z < f.z + f.d / 2 ? f.z - 7 : f.z + f.d + 7 }, 'ambient', 5), freq = rnd(2600, 3900);
        for (let i = 0, n = 2 + Math.floor(Math.random() * 4); i < n; i++) this.tone(out, { t: t + i * rnd(0.11, 0.17), freq: freq * rnd(0.94, 1.06), to: freq * rnd(1.15, 1.4), peak: 0.05, attack: 0.012, decay: 0.07 });
      }
    }
    this.chirpAt = t + rnd(7, 24);
  }

  /* ---------- the office going about its day ---------- */

  private beat(): void {
    const c = this.ctx, cam = game.camera;
    if (!c || c.state !== 'running' || !cam) return;
    // The third column of the camera's matrix points backwards.
    const l = c.listener, p = cam.position, m = cam.matrixWorld.elements, f = { x: -m[8]!, y: -m[9]!, z: -m[10]! };
    if (l.positionX) {
      l.positionX.value = p.x;
      l.positionY.value = p.y;
      l.positionZ.value = p.z;
      l.forwardX.value = f.x;
      l.forwardY.value = f.y;
      l.forwardZ.value = f.z;
      l.upY.value = 1;
    } else {
      // Older browsers
      l.setPosition(p.x, p.y, p.z);
      l.setOrientation(f.x, f.y, f.z, 0, 1, 0);
    }
    const t = c.currentTime;
    if (!this.room) {
      // Air conditioning: always there, hardly noticed.
      const s = c.createBufferSource(), lp = c.createBiquadFilter();
      this.room = c.createGain();
      this.room.gain.value = 0;
      s.buffer = this.brown;
      s.loop = true;
      lp.type = 'lowpass';
      lp.frequency.value = 420;
      s.connect(lp).connect(this.room).connect(this.buses.ambient);
      s.start();
    }
    this.room.gain.setTargetAtTime(this.inOffice ? 0.1 : 0, t, 0.4);
    this.outside(t);
    if (!this.inOffice) {
      for (const [id, x] of this.fans) {
        x.stop();
        this.fans.delete(id);
      }
      this.murmur?.gain.gain.setTargetAtTime(0, t, 0.3);
      return;
    }

    const people = useOffice.getState().employees;
    const near = [...game.actors.values()].map((a) => ({ a, d: Math.hypot(a.pos.x - p.x, a.pos.z - p.z) })).filter((x) => x.d < 15).sort((x, y) => x.d - y.d);
    const running = new Set<string>();
    for (const { a, d } of near) {
      const s = people[a.id]?.status;
      if (!s || !a.atDesk) continue;
      if (s === 'working' || s === 'generating') {
        // Typing comes in bursts, like real typing.
        const next = this.keys.get(a.id) ?? 0;
        if (t > next) {
          this.play('key', { x: a.pos.x, y: 0.8, z: a.pos.z }, a.id);
          this.keys.set(a.id, t + (Math.random() < 0.09 ? rnd(0.5, 1.5) : rnd(0.06, 0.19)));
        }
      } else if ((s === 'thinking' || s === 'executing') && Math.random() < 0.028) this.play('click', { x: a.pos.x, y: 0.8, z: a.pos.z }, a.id);
      if (['working', 'generating', 'thinking', 'executing'].includes(s) && d < 9 && running.size < 4) running.add(a.id);
    }
    for (const id of running) if (!this.fans.has(id)) this.fans.set(id, this.fan(game.actors.get(id)!.pos));
    for (const [id, x] of this.fans) if (!running.has(id)) {
      x.stop();
      this.fans.delete(id);
    }
    this.voices(near.map((x) => x.a.id));
  }

  private fan(at: Point): { gain: GainNode; pan: PannerNode; stop: () => void } {
    const c = this.ctx!, s = c.createBufferSource(), bp = c.createBiquadFilter(), hum = c.createOscillator(), hg = c.createGain(), gain = c.createGain(), pan = this.panner({ x: at.x, y: 0.4, z: at.z }, 0.9);
    s.buffer = this.brown;
    s.loop = true;
    bp.type = 'bandpass';
    bp.frequency.value = rnd(480, 620);
    bp.Q.value = 0.7;
    hum.frequency.value = rnd(112, 126);
    hg.gain.value = 0.035;
    gain.gain.value = 0;
    s.connect(bp).connect(gain);
    hum.connect(hg).connect(gain);
    gain.connect(pan).connect(this.buses.ambient);
    s.start(0, Math.random() * 3);
    hum.start();
    gain.gain.setTargetAtTime(0.34, c.currentTime, 0.9);
    return {
      gain,
      pan,
      stop: () => {
        gain.gain.setTargetAtTime(0, c.currentTime, 0.7);
        s.stop(c.currentTime + 3);
        hum.stop(c.currentTime + 3);
      },
    };
  }

  /** Muffled talk from a meeting that is really taking place. The words cannot be made out. */
  private voices(near: string[]): void {
    const c = this.ctx!, t = c.currentTime;
    const m = Object.values(useOffice.getState().meetings).find((x) => x.status === 'active' && x.participantIds.some((id) => near.includes(id)));
    const speaker = m?.speakingId ? game.actors.get(m.speakingId) : undefined;
    if (!this.murmur) {
      const s = c.createBufferSource(), f1 = c.createBiquadFilter(), f2 = c.createBiquadFilter(), wob = c.createOscillator(), wg = c.createGain(), sy = c.createGain(), gain = c.createGain(), pan = this.panner({ x: 0, y: 1.3, z: 0 }, 1.6);
      s.buffer = this.brown;
      s.loop = true;
      f1.type = 'bandpass';
      f1.frequency.value = 420;
      f1.Q.value = 3;
      f2.type = 'peaking';
      f2.frequency.value = 1150;
      f2.gain.value = 9;
      wob.frequency.value = 4.1;
      wg.gain.value = 0.5;
      sy.gain.value = 0.5;
      wob.connect(wg).connect(sy.gain);
      gain.gain.value = 0;
      s.connect(f1).connect(f2).connect(sy).connect(gain).connect(pan).connect(this.buses.ambient);
      s.start();
      wob.start();
      this.murmur = { gain, pan };
      setInterval(() => {
        const now = c.currentTime;
        f1.frequency.setTargetAtTime(rnd(260, 640), now, 0.06);
        wob.frequency.setTargetAtTime(rnd(2.6, 5.6), now, 0.1);
      }, 240);
    }
    if (speaker) this.move(this.murmur.pan, { x: speaker.pos.x, y: speaker.headY, z: speaker.pos.z });
    this.murmur.gain.gain.setTargetAtTime(speaker && !game.speaking.size ? 1.5 : 0, t, 0.25);
  }

  /* ---------- music ---------- */

  /** A slow, endless tune made of soft keys over four chords. */
  private startMusic(): { stop: () => void } {
    const c = this.ctx!, out = c.createGain(), lp = c.createBiquadFilter();
    out.gain.value = 0;
    out.gain.setTargetAtTime(1.7, c.currentTime, 1.5);
    lp.type = 'lowpass';
    lp.frequency.value = 2100;
    out.connect(lp).connect(this.buses.music);
    const chords = [[57, 60, 64, 67, 71], [50, 57, 60, 65, 69], [55, 59, 62, 65, 69], [48, 55, 59, 64, 67]];
    const hz = (n: number) => 440 * 2 ** ((n - 69) / 12), beat = 60 / 74;
    let bar = 0, at = c.currentTime + 0.2;
    const play = () => {
      while (at < c.currentTime + 1.5) {
        const ch = chords[bar % 4]!;
        ch.forEach((n, i) => {
          this.tone(out, { t: at + i * 0.028, freq: hz(n), peak: 0.075, attack: 0.02, decay: beat * 3.6, type: 'triangle' });
          this.tone(out, { t: at + i * 0.028, freq: hz(n + 12), peak: 0.014, attack: 0.01, decay: beat * 1.4 });
        });
        this.tone(out, { t: at, freq: hz(ch[0]! - 12), peak: 0.15, attack: 0.01, decay: beat * 1.8 });
        for (let b = 0; b < 4; b++) {
          if (b % 2 === 0) this.tone(out, { t: at + b * beat, freq: 96, to: 44, peak: 0.26, decay: 0.16 });
          else this.noise(out, { t: at + b * beat, peak: 0.05, decay: 0.09, freq: 1700 });
          this.noise(out, { t: at + (b + 0.54) * beat, peak: 0.018, decay: 0.03, type: 'highpass', freq: 7000 });
          if (Math.random() < 0.5) this.tone(out, { t: at + (b + (Math.random() < 0.5 ? 0 : 0.54)) * beat, freq: hz(ch[1 + Math.floor(Math.random() * 4)]! + 12), peak: 0.05, attack: 0.01, decay: 0.7, type: 'triangle' });
        }
        at += beat * 4;
        bar++;
      }
    };
    play();
    const timer = window.setInterval(play, 400);
    return {
      stop: () => {
        clearInterval(timer);
        out.gain.setTargetAtTime(0, c.currentTime, 0.5);
        setTimeout(() => out.disconnect(), 4000);
      },
    };
  }
  dispose(): void {
    clearInterval(this.timer);
  }
}

export const audio = new Sound();
for (const e of ['pointerdown', 'keydown'] as const) window.addEventListener(e, () => audio.wake(), { capture: true });
