import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { testOffice, type TestOffice } from './harness.ts';

describe('work in the office, with scripted employees', () => {
  let o: TestOffice;
  beforeEach(async () => {
    o = await testOffice();
    await o.seed({ companyName: 'Test Co' });
  });
  afterEach(() => o.close());

  it('runs a task from assignment to result, with real files and real test output', async () => {
    const p = await o.people.addProject({ name: 'Shop', description: '', workspacePath: '' });
    const alex = await o.hire({ name: 'Alex', projectId: p.id });
    const t = await o.tasks.create({ title: 'Build it', employeeId: alex.id, projectId: p.id });
    await o.until('task done', async () => (await o.store.tasks.get(t.id))?.status === 'done');

    expect(readFileSync(path.join(p.workspacePath, 'src/rate-limiter.mjs'), 'utf8')).toContain('recent.length < this.limit');
    const runs = o.of('tool.ended', alex.id).filter((e) => e.type === 'tool.ended' && e.category === 'test');
    expect(runs.map((e) => e.type === 'tool.ended' && [e.ok, e.exitCode])).toEqual([[false, 1], [true, 0]]);
    const task = (await o.store.tasks.get(t.id))!;
    expect(task.steps.every((s) => s.status === 'done')).toBe(true);
    expect(task.result).toMatch(/five tests pass/);
    const art = await o.store.artifacts.where('WHERE submitted');
    expect(art.map((a) => [a.title, a.path, a.kind])).toEqual([['Rate limiter', 'src/rate-limiter.mjs', 'code']]);
    expect(art[0]!.version).toBe(2);
    expect((await o.now(alex.id)).status).toBe('completed');
    expect((await o.now(alex.id)).stats).toMatchObject({ tasksDone: 1, filesChanged: 3, costUsd: 0 });
  });

  it('shows code while it is being written', async () => {
    const alex = await o.hire({ name: 'Alex' });
    await o.tasks.create({ title: 'Build it', employeeId: alex.id });
    await o.until('task done', () => o.of('task.finished').length);
    const code = o.messages.flatMap((m) => (m.t === 'delta' ? m.items : [])).filter((d) => d.kind === 'code');
    expect(code.length).toBeGreaterThan(20);
    expect(code[0]).toMatchObject({ path: 'src/rate-limiter.mjs' });
  });

  it('waits for approval, and respects a refusal', async () => {
    const alex = await o.hire({ name: 'Alex', autonomy: 'ask' });
    const t = await o.tasks.create({ title: 'Build it', employeeId: alex.id });
    const [a] = await o.until('approval', async () => {
      const list = await o.store.approvals.where(`WHERE status = 'pending'`);
      return list.length ? list : null;
    });
    expect(a!.title).toBe('Create src/rate-limiter.mjs');
    expect(a!.detail.diff).toContain('+export class RateLimiter');
    expect((await o.now(alex.id)).status).toBe('waiting_approval');
    const dir = await o.sessions.workspaceFor(alex);
    expect(existsSync(path.join(dir, 'src/rate-limiter.mjs'))).toBe(false);

    await o.sessions.decide(a!.id, { decision: 'deny', note: 'Not now' });
    await o.until('task over', async () => (await o.store.tasks.get(t.id))?.status === 'done');
    expect(existsSync(path.join(dir, 'src/rate-limiter.mjs'))).toBe(false);
    expect((await o.store.approvals.get(a!.id))?.status).toBe('denied');
    await expect(o.sessions.decide(a!.id, { decision: 'approve' })).rejects.toThrow(/already closed/);
  });

  it('starts dependent work only after the first task is approved', async () => {
    const p = await o.people.addProject({ name: 'Shop', description: '', workspacePath: '' });
    const alex = await o.hire({ name: 'Alex', projectId: p.id });
    const daniel = await o.hire({ name: 'Daniel', title: 'QA Engineer', projectId: p.id });
    const build = await o.tasks.create({ title: 'Build', employeeId: alex.id, projectId: p.id, requiresReview: true });
    const test = await o.tasks.create({ title: 'Test', employeeId: daniel.id, projectId: p.id, dependsOn: [build.id] });
    await o.until('ready for review', async () => (await o.store.tasks.get(build.id))?.status === 'review');
    expect((await o.store.tasks.get(test.id))?.status).toBe('queued');
    expect(o.of('turn.started', daniel.id)).toHaveLength(0);
    await o.tasks.approve(build.id);
    await o.until('tests done', async () => (await o.store.tasks.get(test.id))?.status === 'done');
    const brief = o.of('message.sent', daniel.id)[0];
    expect(brief?.type === 'message.sent' && brief.text).toContain('Finished before this by Alex: "Build"');
    expect((await o.store.artifacts.where(`WHERE title = 'Test report'`))).toHaveLength(1);
  });

  it('does not leave anything waiting for a task that is over or gone', async () => {
    const alex = await o.hire({ name: 'Alex' });
    const first = await o.tasks.create({ title: 'Build it', employeeId: alex.id });
    await o.until('task done', async () => (await o.store.tasks.get(first.id))?.status === 'done');
    // Asked only now, after the fact.
    await expect(o.tasks.waitFor(first.id)).resolves.toMatchObject({ status: 'done' });
    // Whoever was stopped in the meantime no longer waits, and one who still does is not forgotten.
    const later = await o.tasks.create({ title: 'Later' });
    await expect(o.tasks.waitFor(later.id, AbortSignal.abort())).rejects.toThrow('Stopped waiting');
    const gone = new AbortController(), stays = o.tasks.waitFor(later.id), leaves = o.tasks.waitFor(later.id, gone.signal);
    gone.abort();
    await expect(leaves).rejects.toThrow('Stopped waiting');
    await o.tasks.cancel(later.id);
    await expect(stays).resolves.toMatchObject({ status: 'cancelled' });

    const loose = await o.tasks.create({ title: 'Never started' });
    const after = await o.tasks.create({ title: 'Comes after', employeeId: alex.id, dependsOn: [loose.id] });
    await o.tasks.remove(loose.id);
    await o.until('blocked', async () => (await o.store.tasks.get(after.id))?.status === 'blocked');
    expect((await o.store.tasks.get(after.id))?.blocker).toContain('was removed');
  });

  it('interrupts, keeps the task open, and continues it with the next instruction', async () => {
    const alex = await o.hire({ name: 'Alex' });
    const t = await o.tasks.create({ title: 'Build it', employeeId: alex.id });
    await o.until('working', () => o.of('tool.started', alex.id).length);
    await o.sessions.interrupt(alex.id);
    await o.until('blocked', async () => (await o.store.tasks.get(t.id))?.status === 'blocked');
    expect(o.sessions.isBusy(alex.id)).toBe(false);
    expect(o.sessions.isLive(alex.id)).toBe(true);
    const open = await o.tasks.openTaskOf(alex.id);
    expect(open?.id).toBe(t.id);
    await o.tasks.reopen(open!);
    await o.sessions.message(alex.id, { text: 'Fix it and run the tests again', mode: 'instruction', interrupt: false, voice: false }, { kind: 'ceo', name: 'Me' }, t.id);
    await o.until('done', async () => (await o.store.tasks.get(t.id))?.status === 'done');
  });

  it('pauses before the next step and goes on after resume', async () => {
    const alex = await o.hire({ name: 'Alex' });
    await o.tasks.create({ title: 'Build it', employeeId: alex.id });
    await o.until('working', () => o.of('tool.started', alex.id).length);
    await o.sessions.pause(alex.id);
    await o.until('pause took effect', () => o.events.some((e) => e.type === 'control' && e.action === 'pause.effective'));
    const n = o.of('tool.started', alex.id).length;
    await new Promise((r) => setTimeout(r, 300));
    expect(o.of('tool.started', alex.id)).toHaveLength(n);
    expect((await o.now(alex.id)).status).toBe('paused');
    await o.sessions.resume(alex.id);
    await o.until('done', () => o.of('task.finished').length);
  });

  it('puts an urgent task first and returns to the old one', async () => {
    const alex = await o.hire({ name: 'Alex' });
    const slow = await o.tasks.create({ title: 'Slow', employeeId: alex.id });
    await o.until('working', () => o.of('tool.started', alex.id).length);
    const urgent = await o.tasks.create({ title: 'Urgent', employeeId: alex.id, priority: 3, interrupt: true });
    await o.until('both done', async () => (await o.store.tasks.get(slow.id))?.status === 'done' && (await o.store.tasks.get(urgent.id))?.status === 'done');
    const order = o.of('task.finished').map((e) => e.type === 'task.finished' && e.title);
    expect(order).toEqual(['Urgent', 'Slow']);
  });

  it('answers a question in passing without stopping the work', async () => {
    const alex = await o.hire({ name: 'Alex' });
    await o.tasks.create({ title: 'Build it', employeeId: alex.id });
    await o.until('second step', () => o.of('plan.updated', alex.id).length > 2);
    const r = await o.sessions.message(alex.id, { text: 'How is it going?', mode: 'question', interrupt: false, voice: false }, { kind: 'ceo', name: 'Me' }, null);
    expect(r.delivery).toBe('aside');
    expect(r.reply).toMatch(/step \d of 5/);
    expect(o.sessions.isBusy(alex.id)).toBe(true);
    await o.until('done', () => o.of('task.finished').length);
  });

  it('holds a meeting in which every participant really speaks', async () => {
    const people = await Promise.all([o.hire({ name: 'Alex' }), o.hire({ name: 'Sarah', title: 'Frontend Developer' })]);
    const m = await o.meetings.start({ topic: 'The launch', participantIds: people.map((p) => p.id), projectId: null, rounds: 1 });
    await o.until('meeting over', async () => (await o.store.meetings.get(m.id))?.status === 'ended');
    const saved = (await o.store.meetings.get(m.id))!;
    expect(saved.turns.map((t) => t.employeeId)).toEqual(people.map((p) => p.id));
    expect(saved.summary).toMatch(/Scripted reply/);
    expect(o.sessions.meetingOf(people[0]!.id)).toBeNull();
  });

  it('asks a council, in which everybody answers on their own', async () => {
    const people = await Promise.all([o.hire({ name: 'Alex' }), o.hire({ name: 'Sarah', title: 'Frontend Developer' })]);
    const m = await o.meetings.start({ topic: 'Tabs or spaces?', participantIds: people.map((p) => p.id), projectId: null, rounds: 1, kind: 'council' });
    await o.until('council over', async () => (await o.store.meetings.get(m.id))?.status === 'ended');
    const saved = (await o.store.meetings.get(m.id))!;
    expect(saved).toMatchObject({ kind: 'council', summary: null, error: null });
    expect(saved.turns.map((t) => t.employeeId).sort()).toEqual(people.map((p) => p.id).sort());
    // Nobody was given what the others said.
    await o.live.settled();
    const asked = o.of('message.sent').flatMap((e) => (e.type === 'message.sent' && e.mode === 'meeting' ? [e.text] : []));
    expect(asked).toHaveLength(2);
    expect(asked.join()).not.toContain('Said so far');
    expect(o.sessions.meetingOf(people[0]!.id)).toBeNull();
  });

  it('keeps score of whose answers you liked best', async () => {
    const people = await Promise.all([o.hire({ name: 'Alex' }), o.hire({ name: 'Sarah' })]);
    const council = async () => {
      const m = await o.meetings.start({ topic: 'Tabs or spaces?', participantIds: people.map((p) => p.id), projectId: null, rounds: 1, kind: 'council', blind: true });
      await expect(o.meetings.choose(m.id, people[0]!.id)).rejects.toThrow('Not everybody has answered yet');
      await o.until('council over', async () => (await o.store.meetings.get(m.id))?.status === 'ended');
      return m;
    };
    const first = await council();
    expect(first).toMatchObject({ blind: true, best: null });
    expect((await o.meetings.choose(first.id, people[1]!.id)).best).toEqual({ employeeId: people[1]!.id, provider: 'scripted', among: ['scripted'] });
    expect(await o.meetings.scores()).toEqual([{ provider: 'scripted', wins: 1, councils: 1 }]);
    // The AI that answered gets the point, whatever that person has been switched to since.
    await o.store.employees.update(people[0]!.id, { provider: 'codex' });
    expect((await o.meetings.choose(first.id, people[0]!.id)).best?.provider).toBe('scripted');
    await o.meetings.choose(first.id, null);
    expect(await o.meetings.scores()).toEqual([]);
    await expect(o.meetings.choose(first.id, (await o.hire({ name: 'Theo' })).id)).rejects.toThrow('did not answer');
  });

  it('keeps the session and files when an employee is removed', async () => {
    const alex = await o.hire({ name: 'Alex' });
    await o.tasks.create({ title: 'Build it', employeeId: alex.id });
    await o.until('working', () => o.of('file.changed', alex.id).length);
    await expect(o.people.letGo(alex.id, false)).rejects.toThrow(/working right now/);
    const r = await o.people.letGo(alex.id, true);
    expect(r.providerSessionId).toMatch(/^scripted-/);
    expect(existsSync(path.join(r.workspace!, 'src/rate-limiter.mjs'))).toBe(true);
    expect(await o.store.sessions.where('')).toHaveLength(1);
    expect((await o.store.sessions.where(''))[0]!.state).toBe('disconnected');
  });

  it('brings back someone who left, with session and history', async () => {
    const alex = await o.hire({ name: 'Alex' });
    const t = await o.tasks.create({ title: 'Build it', employeeId: alex.id });
    await o.until('done', async () => (await o.store.tasks.get(t.id))?.status === 'done');
    const session = (await o.now(alex.id)).sessionId;
    await o.people.letGo(alex.id, false);
    expect(await o.people.former()).toMatchObject([{ id: alex.id, name: 'Alex', tasksDone: 1, hasSession: true }]);

    const other = await o.hire({ name: 'Alex' });
    await expect(o.people.bringBack(alex.id)).rejects.toThrow(/Someone else is called Alex/);
    await o.people.edit(other.id, { name: 'Alexandra' });
    const back = await o.people.bringBack(alex.id);
    expect(back).toMatchObject({ id: alex.id, status: 'offline', sessionId: session, stats: { tasksDone: 1 } });
    expect(await o.people.former()).toEqual([]);
    await o.sessions.reconnect(alex.id);
    expect((await o.now(alex.id)).status).toBe('idle');
  });
});
