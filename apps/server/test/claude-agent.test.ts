import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { query } from '@anthropic-ai/claude-agent-sdk';
import { afterEach, describe, expect, it } from 'vitest';
import type { EmployeeCreate } from '@agentverse/shared';
import { fakeAnthropic, type Fake, type Say } from './fakes.ts';
import { restart, testOffice, type TestOffice } from './harness.ts';

/* These tests start the real Claude Code program that ships with the Agent SDK.
 * Only the model behind it is fake, on this computer, so no account is used. */

let o: TestOffice;
let fake: Fake;
const configDir = process.env.CLAUDE_CONFIG_DIR;
afterEach(async () => {
  await o?.close();
  await fake?.close();
  if (configDir === undefined) delete process.env.CLAUDE_CONFIG_DIR;
  else process.env.CLAUDE_CONFIG_DIR = configDir;
});

const me = { kind: 'ceo' as const, name: 'Me' };

async function open(script: (body: any, step: number) => Say, extra: Partial<EmployeeCreate> = {}) {
  let step = 0;
  // Claude Code also makes small side requests, for example for titles. They have no tools.
  fake = await fakeAnthropic((b) => (b.tools?.length ? script(b, step++) : { text: 'side answer' }));
  o = await testOffice({ env: { ANTHROPIC_BASE_URL: fake.url, ANTHROPIC_API_KEY: 'test-key' }, onDisk: true });
  await o.seed({ companyName: 'T', withDemoTeam: false });
  // Listing sessions happens in this process, so it has to look in the test's folder too.
  process.env.CLAUDE_CONFIG_DIR = o.config.env.CLAUDE_CONFIG_DIR;
  return o.hire({ name: 'Alex', provider: 'claude-agent', autonomy: 'full', ...extra });
}
const say = async (id: string, text: string) => {
  const r = await (await o.sessions.deliver(id, { text, mode: 'instruction', from: me })).result;
  await o.live.settled();
  return r;
};
const lastRequest = () => JSON.stringify(fake.calls.filter((c) => c.body?.tools?.length).at(-1)!.body);

describe('Claude Code sessions', () => {
  it('writes files, runs commands, keeps a plan and finishes a task', async () => {
    const alex = await open((_b, n): Say => [
      { thinking: 'First the plan.', tools: [{ name: 'TodoWrite', input: { todos: [{ content: 'Write', status: 'in_progress', activeForm: 'Writing' }, { content: 'Run', status: 'pending', activeForm: 'Running' }] } }] },
      { text: 'Writing it.', tools: [{ name: 'Write', input: { file_path: path.join(dir, 'hello.mjs'), content: "console.log('hi');\n" } }] },
      { tools: [{ name: 'Bash', input: { command: 'node hello.mjs', description: 'Run it' } }] },
      { tools: [{ name: 'Edit', input: { file_path: path.join(dir, 'hello.mjs'), old_string: "'hi'", new_string: "'hello'" } }] },
    ][n] ?? { text: 'It says hello.' });
    const dir = await o.sessions.workspaceFor(alex);
    const t = await o.tasks.create({ title: 'Greet', employeeId: alex.id });
    await o.until('over', async () => (await o.store.tasks.get(t.id))?.finishedAt);
    const task = (await o.store.tasks.get(t.id))!;
    expect(task).toMatchObject({ status: 'done', result: 'It says hello.' });
    expect(readFileSync(path.join(dir, 'hello.mjs'), 'utf8')).toBe("console.log('hello');\n");
    const bash = o.of('tool.ended').find((e) => e.type === 'tool.ended' && e.name === 'Bash');
    expect(bash).toMatchObject({ ok: true, exitCode: 0, output: 'hi' });
    const files = o.of('file.changed');
    expect(files.map((e) => e.type === 'file.changed' && [e.op, e.path])).toEqual([['create', 'hello.mjs'], ['edit', 'hello.mjs']]);
    expect(files[1]!.type === 'file.changed' && files[1]!.diff).toContain("+console.log('hello');");
    const code = o.messages.flatMap((m) => (m.t === 'delta' ? m.items : [])).filter((d) => d.kind === 'code');
    expect(code.map((d) => 'text' in d && d.text).join('')).toContain("console.log('hi');");
    expect(o.of('reasoning.summary')[0]).toMatchObject({ text: 'First the plan.' });
    const session = (await o.store.sessions.where(''))[0]!;
    expect(session.providerSessionId).toMatch(/^[0-9a-f-]{36}$/);
    expect(task.costUsd).toBeGreaterThan(0);
    if (task.steps.length) expect(task.steps[0]).toMatchObject({ title: 'Write', status: 'active' });
  });

  it('asks before changes, shows the diff, and tells Claude about a refusal', async () => {
    const alex = await open((_b, n) => (n === 0 ? { tools: [{ name: 'Write', input: { file_path: path.join(dir, 'a.txt'), content: 'one\n' } }] } : n === 1 ? { tools: [{ name: 'Bash', input: { command: 'touch made-by-bash', description: 'Make a file' } }] } : { text: 'Understood.' }), { autonomy: 'ask' });
    const dir = await o.sessions.workspaceFor(alex);
    const turn = say(alex.id, 'Make files');
    const pending = async () => (await o.store.approvals.where(`WHERE status = 'pending'`))[0];
    const first = await o.until('first request', pending);
    expect(first).toMatchObject({ title: 'Create a.txt', kind: 'tool', toolName: 'Write', detail: { path: 'a.txt' } });
    expect(first.detail.diff).toContain('+one');
    expect(existsSync(path.join(dir, 'a.txt'))).toBe(false);
    await o.sessions.decide(first.id, { decision: 'approve' });
    const second = await o.until('second request', async () => ((await pending())?.id !== first.id ? pending() : null));
    expect(second).toMatchObject({ title: 'Run touch made-by-bash', detail: { command: 'touch made-by-bash' } });
    await o.sessions.decide(second.id, { decision: 'deny', note: 'No shell please' });
    expect((await turn).outcome).toBe('success');
    expect(readFileSync(path.join(dir, 'a.txt'), 'utf8')).toBe('one\n');
    expect(existsSync(path.join(dir, 'made-by-bash'))).toBe(false);
    expect(lastRequest()).toContain('No shell please');
  });

  it('brings Claude’s questions to the CEO and the answer back', async () => {
    const alex = await open((_b, n) => (n === 0 ? { tools: [{ name: 'AskUserQuestion', input: { questions: [{ question: 'Which colour?', header: 'Colour', multiSelect: false, options: [{ label: 'Blue', description: 'Calm' }, { label: 'Red', description: 'Loud' }] }] } }] } : { text: 'Blue it is.' }));
    const turn = say(alex.id, 'Pick a colour');
    const q = await o.until('question', async () => (await o.store.approvals.where(`WHERE status = 'pending'`))[0]);
    expect(q).toMatchObject({ kind: 'question', title: 'Which colour?' });
    await o.until('status', async () => (await o.now(alex.id)).status === 'waiting_input');
    await o.sessions.decide(q.id, { decision: 'answer', answers: { 'Which colour?': 'Blue' } });
    expect((await turn).text).toBe('Blue it is.');
    expect(lastRequest()).toContain('Blue');
  });

  it('interrupts a running command and stays usable', async () => {
    const alex = await open((_b, n) => (n === 0 ? { tools: [{ name: 'Bash', input: { command: 'sleep 60', description: 'Wait' } }] } : { text: 'Here again.' }));
    const turn = say(alex.id, 'Wait');
    await o.until('command', () => o.of('tool.started', alex.id).length);
    await o.sessions.interrupt(alex.id);
    expect((await turn).outcome).toBe('interrupted');
    expect(o.sessions.isLive(alex.id)).toBe(true);
    expect((await say(alex.id, 'Still there?')).text).toBe('Here again.');
  });

  it('pauses before the next tool and resumes', async () => {
    const alex = await open((_b, n) => (n < 3 ? { tools: [{ name: 'Bash', input: { command: `echo step${n} && sleep 0.4`, description: 'Step' } }] } : { text: 'Finished.' }));
    const turn = say(alex.id, 'Go');
    await o.until('first step', () => o.of('tool.started', alex.id).length);
    await o.sessions.pause(alex.id);
    await o.until('paused', () => o.events.some((e) => e.type === 'control' && e.action === 'pause.effective'));
    const done = o.of('tool.ended', alex.id).length;
    await new Promise((r) => setTimeout(r, 1200));
    expect(o.of('tool.ended', alex.id)).toHaveLength(done);
    expect(done).toBeLessThan(3);
    await o.sessions.resume(alex.id);
    expect((await turn).text).toBe('Finished.');
    expect(o.of('tool.ended', alex.id)).toHaveLength(3);
  });

  it('answers a question from the session while it goes on working', async () => {
    const alex = await open((b, n) => (JSON.stringify(b.messages.at(-1)).includes('in passing') ? { text: 'I wrote the parser.' } : n === 0 ? { text: 'Working on the parser.', tools: [{ name: 'Bash', input: { command: 'sleep 4', description: 'Wait' } }] } : { text: 'Done.' }));
    const turn = say(alex.id, 'Write a parser');
    await o.until('command', () => o.of('tool.started', alex.id).length);
    const r = await o.sessions.message(alex.id, { text: 'How far are you?', mode: 'question', interrupt: false, voice: true }, me, null).catch((e) => e);
    // Claude Code sends no tools with this question, so the fake answers it as a side request.
    expect(r).toMatchObject({ delivery: 'aside', reply: expect.stringMatching(/parser|side answer/) });
    expect(o.sessions.isBusy(alex.id)).toBe(true);
    const asked = fake.calls.map((c) => JSON.stringify(c.body)).filter((b) => b?.includes('in passing'));
    expect(asked[0]).toContain('Write a parser');
    expect((await turn).text).toBe('Done.');
    expect(lastRequest()).not.toContain('How far are you?');
  });

  it('continues the same Claude session after the server restarts', async () => {
    const alex = await open((b, n) => ({ text: n === 0 ? 'The word is maple.' : JSON.stringify(b).includes('maple') ? 'I remember maple.' : 'I forgot.' }));
    await say(alex.id, 'Pick a word');
    const before = (await o.store.sessions.where(''))[0]!.providerSessionId;
    o = await restart(o);
    expect((await say(alex.id, 'Which word?')).text).toBe('I remember maple.');
    const all = await o.store.sessions.where('');
    expect(all).toHaveLength(1);
    expect(all[0]!.providerSessionId).toBe(before);
  });

  it('lists, watches and takes over a session that another program started', async () => {
    const alex = await open((b) => ({ text: JSON.stringify(b).includes('maple') ? 'I remember maple.' : 'The word is maple.' }));
    const cwd = await o.sessions.workspaceFor(alex);
    // Stands in for somebody using Claude Code in a terminal.
    const terminal = async (prompt: string, resume?: string) => {
      let id = '';
      for await (const m of query({ prompt, options: { cwd, env: o.config.env, ...(resume ? { resume } : {}) } })) if (m.type === 'result') id = m.session_id;
      return id;
    };
    const id = await terminal('Pick a word');
    const list = await o.registry.existingSessions('claude-agent');
    expect(list.find((s) => s.id === id)).toMatchObject({ cwd, employeeId: null });

    const watched = await o.sessions.attach(alex.id, id, 'observe');
    expect(watched.origin).toBe('observed');
    expect(o.of('message.reply', alex.id).map((e) => e.type === 'message.reply' && e.text)).toContain('The word is maple.');
    await expect(say(alex.id, 'Do something')).rejects.toThrow(/only watching/);
    await terminal('Which word was it?', id);
    await o.until('mirrored reply', () => o.of('message.reply', alex.id).some((e) => e.type === 'message.reply' && e.text === 'I remember maple.'));

    const taken = await o.sessions.attach(alex.id, id, 'attach');
    expect(taken).toMatchObject({ origin: 'attached', providerSessionId: id });
    expect((await say(alex.id, 'And now?')).text).toBe('I remember maple.');
    const daniel = await o.hire({ name: 'Daniel', provider: 'claude-agent' });
    await expect(o.sessions.attach(daniel.id, id, 'attach')).rejects.toThrow(/Alex already holds/);
  });

  it('hands work to a colleague through the orchestrator and gets the result back', async () => {
    const alex = await open((_b, n) => (n === 0 ? { tools: [{ name: 'mcp__office__delegate_task', input: { colleague: 'Daniel', title: 'Count files', instructions: 'Please', wait: true } }] } : { text: 'Daniel is finished.' }));
    const daniel = await o.hire({ name: 'Daniel', title: 'Research Analyst', provider: 'demo' });
    const turn = say(alex.id, 'Let Daniel count');
    const a = await o.until('handoff request', async () => (await o.store.approvals.where(`WHERE status = 'pending' AND kind = 'handoff'`))[0]);
    expect(a.title).toBe('Hand "Count files" to Daniel');
    expect(await o.store.tasks.where('')).toHaveLength(0);
    await o.sessions.decide(a.id, { decision: 'approve' });
    expect((await turn).text).toBe('Daniel is finished.');
    const [t] = await o.store.tasks.where('');
    expect(t).toMatchObject({ employeeId: daniel.id, createdByEmployeeId: alex.id, status: 'done' });
    expect(o.of('handoff', alex.id)).toHaveLength(1);
    expect(lastRequest()).toContain('Daniel finished');
  });

  it('says clearly when Claude Code cannot sign in', async () => {
    fake = await fakeAnthropic(() => ({ text: 'x' }));
    o = await testOffice({ env: { ANTHROPIC_BASE_URL: fake.url } });
    expect(await o.registry.check('claude-agent')).toMatchObject({ state: 'needs_setup', setup: expect.arrayContaining([expect.stringContaining('/login')]) });
    const alex = await o.hire({ name: 'Alex', provider: 'claude-agent' });
    const t = await o.tasks.create({ title: 'x', employeeId: alex.id });
    await o.until('failed', async () => (await o.store.tasks.get(t.id))?.status === 'failed', 60_000);
    expect((await o.store.tasks.get(t.id))!.error).toMatch(/login|sign in/i);
  });
});
