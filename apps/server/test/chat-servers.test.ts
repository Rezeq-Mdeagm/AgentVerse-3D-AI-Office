import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import OpenAI from 'openai';
import { z } from 'zod';
import { afterEach, describe, expect, it } from 'vitest';
import type { ProviderSettings } from '../src/providers/types.ts';
import { CHAT_PRESETS, ChatProvider } from '../src/providers/chat-providers.ts';
import { ChatClient, type ChatOptions } from '../src/providers/loop/openai.ts';
import { generation, geminiEfforts } from '../src/providers/loop/gemini.ts';
import type { StepRequest, StreamPart } from '../src/providers/loop/session.ts';

/* Servers that speak "the OpenAI protocol" agree on less than the name says. These are the
 * differences that were found in the wild, each with the answer as such a server sends it. */

interface Asked {
  path: string;
  key: string | undefined;
  body: any;
}
type Answer = { status: number; message: string } | { json: unknown } | { chunks: unknown[] };

let server: Server | null = null;
afterEach(() => new Promise<void>((r) => (server ? (server.closeAllConnections(), server.close(() => r())) : r())));

async function serve(answer: (a: Asked, n: number) => Answer): Promise<{ url: string; asked: Asked[] }> {
  const asked: Asked[] = [];
  server = createServer((req, res) => {
    let raw = '';
    req.on('data', (d) => (raw += d));
    req.on('end', () => {
      const a = { path: req.url ?? '', key: req.headers.authorization, body: raw ? JSON.parse(raw) : null };
      asked.push(a);
      const r = answer(a, asked.length);
      if ('status' in r) return void res.writeHead(r.status, { 'content-type': 'application/json' }).end(JSON.stringify({ error: { message: r.message } }));
      if ('json' in r) return void res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(r.json));
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      for (const c of r.chunks) res.write(`data: ${JSON.stringify(c)}\n\n`);
      res.end('data: [DONE]\n\n');
    });
  });
  await new Promise<void>((r) => server!.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, asked };
}

const delta = (d: object, finish: string | null = null) => ({ id: 'c1', choices: [{ index: 0, delta: d, finish_reason: finish }] });
const usage = (u: object = {}) => ({ id: 'c1', choices: [], usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120, ...u } });
const done = { chunks: [delta({ content: 'Fine.' }), delta({}, 'stop'), usage()] };
const call = (name: string, args: unknown, o: object = {}) => ({ type: 'function', function: { name, arguments: typeof args === 'string' ? args : JSON.stringify(args) }, ...o });

const tools: StepRequest['tools'] = [{ name: 'read_file', description: 'Reads', schema: { type: 'object' } } as never, { name: 'web', description: 'Looks', schema: {} } as never];
function client(url: string, o?: ChatOptions): { chat: ChatClient; heard: StreamPart[]; step: (r?: Partial<StepRequest>) => ReturnType<ChatClient['step']> } {
  const chat = new ChatClient(new OpenAI({ apiKey: 'test-key', baseURL: `${url}/v1`, maxRetries: 0 }), 'm', o), heard: StreamPart[] = [];
  return { chat, heard, step: (r = {}) => chat.step({ system: 'S', history: [chat.user({ text: 'Hi', pictures: [] })], tools, signal: new AbortController().signal, emit: (p) => heard.push(p), ...r }) };
}

describe('tool calls', () => {
  it.each<[string, object[]]>([
    ['numbered', [{ tool_calls: [call('read_file', '{"path":', { index: 0, id: 'a' })] }, { tool_calls: [{ index: 0, function: { arguments: '"x"}' } }] }, { tool_calls: [call('web', { q: 1 }, { index: 1, id: 'b' })] }]],
    ['all numbered 0, with names of their own', [{ tool_calls: [call('read_file', { path: 'x' }, { index: 0, id: 'a' })] }, { tool_calls: [call('web', { q: 1 }, { index: 0, id: 'b' })] }]],
    ['without numbers', [{ tool_calls: [call('read_file', { path: 'x' }, { id: 'a' }), call('web', { q: 1 }, { id: 'b' })] }]],
    ['without numbers and without ids', [{ tool_calls: [call('read_file', { path: 'x' }), call('web', { q: 1 })] }]],
  ])('reads two calls that come %s', async (_, parts) => {
    const { url } = await serve(() => ({ chunks: [...parts.map((p) => delta(p)), delta({}, 'tool_calls')] }));
    const r = await client(url).step();
    expect(r.stop).toBe('tools');
    expect(r.calls.map((c) => [c.name, c.input])).toEqual([['read_file', { path: 'x' }], ['web', { q: 1 }]]);
    expect(new Set(r.calls.map((c) => c.id)).size).toBe(2);
  });

  it('takes what a tool gets as an object too', async () => {
    const { url } = await serve(() => ({ chunks: [delta({ tool_calls: [{ index: 0, id: 'a', function: { name: 'web', arguments: { q: 1 } } }] }), delta({}, 'tool_calls')] }));
    expect((await client(url).step()).calls).toEqual([{ id: 'a', name: 'web', input: { q: 1 } }]);
  });
});

describe('thoughts', () => {
  it('keeps thoughts and words apart when both come in one list', async () => {
    const { url } = await serve(() => ({ chunks: [delta({ content: [{ type: 'thinking', thinking: [{ type: 'text', text: 'Hm, ' }] }] }), delta({ content: [{ type: 'thinking', thinking: [{ type: 'text', text: 'yes.' }] }, { type: 'text', text: 'It ' }] }), delta({ content: 'is.' }), delta({}, 'stop')] }));
    const { heard, step } = client(url), r = await step();
    expect(r.said.map((s) => [s.kind, s.text])).toEqual([['reasoning', 'Hm, yes.'], ['text', 'It is.']]);
    expect(heard.map((p) => p.kind)).toEqual(['reasoning', 'reasoning', 'text', 'text']);
    expect(r.items).toEqual([{ role: 'assistant', content: 'It is.' }]);
  });

  it('gives thoughts back to a server that wants them, and stops when one refuses them', async () => {
    const { url, asked } = await serve((a, n) => (n === 1 ? { chunks: [delta({ reasoning_content: 'Hm.' }), delta({ content: 'Yes.' }), delta({}, 'stop')] } : n === 2 ? { status: 400, message: 'Unknown field: reasoning_content' } : done));
    const { chat, step } = client(url), first = await step();
    expect(first.items).toEqual([{ role: 'assistant', content: 'Yes.', reasoning_content: 'Hm.' }]);
    await step({ history: [...first.items, chat.user({ text: 'And?', pictures: [] })] });
    expect(asked[1]!.body.messages[1]).toMatchObject({ reasoning_content: 'Hm.' });
    expect(asked[2]!.body.messages[1]).toEqual({ role: 'assistant', content: 'Yes.' });
  });
});

describe('a server that does not know everything', () => {
  const refuses = (is: (b: any) => unknown, message: string, status = 400) => serve((a) => (is(a.body) ? { status, message } : done));

  it.each<[string, (b: any) => unknown, string, Partial<StepRequest>]>([
    ['effort', (b) => b.reasoning_effort, '"m" does not support thinking', { effort: 'high' }],
    ['effort without a reason', (b) => b.reasoning_effort, 'Bad request', { effort: 'high' }],
    ['counting tokens', (b) => b.stream_options, 'stream_options is not permitted', {}],
    ['choosing no tool', (b) => b.tool_choice, 'tool_choice is not supported', { forbidTools: true }],
  ])('goes on without %s', async (_, is, message, r) => {
    const { url, asked } = await refuses(is, message);
    const { step } = client(url);
    expect((await step(r)).said[0]).toMatchObject({ text: 'Fine.' });
    // It remembers, so the second question is not refused first.
    await step(r);
    expect(asked).toHaveLength(3);
  });

  it('goes on without tools, and says what that means', async () => {
    const { url, asked } = await refuses((b) => b.tools, 'registry.ollama.ai/library/m does not support tools');
    const { heard, step } = client(url);
    expect((await step()).said[0]).toMatchObject({ text: 'Fine.' });
    expect(heard.filter((p) => p.kind === 'notice')).toHaveLength(1);
    expect(asked.at(-1)!.body.messages[0].content).toContain('You have no tools');
  });

  it('does not ask again when the key is wrong or the limit is reached', async () => {
    for (const status of [401, 403, 404, 429]) {
      const { url, asked } = await serve(() => ({ status, message: 'reasoning_effort, tools, images' }));
      await expect(client(url).step({ effort: 'high' })).rejects.toMatchObject({ status });
      expect(asked).toHaveLength(1);
    }
  });
});

describe('what it costs and how much it remembers', () => {
  it('takes the cost the server names, and nothing for your own computer', async () => {
    const { url } = await serve(() => ({ chunks: [delta({ content: 'Hi' }, 'stop'), usage({ cost: 0.0123, prompt_tokens_details: { cached_tokens: 40 } })] }));
    expect(await client(url).step()).toMatchObject({ costUsd: 0.0123, usage: { inputTokens: 60, cacheReadTokens: 40, outputTokens: 20 } });
  });
  it('reads how many tokens came from the cache the way DeepSeek says it', async () => {
    const { url } = await serve(() => ({ chunks: [delta({ content: 'Hi' }, 'stop'), usage({ prompt_cache_hit_tokens: 90 })] }));
    expect(await client(url, { free: true }).step()).toMatchObject({ costUsd: 0, usage: { inputTokens: 10, cacheReadTokens: 90 } });
  });
  it('warns once when a model is started with a memory that is too small', async () => {
    const { url } = await serve(() => done);
    const { chat, heard, step } = client(url, { window: async () => 4096 });
    await step();
    await step();
    expect(chat.window).toBe(4096);
    expect(heard.filter((p) => p.kind === 'notice')).toEqual([{ kind: 'notice', text: expect.stringContaining('only 4,096 tokens') }]);
  });
});

describe('the services', () => {
  const settings = (v: Partial<Record<'apiKey' | 'baseUrl' | 'defaultModel', string>>): ProviderSettings => ({ get: async (k) => v[k] ?? null });
  const make = (id: string, v: Parameters<typeof settings>[0]) => new ChatProvider(CHAT_PRESETS.find((p) => p.id === id)!, settings(v), {});

  it('asks for a key first, and proves it where the list of models is open to all', async () => {
    const { url, asked } = await serve((a) => (a.path === '/v1/key' && a.key !== 'Bearer good' ? { status: 401, message: 'No' } : { json: { object: 'list', data: [{ id: 'a/x', name: 'X', supported_parameters: ['tools', 'reasoning'], pricing: { prompt: '0', completion: '0' } }, { id: 'a/y', name: 'Y', supported_parameters: ['temperature'] }] } }));
    expect(await make('openrouter', { baseUrl: `${url}/v1` }).check()).toMatchObject({ state: 'needs_setup', detail: 'No API key yet.' });
    expect(asked).toHaveLength(0);
    expect(await make('openrouter', { baseUrl: `${url}/v1`, apiKey: 'bad' }).check()).toMatchObject({ state: 'error' });
    const good = make('openrouter', { baseUrl: `${url}/v1`, apiKey: 'good' });
    expect(await good.check()).toMatchObject({ state: 'ready', detail: 'The key works.' });
    // Only what can use tools is worth hiring.
    expect(await good.models()).toEqual([{ id: 'a/x', label: 'X', note: expect.stringContaining('Free'), efforts: ['low', 'medium', 'high'] }]);
  });

  it('tells a stopped Ollama from one without models, and both from one that is ready', async () => {
    expect(await make('ollama', { baseUrl: 'http://127.0.0.1:9/v1' }).check()).toMatchObject({ state: 'needs_setup', detail: 'Ollama is not running on this computer.' });
    let models: unknown[] = [];
    const { url } = await serve(() => ({ json: { object: 'list', data: models } }));
    expect(await make('ollama', { baseUrl: `${url}/v1` }).check()).toMatchObject({ state: 'needs_setup', detail: 'Ollama runs, but it has no model yet.' });
    models = [{ id: 'gpt-oss:20b' }];
    expect(await make('ollama', { baseUrl: `${url}/v1` }).check()).toMatchObject({ state: 'ready', detail: 'The server answers and lists 1 model.' });
  });

  it('reads an answer in a form even when it is wrapped in words, and when forms are not known', async () => {
    const schema = z.toJSONSchema(z.object({ a: z.number() })) as Record<string, unknown>;
    const { url, asked } = await serve((a) => (a.body.response_format ? { status: 400, message: 'response_format is unavailable' } : { json: { choices: [{ message: { content: 'Sure:\n```json\n{"a": 4}\n```' } }] } }));
    expect(await make('deepseek', { baseUrl: `${url}/v1`, apiKey: 'k' }).completeJson('Count', schema, new AbortController().signal)).toEqual({ a: 4 });
    expect(asked.map((a) => a.body.model)).toEqual(['deepseek-flash', 'deepseek-flash']);
  });
});

describe('Gemini models', () => {
  it.each([
    ['gemini-helium', 4, ['minimal', 'low', 'medium', 'high', 'xhigh']],
    ['gemini-4-neon', 4, ['minimal', 'low', 'medium', 'high', 'xhigh']],
    ['gemini-3.8-flash', 3.8, ['low', 'medium', 'high']],
    ['gemini-3.5-flash-lite', 3.5, ['minimal', 'low', 'medium', 'high']],
    ['gemini-3.1-pro-preview', 3.1, ['low', 'medium', 'high']],
    ['gemini-2.5-pro', 2.5, []],
    ['some-other-model', 0, []],
  ])('knows how new %s is and how hard it can think', (id, version, efforts) => {
    expect(generation(id)).toBe(version);
    expect(geminiEfforts(id)).toEqual(efforts);
  });
});
