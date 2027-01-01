import { useEffect, useRef, useState } from 'react';
import { isBusy, type Employee } from '@agentverse/shared';
import { api } from '../../net/api.ts';
import { earn } from '../../state/badges.ts';
import { list, useOffice } from '../../state/office.ts';
import { visit } from '../../state/stage.ts';
import { attempt, closeWindow, openEmployee, openPhone, toast, useUi } from '../../state/ui.ts';
import { AiPick, aiName, wayOf } from '../ais.tsx';
import { EffortPick, ModelPick } from '../forms.tsx';
import { Icon } from '../icons.tsx';
import { Button, Switch } from '../kit.tsx';
import { Note, useEmployee } from '../parts.tsx';
import { LeadPortrait, Portrait } from '../portrait.tsx';
import { DialogForm } from './Modal.tsx';

/** Another AI or another model, also in the middle of a conversation. */
export function SwitchAi({ id, to }: { id: string; to: string | undefined }) {
  const e = useEmployee(id);
  return e ? <Form e={e} to={to} /> : null;
}

function Form({ e, to }: { e: Employee; to: string | undefined }) {
  const providers = useOffice((s) => s.providers), people = useOffice((s) => s.employees);
  const talked = useOffice((s) => (s.eventsOf[e.id] ?? []).some((x) => (x.type === 'message.sent' || x.type === 'message.reply') && (!x.sessionId || x.sessionId === e.sessionId)));
  const [v, set] = useState(() => ({ provider: to && providers[to]?.state === 'ready' ? to : e.provider, model: to && to !== e.provider ? null : e.model, effort: to && to !== e.provider ? null : e.effort, bring: true }));
  const other = v.provider !== e.provider, p = providers[v.provider], name = aiName(v.provider, p?.label), busy = isBusy(e.status) || e.status === 'waiting_approval' || e.status === 'waiting_input';
  const same = !other && v.model === e.model && v.effort === e.effort;
  // The one you came for may be further down.
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => void box.current?.querySelector('input:checked')?.closest('label')?.scrollIntoView({ block: 'nearest' }), []);
  const next = list(people).find((x) => x.role === 'lead' && x.provider === v.provider)?.name ?? name;
  const what = e.role === 'staff' ? `${e.name} keeps the desk, the name and the files, and runs on ${name} from your next message on.`
    : e.role === 'lead' ? `${next} at the front desk goes on with this. ${e.name} stays there too, with everything you wrote so far.`
      : `A new session starts in the same folder, and somebody new sits down for it. This one stays as it is.`;
  return (
    <DialogForm wide title={e.role === 'staff' ? `Who thinks for ${e.name}?` : 'Switch the AI'} action={other ? `Switch to ${name}` : 'Use this'} busyText={other ? 'Handing over…' : undefined} disabled={same || (other && busy) || p?.state !== 'ready'} onSubmit={async () => {
      const now = await api.switchAi(e.id, v);
      earn('switch');
      toast({ tone: 'done', title: !other ? 'Changed. It counts from your next message on.' : now.id === e.id ? `${e.name} runs on ${name} now` : `${now.name} goes on from here`, ...(other && v.bring && talked ? { body: 'What was said so far is known there.' } : {}) }, 4500);
      if (now.id === e.id) return;
      const ui = useUi.getState();
      for (const w of ui.windows) if (w.kind === 'employee' && w.ref === e.id) closeWindow(w.id);
      if (ui.phone.open) openPhone('chat', now.id);
      else if (ui.view === 'office') visit(now.id);
      else openEmployee(now.id);
    }}>
      <div ref={box} className="grid gap-4">
        <AiPick label="Which AI" value={v.provider} now={e.provider} need={(x) => e.role !== 'session' || x.capabilities.tools} onChange={(x) => set((s) => ({ ...s, provider: x, model: x === e.provider ? e.model : null, effort: x === e.provider ? e.effort : null }))} />
        <div className="grid items-start gap-4 sm:grid-cols-2">
          <ModelPick provider={v.provider} value={v.model} onChange={(model) => set((s) => ({ ...s, model }))} />
          <EffortPick provider={v.provider} model={v.model} value={v.effort} onChange={(effort) => set((s) => ({ ...s, effort }))} />
        </div>
        {other && (
          <div className="grid gap-3 rounded-lg bg-well p-3">
            <div className="flex items-center gap-3">
              <span className="flex shrink-0 items-center gap-1"><Portrait look={e.appearance} tool={e.provider} size={42} /><Icon name="walk" size={18} className="-rotate-90 text-ink2" />{e.role === 'staff' ? <Portrait look={e.appearance} tool={v.provider} size={42} /> : <LeadPortrait id={v.provider} size={42} />}</span>
              <p className="text-[14.5px]">{what}</p>
            </div>
            {talked && <Switch label="Bring the conversation along" hint={`${name} (${wayOf(v.provider)}) reads what you said so far, together with your next message.`} checked={v.bring} onChange={(bring) => set((s) => ({ ...s, bring }))} />}
          </div>
        )}
        {other && busy && <Note icon="clock" tone="needs-you"><span className="flex flex-wrap items-center gap-2">{e.name} is at work. Wait for the end, or stop it first.<Button small icon="stop" onClick={() => attempt(() => api.interrupt(e.id))}>Stop this work</Button></span></Note>}
      </div>
    </DialogForm>
  );
}
