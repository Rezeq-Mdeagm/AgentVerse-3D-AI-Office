import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

export interface FakeCall {
  path: string;
  headers: IncomingMessage['headers'];
  body: any;
}
export interface Fake {
  url: string;
  calls: FakeCall[];
  close(): Promise<void>;
}

async function serve(handle: (req: FakeCall, res: ServerResponse, method: string) => void | Promise<void>): Promise<Fake> {
  const calls: FakeCall[] = [];
  const server: Server = createServer((req, res) => {
    let raw = '';
    req.on('data', (d) => (raw += d));
    req.on('end', () => {
      const call: FakeCall = { path: req.url ?? '', headers: req.headers, body: raw ? JSON.parse(raw) : null };
      calls.push(call);
      void Promise.resolve(handle(call, res, req.method ?? 'GET')).catch((e) => {
        res.statusCode = 500;
        res.end(String(e));
      });
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    calls,
    close: () =>
      new Promise((r) => {
        server.closeAllConnections();
        server.close(() => r());
      }),
  };
}

const json = (res: ServerResponse, status: number, body: unknown) => {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
};
const pieces = (s: string, n = 12): string[] => s.match(new RegExp(`[\\s\\S]{1,${n}}`, 'g')) ?? [];
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** What the fake model says in one step. */
export interface Say {
  thinking?: string;
  text?: string;
  /** With `code`, a tool that takes plain text instead of JSON, as Codex has them. */
  tools?: { name: string; input: Record<string, unknown>; code?: string; namespace?: string }[];
  /** Wait this long before finishing, so a test can interrupt. */
  holdMs?: number;
  status?: number;
}
export type Script = (body: any, n: number) => Say;

/** What the real services say about a form that leaves something open. Without this, a test passes with a form that never works outside. */
function badForm(s: any, every: boolean): string | null {
  if (!s || typeof s !== 'object') return null;
  for (const k of ['maxLength', 'maxItems']) if (every ? k in s : k === 'maxItems' && k in s) return `For this type, property '${k}' is not supported`;
  if (s.type === 'object') {
    if (s.additionalProperties !== false) return "For 'object' type, 'additionalProperties' must be explicitly set to false";
    const open = every && Object.keys(s.properties ?? {}).find((k) => !(s.required ?? []).includes(k));
    if (open) return `'required' is required to be an array including every key in properties. Missing '${open}'`;
  }
  for (const [k, v] of Object.entries(s)) {
    const bad = k === 'properties' ? Object.values(v as object).map((p) => badForm(p, every)).find(Boolean) : badForm(v, every);
    if (bad) return bad;
  }
  return null;
}

/** Speaks the Anthropic Messages streaming protocol. */
export function fakeAnthropic(script: Script): Promise<Fake> {
  let n = 0;
  return serve(async ({ path, body, headers }, res, method) => {
    if (headers['x-api-key'] !== 'test-key' && headers.authorization !== 'Bearer test-key') return json(res, 401, { type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } });
    const model = { id: 'claude-sonnet-5-6', type: 'model', display_name: 'Claude Sonnet 5.6', created_at: '2026-01-01T00:00:00Z', lifecycle: 'active', max_tokens: 64000, max_input_tokens: 1000000, capabilities: { thinking: { supported: true, types: { adaptive: { supported: true } } }, server_tools: { supported: true } } };
    if (method === 'GET' && /^\/v1\/models\/[^?]+/.test(path)) return path.includes('missing') ? json(res, 404, { type: 'error', error: { type: 'not_found_error', message: 'model: missing' } }) : json(res, 200, model);
    if (method === 'GET' && path.startsWith('/v1/models')) return json(res, 200, { data: [model], has_more: false, first_id: model.id, last_id: model.id });
    if (path.includes('/count_tokens')) return json(res, 200, { input_tokens: 100 });
    if (!path.startsWith('/v1/messages')) return json(res, 404, { type: 'error', error: { type: 'not_found_error', message: path } });
    const bad = badForm(body.output_config?.format?.schema, false);
    if (bad) return json(res, 400, { type: 'error', error: { type: 'invalid_request_error', message: `output_config.format.schema: ${bad}` } });
    const say = script(body, n++);
    if (say.status) return json(res, say.status, { type: 'error', error: { type: 'api_error', message: 'fake failure' } });
    const id = `msg_${n}_${Math.random().toString(36).slice(2, 8)}`;
    const content: any[] = [];
    if (say.thinking) content.push({ type: 'thinking', thinking: say.thinking, signature: 'c2ln' });
    if (say.text) content.push({ type: 'text', text: say.text });
    for (const [i, t] of (say.tools ?? []).entries()) content.push({ type: 'tool_use', id: `toolu_${id}_${i}`, name: t.name, input: t.input });
    const usage = { input_tokens: 100, output_tokens: 20, cache_read_input_tokens: 1000, cache_creation_input_tokens: 50 };
    const stop = say.tools?.length ? 'tool_use' : 'end_turn';
    if (!body.stream) return json(res, 200, { id, type: 'message', role: 'assistant', model: body.model, content, stop_reason: stop, stop_sequence: null, usage });
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', 'request-id': `req_${n}` });
    const ev = (type: string, data: object) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
    ev('message_start', { message: { id, type: 'message', role: 'assistant', model: body.model, content: [], stop_reason: null, stop_sequence: null, usage: { ...usage, output_tokens: 1 } } });
    for (const [index, b] of content.entries()) {
      if (b.type === 'thinking') {
        ev('content_block_start', { index, content_block: { type: 'thinking', thinking: '', signature: '' } });
        for (const p of pieces(b.thinking)) ev('content_block_delta', { index, delta: { type: 'thinking_delta', thinking: p } });
        ev('content_block_delta', { index, delta: { type: 'signature_delta', signature: b.signature } });
      } else if (b.type === 'text') {
        ev('content_block_start', { index, content_block: { type: 'text', text: '' } });
        for (const p of pieces(b.text)) {
          ev('content_block_delta', { index, delta: { type: 'text_delta', text: p } });
          if (say.holdMs) await pause(5);
        }
      } else {
        ev('content_block_start', { index, content_block: { ...b, input: {} } });
        for (const p of pieces(JSON.stringify(b.input))) ev('content_block_delta', { index, delta: { type: 'input_json_delta', partial_json: p } });
      }
      ev('content_block_stop', { index });
    }
    if (say.holdMs) await pause(say.holdMs);
    if (res.destroyed) return;
    ev('message_delta', { delta: { stop_reason: stop, stop_sequence: null }, usage });
    ev('message_stop', {});
    res.end();
  });
}

/** Speaks the OpenAI Responses and Chat Completions streaming protocols. */
export function fakeOpenAi(script: Script): Promise<Fake> {
  let n = 0;
  return serve(async ({ path, body, headers }, res) => {
    if (headers.authorization !== 'Bearer test-key') return json(res, 401, { error: { message: 'Incorrect API key provided', type: 'invalid_request_error' } });
    if (path.startsWith('/v1/models')) return json(res, 200, { object: 'list', data: [{ id: 'gpt-6.2-sol', object: 'model', created: 2, owned_by: 'x' }, { id: 'gpt-6-luna', object: 'model', created: 1, owned_by: 'x' }, { id: 'gpt-realtime-2.1', object: 'model', created: 3, owned_by: 'x' }] });
    const bad = body?.text?.format?.strict ? badForm(body.text.format.schema, true) : null;
    if (bad) return json(res, 400, { error: { message: `Invalid schema for response_format: ${bad}`, type: 'invalid_request_error', param: 'text.format.schema', code: 'invalid_json_schema' } });
    const say = script(body, n++);
    if (say.status) return json(res, say.status, { error: { message: 'fake failure', type: 'server_error' } });
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    if (path.startsWith('/v1/chat/completions')) {
      const chunk = (delta: object, finish: string | null = null) => res.write(`data: ${JSON.stringify({ id: `chat_${n}`, object: 'chat.completion.chunk', created: 1, model: body.model, choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`);
      if (say.thinking) for (const p of pieces(say.thinking)) chunk({ reasoning_content: p });
      if (say.text) for (const p of pieces(say.text)) chunk({ content: p });
      for (const [index, t] of (say.tools ?? []).entries()) {
        chunk({ tool_calls: [{ index, id: `call_${n}_${index}`, type: 'function', function: { name: t.name, arguments: '' } }] });
        for (const p of pieces(JSON.stringify(t.input))) chunk({ tool_calls: [{ index, function: { arguments: p } }] });
      }
      chunk({}, say.tools?.length ? 'tool_calls' : 'stop');
      res.write(`data: ${JSON.stringify({ id: `chat_${n}`, object: 'chat.completion.chunk', created: 1, model: body.model, choices: [], usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120, prompt_tokens_details: { cached_tokens: 40 } } })}\n\n`);
      res.end('data: [DONE]\n\n');
      return;
    }
    let seq = 0;
    const ev = (type: string, data: object) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, sequence_number: seq++, ...data })}\n\n`);
    const output: any[] = [];
    ev('response.created', { response: { id: `resp_${n}`, status: 'in_progress', output: [] } });
    const add = (item: any) => {
      const output_index = output.push(item) - 1;
      return output_index;
    };
    if (say.thinking) {
      const item = { id: `rs_${n}`, type: 'reasoning', summary: [{ type: 'summary_text', text: say.thinking }], encrypted_content: 'enc' };
      const output_index = add(item);
      ev('response.output_item.added', { output_index, item: { ...item, summary: [] } });
      for (const p of pieces(say.thinking)) ev('response.reasoning_summary_text.delta', { output_index, item_id: item.id, summary_index: 0, delta: p });
      ev('response.output_item.done', { output_index, item });
    }
    if (say.text) {
      const item = { id: `msg_${n}`, type: 'message', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text: say.text, annotations: [] }] };
      const output_index = add(item);
      ev('response.output_item.added', { output_index, item: { ...item, content: [] } });
      for (const p of pieces(say.text)) ev('response.output_text.delta', { output_index, content_index: 0, item_id: item.id, delta: p, logprobs: [] });
      ev('response.output_item.done', { output_index, item });
    }
    for (const [i, t] of (say.tools ?? []).entries()) {
      if (t.code !== undefined) {
        const item = { id: `ctc_${n}_${i}`, type: 'custom_tool_call', call_id: `call_${n}_${i}`, name: t.name, input: t.code, status: 'completed' };
        const output_index = add(item);
        ev('response.output_item.added', { output_index, item: { ...item, input: '', status: 'in_progress' } });
        ev('response.output_item.done', { output_index, item });
        continue;
      }
      const item = { id: `fc_${n}_${i}`, type: 'function_call', call_id: `call_${n}_${i}`, name: t.name, ...(t.namespace ? { namespace: t.namespace } : {}), arguments: JSON.stringify(t.input), status: 'completed' };
      const output_index = add(item);
      ev('response.output_item.added', { output_index, item: { ...item, arguments: '', status: 'in_progress' } });
      for (const p of pieces(item.arguments)) ev('response.function_call_arguments.delta', { output_index, item_id: item.id, delta: p });
      ev('response.output_item.done', { output_index, item });
    }
    if (say.holdMs) await pause(say.holdMs);
    ev('response.completed', { response: { id: `resp_${n}`, status: 'completed', output, usage: { input_tokens: 150, output_tokens: 20, total_tokens: 170, input_tokens_details: { cached_tokens: 40, cache_write_tokens: 10 }, output_tokens_details: { reasoning_tokens: 5 } } } });
    res.end();
  });
}

/** Speaks the Gemini REST protocol. Like the real one, it refuses a follow-up that lost a thought signature. */
export function fakeGemini(script: Script): Promise<Fake> {
  let n = 0;
  return serve(async ({ path, body, headers }, res, method) => {
    if (headers['x-goog-api-key'] !== 'test-key') return json(res, 400, { error: { code: 400, message: 'API key not valid. Please pass a valid API key.', status: 'INVALID_ARGUMENT' } });
    const model = { name: 'models/gemini-3.8-flash', displayName: 'Gemini 3.8 Flash', supportedGenerationMethods: ['generateContent'], inputTokenLimit: 1_000_000 };
    if (method === 'GET' && /\/models\/[^?]+/.test(path)) return path.includes('missing') ? json(res, 404, { error: { code: 404, message: 'model not found' } }) : json(res, 200, model);
    if (method === 'GET') return json(res, 200, { models: [model, { name: 'models/gemini-3.1-flash-image', supportedGenerationMethods: ['generateContent'] }, { name: 'models/gemini-embedding-2', supportedGenerationMethods: ['embedContent'] }] });
    for (const c of body.contents ?? []) {
      const call = c.role === 'model' ? c.parts.find((p: any) => p.functionCall) : null;
      if (call && !call.thoughtSignature) return json(res, 400, { error: { code: 400, message: 'Function call is missing a thought_signature in functionCall parts.' } });
    }
    const say = script(body, n++);
    if (say.status) return json(res, say.status, { error: { code: say.status, message: 'fake failure' } });
    const usageMetadata = { promptTokenCount: 150, cachedContentTokenCount: 50, candidatesTokenCount: 15, thoughtsTokenCount: 5 };
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    const send = (parts: object[], more: object = {}) => res.write(`data: ${JSON.stringify({ responseId: `resp_${n}`, candidates: [{ content: { role: 'model', parts }, ...more }], usageMetadata })}\r\n\r\n`);
    for (const p of pieces(say.thinking ?? '')) send([{ text: p, thought: true }]);
    for (const p of pieces(say.text ?? '')) {
      send([{ text: p }]);
      if (say.holdMs) await pause(5);
    }
    // Only the first of several calls in one reply carries the signature, as with the real models.
    for (const [i, t] of (say.tools ?? []).entries()) send([{ functionCall: { id: `fc_${n}_${i}`, name: t.name, args: t.input }, ...(i === 0 ? { thoughtSignature: 'c2ln' } : {}) }]);
    if (!say.tools?.length) send([{ text: '', thoughtSignature: 'ZW5k' }]);
    if (say.holdMs) await pause(say.holdMs);
    if (res.destroyed) return;
    send([], { finishReason: 'STOP' });
    res.end();
  });
}
