import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { restart, testOffice, type TestOffice } from './harness.ts';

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
