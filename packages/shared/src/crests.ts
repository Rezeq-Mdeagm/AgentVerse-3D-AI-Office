/* The crest of each AI, so you can tell at a glance who is who. The sign and the colour say
 * which AI it is: a rising sun for Claude, a speech bubble for ChatGPT, twin stars for Gemini.
 * The outline says how it runs: a square for a program on your computer, a circle for models
 * that are called with a key. These are drawings made for this game. None of them is the logo
 * of a real company. */

export type Point = [number, number];

export interface Crest {
  family: string;
  color: string;
  /** What the sign shows, in a few words. */
  sign: string;
  /** The outline, as a closed polygon in a box of 24 by 24 with y pointing down. */
  shape: Point[];
  /** The sign inside it: white areas, */
  fill: Point[][];
  /** details on top of them in the colour of the crest, */
  cut: Point[][];
  /** and white lines, to be drawn with a round pen. */
  mark: Point[][];
}

/** How thick the pen for the lines is, in the same units. */
export const PEN = 1.9;

const round = (n: number): number => Math.round(n * 100) / 100;
/** Part of an ellipse. Angles are in degrees and go clockwise, from the right. */
const arc = (cx: number, cy: number, rx: number, ry: number, from: number, to: number, steps: number, tilt = 0): Point[] =>
  Array.from({ length: steps + 1 }, (_, i) => {
    const a = ((from + ((to - from) * i) / steps) * Math.PI) / 180, t = (tilt * Math.PI) / 180, x = rx * Math.cos(a), y = ry * Math.sin(a);
    return [round(cx + x * Math.cos(t) - y * Math.sin(t)), round(cy + x * Math.sin(t) + y * Math.cos(t))];
  });
const disc = (cx: number, cy: number, r: number, steps = 16): Point[] => arc(cx, cy, r, r, 0, 360 - 360 / steps, steps - 1);
const rect = (x: number, y: number, w: number, h: number): Point[] => [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
const rounded = (x: number, y: number, w: number, h: number, r: number): Point[] => [
  ...arc(x + w - r, y + r, r, r, -90, 0, 4),
  ...arc(x + w - r, y + h - r, r, r, 0, 90, 4),
  ...arc(x + r, y + h - r, r, r, 90, 180, 4),
  ...arc(x + r, y + r, r, r, 180, 270, 4),
];
/** A star with four points, of the kind that twinkles. */
const star = (cx: number, cy: number, r: number): Point[] =>
  Array.from({ length: 8 }, (_, i) => {
    const a = (i * Math.PI) / 4, d = i % 2 ? r * 0.38 : r;
    return [round(cx + d * Math.sin(a)), round(cy - d * Math.cos(a))];
  });
/** A line made into an area with this width. */
const band = (line: Point[], width: number): Point[] => {
  const side = (k: number): Point[] => line.map(([x, y], i) => {
    const [ax, ay] = line[Math.max(0, i - 1)]!, [bx, by] = line[Math.min(line.length - 1, i + 1)]!, l = Math.hypot(bx - ax, by - ay) || 1;
    return [round(x - ((by - ay) / l) * k), round(y + ((bx - ax) / l) * k)];
  });
  return [...side(width / 2), ...side(-width / 2).reverse()];
};
const mirrored = (half: Point[]): Point[] => [...half, ...half.map(([x, y]): Point => [24 - x, y]).reverse()];

/** A program on this computer, or models called with a key. */
const PROGRAM = rounded(2, 2, 20, 20, 5), KEY = arc(12, 12, 10.5, 10.5, 0, 348, 29);

type Sign = Pick<Crest, 'sign'> & Partial<Pick<Crest, 'fill' | 'cut' | 'mark'>>;
const SIGNS = {
  sun: {
    sign: 'a rising sun',
    fill: [arc(12, 15.4, 4.1, 4.1, 180, 360, 12)],
    mark: [...[198, 234, 270, 306, 342].map((a) => [...arc(12, 15.4, 6.5, 6.5, a, a, 1).slice(0, 1), ...arc(12, 15.4, 8.7, 8.7, a, a, 1).slice(0, 1)]), [[5.2, 18.1], [18.8, 18.1]]],
  },
  bubble: {
    sign: 'a speech bubble',
    fill: [rounded(4.7, 5.8, 14.6, 10, 3.6), [[7.6, 14.8], [7.6, 19.4], [12.8, 15.4]]],
    cut: [8.3, 12, 15.7].map((x) => disc(x, 10.8, 1.25, 12)),
  },
  twins: { sign: 'twin stars', fill: [star(9.7, 10, 6), star(16.3, 16.2, 4)] },
  planet: {
    sign: 'a planet with a ring',
    fill: [disc(12, 12, 5.3, 24)],
    cut: [band(arc(12, 12, 9, 2.3, 30, 150, 12, -24), 3.6)],
    mark: [arc(12, 12, 9, 2.3, -52, 232, 26, -24)],
  },
  anchor: {
    sign: 'an anchor',
    mark: [[...disc(12, 6.3, 1.8, 10), [13.8, 6.3]], [[12, 8.4], [12, 18.6]], [[8.6, 10.8], [15.4, 10.8]], arc(12, 12.2, 6.3, 6.4, 14, 166, 12), [[4, 15.2], [5.9, 13.2], [7.8, 14.8]], [[20, 15.2], [18.1, 13.2], [16.2, 14.8]]],
  },
  wind: {
    sign: 'the wind',
    mark: [[[5.6, 9.5], ...arc(11.9, 7.4, 2.1, 2.1, 90, -130, 9)], [[4.3, 12.7], ...arc(17, 10.3, 2.4, 2.4, 90, -130, 9)], [[6.6, 15.9], ...arc(13.2, 17.8, 1.9, 1.9, -90, 130, 9)]],
  },
  signpost: {
    sign: 'a signpost',
    fill: [rect(11.1, 4, 1.8, 16), [[6.4, 5.6], [15.6, 5.6], [18.4, 8.2], [15.6, 10.8], [6.4, 10.8]], [[17.6, 12.2], [8.4, 12.2], [5.6, 14.8], [8.4, 17.4], [17.6, 17.4]]],
  },
  home: { sign: 'a house', fill: [[[12, 4.6], [19.6, 11.5], [18.4, 12.6], [5.6, 12.6], [4.4, 11.5]], rect(6.6, 12, 10.8, 6.9)], cut: [rect(10.3, 13.9, 3.4, 5)] },
  lantern: {
    sign: 'a paper lantern',
    fill: [arc(12, 12, 6.2, 4.8, 0, 345, 23), rect(9.2, 5.6, 5.6, 1.9), rect(9.2, 16.5, 5.6, 1.9)],
    cut: [band(arc(12, 12, 2.5, 4.9, 90, 270, 10), 0.85), band(arc(12, 12, 2.5, 4.9, -90, 90, 10), 0.85)],
    mark: [[[12, 4.2], [12, 5.6]], [[12, 18.4], [12, 20]]],
  },
  plane: {
    sign: 'a plane',
    fill: [mirrored([[12, 3.4], [13.3, 4.9], [13.6, 9.2], [20.4, 13.4], [20.4, 15.3], [13.5, 13.4], [13.1, 17.2], [15.5, 19], [15.5, 20.4], [12, 19.4]])],
  },
  braces: {
    sign: 'curly braces',
    mark: [
      [[10, 6], [8.5, 7], [8.5, 10.8], [6.4, 12], [8.5, 13.2], [8.5, 17], [10, 18]],
      [[14, 6], [15.5, 7], [15.5, 10.8], [17.6, 12], [15.5, 13.2], [15.5, 17], [14, 18]],
    ],
  },
  plug: { sign: 'a plug', fill: [[[7.2, 9.8], [16.8, 9.8], [16.8, 12.6], [14.4, 16], [9.6, 16], [7.2, 12.6]]], mark: [[[9.6, 5.8], [9.6, 9.6]], [[14.4, 5.8], [14.4, 9.6]], [[12, 16], [12, 19.4]]] },
  crate: { sign: 'a box', fill: [rect(5.4, 6, 13.2, 3.9), rect(6.5, 10.9, 11, 7.6)], cut: [rounded(9.8, 12.5, 4.4, 1.8, 0.8)] },
  prompt: { sign: 'a prompt', mark: [[[7, 8], [11, 12], [7, 16]], [[13, 16], [17.5, 16]]] },
} satisfies Record<string, Sign>;

const crest = (family: string, color: string, shape: Point[], s: Sign): Crest => ({ family, color, shape, sign: s.sign, fill: s.fill ?? [], cut: s.cut ?? [], mark: s.mark ?? [] });

export const CRESTS: Record<string, Crest> = {
  'claude-agent': crest('Claude', '#c05530', PROGRAM, SIGNS.sun),
  anthropic: crest('Claude', '#9a4328', KEY, SIGNS.sun),
  codex: crest('ChatGPT', '#0f8163', PROGRAM, SIGNS.bubble),
  openai: crest('ChatGPT', '#0b6650', KEY, SIGNS.bubble),
  antigravity: crest('Gemini', '#3a63dd', PROGRAM, SIGNS.twins),
  gemini: crest('Gemini', '#2c49ae', KEY, SIGNS.twins),
  'gemini-cli': crest('Gemini', '#5a62cf', PROGRAM, SIGNS.twins),
  copilot: crest('Copilot', '#4a5a70', PROGRAM, SIGNS.plane),
  'grok-cli': crest('Grok', '#1d2026', PROGRAM, SIGNS.planet),
  grok: crest('Grok', '#3b4049', KEY, SIGNS.planet),
  deepseek: crest('DeepSeek', '#14607a', KEY, SIGNS.anchor),
  mistral: crest('Mistral', '#c0263f', KEY, SIGNS.wind),
  openrouter: crest('OpenRouter', '#a8337b', KEY, SIGNS.signpost),
  ollama: crest('Ollama', '#835c3b', KEY, SIGNS.home),
  opencode: crest('OpenCode', '#69761b', PROGRAM, SIGNS.braces),
  qwen: crest('Qwen', '#7a4fc0', PROGRAM, SIGNS.lantern),
  acp: crest('Another agent', '#666c76', PROGRAM, SIGNS.plug),
  compatible: crest('Another model', '#756c3a', KEY, SIGNS.crate),
};

/** For the counter that is still free. */
export const FREE_CREST: Crest = crest('Nobody yet', '#5b6472', PROGRAM, { sign: 'a plus', mark: [[[12, 6.5], [12, 17.5]], [[6.5, 12], [17.5, 12]]] });

/** The crest of a tool. A tool nobody drew one for gets a plain grey one. */
export const crestFor = (providerId: string): Crest => CRESTS[providerId] ?? crest('Agent', '#5b6472', PROGRAM, SIGNS.prompt);
