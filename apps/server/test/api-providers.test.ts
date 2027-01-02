import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { jsonSchema } from '../src/providers/loop/tools.ts';
import { strictSchema, withoutNulls } from '../src/providers/strict.ts';
import { fakeAnthropic, fakeGemini, fakeOpenAi, type Fake, type Script } from './fakes.ts';
import { restart, testOffice, type TestOffice } from './harness.ts';

let o: TestOffice | null = null;
let fake: Fake | null = null;
afterEach(async () => {
  await o?.close();
  await fake?.close();
  o = fake = null;
});

const build: Script = (_b, n) =>
  n === 0
    ? { thinking: 'I should write the file first.', text: 'I will write the greeting.', tools: [{ name: 'write_file', input: { path: 'hello.mjs', content: "console.log('héllo');\n" } }] }
    : n === 1
      ? { tools: [{ name: 'update_plan', input: { steps: [{ title: 'Write', status: 'done' }, { title: 'Run', status: 'active' }] } }, { name: 'run_command', input: { command: 'node hello.mjs' } }] }
      : { text: 'It prints the greeting.' };

const KINDS = [
  { provider: 'anthropic', make: fakeAnthropic, env: (u: string) => ({ ANTHROPIC_API_KEY: 'test-key', ANTHROPIC_API_BASE_URL: u }), model: 'claude-sonnet-5-6' },
  { provider: 'openai', make: fakeOpenAi, env: (u: string) => ({ OPENAI_API_KEY: 'test-key', OPENAI_BASE_URL: `${u}/v1` }), model: 'gpt-6.2-sol' },
  { provider: 'gemini', make: fakeGemini, env: (u: string) => ({ GEMINI_API_KEY: 'test-key', GEMINI_BASE_URL: `${u}/v1beta` }), model: 'gemini-3.8-flash' },
  { provider: 'compatible', make: fakeOpenAi, env: (u: string) => ({ COMPATIBLE_API_KEY: 'test-key', COMPATIBLE_BASE_URL: `${u}/v1`, COMPATIBLE_MODEL_DEFAULT: 'local-model' }), model: null },
] as const;

describe.each(KINDS)('$provider adapter over HTTP', ({ provider, make, env, model }) => {
  const open = async (script: Script, extra: object = {}) => {
    fake = await make(script);
    o = await testOffice({ env: env(fake.url), onDisk: true });
    await o.seed({ companyName: 'T' });
    return o.hire({ name: 'Alex', provider, model, autonomy: 'full', ...extra });
  };

  it('streams, runs real tools and finishes the task', async () => {
    const alex = await open(build);
    const t = await o!.tasks.create({ title: 'Greet', employeeId: alex.id });
    await o!.until('done', async () => (await o!.store.tasks.get(t.id))?.status === 'done');
    const dir = await o!.sessions.workspaceFor(alex);
    expect(readFileSync(path.join(dir, 'hello.mjs'), 'utf8')).toBe("console.log('héllo');\n");
    const run = o!.of('tool.ended').find((e) => e.type === 'tool.ended' && e.name === 'run_command');
    expect(run).toMatchObject({ ok: true, exitCode: 0, output: 'héllo' });
    expect(o!.of('reasoning.summary')[0]).toMatchObject({ text: 'I should write the file first.' });
    const task = (await o!.store.tasks.get(t.id))!;
    expect(task).toMatchObject({ result: 'It prints the greeting.', steps: [{ title: 'Write', status: 'done' }, { title: 'Run', status: 'active' }] });
    expect(task.usage.outputTokens).toBe(60);
    const live = o!.messages.flatMap((m) => (m.t === 'delta' ? m.items : []));
    expect(live.filter((d) => d.kind === 'code').map((d) => 'text' in d && d.text).join('')).toBe("console.log('héllo');\n");
    expect(live.filter((d) => d.kind === 'command').map((d) => 'text' in d && d.text).join('')).toBe('node hello.mjs');
    // The second request has to carry the result of the first tool.
    expect(JSON.stringify(fake!.calls.filter((c) => c.body)[1]!.body)).toContain('Created hello.mjs');
    expect(await o!.until('the turn is written down', () => o!.of('turn.ended').at(-1))).toMatchObject({ outcome: 'success', modelCalls: 3 });
    if (model) expect(task.costUsd).toBeGreaterThan(0);
    // A server on this computer costs nothing, so the sum is complete.
    else expect((await o!.now(alex.id)).stats).toMatchObject({ costUsd: 0, costIncomplete: false });
  });

  it('drops an open request when you write something else, and does what you wrote', async () => {
    const alex = await open((_b, n) => (n === 0 ? { tools: [{ name: 'run_command', input: { command: 'touch a.txt' } }, { name: 'run_command', input: { command: 'touch b.txt' } }] } : { text: 'Then we leave it.' }), { autonomy: 'ask' });
    const turn = (await o!.sessions.deliver(alex.id, { text: 'Make files', mode: 'instruction', from: { kind: 'ceo', name: 'You' } })).result;
    const asked = await o!.until('the request', async () => (await o!.store.approvals.where(`WHERE status = 'pending'`))[0]);
    // A question, which would be answered on the side if nothing was open.
    const r = await o!.sessions.message(alex.id, { text: 'Why do we need these files?', mode: 'question', interrupt: false, voice: false }, { kind: 'ceo', name: 'You' }, null);
    expect(r.delivery).toBe('now');
    expect((await turn).text).toBe('Then we leave it.');
    // Nothing was done, nothing is open, and nothing else was asked about before the message was read.
    expect(await o!.store.approvals.where(`WHERE status = 'pending'`)).toEqual([]);
    expect(await o!.store.approvals.where('')).toHaveLength(1);
    expect(await o!.store.approvals.get(asked.id)).toMatchObject({ status: 'expired' });
    expect(JSON.stringify(fake!.calls.filter((c) => c.body).at(-1)!.body)).toContain('Why do we need these files?');
    expect(o!.of('tool.ended', alex.id).some((e) => e.type === 'tool.ended' && e.ok)).toBe(false);
    await o!.until('the reminder is gone', async () => (await o!.store.notifications.where('')).filter((n) => n.kind === 'approval').every((n) => n.readAt));
    expect((await o!.now(alex.id)).status).toBe('completed');
  });

  it('continues the same conversation after a restart of the server', async () => {
    const alex = await open((b, n) => ({ text: n === 0 ? 'The code word is maple.' : JSON.stringify(b).includes('maple') ? 'I remember maple.' : 'I forgot.' }));
    const say = async (text: string) => {
      const { result } = await o!.sessions.deliver(alex.id, { text, mode: 'instruction', from: { kind: 'ceo', name: 'Me' } });
      return (await result).text;
    };
    await say('Pick a word');
    o = await restart(o!);
    expect(o.sessions.isLive(alex.id)).toBe(false);
    expect(await say('Which word?')).toBe('I remember maple.');
  });

  it('answers in passing without changing the history', async () => {
    const alex = await open((b, n) => (n === 0 ? { text: 'Working on it.' } : { text: `Seen ${JSON.stringify(b).includes('in passing') ? 'aside' : 'normal'} request` }));
    const { result } = await o!.sessions.deliver(alex.id, { text: 'Start', mode: 'instruction', from: { kind: 'ceo', name: 'Me' } });
    await result;
    expect(await o!.sessions.ask(alex.id, 'Status?', { kind: 'ceo', name: 'Me' })).toBe('Seen aside request');
    const next = await o!.sessions.deliver(alex.id, { text: 'Go on', mode: 'instruction', from: { kind: 'ceo', name: 'Me' } });
    expect((await next.result).text).toBe('Seen normal request');
    const aside = fake!.calls.filter((c) => c.body)[1]!.body;
    expect(JSON.stringify(aside.tool_choice ?? aside.toolConfig).toLowerCase()).toContain('none');
  });

  it('interrupts for real and can go on afterwards', async () => {
    const alex = await open((_b, n) => (n === 0 ? { tools: [{ name: 'run_command', input: { command: 'node -e "setInterval(()=>{},1000)"' } }] } : { text: 'Back again.' }));
    const first = await o!.sessions.deliver(alex.id, { text: 'Run forever', mode: 'instruction', from: { kind: 'ceo', name: 'Me' } });
    await o!.until('command runs', () => o!.of('tool.started').length);
    const began = Date.now();
    await o!.sessions.interrupt(alex.id);
    expect(Date.now() - began).toBeLessThan(5000);
    expect((await first.result).outcome).toBe('interrupted');
    const next = await o!.sessions.deliver(alex.id, { text: 'And now?', mode: 'instruction', from: { kind: 'ceo', name: 'Me' } });
    expect((await next.result).text).toBe('Back again.');
    // The provider must see a result for the call that was cut off, or it rejects the request.
    expect(JSON.stringify(fake!.calls.filter((c) => c.body).at(-1)!.body)).toContain('interrupted and did not finish');
  });

  it('reports a failure as a failure', async () => {
    const alex = await open(() => ({ status: 400 }));
    const t = await o!.tasks.create({ title: 'Greet', employeeId: alex.id });
    await o!.until('failed', async () => (await o!.store.tasks.get(t.id))?.status === 'failed');
    expect((await o!.now(alex.id)).status).toBe('error');
    expect((await o!.store.tasks.get(t.id))!.error).toContain('fake failure');
    await o!.until('the CEO is told', async () => (await o!.store.notifications.where(`WHERE kind = 'error'`)).length === 1);
  });

  it('refuses files outside the project folder', async () => {
    const alex = await open((_b, n) => (n === 0 ? { tools: [{ name: 'read_file', input: { path: '../../../../etc/hostname' } }, { name: 'write_file', input: { path: '../escape.txt', content: 'x' } }] } : { text: 'ok' }));
    const { result } = await o!.sessions.deliver(alex.id, { text: 'Look around', mode: 'instruction', from: { kind: 'ceo', name: 'Me' } });
    await result;
    await o!.live.settled();
    const ends = o!.of('tool.ended');
    expect(ends.map((e) => e.type === 'tool.ended' && e.ok)).toEqual([false, false]);
    expect(ends[0]).toMatchObject({ output: expect.stringContaining('outside the project folder') });
  });
});

describe('answers in a fixed form', () => {
  it('come from Claude with a form that the service accepts', async () => {
    fake = await fakeAnthropic((b) => ({ text: JSON.stringify(b.output_config?.format?.schema ?? '').includes('"actions"') ? '{"actions":[{"kind":"show","target":"dashboard"}],"problems":[]}' : '{"name":"Lina","title":"Code Reviewer"}' }));
    o = await testOffice({ env: { ANTHROPIC_API_KEY: 'test-key', ANTHROPIC_API_BASE_URL: fake.url } });
    await o.registry.check('anthropic');
    expect(await o.planner.suggest('Looks at pull requests', 'anthropic')).toMatchObject({ name: 'Lina', title: 'Code Reviewer' });
    expect(await o.planner.interpret('I would like to see how everything is going over there')).toMatchObject({ source: 'ai', actions: [{ kind: 'show' }], problems: [] });
  });

  it('can name every field and leave none open, and come back without the empty ones', () => {
    const form = jsonSchema(z.object({ who: z.string().max(60), mood: z.enum(['good', 'bad']).optional(), steps: z.array(z.object({ what: z.string(), after: z.array(z.string()).optional() })).max(4) }));
    expect(strictSchema(form)).toEqual({
      type: 'object',
      additionalProperties: false,
      required: ['who', 'mood', 'steps'],
      properties: {
        who: { type: 'string' },
        mood: { anyOf: [{ type: 'string', enum: ['good', 'bad'] }, { type: 'null' }] },
        steps: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['what', 'after'], properties: { what: { type: 'string' }, after: { anyOf: [{ type: 'array', items: { type: 'string' } }, { type: 'null' }] } } } },
      },
    });
    expect(withoutNulls({ who: 'Lina', mood: null, steps: [{ what: 'x', after: null }] })).toEqual({ who: 'Lina', steps: [{ what: 'x' }] });
  });
});

describe('provider status', () => {
  it('says what is missing instead of pretending', async () => {
    o = await testOffice();
    expect(await o.registry.check('anthropic')).toMatchObject({ state: 'needs_setup' });
    expect(await o.registry.check('openai')).toMatchObject({ state: 'needs_setup' });
    expect(await o.registry.check('compatible')).toMatchObject({ state: 'needs_setup' });
    expect(await o.registry.check('gemini')).toMatchObject({ state: 'needs_setup' });
    const alex = await o.hire({ name: 'Alex', provider: 'openai', autonomy: 'full' });
    const t = await o.tasks.create({ title: 'x', employeeId: alex.id });
    await o.until('failed', async () => (await o!.store.tasks.get(t.id))?.status === 'failed');
    expect((await o.store.tasks.get(t.id))!.error).toContain('No OpenAI API key');
  });

  it('stores a key encrypted and only ever shows its end', async () => {
    fake = await fakeOpenAi(() => ({ text: 'x' }));
    o = await testOffice({ env: { OPENAI_BASE_URL: `${fake.url}/v1` } });
    expect((await o.registry.configure('openai', { apiKey: 'wrong-key-1234' })).state).toBe('error');
    const good = await o.registry.configure('openai', { apiKey: 'test-key' });
    expect(good.state).toBe('ready');
    expect(good.fields.find((f) => f.key === 'apiKey')?.value).toBe('…-key');
    expect(JSON.stringify(await o.snapshot())).not.toContain('test-key');
    expect(JSON.stringify(await o.db.query('SELECT * FROM secrets'))).not.toContain('test-key');
    expect((await o.registry.models('openai')).map((m) => m.id)).toEqual(['gpt-6.2-sol', 'gpt-6-luna']);
  });

  it('never gives keys to commands that agents run', async () => {
    fake = await fakeOpenAi((_b, n) => (n === 0 ? { tools: [{ name: 'run_command', input: { command: 'node -e "console.log(Object.keys(process.env).join())"' } }] } : { text: 'ok' }));
    o = await testOffice({ env: { OPENAI_API_KEY: 'test-key', OPENAI_BASE_URL: `${fake.url}/v1`, GITHUB_TOKEN: 'x', DATABASE_PASSWORD: 'x', AGENTVERSE_SECRET: 'x', HARMLESS: '1' } });
    const alex = await o.hire({ name: 'Alex', provider: 'openai' });
    await (await o.sessions.deliver(alex.id, { text: 'env', mode: 'instruction', from: { kind: 'ceo', name: 'Me' } })).result;
    await o.live.settled();
    const out = o.of('tool.ended')[0]!;
    expect(out.type === 'tool.ended' && out.output).toContain('HARMLESS');
    expect(out.type === 'tool.ended' && out.output).not.toMatch(/API_KEY|TOKEN|PASSWORD|SECRET/);
  });
});

describe('gemini', () => {
  it('lists only the models that can do the work, and says when a key is wrong', async () => {
    fake = await fakeGemini(() => ({ text: 'x' }));
    o = await testOffice({ env: { GEMINI_BASE_URL: `${fake.url}/v1beta` } });
    expect(await o.registry.configure('gemini', { apiKey: 'wrong-key-1234' })).toMatchObject({ state: 'error', detail: expect.stringContaining('API key was not accepted') });
    expect((await o.registry.configure('gemini', { apiKey: 'test-key' })).state).toBe('ready');
    expect(await o.registry.models('gemini')).toEqual([{ id: 'gemini-3.8-flash', label: 'Gemini 3.8 Flash', efforts: ['low', 'medium', 'high'] }]);
    // The key travels in a header, never in the address.
    expect(fake.calls.every((c) => !c.path.includes('test-key'))).toBe(true);
  });
});
