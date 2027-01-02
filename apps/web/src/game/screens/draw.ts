import {
  STATUS_TONE, baseName, crestFor, describeEvent, isStory, formatDuration, formatTokens, formatUsd, inTurn, languageOf, oneLine, statusLabel, wayName,
  type AgentEvent, type Approval, type Artifact, type Employee, type StatusTone, type Task,
} from '@agentverse/shared';
import { api } from '../../net/api.ts';
import { proposalOf, streamOf, useOffice, type Stream } from '../../state/office.ts';
import { useScores } from '../../state/scores.ts';
import { drawCrest } from '../kit/crest-canvas.ts';
import type { WallScreen } from '../world/plan.ts';

/* Paints the monitors. Everything on them comes from stored events, the live
 * stream or the database. When there is nothing to show, they say so. */

type Ctx = CanvasRenderingContext2D;
export const CELL_W = 512, CELL_H = 302;

const BG = '#0f1522', PANEL = '#182033', LINE = '#28324a', TEXT = '#dbe4f3', DIM = '#8492ab', FAINT = '#56637e';
const TONE: Record<StatusTone, string> = { busy: '#6fb3ff', 'needs-you': '#ffd23f', trouble: '#ff7a70', done: '#5fd6a0', quiet: '#8492ab' };
const SANS = '"Atkinson Hyperlegible Next Variable", system-ui, sans-serif', HEADING = '"Gabarito Variable", system-ui, sans-serif', MONO = '"JetBrains Mono Variable", ui-monospace, monospace';

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

function text(c: Ctx, s: string, x: number, y: number, o: { size?: number; color?: string; font?: string; weight?: number; max?: number; align?: CanvasTextAlign } = {}): void {
  c.font = `${o.weight ?? 400} ${o.size ?? 16}px ${o.font ?? SANS}`;
  c.fillStyle = o.color ?? TEXT;
  c.textAlign = o.align ?? 'left';
  c.fillText(o.max ? fit(c, s, o.max) : s, x, y);
  c.textAlign = 'left';
}
function fit(c: Ctx, s: string, max: number): string {
  if (c.measureText(s).width <= max) return s;
  let lo = 0, hi = s.length;
  while (lo < hi) {
    const m = (lo + hi + 1) >> 1;
    if (c.measureText(s.slice(0, m) + '…').width <= max) lo = m;
    else hi = m - 1;
  }
  return s.slice(0, lo) + '…';
}
function wrap(c: Ctx, s: string, max: number, lines: number): string[] {
  const out: string[] = [];
  let line = '';
  for (const word of s.replace(/\s+/g, ' ').split(' ')) {
    const next = line ? `${line} ${word}` : word;
    if (c.measureText(next).width > max && line) {
      out.push(line);
      line = word;
      if (out.length === lines) break;
    } else line = next;
  }
  if (out.length < lines && line) out.push(line);
  else if (out.length === lines) out[lines - 1] = fit(c, `${out[lines - 1]}…`, max);
  return out.map((l) => fit(c, l, max));
}
function pill(c: Ctx, x: number, y: number, w: number, h: number, color: string, r = h / 2): void {
  c.fillStyle = color;
  c.beginPath();
  c.roundRect(x, y, w, h, r);
  c.fill();
}

function frame(c: Ctx, b: Box, title: string, tone: string, right?: string): Box {
  c.fillStyle = BG;
  c.fillRect(b.x, b.y, b.w, b.h);
  c.fillStyle = PANEL;
  c.fillRect(b.x, b.y, b.w, 32);
  c.fillStyle = tone;
  c.fillRect(b.x, b.y + 30, b.w, 2);
  text(c, title, b.x + 14, b.y + 21, { size: 16, weight: 600, font: HEADING });
  if (right) text(c, right, b.x + b.w - 12, b.y + 21, { size: 13, color: DIM, align: 'right' });
  return { x: b.x + 14, y: b.y + 42, w: b.w - 28, h: b.h - 50 };
}
const nothing = (c: Ctx, b: Box, s: string): void => text(c, s, b.x + b.w / 2, b.y + b.h / 2, { size: 17, color: FAINT, align: 'center' });

export interface DeskData {
  e: Employee;
  events: AgentEvent[];
  stream: Stream;
  task: Task | null;
  artifacts: Artifact[];
  image: HTMLImageElement | null;
  /** A change or command that waits for permission. */
  asks: Approval['detail'] | null;
}

const images = new Map<string, HTMLImageElement>();
/** Loads a picture once and redraws the desk when it has arrived. */
function imageFor(a: Artifact, done: () => void): HTMLImageElement | null {
  const key = `${a.id}:${a.version}`;
  let i = images.get(key);
  if (!i) {
    i = new Image();
    i.onload = done;
    i.src = api.contentUrl(a.id, a.version);
    images.set(key, i);
    if (images.size > 40) images.delete(images.keys().next().value as string);
  }
  return i.complete && i.naturalWidth ? i : null;
}

export function deskData(id: string, redraw: () => void): DeskData | null {
  const s = useOffice.getState();
  const e = s.employees[id];
  if (!e) return null;
  const artifacts = Object.values(s.artifacts).filter((a) => a.employeeId === id).sort((a, b) => Number(b.submitted) - Number(a.submitted) || b.updatedAt.localeCompare(a.updatedAt));
  const pic = artifacts.find((a) => a.kind === 'image');
  return { e, events: s.eventsOf[id] ?? [], stream: streamOf(id), task: e.currentTaskId ? (s.tasks[e.currentTaskId] ?? null) : null, artifacts, image: pic ? imageFor(pic, redraw) : null, asks: proposalOf(s.approvals, id)?.detail ?? null };
}

/* ---------- the five monitors ---------- */

const ago = (at: string): string => {
  const s = Math.max(0, (Date.now() - Date.parse(at)) / 1000);
  return s < 5 ? 'now' : s < 60 ? `${Math.floor(s)}s` : s < 3600 ? `${Math.floor(s / 60)}m` : s < 86400 ? `${Math.floor(s / 3600)}h` : `${Math.floor(s / 86400)}d`;
};

function activity(c: Ctx, box: Box, d: DeskData): void {
  const tone = TONE[STATUS_TONE[d.e.status]];
  const b = frame(c, box, 'Live activity', tone, d.e.name);
  pill(c, b.x, b.y + 2, 12, 12, tone);
  text(c, statusLabel(d.e), b.x + 20, b.y + 15, { size: 21, weight: 700, font: HEADING, color: tone });
  text(c, formatDuration(Math.max(1000, Date.now() - Date.parse(d.e.statusSince))), b.x + b.w, b.y + 14, { size: 14, color: DIM, align: 'right' });
  c.font = `400 18px ${SANS}`;
  const now = d.stream.text?.text ? oneLine(d.stream.text.text.slice(-260), 260) : d.e.statusDetail;
  wrap(c, now || 'Nothing yet', b.w, 3).forEach((l, i) => text(c, l, b.x, b.y + 46 + i * 23, { size: 18 }));
  c.fillStyle = LINE;
  c.fillRect(b.x, b.y + 104, b.w, 1);
  const turn = d.events.findLast((e) => e.type === 'turn.started');
  const rows: [string, string][] = [
    ['Task', d.task?.title ?? 'None'],
    ['Tool', d.e.currentTool ?? 'None'],
    ['Running for', turn && inTurn(d.e.status) ? formatDuration(Math.max(1000, Date.now() - Date.parse(turn.at))) : 'Not running'],
  ];
  rows.forEach(([k, v], i) => {
    text(c, k, b.x, b.y + 130 + i * 25, { size: 15, color: DIM });
    text(c, v, b.x + 104, b.y + 130 + i * 25, { size: 16, max: b.w - 104 });
  });
  const last = [...d.events].reverse().find((e) => e.type === 'tool.started' || e.type === 'message.reply' || e.type === 'file.changed');
  if (last) text(c, `${ago(last.at)}  ${oneLine(describeEvent(last), 120)}`, b.x, b.y + b.h - 6, { size: 14, color: FAINT, max: b.w });
}

const KEYWORDS = /^(import|export|from|const|let|var|function|return|if|else|for|while|class|new|async|await|try|catch|throw|type|interface|extends|public|private|static|def|self|None|True|False|in|of|not|and|or|pub|fn|use|mut|impl|struct|enum|package|func|switch|case|default|this|null|undefined|true|false|select|where|insert|create|table)$/;
/** Light colouring for one line of code. Enough to read it from across a desk. */
function codeLine(c: Ctx, line: string, x: number, y: number, max: number, lang: string): void {
  let at = x;
  const plain = lang === 'markdown' || lang === 'plaintext';
  const comment = lang === 'python' || lang === 'bash' || lang === 'yaml' ? '#' : '//';
  for (const m of line.replaceAll('\t', '  ').matchAll(/(\/\/.*|#.*|\/\*.*|\*\s.*)|("(?:[^"\\]|\\.)*"?|'(?:[^'\\]|\\.)*'?|`(?:[^`\\]|\\.)*`?)|([A-Za-z_$][\w$]*)|(\d[\w.]*)|(\s+)|(.)/g)) {
    const w = m[0];
    const isComment = m[1] && (m[1].startsWith(comment) || m[1].startsWith('/*') || (m[1].startsWith('* ') && line.trimStart().startsWith('*')));
    c.fillStyle = plain ? TEXT : isComment ? '#6b7a96' : m[2] ? '#a5d6a0' : m[3] && KEYWORDS.test(w) ? '#c4a5ff' : m[4] ? '#ffb27a' : m[3] && line[(m.index ?? 0) + w.length] === '(' ? '#7cc4ff' : m[6] ? '#97a5bf' : TEXT;
    const width = c.measureText(w).width;
    if (at + width > x + max) {
      c.fillText(fit(c, w, x + max - at), at, y);
      return;
    }
    c.fillText(w, at, y);
    at += width;
  }
}

function code(c: Ctx, box: Box, d: DeskData): void {
  const live = d.stream.code;
  const files = d.events.filter((e): e is Extract<AgentEvent, { type: 'file.changed' }> => e.type === 'file.changed');
  // Writing the same text again changes nothing, so the last real change stays on screen.
  const lastFile = files.findLast((f) => f.diff) ?? files[files.length - 1];
  const asks = !live && d.asks?.diff ? d.asks : null, diff = asks?.diff ?? lastFile?.diff;
  const path = live?.path ?? asks?.path ?? lastFile?.path ?? null;
  const b = frame(c, box, path ? baseName(path) : 'Code and terminal', live ? TONE.busy : asks ? TONE['needs-you'] : LINE, live ? 'writing now' : asks ? 'waits for your approval' : lastFile ? `+${lastFile.added} −${lastFile.removed}` : undefined);
  const split = 150, lang = languageOf(path ?? '');
  c.save();
  c.beginPath();
  c.rect(b.x - 8, b.y - 4, b.w + 16, split);
  c.clip();
  c.font = `400 13.5px ${MONO}`;
  const size = 18, room = Math.floor(split / size);
  if (live) {
    const lines = live.text.split('\n');
    const from = Math.max(0, lines.length - room);
    lines.slice(from).forEach((l, i) => {
      c.fillStyle = FAINT;
      c.fillText(String(from + i + 1).padStart(3), b.x - 6, b.y + 10 + i * size);
      codeLine(c, l, b.x + 30, b.y + 10 + i * size, b.w - 30, lang);
    });
    if (Math.floor(Date.now() / 450) % 2) {
      const l = lines[lines.length - 1]!.replaceAll('\t', '  ');
      c.fillStyle = TEXT;
      c.fillRect(Math.min(b.x + b.w - 8, b.x + 31 + c.measureText(l).width), b.y - 1 + (Math.min(lines.length, room) - 1) * size, 7, 15);
    }
  } else if (diff) {
    diff.split('\n').filter((l) => !l.startsWith('@@')).slice(0, room).forEach((l, i) => {
      const y = b.y + 10 + i * size;
      if (l.startsWith('+') || l.startsWith('-')) {
        c.fillStyle = l.startsWith('+') ? 'rgba(95,214,160,.14)' : 'rgba(255,122,112,.14)';
        c.fillRect(b.x - 8, y - 13, b.w + 16, size);
      }
      c.fillStyle = l.startsWith('+') ? TONE.done : l.startsWith('-') ? TONE.trouble : FAINT;
      c.fillText(l[0] ?? ' ', b.x - 4, y);
      codeLine(c, l.slice(1), b.x + 10, y, b.w - 10, lang);
    });
  } else {
    c.restore();
    c.save();
    nothing(c, { ...b, h: split }, lastFile ? 'Saved without changes' : 'No files changed yet');
  }
  c.restore();

  const ty = b.y + split + 2;
  c.fillStyle = '#0a0f19';
  c.fillRect(box.x, ty - 6, box.w, box.y + box.h - ty + 6);
  c.font = `400 13px ${MONO}`;
  const runs = d.events.filter((e) => (e.type === 'tool.started' && (e.category === 'command' || e.category === 'test')) || (e.type === 'tool.ended' && (e.category === 'command' || e.category === 'test')));
  const cmd = d.stream.command?.text ?? [...runs].reverse().map((e) => (e.type === 'tool.started' ? String(e.input.command ?? '') : null)).find((x) => x !== null) ?? null;
  const ended = [...runs].reverse().find((e) => e.type === 'tool.ended'), started = [...runs].reverse().find((e) => e.type === 'tool.started');
  const running = !!started && (!ended || ended.seq < started.seq);
  if (d.asks?.command && !d.stream.command) {
    text(c, '$', b.x - 2, ty + 12, { size: 13, color: TONE['needs-you'], font: MONO });
    text(c, oneLine(d.asks.command, 200), b.x + 14, ty + 12, { size: 13, font: MONO, max: b.w - 14 });
    text(c, 'Waits for your approval', b.x - 2, ty + 32, { size: 13, color: TONE['needs-you'] });
  } else if (cmd === null) text(c, 'No commands yet', b.x, ty + 14, { size: 13, color: FAINT, font: MONO });
  else {
    text(c, '$', b.x - 2, ty + 12, { size: 13, color: TONE.done, font: MONO });
    text(c, oneLine(cmd, 200), b.x + 14, ty + 12, { size: 13, font: MONO, max: b.w - 14 });
    const out = d.stream.output?.text ?? (!running && !d.stream.command && ended?.type === 'tool.ended' ? ended.output : '');
    const bad = !running && ended?.type === 'tool.ended' && !ended.ok;
    out.trimEnd().split('\n').slice(-4).forEach((l, i) => text(c, l.replaceAll('\t', '  '), b.x - 2, ty + 30 + i * 16, { size: 12.5, font: MONO, color: /\b(fail|error|✖|not ok)/i.test(l) && bad ? TONE.trouble : /\b(pass|✔|ok)\b/i.test(l) ? TONE.done : DIM, max: b.w }));
  }
}

const DOT: Partial<Record<AgentEvent['type'], string>> = { 'message.sent': '#ffd23f', 'message.reply': '#dbe4f3', 'reasoning.summary': '#c4a5ff', 'tool.started': '#6fb3ff', 'file.changed': '#5fd6a0', 'task.started': '#ffd23f', 'task.finished': '#5fd6a0', 'approval.requested': '#ffd23f', 'turn.ended': '#56637e', notice: '#ff7a70', handoff: '#ffb27a', 'colleague.asked': '#ffb27a' };

function timeline(c: Ctx, box: Box, d: DeskData): void {
  const b = frame(c, box, 'Timeline', LINE);
  const items = d.events.filter(isStory).slice(-9);
  if (!items.length) return nothing(c, b, 'Nothing has happened yet');
  c.fillStyle = LINE;
  c.fillRect(b.x + 5, b.y + 4, 2, items.length * 26 - 14);
  items.forEach((e, i) => {
    const y = b.y + 12 + i * 26, newest = i === items.length - 1;
    pill(c, b.x + 1, y - 9, 10, 10, DOT[e.type] ?? FAINT);
    text(c, oneLine(describeEvent(e), 140), b.x + 22, y, { size: 15.5, max: b.w - 62, color: newest ? TEXT : '#aebad0' });
    text(c, ago(e.at), b.x + b.w, y, { size: 13, color: FAINT, align: 'right' });
  });
}

const KIND: Record<string, string> = { code: '#6fb3ff', image: '#ffb27a', document: '#dbe4f3', report: '#5fd6a0', web: '#c4a5ff', data: '#ffd23f', file: '#8492ab', audio: '#ff9ac1', video: '#ff9ac1' };
function deliverables(c: Ctx, box: Box, d: DeskData): void {
  const b = frame(c, box, 'Deliverables', LINE, d.artifacts.length ? `${d.artifacts.length} file${d.artifacts.length === 1 ? '' : 's'}` : undefined);
  if (!d.artifacts.length) return nothing(c, b, 'No files yet');
  const left = d.image ? 196 : 0;
  if (d.image) {
    const k = Math.min(left / d.image.naturalWidth, (b.h - 8) / d.image.naturalHeight);
    const w = d.image.naturalWidth * k, h = d.image.naturalHeight * k;
    c.fillStyle = '#ffffff';
    c.fillRect(b.x, b.y, w, h);
    c.drawImage(d.image, b.x, b.y, w, h);
  }
  const x = b.x + (left ? left + 14 : 0), w = b.w - (left ? left + 14 : 0);
  d.artifacts.slice(0, 6).forEach((a, i) => {
    const y = b.y + 2 + i * 37;
    pill(c, x, y + 1, 6, 27, KIND[a.kind] ?? DIM, 3);
    text(c, a.title, x + 15, y + 13, { size: 16, weight: 600, max: w - 15 });
    const state = { unreviewed: a.submitted ? 'handed in' : a.kind, approved: 'approved', rejected: 'rejected', changes_requested: 'changes asked' }[a.reviewStatus];
    text(c, `${state}, version ${a.version}`, x + 15, y + 29, { size: 13, color: a.reviewStatus === 'approved' ? TONE.done : a.reviewStatus === 'unreviewed' ? DIM : TONE.trouble, max: w - 15 });
  });
}

function progress(c: Ctx, box: Box, d: DeskData): void {
  const t = d.task;
  const done = t?.steps.filter((s) => s.status === 'done').length ?? 0;
  const b = frame(c, box, 'Progress', t?.status === 'done' ? TONE.done : LINE, t?.steps.length ? `${done} of ${t.steps.length} steps` : undefined);
  if (!t) return nothing(c, b, 'No task assigned');
  text(c, t.title, b.x, b.y + 13, { size: 18, weight: 700, font: HEADING, max: b.w });
  if (t.steps.length) {
    const w = (b.w - (t.steps.length - 1) * 4) / t.steps.length;
    t.steps.forEach((s, i) => pill(c, b.x + i * (w + 4), b.y + 24, w, 8, s.status === 'done' ? TONE.done : s.status === 'active' ? TONE.busy : LINE, 4));
  } else text(c, 'The agent has not shared a plan for this task.', b.x, b.y + 36, { size: 14, color: FAINT, max: b.w });
  const at = Math.max(0, Math.min(t.steps.length - 6, t.steps.findIndex((s) => s.status !== 'done') - 2));
  t.steps.slice(at, at + 6).forEach((s, i) => {
    const y = b.y + 58 + i * 24;
    if (s.status === 'done') {
      c.strokeStyle = TONE.done;
      c.lineWidth = 2.5;
      c.beginPath();
      c.moveTo(b.x + 2, y - 5);
      c.lineTo(b.x + 6, y - 1);
      c.lineTo(b.x + 14, y - 11);
      c.stroke();
    } else pill(c, b.x + 3, y - 11, 10, 10, s.status === 'active' ? TONE.busy : FAINT);
    text(c, s.title, b.x + 24, y, { size: 16, color: s.status === 'pending' ? DIM : TEXT, max: b.w - 24 });
  });
  const foot = t.blocker ? `Blocked: ${t.blocker}` : t.error ? `Error: ${t.error}` : `Status: ${t.status === 'review' ? 'waiting for your review' : t.status}`;
  text(c, oneLine(foot, 160), b.x, b.y + b.h - 5, { size: 14.5, color: t.blocker || t.error ? TONE.trouble : DIM, max: b.w - 60 });
  const last = d.events[d.events.length - 1];
  if (last) text(c, ago(last.at), b.x + b.w, b.y + b.h - 5, { size: 13, color: FAINT, align: 'right' });
}

const PAINT = [activity, code, timeline, deliverables, progress];

/** Paints all five screens of a desk into one picture: two columns, three rows. */
export function paintDesk(c: Ctx, d: DeskData, scale: number): void {
  c.setTransform(scale, 0, 0, scale, 0, 0);
  c.textBaseline = 'alphabetic';
  PAINT.forEach((f, i) => {
    const box = { x: (i % 2) * CELL_W, y: Math.floor(i / 2) * CELL_H, w: CELL_W, h: CELL_H };
    c.save();
    c.beginPath();
    c.rect(box.x, box.y, box.w, box.h);
    c.clip();
    if (d.e.status === 'offline') standby(c, box, d.e, i);
    else f(c, box, d);
    c.restore();
  });
}
function standby(c: Ctx, b: Box, e: Employee, i: number): void {
  c.fillStyle = '#0b101b';
  c.fillRect(b.x, b.y, b.w, b.h);
  if (i !== 1) return;
  text(c, 'Not connected', b.x + b.w / 2, b.y + b.h / 2 - 8, { size: 26, weight: 700, font: HEADING, color: DIM, align: 'center' });
  text(c, e.statusDetail || 'No session yet', b.x + b.w / 2, b.y + b.h / 2 + 22, { size: 16, color: FAINT, align: 'center', max: b.w - 60 });
}

/* ---------- the big screens ---------- */

/** The last lines of a conversation, broken where they fit. The name stands on the first line of each turn. */
function wrapTurns(turns: [string, string][], max: number): [string, string][] {
  const out: [string, string][] = [];
  for (const [who, said] of turns.slice(-8)) {
    let line = '', first = true;
    const push = () => {
      if (line) out.push([first ? who : '', line]);
      first = false;
      line = '';
    };
    for (const word of oneLine(said, 420).split(' ')) {
      if (line.length + word.length > 88) push();
      line += (line ? ' ' : '') + word;
    }
    push();
  }
  return out.slice(-max);
}

export function paintWall(c: Ctx, screen: WallScreen, width: number, height: number): void {
  // Your own monitors are small, so everything on them is larger.
  const zoom = screen.bare ? 1.42 : screen.kind === 'lobby' ? 1.3 : 1, w = width / zoom, h = height / zoom;
  const s = useOffice.getState();
  const meeting = screen.kind === 'meeting' ? Object.values(s.meetings).find((m) => m.roomId === screen.roomId && (m.status === 'active' || m.status === 'gathering')) : undefined;
  // An empty meeting room shows the task board.
  const kind = screen.kind === 'meeting' && !meeting ? 'projects' : screen.kind;
  c.setTransform(zoom, 0, 0, zoom, 0, 0);
  const people = Object.values(s.employees), tasks = Object.values(s.tasks);
  const all = { x: 0, y: 0, w, h };
  if (kind === 'overview') {
    const b = frame(c, all, s.settings.companyName, '#ffd23f', new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));
    const count = (t: StatusTone) => people.filter((e) => STATUS_TONE[e.status] === t).length;
    const rows: [string, number, string][] = [['working', count('busy'), TONE.busy], ['need you', count('needs-you'), TONE['needs-you']], ['in trouble', count('trouble'), TONE.trouble], ['employees', people.length, TEXT]];
    rows.forEach(([k, n, col], i) => {
      const x = b.x + (i * b.w) / 4;
      text(c, String(n), x, b.y + 52, { size: 54, weight: 700, font: HEADING, color: n ? col : FAINT });
      text(c, k, x, b.y + 78, { size: 18, color: DIM });
    });
    // Whoever needs something comes first, because the list may not fit.
    const order: StatusTone[] = ['needs-you', 'trouble', 'busy'], rank = (e: (typeof people)[number]) => (order.indexOf(STATUS_TONE[e.status]) + 4) % 4;
    [...people].sort((p, q) => rank(p) - rank(q)).slice(0, Math.max(0, Math.floor((b.h - 116) / 27))).forEach((e, i) => {
      const y = b.y + 118 + i * 27;
      pill(c, b.x, y - 12, 12, 12, TONE[STATUS_TONE[e.status]]);
      text(c, e.name, b.x + 22, y, { size: 18, weight: 600, max: 120 });
      text(c, e.status === 'offline' ? 'Not connected' : e.statusDetail, b.x + 150, y, { size: 17, color: DIM, max: b.w - 150 });
    });
    const usd = people.reduce((n, e) => n + e.stats.costUsd, 0), tok = people.reduce((n, e) => n + e.stats.inputTokens + e.stats.outputTokens, 0);
    text(c, `${formatTokens(tok)} tokens, about ${formatUsd(usd)}`, b.x, b.y + b.h - 2, { size: 16, color: FAINT });
  } else if (kind === 'lobby') {
    const b = frame(c, all, 'Today in the office', '#ffd23f', new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));
    const half = b.w * 0.52, row = 34, rows = Math.floor((b.h - 64) / row), right = b.x + half + 34;
    // On the left who is busy or needs you. On the right whose answers you liked best.
    const order: StatusTone[] = ['needs-you', 'trouble', 'busy'], now = people.filter((e) => order.includes(STATUS_TONE[e.status])).sort((p, q) => order.indexOf(STATUS_TONE[p.status]) - order.indexOf(STATUS_TONE[q.status]));
    const today = new Date().toDateString(), done = tasks.filter((t) => t.status === 'done' && t.finishedAt && new Date(t.finishedAt).toDateString() === today).length;
    text(c, now.length ? 'Busy right now' : 'Everybody is free', b.x, b.y + 20, { size: 22, weight: 700, font: HEADING });
    now.slice(0, rows).forEach((e, i) => {
      const y = b.y + 62 + i * row;
      drawCrest(c, crestFor(e.provider), b.x, y - 20, 26);
      pill(c, b.x + 36, y - 13, 12, 12, TONE[STATUS_TONE[e.status]]);
      text(c, e.name, b.x + 56, y, { size: 19, weight: 600, max: 104 });
      text(c, e.statusDetail || statusLabel(e), b.x + 168, y, { size: 17, color: DIM, max: half - 168 });
    });
    const say = (s: string, x: number, wide: number) => {
      c.font = `400 19px ${SANS}`;
      wrap(c, s, wide, 5).forEach((l, i) => text(c, l, x, b.y + 58 + i * 26, { size: 19, color: DIM }));
    };
    if (!now.length) say('Walk up to somebody, say hello and give them something to do.', b.x, half - 10);
    text(c, `${done} ${done === 1 ? 'task' : 'tasks'} finished today`, b.x, b.y + b.h - 4, { size: 17, color: done ? TONE.done : FAINT });
    c.fillStyle = LINE;
    c.fillRect(b.x + half + 14, b.y, 1.5, b.h);
    const { scores } = useScores.getState(), max = scores[0]?.wins || 1, wide = b.w - half - 34;
    text(c, 'Best answers', right, b.y + 20, { size: 22, weight: 700, font: HEADING });
    scores.slice(0, rows + 1).forEach((x, i) => {
      const y = b.y + 62 + i * row, from = right + 166, room = wide - 166 - 28;
      drawCrest(c, crestFor(x.provider), right, y - 20, 26);
      text(c, wayName(x.provider), right + 36, y, { size: 19, weight: 600, max: 124 });
      pill(c, from, y - 14, x.wins ? Math.max(6, (room * x.wins) / max) : 3, 14, '#6fb3ff', 3);
      text(c, String(x.wins), from + (x.wins ? Math.max(6, (room * x.wins) / max) : 3) + 9, y, { size: 18, weight: 600 });
    });
    if (!scores.length) say('Ask several AIs the same question and choose the best answer. Their scores appear here.', right, wide);
  } else if (kind === 'projects') {
    const b = frame(c, all, 'Projects and tasks', '#6fb3ff', `${tasks.filter((t) => t.status === 'running').length} running`);
    const cols: [string, Task['status'][], string][] = [['Waiting', ['queued', 'backlog', 'blocked'], DIM], ['Running', ['running'], TONE.busy], ['Review', ['review'], TONE['needs-you']], ['Done', ['done'], TONE.done]];
    cols.forEach(([name, st, col], i) => {
      const x = b.x + i * (b.w / 4), cw = b.w / 4 - 12;
      const mine = tasks.filter((t) => st.includes(t.status)).sort((p, q) => q.createdAt.localeCompare(p.createdAt));
      text(c, `${name} ${mine.length}`, x, b.y + 16, { size: 18, weight: 700, font: HEADING, color: col });
      mine.slice(0, Math.floor((b.h - 40) / 54)).forEach((t, k) => {
        const y = b.y + 30 + k * 54;
        pill(c, x, y, cw, 48, PANEL, 6);
        pill(c, x, y, 4, 48, t.status === 'blocked' ? TONE.trouble : col, 2);
        text(c, t.title, x + 12, y + 20, { size: 15, weight: 600, max: cw - 18 });
        text(c, t.employeeId ? (s.employees[t.employeeId]?.name ?? 'Someone who left') : 'Nobody yet', x + 12, y + 39, { size: 14, color: DIM, max: cw - 18 });
      });
    });
  } else if (meeting) {
    const b = frame(c, all, 'Meeting', '#c4a5ff', meeting.status === 'gathering' ? 'waiting for everyone' : `${meeting.participantIds.length} people`);
    text(c, meeting.topic, b.x, b.y + 28, { size: 30, weight: 700, font: HEADING, max: b.w });
    const rows = wrapTurns(meeting.turns.map((t) => [t.employeeId ? (s.employees[t.employeeId]?.name ?? 'Someone') : 'You', t.text]), Math.floor((b.h - 60) / 27));
    if (!rows.length) text(c, meeting.speakingId ? `${s.employees[meeting.speakingId]?.name ?? 'Someone'} is speaking first` : 'Nobody has spoken yet', b.x, b.y + 74, { size: 18, color: DIM });
    rows.forEach(([who, line], i) => {
      const y = b.y + 74 + i * 27;
      if (who) text(c, who, b.x, y, { size: 18, weight: 700, max: 120 });
      text(c, line, b.x + 130, y, { size: 18, color: '#c9d3e6', max: b.w - 130 });
    });
  } else {
    const b = frame(c, all, 'Everything that happens', '#5fd6a0');
    const items = s.events.filter(isStory).slice(-Math.floor(b.h / 27));
    if (!items.length) return nothing(c, b, 'Quiet so far');
    items.forEach((e, i) => {
      const y = b.y + 14 + i * 27, who = e.employeeId ? s.employees[e.employeeId]?.name : undefined;
      pill(c, b.x, y - 10, 10, 10, DOT[e.type] ?? FAINT);
      text(c, who ?? 'Office', b.x + 20, y, { size: 17, weight: 600, max: 100 });
      text(c, oneLine(describeEvent(e), 160), b.x + 128, y, { size: 17, color: '#aebad0', max: b.w - 180 });
      text(c, ago(e.at), b.x + b.w, y, { size: 14, color: FAINT, align: 'right' });
    });
  }
}
