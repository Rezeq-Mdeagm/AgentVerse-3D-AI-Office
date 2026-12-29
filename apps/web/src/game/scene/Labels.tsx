import { useFrame } from '@react-three/fiber';
import { memo, useEffect, useState } from 'react';
import * as THREE from 'three';
import { STATUS_TONE, oneLine, statusLabel } from '@agentverse/shared';
import { useShallow } from 'zustand/react/shallow';
import { useLive, useOffice } from '../../state/office.ts';
import { usePrefs } from '../../state/prefs.ts';
import { NOTE_COLORS, StatusIcon } from '../../ui/kit.tsx';
import { ToolIcon } from '../../ui/portrait.tsx';
import { game, useGame } from '../engine/state.ts';

const v = new THREE.Vector3();
/** Marks words that an agent really wrote, unlike the jokes. */
const REAL = '\u0001';
interface Seen {
  el: HTMLElement;
  x: number;
  y: number;
  k: number;
  rank: number;
}
const RANK: Record<string, number> = { 'needs-you': 0, trouble: 1, busy: 2, done: 3, quiet: 3 };
/** Where labels would cover each other, the less urgent ones shrink to their status sign. */
function makeRoom(seen: Seen[]): void {
  const taken: [number, number, number, number][] = [];
  for (const s of seen.sort((a, b) => a.rank - b.rank)) {
    const w = (Number(s.el.dataset.size) * 7.6 + (s.el.dataset.near === 'yes' ? 150 : 40)) * s.k * 0.5, h = 25 * s.k;
    const free = !taken.some(([x, y, tw, th]) => Math.abs(x - s.x) < tw + w && Math.abs(y - s.y) < (th + h) / 2);
    s.el.dataset.small = free ? 'no' : 'yes';
    taken.push([s.x, s.y, free ? w : 11 * s.k, h]);
  }
}
let nextTidy = 0;
const quips = { now: new Map<string, string>(), tell: null as null | (() => void) };

/** Moves the tags with the people. Runs right after them, so tags never lag behind. */
export function LabelMover() {
  useFrame(({ camera, size }) => {
    const { mode, focus } = useGame.getState();
    camera.updateMatrixWorld();
    let changed = false;
    const seen: Seen[] | null = game.time > nextTidy ? [] : null;
    if (seen) nextTidy = game.time + 0.25;
    const people = useOffice.getState().employees;
    for (const [id, el] of game.labels) {
      const a = game.actors.get(id) ?? game.guests.get(id);
      if (!a) {
        el.style.visibility = 'hidden';
        continue;
      }
      const q = a.quip && a.quip.until > game.time ? `${a.quip.real ? REAL : ''}${a.quip.text}` : '';
      if ((quips.now.get(id) ?? '') !== q) {
        quips.now.set(id, q);
        changed = true;
      }
      // Room for the subagents on the screens, which would be right behind the tag.
      v.set(a.pos.x, a.headY + (a.atDesk && people[id]?.helpers?.length ? 0.68 : 0.36), a.pos.z);
      const d = v.distanceTo(camera.position);
      v.project(camera);
      const far = mode === 'overview' ? 400 : 17;
      const show = v.z < 1 && Math.abs(v.x) < 1.1 && Math.abs(v.y) < 1.15 && d < far && mode !== 'focus' && !focus;
      el.style.visibility = show ? 'visible' : 'hidden';
      if (!show) continue;
      const k = mode === 'overview' ? 0.86 : Math.max(0.62, Math.min(1, 5.2 / d));
      const x = ((v.x + 1) / 2) * size.width, y = ((1 - v.y) / 2) * size.height;
      el.style.transform = `translate(${x}px, ${y}px) translate(-50%, -100%) scale(${k.toFixed(3)})`;
      // Whoever has a full label keeps it when two are equally urgent, so nothing flickers.
      seen?.push({ el, x, y, k, rank: (d < 5.5 ? -5 : 0) + (RANK[el.dataset.tone ?? ''] ?? 3) + (el.dataset.small === 'yes' ? 0.5 : 0) + d * 0.001 });
      el.style.opacity = String(Math.min(1, Math.max(0, (far - d) / 3)));
      // Small signs go under the names, so they never cover one.
      el.style.zIndex = String(4000 - Math.round(d * 10) - (el.dataset.small === 'yes' ? 3000 : 0));
      el.dataset.near = d < 5.5 ? 'yes' : 'no';
    }
    if (seen) makeRoom(seen);
    if (changed) quips.tell?.();
    // A positive number here would switch off the normal drawing of the scene.
  }, -1);
  return null;
}

export function Labels() {
  const ids = useOffice(useShallow((s) => Object.keys(s.employees)));
  const helpers = useOffice(useShallow((s) => Object.values(s.employees).flatMap((e) => (e.helpers ?? []).map((h) => `${e.id}:${h.id}`))));
  const show = usePrefs((s) => s.names);
  const [, bump] = useState(0);
  useEffect(() => {
    quips.tell = () => bump((n) => n + 1);
    return () => void (quips.tell = null);
  }, []);
  if (!show) return null;
  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden>
      {helpers.map((key) => <GuestTag key={key} id={key} />)}
      {ids.map((id) => <Tag key={id} id={id} quip={quips.now.get(id) ?? ''} />)}
    </div>
  );
}

/** A subagent: what the job is, and what happens right now. */
const GuestTag = memo(function GuestTag({ id }: { id: string }) {
  const owner = id.slice(0, id.indexOf(':')), h = useOffice((s) => s.employees[owner]?.helpers?.find((x) => `${owner}:${x.id}` === id));
  if (!h) return null;
  return (
    <div className="tag" data-tone="busy" data-size={Math.min(26, h.name.length)} ref={(el) => {
      if (el) game.labels.set(id, el);
      else game.labels.delete(id);
    }}>
      <p className="tag-name tag-guest" style={{ background: NOTE_COLORS[h.n % NOTE_COLORS.length] }}><b>{oneLine(h.name, 28)}</b>{h.doing && <span>{oneLine(h.doing, 40)}</span>}</p>
    </div>
  );
});

const Tag = memo(function Tag({ id, quip }: { id: string; quip: string }) {
  const e = useOffice((s) => s.employees[id]);
  const talk = useLive((s) => s.streams[id]?.text?.text ?? '');
  const said = useOffice((s) => {
    // The last thing they really said, for a few seconds after they said it.
    const last = s.eventsOf[id]?.findLast((x) => x.type === 'message.reply' || x.type === 'meeting.spoke');
    return last && Date.now() - Date.parse(last.at) < 9000 && (last.type === 'message.reply' || last.type === 'meeting.spoke') ? last.text : '';
  });
  if (!e) return null;
  const tone = STATUS_TONE[e.status];
  const real = quip.startsWith(REAL), words = quip.replace(REAL, '') || talk || said;
  return (
    <div
      className="tag"
      data-tone={tone}
      data-size={e.name.length + 2}
      ref={(el) => {
        if (el) game.labels.set(id, el);
        else game.labels.delete(id);
      }}
    >
      {words && <p className="tag-says" data-game={real ? 'talk' : quip ? 'yes' : 'no'}>{oneLine(quip ? words : words.slice(-220), 150)}</p>}
      <p className="tag-name">
        <StatusIcon status={e.status} lead={e.role === 'lead'} />
        <b>{e.name}</b>
        {e.role !== 'lead' && <ToolIcon id={e.provider} size={15} />}
        <span>{tone === 'busy' && e.statusDetail ? oneLine(e.statusDetail, 46) : statusLabel(e)}{e.helpers?.length ? `, ${e.helpers.length === 1 ? 'one subagent' : `${e.helpers.length} subagents`}` : ''}</span>
      </p>
    </div>
  );
});
