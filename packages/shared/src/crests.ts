/* The crest of each tool, so you can tell at a glance who is who. The colour and the outline
 * say which family of models somebody belongs to, the sign says how they run: a prompt for
 * programs in a terminal, a bolt for a model called straight through its API. These are
 * drawings made for this game. None of them is the logo of a real company. */

export type Point = [number, number];

export interface Crest {
  family: string;
  color: string;
  /** The outline, as a closed polygon in a box of 24 by 24 with y pointing down. */
  shape: Point[];
  /** The sign inside it, as lines to be drawn with a round pen. */
  mark: Point[][];
}

const round = (n: number): number => Math.round(n * 100) / 100;
const arc = (cx: number, cy: number, rx: number, ry: number, from: number, to: number, steps: number): Point[] =>
  Array.from({ length: steps + 1 }, (_, i) => {
    const a = ((from + ((to - from) * i) / steps) * Math.PI) / 180;
    return [round(cx + rx * Math.cos(a)), round(cy + ry * Math.sin(a))];
  });

const rounded = (x: number, y: number, w: number, h: number, r: number): Point[] => [
  ...arc(x + w - r, y + r, r, r, -90, 0, 4),
  ...arc(x + w - r, y + h - r, r, r, 0, 90, 4),
  ...arc(x + r, y + h - r, r, r, 90, 180, 4),
  ...arc(x + r, y + r, r, r, 180, 270, 4),
];

export const SHAPES = {
  arch: [[3, 22], ...arc(12, 11, 9, 9, 180, 360, 12), [21, 22]] as Point[],
  square: rounded(2.5, 2.5, 19, 19, 4.5),
  shield: [[3, 3], [21, 3], [21, 12], [18.5, 17.5], [12, 22], [5.5, 17.5], [3, 12]] as Point[],
  pill: rounded(1.5, 4.5, 21, 15, 7.5),
  octagon: [[8, 2], [16, 2], [22, 8], [22, 16], [16, 22], [8, 22], [2, 16], [2, 8]] as Point[],
  circle: arc(12, 12, 10.5, 10.5, 0, 345, 23),
};

export const MARKS = {
  prompt: [[[7, 8], [11, 12], [7, 16]], [[13, 16], [17.5, 16]]] as Point[][],
  bolt: [[[13.5, 5], [7.5, 13], [11.5, 13], [10.5, 19], [16.5, 11], [12.5, 11], [13.5, 5]]] as Point[][],
  visor: [[[6, 12.5], [6.5, 10], [9, 9.5], [15, 9.5], [17.5, 10], [18, 12.5], [16, 15], [13.5, 14.5], [12, 12.5], [10.5, 14.5], [8, 15], [6, 12.5]]] as Point[][],
  braces: [
    [[10, 6], [8.5, 7], [8.5, 11], [6.5, 12], [8.5, 13], [8.5, 17], [10, 18]],
    [[14, 6], [15.5, 7], [15.5, 11], [17.5, 12], [15.5, 13], [15.5, 17], [14, 18]],
  ] as Point[][],
  plug: [[[9.5, 6], [9.5, 9.5]], [[14.5, 6], [14.5, 9.5]], [[7.5, 10], [16.5, 10], [16.5, 12.5], [14.5, 15.5], [9.5, 15.5], [7.5, 12.5], [7.5, 10]], [[12, 15.5], [12, 19]]] as Point[][],
  crate: [[[6.5, 7.5], [17.5, 7.5], [17.5, 17.5], [6.5, 17.5], [6.5, 7.5]], [[6.5, 12.5], [17.5, 12.5]], [[12, 7.5], [12, 17.5]]] as Point[][],
};

export const CRESTS: Record<string, Crest> = {
  'claude-agent': { family: 'Claude', color: '#7a4fc0', shape: SHAPES.arch, mark: MARKS.prompt },
  anthropic: { family: 'Claude', color: '#a3499c', shape: SHAPES.arch, mark: MARKS.bolt },
  codex: { family: 'GPT', color: '#2157a8', shape: SHAPES.square, mark: MARKS.prompt },
  openai: { family: 'GPT', color: '#1c82b8', shape: SHAPES.square, mark: MARKS.bolt },
  gemini: { family: 'Gemini', color: '#1f7d58', shape: SHAPES.shield, mark: MARKS.bolt },
  'gemini-cli': { family: 'Gemini', color: '#4f8a1f', shape: SHAPES.shield, mark: MARKS.prompt },
  copilot: { family: 'Copilot', color: '#465466', shape: SHAPES.pill, mark: MARKS.visor },
  opencode: { family: 'OpenCode', color: '#c05f17', shape: SHAPES.octagon, mark: MARKS.braces },
  acp: { family: 'Other agent', color: '#b53e62', shape: SHAPES.circle, mark: MARKS.plug },
  compatible: { family: 'Local or other model', color: '#8a6a4f', shape: SHAPES.circle, mark: MARKS.crate },
};

/** The crest of a tool. A tool nobody drew one for gets a plain grey one. */
export const crestFor = (providerId: string): Crest => CRESTS[providerId] ?? { family: 'Agent', color: '#5b6472', shape: SHAPES.circle, mark: MARKS.prompt };
