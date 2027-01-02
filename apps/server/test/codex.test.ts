import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterEach, describe, expect, it } from 'vitest';
import type { Employee, EmployeeCreate } from '@agentverse/shared';
import { changeToDiff, plainCommand } from '../src/providers/codex/translate.ts';
import { fakeOpenAi, type Fake, type Say } from './fakes.ts';
import { restart, sweep, testOffice, type TestOffice } from './harness.ts';

/* These tests start the real Codex program. It is not part of this project, so CODEX_PATH has to say where it is.
 * Only the model behind it is fake, on this computer, so no account is used. */

const CODEX = process.env.CODEX_PATH;
const me = { kind: 'ceo' as const, name: 'Me' };

describe('what Codex says about its work', () => {
  it('is shown without the shell around it', () => {
    expect(plainCommand({ command: `/bin/bash -lc 'echo hi > a.txt && cat a.txt'` })).toBe('echo hi > a.txt && cat a.txt');
    expect(plainCommand({ command: `/bin/zsh -lc 'echo '\\''quoted'\\'''` })).toBe(`echo 'quoted'`);
    expect(plainCommand({ command: `"C:\\Program Files\\PowerShell\\7\\pwsh.exe" -Command 'dir'`, commandActions: [{ command: 'dir' }] })).toBe('dir');
    expect(plainCommand({ command: 'git status' })).toBe('git status');
  });
  it('counts new, changed and deleted lines', () => {
    expect(changeToDiff({ kind: { type: 'add' }, diff: 'one\ntwo\n' })).toMatchObject({ op: 'create', added: 2, removed: 0 });
    expect(changeToDiff({ kind: { type: 'delete' }, diff: 'one\n' })).toMatchObject({ op: 'delete', added: 0, removed: 1 });
    expect(changeToDiff({ kind: { type: 'update' }, diff: '@@ -1 +1,2 @@\n-one\n+two\n+three\n' })).toEqual({ op: 'edit', diff: '@@ -1 +1,2 @@\n-one\n+two\n+three', added: 2, removed: 1 });
  });
});

describe.skipIf(!CODEX)('Codex sessions', () => {
  let o: TestOffice, fake: Fake, home: string;
  afterEach(async () => {
    await o?.close();
    await fake?.close();
    sweep(home);
  });

  /** Codex runs what the model wants through small programs. */
  const run = (cmd: string) => ({ name: 'exec', input: {}, code: `const r = await tools.exec_command({ cmd: ${JSON.stringify(cmd)}, yield_time_ms: 20000 }); text(r.output); text(r.exit_code);` });
  const patch = (text: string) => ({ name: 'exec', input: {}, code: `text(await tools.apply_patch(${JSON.stringify(text)}));` });
  const office = (name: string, args: object) => ({ name: 'exec', input: {}, code: `text(await tools.${name}(${JSON.stringify(args)}));` });

  async function open(script: (body: any, step: number) => Say, extra: Partial<EmployeeCreate> = {}) {
    let step = 0;
    fake = await fakeOpenAi((b) => script(b, step++));
    // Codex does not like its own folder below the temporary one, so it gets a place in the home folder.
    home = mkdtempSync(path.join(os.homedir(), '.agentverse-codex-'));
    writeFileSync(path.join(home, 'config.toml'), `model = "gpt-6.2-sol"\nmodel_provider = "fake"\n[model_providers.fake]\nname = "Fake"\nbase_url = "${fake.url}/v1"\nenv_key = "FAKE_KEY"\nwire_api = "responses"\n`);
    o = await testOffice({ env: { CODEX_HOME: home, FAKE_KEY: 'test-key', RUST_LOG: 'error' }, onDisk: true, config: { codexPath: CODEX! } });
    await o.seed({ companyName: 'T' });
    return o.hire({ name: 'Alex', provider: 'codex', autonomy: 'full', ...extra });
  }
  const say = async (id: string, text: string) => {
    const r = await (await o.sessions.deliver(id, { text, mode: 'instruction', from: me })).result;
    await o.live.settled();
    return r;
  };
  const lastRequest = () => JSON.stringify(fake.calls.filter((c) => c.body?.input).at(-1)!.body);
  const pending = () => o.until('a request', async () => (await o.store.approvals.where(`WHERE status = 'pending'`))[0]);

  it('is ready with its models and their effort levels', async () => {
    await open(() => ({ text: 'x' }));
    expect(await o.registry.check('codex')).toMatchObject({ state: 'ready', detail: expect.stringContaining('Codex is ready') });
    const models = await o.registry.models('codex');
    expect(models.length).toBeGreaterThan(0);
    expect(models[0]!.efforts).toEqual(expect.arrayContaining(['low', 'medium', 'high']));
  });

  it('writes files, runs commands and finishes a task', async () => {
    const alex = await open((_b, n): Say => [
      { thinking: 'I look around first.', text: 'I write it.', tools: [patch('*** Begin Patch\n*** Add File: hello.mjs\n+console.log(1 + 1);\n*** End Patch')] },
      { tools: [run('node hello.mjs')] },
      { tools: [patch('*** Begin Patch\n*** Update File: hello.mjs\n@@\n-console.log(1 + 1);\n+console.log(2 + 3);\n*** End Patch')] },
    ][n] ?? { text: 'It counts.' });
    const t = await o.tasks.create({ title: 'Count', employeeId: alex.id, effort: 'high' });
    await o.until('over', async () => (await o.store.tasks.get(t.id))?.finishedAt, 60_000);
    expect(await o.store.tasks.get(t.id)).toMatchObject({ status: 'done', result: 'It counts.' });
    const dir = await o.sessions.workspaceFor(alex);
    expect(readFileSync(path.join(dir, 'hello.mjs'), 'utf8').trim()).toBe('console.log(2 + 3);');
    expect(o.of('file.changed').map((e) => e.type === 'file.changed' && [e.op, e.path, e.added, e.removed])).toEqual([['create', 'hello.mjs', 1, 0], ['edit', 'hello.mjs', 1, 1]]);
    const ran = o.of('tool.started').find((e) => e.type === 'tool.started' && e.name === 'run_command');
    expect(ran).toMatchObject({ summary: 'Running node hello.mjs', category: 'command' });
    expect(o.of('tool.ended').find((e) => e.type === 'tool.ended' && e.name === 'run_command')).toMatchObject({ ok: true, exitCode: 0, output: expect.stringMatching(/^2\r?\n$/) });
    expect(o.of('reasoning.summary')[0]).toMatchObject({ text: 'I look around first.' });
    expect(JSON.parse(lastRequest()).reasoning).toMatchObject({ effort: 'high' });
    const s = (await o.store.sessions.where(''))[0]!;
    expect(s.providerSessionId).toMatch(/^[0-9a-f-]{36}$/);
    expect(s.usage).toMatchObject({ inputTokens: 400, outputTokens: 80, cacheReadTokens: 160, cacheWriteTokens: 40 });
    expect(s.context).toMatchObject({ used: 170, max: expect.any(Number) });
  });

  it('asks before changes and commands, and tells Codex about a refusal', async () => {
    const alex = await open((_b, n) => (n === 0 ? { tools: [patch('*** Begin Patch\n*** Add File: a.txt\n+one\n*** End Patch')] } : n === 1 ? { tools: [run('touch made-by-command')] } : { text: 'Understood.' }), { autonomy: 'ask' });
    const dir = await o.sessions.workspaceFor(alex), turn = say(alex.id, 'Make files');
    const first = await pending();
    expect(first).toMatchObject({ kind: 'tool', title: 'Create a.txt', detail: { path: 'a.txt', diff: expect.stringContaining('+one') } });
    expect(existsSync(path.join(dir, 'a.txt'))).toBe(false);
    await o.sessions.decide(first.id, { decision: 'approve' });
    const second = await o.until('the second request', async () => ((await pending()).id !== first.id ? pending() : null));
    expect(second).toMatchObject({ title: 'Run touch made-by-command', detail: { command: 'touch made-by-command' } });
    await o.sessions.decide(second.id, { decision: 'deny', note: 'No commands please' });
    expect((await turn).outcome).toBe('success');
    expect(readFileSync(path.join(dir, 'a.txt'), 'utf8')).toBe('one\n');
    expect(existsSync(path.join(dir, 'made-by-command'))).toBe(false);
    expect(lastRequest()).toContain('No commands please');
  });

  it('drops an open request when you write something else, and does what you wrote', async () => {
    const alex = await open((_b, n) => (n === 0 ? { tools: [run('touch a.txt')] } : { text: 'Then we leave it.' }), { autonomy: 'ask' });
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

  it('may edit freely and still asks before commands', async () => {
    const alex = await open((_b, n) => (n === 0 ? { tools: [patch('*** Begin Patch\n*** Add File: a.txt\n+one\n*** End Patch')] } : n === 1 ? { tools: [run('touch b.txt')] } : { text: 'Done.' }), { autonomy: 'edits' });
    const turn = say(alex.id, 'Go');
    const a = await pending();
    expect(a.title).toBe('Run touch b.txt');
    expect(o.of('file.changed')).toHaveLength(1);
    await o.sessions.decide(a.id, { decision: 'approve' });
    expect((await turn).text).toBe('Done.');
    expect(existsSync(path.join(await o.sessions.workspaceFor(alex), 'b.txt'))).toBe(true);
  });

  it('uses the office tools', async () => {
    const alex = await open((_b, n) => (n === 0 ? { tools: [office('list_colleagues', {})] } : n === 1 ? { tools: [office('ask_ceo', { question: 'Tea or coffee?', options: ['Tea', 'Coffee'] })] } : { text: 'Good.' }));
    await o.hire({ name: 'Daniel', title: 'Tester' });
    const turn = say(alex.id, 'Who is here?');
    const q = await pending();
    expect(q).toMatchObject({ kind: 'question', title: 'Tea or coffee?' });
    expect(lastRequest()).toContain('Daniel: Tester');
    await o.sessions.decide(q.id, { decision: 'answer', note: 'Tea' });
    expect((await turn).text).toBe('Good.');
    expect(lastRequest()).toContain('The CEO answers: Tea');
    expect(o.of('tool.started', alex.id).map((e) => e.type === 'tool.started' && [e.name, e.category])).toEqual([['list_colleagues', 'team'], ['ask_ceo', 'team']]);
  });

  it('shows the helpers that Codex calls, and brings their questions to you', async () => {
    const alex = await open((b): Say => {
      const calls = b.input.filter((i: any) => /_call$/.test(i.type)).length, team = (name: string, input: Record<string, unknown>) => ({ name, input, namespace: 'collaboration' });
      if (JSON.stringify(b.client_metadata).includes('/root/find_tests')) return calls ? { text: 'There are none.', holdMs: 300 } : { tools: [run('echo looking')] };
      return [{ tools: [team('spawn_agent', { task_name: 'find_tests', message: 'Look at every test', fork_turns: 'none' })] }, { tools: [team('wait_agent', { timeout_ms: 20_000 })] }][calls] ?? { text: 'That is all.' };
    }, { autonomy: 'ask' });
    const seen = () => o.messages.flatMap((m) => (m.t === 'upsert' && m.entity === 'employees' ? (m.items as Employee[]) : [])).filter((e) => e.id === alex.id).map((e) => e.helpers ?? []);
    const turn = say(alex.id, 'Check the project');
    const a = await pending();
    expect(a.title).toBe('Run echo looking');
    await o.sessions.decide(a.id, { decision: 'approve' });
    expect((await turn).text).toBe('That is all.');
    await o.until('gone', () => Promise.resolve(!seen().at(-1)!.length));
    const at = seen().filter((h) => h.length);
    expect(at[0]).toEqual([{ id: expect.any(String), n: 0, name: 'Find tests', doing: '' }]);
    expect(at.at(-1)).toEqual([{ id: at[0]![0]!.id, n: 0, name: 'Find tests', doing: 'Running echo looking' }]);
    const did = o.of('tool.started').map((e) => e.type === 'tool.started' && [e.summary, e.subagent]);
    expect(did).toHaveLength(3);
    expect(did).toEqual(expect.arrayContaining([['Starting a subagent: Find tests', undefined], ['Waiting for the subagents', undefined], ['Running echo looking', 'Find tests']]));
  });

  it('interrupts a running command and stays usable', async () => {
    const alex = await open((_b, n) => (n === 0 ? { tools: [run(process.platform === 'win32' ? 'Start-Sleep 60' : 'sleep 60')] } : { text: 'Here again.' }));
    const turn = say(alex.id, 'Wait');
    await o.until('command', () => o.of('tool.started', alex.id).length);
    await o.sessions.interrupt(alex.id);
    expect((await turn).outcome).toBe('interrupted');
    expect((await say(alex.id, 'Still there?')).text).toBe('Here again.');
  });

  it('hears a message while it works, and answers a question on the side', async () => {
    const wait = process.platform === 'win32' ? 'Start-Sleep 5' : 'sleep 5';
    const alex = await open((b) => {
      const all = JSON.stringify(b.input);
      if (all.includes('in passing')) return { text: 'I am waiting.' };
      return b.input.some((i: { type: string }) => i.type === 'custom_tool_call_output') ? { text: all.includes('Also say hi') ? 'Hi, and done.' : 'Done.' } : { tools: [run(wait)] };
    });
    const turn = say(alex.id, 'Wait a little');
    await o.until('command', () => o.of('tool.started', alex.id).length);
    const r = await o.sessions.message(alex.id, { text: 'What are you doing?', mode: 'question', interrupt: false, voice: false }, me, null);
    expect(r).toEqual({ delivery: 'aside', reply: 'I am waiting.' });
    expect(o.sessions.isBusy(alex.id)).toBe(true);
    // An instruction is heard at once, in the middle of the work.
    expect(await o.sessions.message(alex.id, { text: 'Also say hi', mode: 'instruction', interrupt: false, voice: false }, me, null)).toEqual({ delivery: 'queued' });
    expect((await turn).text).toBe('Hi, and done.');
    expect(lastRequest()).toContain('Also say hi');
    expect(lastRequest()).not.toContain('What are you doing?');
  });

  it('sums up a long conversation and goes on with the summary', async () => {
    const alex = await open((b) => (/summary|compact/i.test(JSON.stringify(b.input.at(-1))) ? { text: 'They talked about penguins.' } : { text: 'Fine.' }));
    await say(alex.id, 'I saw a whale');
    await o.sessions.compact(alex.id);
    await o.until('the summary', () => o.of('notice').some((e) => e.type === 'notice' && /summarised to make room/.test(e.text)));
    await o.until('the end of it', async () => (await o.now(alex.id)).status === 'completed');
    expect((await say(alex.id, 'What did we talk about?')).outcome).toBe('success');
    expect(lastRequest()).toContain('penguins');
  });

  it('continues the same session after a restart, with its office tools', async () => {
    const alex = await open((b, n) => (n === 0 ? { text: 'The word is maple.' } : n === 1 ? { tools: [office('list_colleagues', {})] } : { text: JSON.stringify(b).includes('maple') ? 'I remember maple.' : 'I forgot.' }));
    await say(alex.id, 'Pick a word');
    const before = (await o.store.sessions.where(''))[0]!.providerSessionId;
    o = await restart(o);
    expect((await say(alex.id, 'Which word?')).text).toBe('I remember maple.');
    expect(o.of('tool.ended', alex.id)[0]).toMatchObject({ name: 'list_colleagues', ok: true });
    const all = await o.store.sessions.where('');
    expect(all).toHaveLength(1);
    expect(all[0]!.providerSessionId).toBe(before);
    // What it used before the restart is not counted twice.
    expect(all[0]!.usage.outputTokens).toBe(60);
  });

  it('finds sessions from a terminal, and goes on with them', async () => {
    await open((b) => ({ text: JSON.stringify(b).includes('maple') ? 'I remember maple.' : 'The word is maple.' }));
    const shop = path.join(home, 'shop');
    mkdirSync(shop);
    const js = /\.[cm]?js$/.test(CODEX!);
    const child = promisify(execFile)(js ? process.execPath : CODEX!, [...(js ? [CODEX!] : []), 'exec', '--skip-git-repo-check', 'Pick a word'], { cwd: shop, env: o.config.env, timeout: 60_000 });
    child.child.stdin!.end();
    expect((await child).stdout).toContain('maple');
    await o.library.scan(true);
    const list = await o.library.of('codex');
    expect(list[0]).toMatchObject({ title: 'Pick a word', employeeId: null });
    expect(realpathSync(list[0]!.cwd!)).toBe(realpathSync(shop));
    const mia = await o.library.giveDesk('codex', list[0]!.id);
    expect(await o.sessions.loadPast(mia.id)).toBe(2);
    expect((await say(mia.id, 'Which word?')).text).toBe('I remember maple.');
    await o.sessions.rename(mia.id, 'The maple session');
    await o.library.scan(true);
    expect(o.library.find('codex', list[0]!.id).title).toBe('The maple session');
  });

  it('answers in a fixed form, for suggestions and commands', async () => {
    await open((b) => ({ text: !b.text?.format ? 'x' : JSON.stringify(b.text.format.schema).includes('"actions"') ? '{"actions":[{"kind":"show","target":"dashboard","ref":null,"employee":null}],"problems":[]}' : '{"name":"Lina","title":"Code Reviewer"}' }));
    await o.registry.check('codex');
    expect(await o.planner.suggest('Looks at pull requests', 'codex')).toEqual({ name: 'Lina', title: 'Code Reviewer', by: o.registry.get('codex').lead.name });
    expect(await o.planner.interpret('I would like to see how everything is going over there')).toMatchObject({ source: 'ai', actions: [{ kind: 'show' }], problems: [] });
    await o.library.scan(true);
    expect(await o.library.of('codex')).toEqual([]);
  });

  it('starts again with the next message after the program ended', async () => {
    const alex = await open(() => ({ text: 'Hello.' }));
    await say(alex.id, 'Hi');
    await o.registry.get('codex').close!();
    expect((await say(alex.id, 'Hi again').catch((e: Error) => e.message)) as unknown).toMatch(/Codex stopped/);
    await o.sessions.disconnect(alex.id);
    expect((await say(alex.id, 'Hi again')).text).toBe('Hello.');
  });
});

describe('without Codex on the computer', () => {
  it('offers to install it', async () => {
    const o = await testOffice({ env: { PATH: '' } });
    expect(await o.registry.check('codex')).toMatchObject({ state: 'needs_setup', action: { kind: 'install' }, detail: 'Codex is not installed on this computer.' });
    await expect(o.registry.prepare('codex', 'signIn')).rejects.toThrow(/nothing to prepare/);
    await o.close();
  });
});
