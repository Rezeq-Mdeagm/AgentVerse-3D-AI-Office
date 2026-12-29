import { useFrame } from '@react-three/fiber';
import { memo, useEffect, useState } from 'react';
import * as THREE from 'three';
import { STATUS_LABEL, STATUS_TONE, oneLine } from '@agentverse/shared';
import { useShallow } from 'zustand/react/shallow';
import { useLive, useOffice } from '../../state/office.ts';
import { usePrefs } from '../../state/prefs.ts';
import { StatusIcon } from '../../ui/kit.tsx';
import { game, useGame } from '../engine/state.ts';

const v = new THREE.Vector3();
const quips = { now: new Map<string, string>(), tell: null as null | (() => void) };

/** Moves the tags with the people. Runs right after them, so tags never lag behind. */
export function LabelMover() {
  useFrame(({ camera, size }) => {
    const { mode, focus } = useGame.getState();
    camera.updateMatrixWorld();
    let changed = false;
    for (const [id, el] of game.labels) {
      const a = game.actors.get(id);
      if (!a) {
        el.style.visibility = 'hidden';
        continue;
      }
      const q = a.quip && a.quip.until > game.time ? a.quip.text : '';
      if ((quips.now.get(id) ?? '') !== q) {
        quips.now.set(id, q);
        changed = true;
      }
      v.set(a.pos.x, a.headY + 0.36, a.pos.z);
      const d = v.distanceTo(camera.position);
      v.project(camera);
      const far = mode === 'overview' ? 200 : 17;
      const show = v.z < 1 && Math.abs(v.x) < 1.1 && Math.abs(v.y) < 1.15 && d < far && mode !== 'focus' && !focus;
      el.style.visibility = show ? 'visible' : 'hidden';
      if (!show) continue;
      const k = mode === 'overview' ? 0.86 : Math.max(0.62, Math.min(1, 5.2 / d));
      el.style.transform = `translate(${((v.x + 1) / 2) * size.width}px, ${((1 - v.y) / 2) * size.height}px) translate(-50%, -100%) scale(${k.toFixed(3)})`;
      el.style.opacity = String(Math.min(1, Math.max(0, (far - d) / 3)));
      el.style.zIndex = String(1000 - Math.round(d * 10));
      el.dataset.near = d < 5.5 ? 'yes' : 'no';
    }
    if (changed) quips.tell?.();
    // A positive number here would switch off the normal drawing of the scene.
  }, -1);
  return null;
}

export function Labels() {
  const ids = useOffice(useShallow((s) => Object.keys(s.employees)));
  const show = usePrefs((s) => s.names);
  const [, bump] = useState(0);
  useEffect(() => {
    quips.tell = () => bump((n) => n + 1);
    return () => void (quips.tell = null);
  }, []);
  if (!show) return null;
  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden>
      {ids.map((id) => <Tag key={id} id={id} quip={quips.now.get(id) ?? ''} />)}
    </div>
  );
}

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
  const words = quip || talk || said;
  return (
    <div
      className="tag"
      data-tone={tone}
      ref={(el) => {
        if (el) game.labels.set(id, el);
        else game.labels.delete(id);
      }}
    >
      {words && <p className="tag-says" data-game={quip ? 'yes' : 'no'}>{oneLine(quip || words.slice(-220), 130)}</p>}
      <p className="tag-name">
        <StatusIcon status={e.status} />
        <b>{e.name}</b>
        {e.provider === 'demo' && <i>demo</i>}
        <span>{STATUS_LABEL[e.status]}</span>
      </p>
    </div>
  );
});
