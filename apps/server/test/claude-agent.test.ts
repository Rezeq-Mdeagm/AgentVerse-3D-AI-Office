import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { query } from '@anthropic-ai/claude-agent-sdk';
import { afterEach, describe, expect, it } from 'vitest';
import type { Employee, EmployeeCreate } from '@agentverse/shared';
import { fakeAnthropic, type Fake, type Say } from './fakes.ts';
import { restart, sweep, testOffice, type TestOffice } from './harness.ts';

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
  await o.seed({ companyName: 'T' });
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

  it('drops an open request when you write something else, and does what you wrote', async () => {
    const alex = await open((_b, n) => (n === 0 ? { tools: [{ name: 'Bash', input: { command: 'touch a.txt', description: 'One' } }, { name: 'Bash', input: { command: 'touch b.txt', description: 'Two' } }] } : { text: 'Then we leave it.' }), { autonomy: 'ask' });
    const turn = say(alex.id, 'Make files');
    const asked = await o.until('the request', async () => (await o.store.approvals.where(`WHERE status = 'pending'`))[0]);
    // A question, which would be answered on the side if nothing was open.
    const r = await o.sessions.message(alex.id, { text: 'Why do we need these files?', mode: 'question', interrupt: false, voice: false }, { kind: 'ceo', name: 'You' }, null);
    expect(r.delivery).toBe('now');
    expect((await turn).text).toBe('Then we leave it.');
    // Nothing was done, nothing is open, and nothing else was asked about before the message was read.
    expect(await o.store.approvals.where(`WHERE status = 'pending'`)).toEqual([]);
    expect(await o.store.approvals.where('')).toHaveLength(1);
    expect(await o.store.approvals.get(asked.id)).toMatchObject({ status: 'expired' });
    expect(lastRequest()).toContain('Why do we need these files?');
    expect(o.of('tool.ended', alex.id).some((e) => e.type === 'tool.ended' && e.ok)).toBe(false);
    await o.until('the reminder is gone', async () => (await o.store.notifications.where('')).filter((n) => n.kind === 'approval').every((n) => n.readAt));
    expect((await o.now(alex.id)).status).toBe('completed');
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

  /** Stands in for somebody who uses Claude Code in a terminal. */
  const terminal = async (cwd: string, prompt: string, resume?: string) => {
    let id = '';
    for await (const m of query({ prompt, options: { cwd, env: { ...o.config.env, CLAUDE_CODE_ENTRYPOINT: 'cli' }, ...(resume ? { resume } : {}) } })) if (m.type === 'result') id = m.session_id;
    return id;
  };

  it('finds the sessions of a terminal, reads their history and goes on with them', async () => {
    await open((b) => ({ text: JSON.stringify(b).includes('maple') ? 'I remember maple.' : 'The word is maple.', ...(JSON.stringify(b).includes('Which word') ? {} : { thinking: 'A tree.' }) }));
    const cwd = path.join(o.dir, '..', `${path.basename(o.dir)}-shop`);
    mkdirSync(cwd);
    try {
      const id = await terminal(cwd, 'Pick a word');
      await o.library.scan(true);
      const found = o.library.find('claude-agent', id);
      expect(found).toMatchObject({ cwd: realpathSync(cwd), title: expect.stringContaining('Pick a word') });
      const mia = await o.library.giveDesk('claude-agent', id);
      expect(mia).toMatchObject({ role: 'session', status: 'offline', title: found.title });
      expect(await o.sessions.loadPast(mia.id)).toBe(3);
      const past = await o.db.query<{ type: string; past: boolean; body: { text: string } }>('SELECT type, past, body FROM events WHERE employee_id = $1 ORDER BY seq', [mia.id]);
      expect(past.map((e) => [e.type, e.past, e.body.text])).toEqual([['message.sent', true, 'Pick a word'], ['reasoning.summary', true, 'A tree.'], ['message.reply', true, 'The word is maple.']]);

      // It continues in the terminal, and then here. Nothing is lost and nothing comes twice.
      await terminal(cwd, 'Which word was it?', id);
      expect((await say(mia.id, 'And now?')).text).toBe('I remember maple.');
      expect((await o.store.sessions.get(mia.sessionId!))!.providerSessionId).toBe(id);
      const texts = await o.db.query<{ t: string }>(`SELECT body->>'text' AS t FROM events WHERE employee_id = $1 AND type = 'message.sent' ORDER BY seq`, [mia.id]);
      expect(texts.map((x) => x.t)).toEqual(['Pick a word', 'Which word was it?', 'And now?']);

      await o.sessions.rename(mia.id, 'The maple session');
      await o.library.scan(true);
      expect(o.library.find('claude-agent', id).title).toBe('The maple session');
      expect((await o.now(mia.id)).title).toBe('The maple session');
    } finally {
      sweep(cwd);
    }
  });

  it('watches a session that another program has open, and connects it when that is over', async () => {
    const alex = await open((b) => ({ text: JSON.stringify(b).includes('maple') ? 'I remember maple.' : 'The word is maple.' }));
    const cwd = await o.sessions.workspaceFor(alex), id = await terminal(cwd, 'Pick a word');
    await o.library.scan(true);
    const watched = await o.sessions.attach(alex.id, o.library.find('claude-agent', id), 'observe');
    expect(watched.origin).toBe('observed');
    await expect(say(alex.id, 'Do something')).rejects.toThrow(/open in another program/);
    await terminal(cwd, 'Which word was it?', id);
    await o.until('mirrored reply', () => o.of('message.reply', alex.id).some((e) => e.type === 'message.reply' && e.text === 'I remember maple.'));
    expect(o.of('message.sent', alex.id).map((e) => e.type === 'message.sent' && e.text)).toContain('Which word was it?');
    await o.until('the turn is over', () => o.of('turn.ended', alex.id).length);

    const taken = await o.sessions.attach(alex.id, o.library.find('claude-agent', id), 'attach');
    expect(taken).toMatchObject({ origin: 'attached', providerSessionId: id });
    expect((await say(alex.id, 'And now?')).text).toBe('I remember maple.');
    const daniel = await o.hire({ name: 'Daniel', provider: 'claude-agent' });
    await expect(o.sessions.attach(daniel.id, o.library.find('claude-agent', id), 'attach')).rejects.toThrow(/Alex already holds/);
  });

  it('notices when Claude Code runs in a terminal with a session', async () => {
    const alex = await open(() => ({ text: 'Hello.' }));
    const cwd = await o.sessions.workspaceFor(alex), id = await terminal(cwd, 'Hi');
    await o.library.scan(true);
    const [ann] = [await o.library.giveDesk('claude-agent', id)];
    // The note that a running Claude Code leaves about itself. This test stands in for that program.
    const notes = path.join(o.config.env.CLAUDE_CONFIG_DIR!, 'sessions');
    mkdirSync(notes, { recursive: true });
    const note = path.join(notes, `${process.pid}.json`);
    writeFileSync(note, JSON.stringify({ pid: process.pid, sessionId: id, cwd, status: 'busy' }));
    writeFileSync(path.join(notes, '999999.json'), JSON.stringify({ pid: 999_999, sessionId: 'long-gone', status: 'busy' }));
    await o.library.scan(true);
    expect(o.sessions.isObserved(ann!.id)).toBe(true);
    await o.until('seen working', async () => (await o.now(ann!.id)).status === 'thinking');
    await expect(o.sessions.message(ann!.id, { text: 'Hey', mode: 'instruction', interrupt: false, voice: false }, me, null)).rejects.toMatchObject({ code: 'elsewhere' });
    rmSync(note);
    await o.library.scan(true);
    expect(o.sessions.isLive(ann!.id)).toBe(false);
    expect((await say(ann!.id, 'Hey')).text).toBe('Hello.');
  });

  it('shows pictures to the model, says where other files are, and thinks as hard as told', async () => {
    const alex = await open(() => ({ text: 'Seen.' }), { effort: 'low' });
    const png = await o.attachments.save('shot.png', Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'));
    const csv = await o.attachments.save('numbers.csv', Buffer.from('a,b\n1,2\n'));
    await (await o.sessions.deliver(alex.id, { text: 'Look', mode: 'instruction', from: me, attachments: [png.id, csv.id] })).result;
    const body = fake.calls.filter((c) => c.body?.tools?.length).at(-1)!.body;
    const parts = body.messages.flatMap((m: { content: { type: string }[] | string }) => m.content) as { type: string }[];
    expect(parts.some((p) => p.type === 'image')).toBe(true);
    expect(JSON.stringify(parts)).toContain('numbers.csv (text/csv, 8 bytes)');
    const effort = () => fake.calls.filter((c) => c.body?.tools?.length).at(-1)!.body.output_config?.effort;
    expect(effort()).toBe('low');
    await o.people.edit(alex.id, { effort: 'high' } as never);
    await say(alex.id, 'Again');
    expect(effort()).toBe('high');
    const t = await o.tasks.create({ title: 'Only this once', employeeId: alex.id, effort: 'max' });
    await o.until('done', async () => (await o.store.tasks.get(t.id))?.status === 'done');
    expect(effort()).toBe('max');
    await say(alex.id, 'And back');
    expect(effort()).toBe('high');
    // How full the memory is, as Claude Code itself counts it.
    await o.until('context', async () => (await o.store.sessions.where(''))[0]?.context);
    expect((await o.store.sessions.where(''))[0]!.context).toMatchObject({ used: expect.any(Number), max: expect.any(Number) });
  });

  it.each([false, true])('shows the subagents that work for somebody (background: %s)', async (background) => {
    const step = (b: any) => b.messages.filter((m: any) => m.role === 'assistant').length;
    const alex = await open((b): Say => {
      // The subagent has a conversation of its own.
      if (/Look at every test/.test(JSON.stringify(b.messages[0]))) return step(b) ? { text: 'There are none.', holdMs: 300 } : { tools: [{ name: 'Bash', input: { command: 'echo looking', description: 'Look' } }] };
      return step(b) ? { text: 'That is all.' } : { tools: [{ name: 'Agent', input: { description: 'Find the tests', prompt: 'Look at every test', subagent_type: 'general-purpose', ...(background ? { run_in_background: true } : {}) } }] };
    });
    const seen = () => o.messages.flatMap((m) => (m.t === 'upsert' && m.entity === 'employees' ? (m.items as Employee[]) : [])).filter((e) => e.id === alex.id).map((e) => e.helpers ?? []);
    await say(alex.id, 'Check the project');
    await o.until('gone', () => Promise.resolve(seen().some((h) => h.length) && !seen().at(-1)!.length));
    const at = seen().filter((h) => h.length);
    expect(at[0]).toEqual([{ id: expect.any(String), n: 0, name: 'Find the tests', doing: '' }]);
    expect(at.at(-1)).toEqual([{ id: at[0]![0]!.id, n: 0, name: 'Find the tests', doing: 'Running echo looking' }]);
    expect(o.of('tool.started').find((e) => e.type === 'tool.started' && e.name === 'Bash')).toMatchObject({ subagent: 'Find the tests' });
  });

  it('sums up a long conversation and goes on with the summary', async () => {
    const alex = await open((b) => (/summary/i.test(JSON.stringify(b.messages.at(-1))) ? { text: '<summary>They talked about penguins.</summary>' } : { text: 'Fine.' }));
    await say(alex.id, 'I saw a whale');
    await say(alex.id, 'It was blue');
    await o.sessions.compact(alex.id);
    await o.until('the summary', () => o.of('notice').some((e) => e.type === 'notice' && /summarised to make room/.test(e.text)));
    await o.until('the end of it', async () => (await o.now(alex.id)).status === 'completed');
    expect((await say(alex.id, 'What did we talk about?')).outcome).toBe('success');
    expect(lastRequest()).toContain('penguins');
    expect(lastRequest()).not.toContain('It was blue');
  });

  it('reads agents from files', async () => {
    await open(() => ({ text: 'x' }));
    const dir = path.join(o.config.env.CLAUDE_CONFIG_DIR!, 'agents');
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, 'reviewer.md'), '---\nname: code-reviewer\ndescription: "Reviews code: carefully"\nmodel: opus\n---\n\nYou review code.\n');
    writeFileSync(path.join(dir, 'notes.md'), 'Not an agent.');
    expect(await o.registry.get('claude-agent').agentFiles!(null)).toEqual([{ provider: 'claude-agent', name: 'code-reviewer', title: 'Code Reviewer', description: 'Reviews code: carefully', instructions: 'You review code.', model: 'opus', effort: null, from: 'you' }]);
  });

  it('hands work to a colleague through the orchestrator and gets the result back', async () => {
    const alex = await open((_b, n) => (n === 0 ? { tools: [{ name: 'mcp__office__delegate_task', input: { colleague: 'Daniel', title: 'Count files', instructions: 'Please', wait: true } }] } : { text: 'Daniel is finished.' }));
    const daniel = await o.hire({ name: 'Daniel', title: 'Research Analyst', provider: 'scripted' });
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
    expect(await o.registry.check('claude-agent')).toMatchObject({ state: 'needs_setup', setup: expect.arrayContaining([expect.stringMatching(/\/login|Claude sign-in/)]) });
    const alex = await o.hire({ name: 'Alex', provider: 'claude-agent' });
    const t = await o.tasks.create({ title: 'x', employeeId: alex.id });
    await o.until('failed', async () => (await o.store.tasks.get(t.id))?.status === 'failed', 60_000);
    expect((await o.store.tasks.get(t.id))!.error).toMatch(/login|sign in/i);
  });
});
