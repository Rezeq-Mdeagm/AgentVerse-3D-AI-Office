import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { fakeGemini, fakeOpenAi, type Fake } from './fakes.ts';
import { testOffice, type TestOffice } from './harness.ts';

const me = { kind: 'ceo', name: 'Robin' } as const;
const to = (provider: string, o: { model?: string; bring?: boolean } = {}) => ({ provider, model: o.model ?? null, effort: null, bring: o.bring ?? true });

describe('another AI goes on with a conversation', () => {
  let o: TestOffice, gpt: Fake, gemini: Fake;
  beforeEach(async () => {
    gpt = await fakeOpenAi(() => ({ text: 'GPT says seven.' }));
    gemini = await fakeGemini(() => ({ text: 'Gemini says eight.' }));
    o = await testOffice({ env: { OPENAI_API_KEY: 'test-key', OPENAI_BASE_URL: `${gpt.url}/v1`, GEMINI_API_KEY: 'test-key', GEMINI_BASE_URL: `${gemini.url}/v1beta` } });
    await o.registry.checkAll();
    await o.seed({ companyName: 'Test Co' });
  });
  afterEach(async () => {
    await o.close();
    await gpt.close();
    await gemini.close();
  });

  const say = async (id: string, text: string) => (await (await o.sessions.deliver(id, { text, mode: 'instruction', from: me })).result).text;
  /** The last thing each model was told, as one text. */
  const told = { gpt: () => JSON.stringify(gpt.calls.filter((c) => c.body).at(-1)!.body.input), gemini: () => JSON.stringify(gemini.calls.filter((c) => c.body).at(-1)!.body.contents) };

  it('keeps somebody you hired at their desk, and brings along what was said', async () => {
    const maya = await o.hire({ name: 'Maya', provider: 'openai' });
    expect(await say(maya.id, 'Remember the number seven.')).toBe('GPT says seven.');
    const first = (await o.now(maya.id)).sessionId!;

    const after = await o.handover.switch(maya.id, to('gemini'), me);
    expect(after).toMatchObject({ id: maya.id, provider: 'gemini', desk: maya.desk, roomId: maya.roomId });
    const second = (await o.store.sessions.get(after.sessionId!))!;
    expect(second).toMatchObject({ provider: 'gemini', continues: first, cwd: (await o.store.sessions.get(first))!.cwd });

    expect(await say(maya.id, 'And now?')).toBe('Gemini says eight.');
    expect(told.gemini()).toContain('Remember the number seven.');
    expect(told.gemini()).toContain('GPT says seven.');
    expect(told.gemini()).toContain('And now?');
    // It is told once. From then on it is part of the conversation itself.
    await say(maya.id, 'Once more?');
    expect(told.gemini().split('conversation_so_far>').length - 1).toBe(2);
    // You do not see the long text, only a line that says what happened.
    const seen = o.events.filter((e) => e.employeeId === maya.id && e.sessionId === second.id);
    expect(seen.flatMap((e) => (e.type === 'message.sent' ? [e.text] : []))).toEqual(['And now?', 'Once more?']);
    expect(seen.find((e) => e.type === 'notice')).toMatchObject({ level: 'info', text: 'From here on Gemini API answers, and knows what was said before.' });

    // Back again, with both parts of the story.
    await o.handover.switch(maya.id, to('openai'), me);
    await say(maya.id, 'Sum up.');
    for (const part of ['Remember the number seven.', 'Gemini says eight.', 'Once more?']) expect(told.gpt()).toContain(part);

    // An earlier conversation brings the AI it was with.
    await o.sessions.switchTo(maya.id, second.id);
    expect(await o.now(maya.id)).toMatchObject({ provider: 'gemini', sessionId: second.id });
  });

  it('can begin without the past, and only changes the model when the AI stays', async () => {
    const maya = await o.hire({ name: 'Maya', provider: 'openai' });
    await say(maya.id, 'Remember the number seven.');
    const sessionId = (await o.now(maya.id)).sessionId;
    expect(await o.handover.switch(maya.id, to('openai', { model: 'gpt-6-luna' }), me)).toMatchObject({ model: 'gpt-6-luna', sessionId });
    await o.handover.switch(maya.id, to('gemini', { bring: false }), me);
    await say(maya.id, 'Hello');
    expect(told.gemini()).not.toContain('seven');
  });

  it('remembers the past when the office restarts before the next message', async () => {
    const maya = await o.hire({ name: 'Maya', provider: 'openai' });
    await say(maya.id, 'Remember the number seven.');
    await o.handover.switch(maya.id, to('gemini'), me);
    await o.sessions.disconnect(maya.id);
    await say(maya.id, 'And now?');
    expect(told.gemini()).toContain('Remember the number seven.');
  });

  it('hands the chat of a lead to the lead of the other tool', async () => {
    const lead = (id: string) => o.until(`the lead of ${id}`, async () => (await o.people.employees()).find((e) => e.role === 'lead' && e.provider === id));
    const a = await lead('openai'), b = await lead('gemini');
    await say(a.id, 'Remember the number seven.');
    expect((await o.handover.switch(a.id, to('gemini'), me)).id).toBe(b.id);
    await say(b.id, 'And now?');
    expect(told.gemini()).toContain('Remember the number seven.');
    await o.live.settled();
    const lines = (id: string) => o.events.flatMap((e) => (e.employeeId === id && e.type === 'notice' ? [e.text] : []));
    expect(lines(b.id)).toEqual([`This goes on from your conversation with ${a.name} (OpenAI API). What was said there is known here.`]);
    expect(lines(a.id)).toEqual([`This conversation goes on with ${b.name} (Gemini API).`]);
    expect((await o.now(a.id)).provider).toBe('openai');
  });

  it('gives a session a new one in the same folder', async () => {
    const dir = path.join(o.dir, 'shop');
    mkdirSync(dir);
    const e = await o.library.begin({ provider: 'openai', projectId: null, path: dir, model: null, effort: null, autonomy: 'edits', text: 'Remember the number seven.', attachments: [] }, me);
    await o.until('the answer', () => o.of('message.reply', e.id).length);
    const next = await o.handover.switch(e.id, to('gemini'), me);
    expect(next).toMatchObject({ role: 'session', provider: 'gemini', projectId: e.projectId, autonomy: 'edits', title: 'Remember the number seven' });
    expect(next.id).not.toBe(e.id);
    await say(next.id, 'And now?');
    expect(told.gemini()).toContain('GPT says seven.');
  });

  it('leaves everything as it was when the other AI cannot answer', async () => {
    const maya = await o.hire({ name: 'Maya', provider: 'openai' });
    await say(maya.id, 'Remember the number seven.');
    const before = await o.now(maya.id);
    await expect(o.handover.switch(maya.id, to('mistral'), me)).rejects.toThrow('Mistral API is not connected yet.');
    const open = o.registry.get('gemini').open;
    o.registry.get('gemini').open = () => Promise.reject(new Error('No luck today'));
    await expect(o.handover.switch(maya.id, to('gemini'), me)).rejects.toThrow('No luck today');
    o.registry.get('gemini').open = open;
    expect(await o.now(maya.id)).toMatchObject({ provider: 'openai', sessionId: before.sessionId });
    expect(await say(maya.id, 'Still there?')).toBe('GPT says seven.');
    expect(told.gpt()).toContain('Remember the number seven.');
  });
});

describe('leads from an older version of the office', () => {
  it('get the look and the name of today, unless you changed them yourself', async () => {
    const gpt = await fakeOpenAi(() => ({ text: 'Hello.' })), env = { OPENAI_API_KEY: 'test-key', OPENAI_BASE_URL: `${gpt.url}/v1` };
    const o = await testOffice({ env });
    await o.registry.checkAll();
    await o.seed({ companyName: 'Test Co' });
    const lead = (await o.people.employees()).find((e) => e.role === 'lead' && e.provider === 'openai')!, now = o.registry.get('openai').lead;
    expect(lead).toMatchObject({ name: now.name, appearance: { head: now.head, outfitColor: now.color } });

    const old = { ...lead.appearance, outfitColor: '#1c82b8' };
    await o.store.employees.update(lead.id, { name: 'OpenAI', title: 'OpenAI API lead', appearance: old });
    await o.people.freshenLeads();
    expect(await o.now(lead.id)).toMatchObject({ name: now.name, title: 'OpenAI API lead', appearance: { head: now.head, outfitColor: now.color } });

    // A name of your own stays, and so does a colour of your own.
    await o.store.employees.update(lead.id, { name: 'Ada', appearance: old });
    await o.people.freshenLeads();
    expect(await o.now(lead.id)).toMatchObject({ name: 'Ada', appearance: { outfitColor: now.color } });
    await o.store.employees.update(lead.id, { appearance: { ...old, outfitColor: '#123456' } });
    await o.people.freshenLeads();
    expect(await o.now(lead.id)).toMatchObject({ name: 'Ada', appearance: { outfitColor: '#123456' } });
    await o.close();
    await gpt.close();
  });
});
