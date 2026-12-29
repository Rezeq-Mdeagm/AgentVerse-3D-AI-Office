import { useEffect, useMemo, useState } from 'react';
import { CLOTH_COLORS, statusLabel, type DeskStyle, type Employee, type EmployeePatch } from '@agentverse/shared';
import { forSpeech } from '@agentverse/shared';
import { preview } from '../../audio/voice.ts';
import { ApiFailure, api } from '../../net/api.ts';
import { list, useCanManage, useOffice } from '../../state/office.ts';
import { ask, attempt, problem, toast, useUi } from '../../state/ui.ts';
import { AutonomyPick, EffortPick, LookEditor, ModelPick, ProviderPick, Swatches, VoicePick } from '../forms.tsx';
import { Ago, Button, Field, cx } from '../kit.tsx';
import { Fact, Note, Pick, Section, useNamed } from '../parts.tsx';
import { ToolIcon } from '../portrait.tsx';
import { putAway, takeOver } from './EmployeeFile.tsx';

type Draft = Pick2<Employee, 'name' | 'title' | 'departmentId' | 'projectId' | 'roomId' | 'desk' | 'personality' | 'humor' | 'responsibilities' | 'appearance' | 'deskStyle' | 'voice' | 'provider' | 'model' | 'effort' | 'autonomy'>;
type Pick2<T, K extends keyof T> = { [P in K]: T[P] };
const FIELDS = ['name', 'title', 'departmentId', 'projectId', 'roomId', 'desk', 'personality', 'humor', 'responsibilities', 'appearance', 'deskStyle', 'voice', 'provider', 'model', 'effort', 'autonomy'] as const;
const draftOf = (e: Employee): Draft => Object.fromEntries(FIELDS.map((k) => [k, e[k]])) as unknown as Draft;
export const HUMOR: Record<Employee['humor'], string> = { cheerful: 'Cheerful', dry: 'Dry', dramatic: 'Dramatic', shy: 'Shy', grumpy: 'Grumpy' };

export default function Profile({ e, wide }: { e: Employee; wide: boolean }) {
  const may = useCanManage();
  const [d, setD] = useState<Draft>(() => draftOf(e));
  const [base, setBase] = useState<Draft>(() => draftOf(e));
  // Changes made elsewhere arrive here too, unless you are editing the same field.
  useEffect(() => {
    const now = draftOf(e);
    setD((old) => Object.fromEntries(FIELDS.map((k) => [k, JSON.stringify(old[k]) === JSON.stringify(base[k]) ? now[k] : old[k]])) as unknown as Draft);
    setBase(now);
  }, [e]);
  const changed = useMemo(() => FIELDS.filter((k) => JSON.stringify(d[k]) !== JSON.stringify(base[k])), [d, base]);
  const set = <K extends keyof Draft>(k: K) => (v: Draft[K]) => setD((x) => ({ ...x, [k]: v }));
  const departments = useNamed('departments'), projects = useNamed('projects'), rooms = useNamed('rooms');
  const allRooms = useOffice((s) => s.rooms), people = useOffice((s) => s.employees);
  const room = d.roomId ? allRooms[d.roomId] : undefined;
  const free = useMemo(() => (room ? Array.from({ length: room.desks }, (_, i) => i).filter((i) => !list(people).some((p) => p.id !== e.id && p.roomId === room.id && p.desk === i)) : []), [room, people, e.id]);

  const provider = useOffice((s) => s.providers[e.provider]);
  const staff = e.role === 'staff', lead = e.role === 'lead';

  const save = async (confirmProviderChange = false): Promise<void> => {
    const patch = Object.fromEntries(changed.map((k) => [k, d[k]])) as EmployeePatch;
    if ('roomId' in patch && !('desk' in patch)) patch.desk = null;
    try {
      // The title of a session is kept by the tool itself, so it is changed there.
      if (e.role === 'session' && patch.title) {
        await api.renameSession(e.id, patch.title);
        delete patch.title;
        if (!Object.keys(patch).length) return toast({ tone: 'done', title: 'Saved' }, 2500);
      }
      await api.editEmployee(e.id, { ...patch, ...(confirmProviderChange ? { confirmProviderChange } : {}) });
      toast({ tone: 'done', title: 'Saved' }, 2500);
    } catch (x) {
      if (x instanceof ApiFailure && x.code === 'confirm_provider_change') ask({ title: x.message, body: x.hint ?? '', action: 'Change the provider', danger: false, run: () => save(true) });
      else problem(x);
    }
  };

  return (
    <form className={cx('grid gap-7', wide && 'grid-cols-2 items-start gap-x-10')} onSubmit={(x) => {
      x.preventDefault();
      void save();
    }}>
      <fieldset disabled={!may} className="contents">
        <Section title="Job">
          <div className="grid grid-cols-2 gap-3">
            <Field label="Name">{(id) => <input id={id} className="field" required maxLength={60} value={d.name} onChange={(x) => set('name')(x.target.value)} />}</Field>
            <Field label={e.role === 'session' ? 'Title of the session' : 'Job title'}>{(id) => <input id={id} className="field" required maxLength={staff || lead ? 80 : 120} value={d.title} onChange={(x) => set('title')(x.target.value)} />}</Field>
            {staff && <Field label="Department">{(id) => <Pick id={id} value={d.departmentId} onChange={set('departmentId')} items={departments} none="None" />}</Field>}
            {staff && <Field label="Project" hint="Works in its folder, and moves to its room.">{(id) => <Pick id={id} value={d.projectId} onChange={set('projectId')} items={projects} none="None" />}</Field>}
            {!lead && <Field label="Room">{(id) => <Pick id={id} value={d.roomId} onChange={(v) => setD((s) => ({ ...s, roomId: v, desk: v === base.roomId ? base.desk : null }))} items={rooms.filter((r) => (allRooms[r.id]?.desks ?? 0) > 0)} none="No desk" />}</Field>}
            {!lead && <Field label="Desk">{(id) => (
              <select id={id} className="field" value={d.desk ?? ''} disabled={!room} onChange={(x) => set('desk')(x.target.value === '' ? null : +x.target.value)}>
                <option value="">First free desk</option>
                {free.map((i) => <option key={i} value={i}>Desk {i + 1}</option>)}
              </select>
            )}</Field>}
          </div>
          <Field label={staff ? 'Responsibilities' : 'Standing instructions'} hint="The agent reads this. Changes reach it with your next message.">{(id) => <textarea id={id} className="field min-h-24" maxLength={4000} value={d.responsibilities} onChange={(x) => set('responsibilities')(x.target.value)} />}</Field>
          <Field label="Personality" hint="Colours how the agent talks to you, not how carefully it works.">{(id) => <textarea id={id} className="field min-h-16" maxLength={600} value={d.personality} onChange={(x) => set('personality')(x.target.value)} />}</Field>
          <Field label="Humour in the office" hint="Only for the game: how they react to coffee, high fives and paper balls.">{(id) => <select id={id} className="field" value={d.humor} onChange={(x) => set('humor')(x.target.value as Employee['humor'])}>{Object.entries(HUMOR).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>}</Field>
        </Section>

        <Section title="Agent">
          {staff ? <ProviderPick value={d.provider} onChange={(p) => setD((s) => ({ ...s, provider: p, model: p === base.provider ? base.model : null, effort: p === base.provider ? base.effort : null }))} /> : <p className="flex items-center gap-2"><ToolIcon id={e.provider} size={24} />{lead ? `Stands for ${provider?.label ?? e.provider}` : `A session of ${provider?.label ?? e.provider}`}</p>}
          <ModelPick provider={d.provider} value={d.model} onChange={(model) => setD((s) => ({ ...s, model }))} />
          <EffortPick provider={d.provider} model={d.model} value={d.effort} onChange={set('effort')} />
          <div className="grid gap-1.5"><span className="font-head text-[15px] font-medium">What needs your permission</span><AutonomyPick value={d.autonomy} onChange={set('autonomy')} /></div>
        </Section>

        <SessionPart e={e} />

        <Section title="Voice"><VoicePick value={d.voice} onChange={set('voice')} onTry={() => preview({ ...e, voice: d.voice }, forSpeech(`Hello, I am ${d.name}, your ${d.title}.`))} /></Section>
        <Section title="Looks"><LookEditor value={d.appearance} onChange={set('appearance')} /></Section>
        {!lead && <Section title="Desk">
          <div className="grid grid-cols-2 gap-3">
            <Field label="Table top">{(id) => <select id={id} className="field" value={d.deskStyle.top} onChange={(x) => set('deskStyle')({ ...d.deskStyle, top: x.target.value as DeskStyle['top'] })}>{(['oak', 'walnut', 'white', 'black'] as const).map((t) => <option key={t} value={t}>{{ oak: 'Oak', walnut: 'Walnut', white: 'White', black: 'Black' }[t]}</option>)}</select>}</Field>
            <Field label="On the desk">{(id) => <select id={id} className="field" value={d.deskStyle.extra} onChange={(x) => set('deskStyle')({ ...d.deskStyle, extra: x.target.value as DeskStyle['extra'] })}>{(['plant', 'lamp', 'books', 'figurine', 'none'] as const).map((t) => <option key={t} value={t}>{{ plant: 'A plant', lamp: 'A lamp', books: 'Books', figurine: 'A figurine', none: 'Nothing' }[t]}</option>)}</select>}</Field>
          </div>
          <Swatches label="Mat and chair" colors={CLOTH_COLORS} value={d.deskStyle.mat} onChange={(mat) => set('deskStyle')({ ...d.deskStyle, mat })} />
        </Section>}
      </fieldset>

      {may && (
        <Section title="Leaving" className={wide ? 'col-span-2' : ''}>
          {lead && provider?.state === 'ready' ? <p className="text-[14.5px] text-ink2">{e.name} is here as long as {provider.label} is connected.</p> : (
            <>
              <p className="text-[14.5px] text-ink2">{staff || lead ? `${e.name} can leave the office at any time. The session and all files stay where they are.` : 'You can take this session out of the office. It stays on your computer and in the list of sessions, and can get a desk again.'}</p>
              {staff || lead ? <Button small look="danger" icon="leave" className="justify-self-start" onClick={() => useUi.setState({ dialog: { kind: 'letgo', employeeId: e.id } })}>Let {e.name} go</Button> : <Button small icon="leave" className="justify-self-start" onClick={() => putAway(e)}>Put away</Button>}
            </>
          )}
        </Section>
      )}

      {changed.length > 0 && may && (
        <div className={cx('sticky -bottom-4 -mx-4 -mb-4 flex items-center gap-2 border-t border-rule bg-well px-4 py-3', wide && 'col-span-2')}>
          <Button look="primary" onClick={() => save()} disabled={!d.name.trim() || !d.title.trim()}>Save changes</Button>
          <Button look="quiet" onClick={() => setD(base)}>Undo</Button>
        </div>
      )}
    </form>
  );
}

const RESUME: Record<string, string> = { 'claude-agent': 'claude --resume', codex: 'codex resume' };

/** The session behind the person. Ending it is a separate, clearly named step. */
function SessionPart({ e }: { e: Employee }) {
  const s = useOffice((x) => (e.sessionId ? x.sessions[e.sessionId] : undefined));
  const p = useOffice((x) => x.providers[e.provider]);
  const may = useCanManage(), staff = e.role === 'staff';
  const live = !!s && ['ready', 'running', 'paused', 'starting'].includes(s.state);
  return (
    <Section title="Session">
      {s ? (
        <dl className="grid gap-1.5">
          <Fact label="State">{live ? (s.origin === 'observed' ? 'Watching only' : statusLabel(e)) : e.role === 'staff' ? 'Not connected' : 'Resting, goes on with your next message'}</Fact>
          <Fact label="Session ID"><span className="select-all break-all font-mono text-[13px]">{s.providerSessionId ?? s.id}</span></Fact>
          <Fact label="Folder"><span className="select-all break-all font-mono text-[13px]">{s.cwd}</span></Fact>
          <Fact label="Where from">{{ launched: 'Started by AgentVerse', attached: 'Existed before and was connected', observed: 'Runs somewhere else, only watched here' }[s.origin]}</Fact>
          <Fact label="Last active"><Ago at={s.lastActiveAt} /></Fact>
          {s.error && <Fact label="Last problem"><span className="text-stamp">{s.error}</span></Fact>}
        </dl>
      ) : <p className="text-ink2">There is no session yet. One starts with your first message, or right now.</p>}
      {may && (
        <div className="grid gap-2">
          <div className="flex flex-wrap gap-2">
            {live ? (
              <>
                {s.origin === 'observed' && <Button small look="primary" icon="hand" onClick={() => takeOver(e, s.providerSessionId!)}>Continue here</Button>}
                <Button small icon="unlink" onClick={() => attempt(() => api.session(e.id, 'disconnect'), 'Disconnected. The session is kept.')}>Disconnect</Button>
                {s.origin !== 'observed' && p?.capabilities.resumeSessions && <Button small icon="redo" title="Closes the connection and opens the same session again. Helps when an agent hangs." onClick={() => attempt(async () => {
                  await api.session(e.id, 'disconnect');
                  await api.session(e.id, 'reconnect');
                }, `${e.name} was restarted, with the same session`)}>Restart</Button>}
              </>
            ) : <Button small look="primary" icon="link" onClick={() => attempt(() => api.session(e.id, 'reconnect'), `${e.name} is connected`)}>{s ? 'Reconnect' : 'Start a session'}</Button>}
            {staff && p?.capabilities.attachExisting && <Button small icon="terminal" onClick={() => useUi.setState({ dialog: { kind: 'connect', employeeId: e.id } })}>Connect an existing session</Button>}
            {s && e.role !== 'session' && <Button small icon="plus" onClick={() => ask({ title: `Start a fresh session for ${e.name}?`, body: 'The new session knows nothing about the old conversation. The old one is kept, but this employee continues with the new one.', action: 'Start fresh', danger: false, run: () => attempt(() => api.startSession(e.id, { mode: 'launch' }), 'A fresh session is open').then(() => undefined) })}>New session</Button>}
            {s && staff && <Button small look="danger" onClick={() => ask({ title: `End the session of ${e.name}?`, body: `This stops all work and closes the session for good in AgentVerse. ${e.name} stays and starts over with the next message. Files are not touched. To stop only the current work, use "Stop this work" instead.`, action: 'End session', danger: true, run: () => attempt(() => api.session(e.id, 'end'), 'The session has ended').then(() => undefined) })}>End session</Button>}
          </div>
          {RESUME[e.provider] && s?.providerSessionId && <Note icon="terminal">In a terminal, the same session continues with <code className="select-all break-all font-mono text-[13px]">{RESUME[e.provider]} {s.providerSessionId}</code> in its folder. Disconnect it here first.</Note>}
        </div>
      )}
    </Section>
  );
}
