import { createHash } from 'node:crypto';
import type OpenAI from 'openai';
import type { ResponseInputItem, ResponseOutputItem, ResponseStreamEvent, Tool } from 'openai/resources/responses/responses';
import type { ChatCompletionMessageParam } from 'openai/resources/chat/completions/completions';
import type { ModelClient, ModelStep, StepRequest } from './session.ts';
import type { ToolCall } from './tools.ts';
import type { Said } from '../pictures.ts';
import { noUsage } from './session.ts';

const CLEARED = '[cleared to save space]';

function parseCall(id: string, name: string, json: string): ToolCall {
  try {
    const v: unknown = json.trim() ? JSON.parse(json) : {};
    if (v && typeof v === 'object' && !Array.isArray(v)) return { id, name, input: v as Record<string, unknown> };
    return { id, name, input: {}, invalid: 'expected an object' };
  } catch (e) {
    return { id, name, input: {}, invalid: (e as Error).message };
  }
}

/** Models that think before they answer, and can be told how long. */
export const REASONS = /^(gpt-[5-9]|gpt-\d{2}|o\d)/;

/** OpenAI models through the Responses API. */
export class ResponsesClient implements ModelClient {
  readonly model: string;
  readonly window = null;
  private readonly sdk: OpenAI;
  private readonly cacheKey: string;
  private summaries: boolean;
  constructor(sdk: OpenAI, model: string, sessionId: string) {
    this.sdk = sdk;
    this.model = model;
    this.cacheKey = createHash('sha256').update(sessionId).digest('hex').slice(0, 32);
    this.summaries = REASONS.test(model);
  }

  async step(req: StepRequest): Promise<ModelStep> {
    try {
      return await this.request(req);
    } catch (e) {
      // Some accounts may not ask for reasoning summaries. Go on without them.
      if (this.summaries && (e as { status?: number }).status === 400 && /summary|summaries|verified/i.test((e as Error).message)) {
        this.summaries = false;
        return this.request(req);
      }
      throw e;
    }
  }

  private async request(req: StepRequest): Promise<ModelStep> {
    const tools: Tool[] = req.tools.map((t) => ({ type: 'function', name: t.name, description: t.description, parameters: t.schema, strict: false }));
    tools.push({ type: 'web_search' });
    const stream = await this.sdk.responses.create(
      {
        model: this.model,
        instructions: req.system,
        input: req.history as ResponseInputItem[],
        tools,
        ...(req.forbidTools ? { tool_choice: 'none' as const } : {}),
        store: false,
        include: ['reasoning.encrypted_content'],
        prompt_cache_key: this.cacheKey,
        stream: true,
        ...(this.summaries || req.effort ? { reasoning: { ...(this.summaries ? { summary: 'auto' as const } : {}), ...(req.effort ? { effort: req.effort as 'high' } : {}) } } : {}),
      },
      { signal: req.signal },
    );
    const names = new Map<string, { callId: string; name: string }>();
    let output: ResponseOutputItem[] = [];
    let usage = noUsage();
    let stop: ModelStep['stop'] = 'end';
    let finished = false;
    for await (const ev of stream as AsyncIterable<ResponseStreamEvent>) {
      switch (ev.type) {
        case 'response.output_text.delta':
          req.emit({ kind: 'text', id: ev.item_id, text: ev.delta });
          break;
        case 'response.reasoning_summary_text.delta':
          req.emit({ kind: 'reasoning', id: ev.item_id, text: ev.delta });
          break;
        case 'response.output_item.added':
          if (ev.item.type === 'function_call') {
            names.set(ev.item.id ?? '', { callId: ev.item.call_id, name: ev.item.name });
            req.emit({ kind: 'tool-json', id: ev.item.call_id, name: ev.item.name, json: '' });
          }
          break;
        case 'response.function_call_arguments.delta': {
          const t = names.get(ev.item_id);
          if (t) req.emit({ kind: 'tool-json', id: t.callId, name: t.name, json: ev.delta });
          break;
        }
        case 'response.output_item.done':
          if (ev.item.type === 'web_search_call') {
            const action = (ev.item as { action?: { query?: string; url?: string; type?: string } }).action;
            req.emit({ kind: 'hosted-start', id: ev.item.id, name: 'web_search', input: { query: action?.query ?? action?.url ?? '' } });
            req.emit({ kind: 'hosted-end', id: ev.item.id, ok: ev.item.status !== 'failed', output: action?.query ?? action?.url ?? 'Searched the web' });
          }
          break;
        case 'response.completed':
        case 'response.incomplete': {
          finished = true;
          output = ev.response.output;
          const u = ev.response.usage;
          if (u) {
            const read = u.input_tokens_details?.cached_tokens ?? 0;
            const write = u.input_tokens_details?.cache_write_tokens ?? 0;
            usage = { inputTokens: Math.max(0, u.input_tokens - read - write), outputTokens: u.output_tokens, cacheReadTokens: read, cacheWriteTokens: write };
          }
          if (ev.type === 'response.incomplete') stop = ev.response.incomplete_details?.reason === 'content_filter' ? 'refusal' : 'length';
          break;
        }
        case 'response.failed':
          throw new Error(ev.response.error?.message ?? 'The model stopped with an error.');
        case 'error':
          throw new Error(ev.message);
      }
    }
    if (!finished) throw new Error('The connection to the model was cut off.');
    const said: ModelStep['said'] = [];
    const calls: ToolCall[] = [];
    for (const o of output) {
      if (o.type === 'message') {
        const text = o.content.map((c) => (c.type === 'output_text' ? c.text : c.refusal)).join('');
        said.push({ kind: 'text', id: o.id, text });
      } else if (o.type === 'reasoning') said.push({ kind: 'reasoning', id: o.id, text: o.summary.map((s) => s.text).join('\n\n') });
      else if (o.type === 'function_call') calls.push(parseCall(o.call_id, o.name, o.arguments));
    }
    return { said, calls, usage, stop: calls.length ? 'tools' : stop, items: output };
  }

  user(m: Said): ResponseInputItem {
    return { type: 'message', role: 'user', content: [...m.pictures.map((p) => ({ type: 'input_image' as const, detail: 'auto' as const, image_url: `data:${p.mime};base64,${p.data}` })), { type: 'input_text', text: m.text }] };
  }
  results(results: { call: ToolCall; ok: boolean; output: string }[], extra: Said[]): ResponseInputItem[] {
    return [...results.map((r): ResponseInputItem => ({ type: 'function_call_output', call_id: r.call.id, output: r.output || '[no output]' })), ...extra.map((m) => this.user(m))];
  }
  openCalls(history: unknown[]): ToolCall[] {
    const items = history as ResponseInputItem[];
    const done = new Set(items.flatMap((i) => (i.type === 'function_call_output' ? [i.call_id] : [])));
    return items.flatMap((i) => (i.type === 'function_call' && !done.has(i.call_id) ? [parseCall(i.call_id, i.name, i.arguments)] : []));
  }
  shrink(history: unknown[], keepLast: number): unknown[] {
    const cut = history.length - keepLast;
    return (history as ResponseInputItem[]).map((m, i) => (i < cut && m.type === 'function_call_output' && typeof m.output === 'string' && m.output.length > 200 ? { ...m, output: CLEARED } : m));
  }
}

const hasPicture = (m: ChatCompletionMessageParam): boolean => m.role === 'user' && Array.isArray(m.content) && m.content.some((p) => p.type === 'image_url');
const withoutPictures = (m: ChatCompletionMessageParam): ChatCompletionMessageParam =>
  m.role === 'user' && Array.isArray(m.content) ? { ...m, content: m.content.map((p) => (p.type === 'image_url' ? { type: 'text' as const, text: '[A picture that this model cannot see]' } : p)) } : m;

type LooseDelta = { content?: string | null; reasoning_content?: string | null; reasoning?: string | null; tool_calls?: { index: number; id?: string; function?: { name?: string; arguments?: string } }[] };

/** Any server that speaks the Chat Completions protocol: Ollama, LM Studio, vLLM, OpenRouter, Groq and others. */
export class ChatClient implements ModelClient {
  readonly model: string;
  readonly window = null;
  /** Set when the model turned out not to take pictures. */
  private blind = false;
  private readonly sdk: OpenAI;
  constructor(sdk: OpenAI, model: string) {
    this.sdk = sdk;
    this.model = model;
  }

  async step(req: StepRequest): Promise<ModelStep> {
    try {
      return await this.request(req);
    } catch (e) {
      const status = (e as { status?: number }).status ?? 0;
      if (this.blind || status < 400 || status === 401 || status === 403 || status === 429 || !(req.history as ChatCompletionMessageParam[]).some(hasPicture)) throw e;
      this.blind = true;
      return this.request(req);
    }
  }

  private async request(req: StepRequest): Promise<ModelStep> {
    const history = req.history as ChatCompletionMessageParam[];
    const stream = await this.sdk.chat.completions.create(
      {
        model: this.model,
        messages: [{ role: 'system', content: req.system }, ...(this.blind ? history.map(withoutPictures) : history)],
        ...(req.effort ? { reasoning_effort: req.effort as 'high' } : {}),
        ...(req.tools.length ? { tools: req.tools.map((t) => ({ type: 'function' as const, function: { name: t.name, description: t.description, parameters: t.schema } })) } : {}),
        ...(req.tools.length && req.forbidTools ? { tool_choice: 'none' as const } : {}),
        stream: true,
        stream_options: { include_usage: true },
      },
      { signal: req.signal },
    );
    let id = '', text = '', thinking = '', finish: string | null = null;
    let usage = noUsage();
    const partial: { id: string; name: string; json: string }[] = [];
    for await (const chunk of stream) {
      id ||= chunk.id || `chat_${Date.now()}`;
      if (chunk.usage) {
        const read = chunk.usage.prompt_tokens_details?.cached_tokens ?? 0;
        usage = { inputTokens: chunk.usage.prompt_tokens - read, outputTokens: chunk.usage.completion_tokens, cacheReadTokens: read, cacheWriteTokens: 0 };
      }
      const c = chunk.choices[0];
      if (!c) continue;
      finish = c.finish_reason ?? finish;
      const d = c.delta as LooseDelta;
      const r = d.reasoning_content ?? d.reasoning;
      if (r) {
        thinking += r;
        req.emit({ kind: 'reasoning', id: `${id}:r`, text: r });
      }
      if (d.content) {
        text += d.content;
        req.emit({ kind: 'text', id, text: d.content });
      }
      for (const t of d.tool_calls ?? []) {
        const p = (partial[t.index] ??= { id: t.id || `${id}:${t.index}`, name: '', json: '' });
        if (t.function?.name) p.name ||= t.function.name;
        if (t.function?.arguments) p.json += t.function.arguments;
        req.emit({ kind: 'tool-json', id: p.id, name: p.name, json: t.function?.arguments ?? '' });
      }
    }
    const made = partial.filter(Boolean);
    const calls = made.map((p) => parseCall(p.id, p.name, p.json));
    const said: ModelStep['said'] = [];
    if (thinking) said.push({ kind: 'reasoning', id: `${id}:r`, text: thinking });
    if (text) said.push({ kind: 'text', id, text });
    const item: ChatCompletionMessageParam = {
      role: 'assistant',
      content: text || null,
      ...(made.length ? { tool_calls: made.map((p) => ({ id: p.id, type: 'function' as const, function: { name: p.name, arguments: p.json || '{}' } })) } : {}),
    };
    return { said, calls, usage, stop: calls.length ? 'tools' : finish === 'length' ? 'length' : finish === 'content_filter' ? 'refusal' : 'end', items: text || made.length ? [item] : [] };
  }

  user(m: Said): ChatCompletionMessageParam {
    return { role: 'user', content: m.pictures.length ? [{ type: 'text', text: m.text }, ...m.pictures.map((p) => ({ type: 'image_url' as const, image_url: { url: `data:${p.mime};base64,${p.data}` } }))] : m.text };
  }
  results(results: { call: ToolCall; ok: boolean; output: string }[], extra: Said[]): ChatCompletionMessageParam[] {
    return [...results.map((r): ChatCompletionMessageParam => ({ role: 'tool', tool_call_id: r.call.id, content: r.output || '[no output]' })), ...extra.map((m) => this.user(m))];
  }
  openCalls(history: unknown[]): ToolCall[] {
    const items = history as ChatCompletionMessageParam[];
    const done = new Set(items.flatMap((i) => (i.role === 'tool' ? [i.tool_call_id] : [])));
    return items.flatMap((i) => (i.role === 'assistant' ? (i.tool_calls ?? []).flatMap((t) => (t.type === 'function' && !done.has(t.id) ? [parseCall(t.id, t.function.name, t.function.arguments)] : [])) : []));
  }
  shrink(history: unknown[], keepLast: number): unknown[] {
    const cut = history.length - keepLast;
    return (history as ChatCompletionMessageParam[]).map((m, i) => (i < cut && m.role === 'tool' && String(m.content).length > 200 ? { ...m, content: CLEARED } : m));
  }
}
