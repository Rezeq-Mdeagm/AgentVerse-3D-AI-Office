import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import type { Config } from '../src/config.ts';
import { ACP_PRESETS } from '../src/providers/acp/presets.ts';
import { findProgram, readSignIn } from '../src/providers/acp/program.ts';
import { Options } from '../src/providers/acp/options.ts';
import { restart, sweep, testOffice, type TestOffice } from './harness.ts';

const FAKE = fileURLToPath(new URL('./fake-acp.mjs', import.meta.url));

let o: TestOffice | null = null;
afterEach(async () => {
  await o?.close();
  o = null;
});

const open = async (autonomy: 'ask' | 'full' = 'full') => {
  o = await testOffice({ env: { GEMINI_CLI_PATH: FAKE }, onDisk: true });
  await o.seed({ companyName: 'T' });
  return o.hire({ name: 'Gem', provider: 'gemini-cli', autonomy });
};

const tell = async (id: string, text: string) => (await o!.sessions.deliver(id, { text, mode: 'instruction', from: { kind: 'ceo', name: 'Me' } })).result;

describe('an agent that speaks the Agent Client Protocol', () => {
  it('is found, asks before it changes a file, and shows its work', async () => {
    const gem = await open('ask');
    expect(await o!.registry.check('gemini-cli')).toMatchObject({ state: 'ready', detail: 'fake-agent 1.0.0 answers.' });
    const turn = tell(gem.id, 'Please write the file');
    const asked = await o!.until('the request', async () => (await o!.store.approvals.where(`WHERE status = 'pending'`))[0]);
    expect(asked).toMatchObject({ title: 'Write hello.txt', detail: { path: 'hello.txt' } });
    await o!.sessions.decide(asked.id, { decision: 'approve' });
    expect((await turn).text).toBe('Done.');
    await o!.live.settled();
    const dir = await o!.sessions.workspaceFor(gem);
    expect(readFileSync(path.join(dir, 'hello.txt'), 'utf8')).toBe('hi\n');
    // One change, shown once, although it was reported twice.
    expect(o!.of('file.changed').map((e) => e.type === 'file.changed' && [e.op, e.path, e.added])).toEqual([['create', 'hello.txt', 1]]);
    expect(o!.of('tool.ended').map((e) => e.type === 'tool.ended' && [e.name, e.ok])).toEqual([['edit_file', true]]);
    expect(o!.of('reasoning.summary')[0]).toMatchObject({ text: 'Thinking about it.' });
    expect(await o!.until('the turn is written down', () => o!.of('turn.ended').at(-1))).toMatchObject({ outcome: 'success', usage: { inputTokens: 100, outputTokens: 20 } });
  });

  it('does not change anything that was not allowed', async () => {
    const gem = await open('ask');
    const turn = tell(gem.id, 'Please write the file');
    const asked = await o!.until('the request', async () => (await o!.store.approvals.where(`WHERE status = 'pending'`))[0]);
    await o!.sessions.decide(asked.id, { decision: 'deny' });
    expect((await turn).text).toBe('Then not.');
    expect(o!.of('file.changed')).toHaveLength(0);
  });

  it('can use the office tools, and gets the office note once', async () => {
    const gem = await open();
    await o!.hire({ name: 'Alex', provider: 'scripted' });
    expect((await tell(gem.id, 'Hello')).text).toBe('Turn 1. I know the office.');
    expect((await tell(gem.id, 'Hello again')).text).toBe('Turn 2. No office note.');
    const who = (await tell(gem.id, 'who is here')).text;
    expect(who).toContain('list_colleagues');
    expect(who).toContain('Alex');
    expect(who).not.toContain('update_plan');
  });

  it('keeps file reads inside the project', async () => {
    const gem = await open();
    expect((await tell(gem.id, 'read outside')).text).toContain('outside the project folder');
  });

  it('stops when told, and loads the conversation again after a restart without repeating it', async () => {
    const gem = await open();
    const first = tell(gem.id, 'wait here');
    await o!.until('it works', () => o!.of('turn.started').length);
    await o!.sessions.interrupt(gem.id);
    expect((await first).outcome).toBe('interrupted');
    o = await restart(o!);
    expect((await tell(gem.id, 'Still there?')).text).toBe('Turn 2. No office note.');
    expect(JSON.stringify(o.events)).not.toContain('must not be shown again');
  });
});

/** An office in which Grok Build is the stand-in, because that one can sign somebody in and also take a key. */
const grok = async (env: Record<string, string> = {}) => {
  o = await testOffice({ env: { GROK_CLI_PATH: FAKE, ...env }, onDisk: true });
  await o.seed({ companyName: 'T' });
  return o;
};

describe('what an agent program lets you choose', () => {
  it.each(['options', 'models'])('offers its models and changes them while it runs (%s)', async (kind) => {
    const { registry, people } = await grok({ FAKE_ACP_OPTIONS: kind });
    const info = await registry.check('grok-cli'), efforts = kind === 'options' ? { efforts: ['low', 'medium', 'high'], defaultEffort: 'medium' } : {};
    expect(info).toMatchObject({ state: 'ready', capabilities: { switchModel: true, effort: kind === 'options' } });
    expect(await registry.models('grok-cli')).toEqual([{ id: 'small', label: 'Small', ...(kind === 'options' ? { note: 'Quick' } : {}), ...efforts }, { id: 'large', label: 'Large', ...efforts }]);

    const e = await o!.hire({ name: 'Gem', provider: 'grok-cli', model: 'large', effort: kind === 'options' ? 'high' : null, autonomy: 'ask' });
    // It starts in a way of working in which it asks, and not in the one where it decides itself.
    expect((await tell(e.id, 'how are you set')).text).toBe(`large ${kind === 'options' ? 'high' : 'medium'} default`);
    await people.edit(e.id, { model: 'small', ...(kind === 'options' ? { effort: 'low' } : {}), autonomy: 'plan' });
    expect((await tell(e.id, 'how are you set')).text).toBe(`small ${kind === 'options' ? 'low' : 'medium'} plan`);
    await expect(people.edit(e.id, { model: 'huge' })).rejects.toThrow('does not offer the model huge');
    expect((await o!.now(e.id)).model).toBe('small');
  });

  it('says so when a model is not there any more, and goes on with its own', async () => {
    await grok({ FAKE_ACP_OPTIONS: 'options' });
    const e = await o!.hire({ name: 'Gem', provider: 'grok-cli', model: 'gone' });
    expect((await tell(e.id, 'how are you set')).text).toBe('small medium default');
    expect(JSON.stringify(o!.events)).toContain('does not offer the model gone here, so it uses small');
  });

  it('answers in a form, for the questions the office has itself', async () => {
    const { planner, registry } = await grok();
    await registry.check('grok-cli');
    expect(await planner.suggest('Writes poems about tea', 'grok-cli')).toEqual({ name: 'Nora', title: 'Poet', by: 'Grok Build' });
  });
});

describe('signing in to an agent program', () => {
  const door = () => path.join(mkdtempSync(path.join(os.tmpdir(), 'door-')), 'open');

  it('notices that nobody is signed in, shows the page and the code, and is ready afterwards', async () => {
    const { registry } = await grok({ FAKE_ACP_SIGNED_OUT: door() });
    expect(await registry.check('grok-cli')).toMatchObject({ state: 'needs_setup', detail: 'Grok Build is installed, but nobody is signed in.', action: { kind: 'signIn', label: 'Sign in with Grok' } });
    const e = await o!.hire({ name: 'Gem', provider: 'grok-cli' });
    await expect(o!.sessions.deliver(e.id, { text: 'Hi', mode: 'instruction', from: { kind: 'ceo', name: 'Me' } })).rejects.toThrow('Grok Build is not signed in');
    expect(await registry.prepare('grok-cli', 'signIn')).toEqual({ url: 'https://example.com/device', text: 'Enter this code on the page that opened: ABCD-1234' });
    await o!.until('it is ready', () => registry.isReady('grok-cli'));
    expect((await tell(e.id, 'Hello')).text).toBe('Turn 1. I know the office.');
  });

  it('says why a sign-in did not work', async () => {
    const { registry } = await grok({ FAKE_ACP_SIGNED_OUT: door(), FAKE_ACP_LOGIN_FAILS: '1' });
    await registry.check('grok-cli');
    await registry.prepare('grok-cli', 'signIn');
    await o!.until('the reason', async () => (await registry.info('grok-cli')).detail.includes('the code has run out'));
  });

  it('uses the key that was saved for the API of the same maker', async () => {
    const { registry } = await grok({ FAKE_ACP_SIGNED_OUT: door(), XAI_BASE_URL: 'http://127.0.0.1:9' });
    expect((await registry.check('grok-cli')).state).toBe('needs_setup');
    // Saving the key looks at both of them again.
    await registry.configure('grok', { apiKey: 'xai-key' });
    await o!.until('the program is ready too', () => registry.isReady('grok-cli'));
  });
});

describe('finding an agent program', () => {
  const preset = (id: string) => ACP_PRESETS.find((p) => p.id === id)!;
  const config = (dir: string, env: Record<string, string> = {}): Config => ({ dataDir: path.join(dir, 'data'), env: {}, shellEnv: { HOME: dir, PATH: '', ...env } }) as unknown as Config;
  const file = (text: string, ...at: string[]) => {
    const p = path.join(...at);
    mkdirSync(path.dirname(p), { recursive: true });
    writeFileSync(p, text);
    return p;
  };

  it('looks on the PATH, where installers put it, and in its own folder', async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'find-'));
    try {
      const gemini = preset('gemini-cli');
      expect(await findProgram(gemini, config(dir), 'linux')).toBeNull();
      // What the office installed itself is started with its own Node.js.
      file('{"bin":{"gemini":"bundle/gemini.js"}}', dir, 'data/tools/gemini-cli/node_modules/@google/gemini-cli/package.json');
      const js = file('', dir, 'data/tools/gemini-cli/node_modules/@google/gemini-cli/bundle/gemini.js');
      expect(await findProgram(gemini, config(dir), 'linux')).toEqual({ command: process.execPath, args: [js] });
      // A program of your own comes first.
      const own = file('', dir, 'bin/gemini');
      expect(await findProgram(gemini, config(dir, { PATH: path.join(dir, 'bin') }), 'linux')).toEqual({ command: own, args: [] });
      // On Windows, npm leaves a batch file there. The script behind it needs no shell.
      file('', dir, 'npm/gemini.cmd');
      file('{"bin":{"gemini":"bundle/gemini.js"}}', dir, 'npm/node_modules/@google/gemini-cli/package.json');
      const script = file('', dir, 'npm/node_modules/@google/gemini-cli/bundle/gemini.js');
      expect(await findProgram(gemini, config(dir, { PATH: '', Path: path.join(dir, 'npm') }), 'win32')).toEqual({ command: process.execPath, args: [script] });
    } finally {
      sweep(dir);
    }
  });

  it('reads the page and the code out of what a sign-in prints', () => {
    expect(readSignIn('\u001b[2mVisit\u001b[0m https://github.com/login/device. and enter code \u001b[1m0A1B-2C3D\u001b[0m')).toEqual({ url: 'https://github.com/login/device', code: '0A1B-2C3D' });
    expect(readSignIn('Opening the browser')).toEqual({ url: null, code: null });
  });

  it('picks the way of working in which a program asks', () => {
    const modes = (...ids: string[]) => new Options({ modes: { currentModeId: ids[0], availableModes: ids.map((id) => ({ id, name: id })) } });
    expect(modes('auto', 'default', 'plan', 'yolo').modeFor('full')).toBe('default');
    expect(modes('build', 'plan').modeFor('ask')).toBe('build');
    expect(modes('build', 'plan').modeFor('plan')).toBe('plan');
    expect(modes('https://x.dev/modes#agent', 'https://x.dev/modes#plan', 'https://x.dev/modes#autopilot').modeFor('edits')).toBe('https://x.dev/modes#agent');
    expect(new Options(null).modeFor('ask')).toBeNull();
  });
});
