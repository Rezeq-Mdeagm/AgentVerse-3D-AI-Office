import { randomUUID } from 'node:crypto';
import type { ModelOption } from '@agentverse/shared';
import { noUsage, type ModelClient, type ModelStep, type StepRequest } from './session.ts';
import type { ToolCall } from './tools.ts';
import type { Said } from '../pictures.ts';
import { sleep } from '../../lib/async.ts';

/* Gemini over its own REST API, without a client library.
 * The one rule that matters: Gemini 3 and later sign the parts of a reply, and refuse the next
 * request unless every part comes back as it was. So the history holds their parts unchanged. */

const CLEARED = '[cleared to save space]';
/** Ids made up here for a call that came without one. Such an id is never sent back. */
const OURS = 'gcall_';

export const GEMINI_BASE = 'https://generativelanguage.googleapis.com/v1beta';

export interface GeminiPart {
  text?: string;
  thought?: boolean;
  thoughtSignature?: string;
  inlineData?: { mimeType: string; data: string };
  functionCall?: { id?: string; name: string; args?: Record<string, unknown> };
  functionResponse?: { id?: string; name: string; response: Record<string, unknown> };
  /** A tool Google runs itself, such as its search. Kept in the history as it came. */
  toolCall?: unknown;
  toolResponse?: unknown;
  [other: string]: unknown;
}
export interface GeminiContent {
  role: 'user' | 'model';
  parts: GeminiPart[];
}

interface Chunk {
  responseId?: string;
  candidates?: {
    content?: { parts?: GeminiPart[] };
    finishReason?: string;
    groundingMetadata?: { webSearchQueries?: string[]; groundingChunks?: { web?: { uri?: string; title?: string } }[] };
  }[];
  promptFeedback?: { blockReason?: string };
  usageMetadata?: { promptTokenCount?: number; cachedContentTokenCount?: number; candidatesTokenCount?: number; thoughtsTokenCount?: number; toolUsePromptTokenCount?: number };
  error?: { code?: number; message?: string };
}

type Piece = ModelStep['said'][number];

const RETRY = new Set([429, 500, 502, 503, 504]);

/** The HTTP side: one key, one address, a few patient retries. */
export class GeminiApi {
  private readonly key: string;
  private readonly base: string;
  constructor(key: string, base: string | null) {
    this.key = key;
    this.base = (base || GEMINI_BASE).replace(/\/+$/, '');
  }

  async fetch(path: string, opts: { body?: unknown; signal?: AbortSignal; retries?: number } = {}): Promise<Response> {
    const retries = opts.retries ?? 3;
    for (let attempt = 0; ; attempt++) {
      const res = await fetch(`${this.base}/${path}`, {
        method: opts.body === undefined ? 'GET' : 'POST',
        headers: { 'x-goog-api-key': this.key, ...(opts.body === undefined ? {} : { 'content-type': 'application/json' }) },
        ...(opts.body === undefined ? {} : { body: JSON.stringify(opts.body) }),
        ...(opts.signal ? { signal: opts.signal } : {}),
      });
      if (res.ok) return res;
      const text = await res.text().catch(() => '');
      if (attempt < retries && RETRY.has(res.status)) {
        const after = Number(res.headers.get('retry-after'));
        await sleep(Math.min(after > 0 ? after * 1000 : 800 * 2 ** attempt, 20_000), opts.signal);
        continue;
      }
      throw apiError(res.status, text);
    }
  }

  async json<T>(path: string, opts: { body?: unknown; signal?: AbortSignal; retries?: number } = {}): Promise<T> {
    return (await (await this.fetch(path, opts)).json()) as T;
  }
}

function apiError(status: number, text: string): Error & { status: number } {
  let message = text.slice(0, 500) || `HTTP ${status}`;
  try {
    const parsed = JSON.parse(text) as { error?: { message?: string } } | { error?: { message?: string } }[];
    message = (Array.isArray(parsed) ? parsed[0]?.error?.message : parsed.error?.message) ?? message;
  } catch {
    /* not JSON: keep the text */
  }
  // A wrong key comes back as a bad request. Treat it as what it is.
  return Object.assign(new Error(message), { status: status === 400 && /api key not valid|api_key_invalid/i.test(message) ? 401 : status });
}

/** Reads a server-sent event stream and hands out the JSON of each event. */
async function* events(res: Response): AsyncGenerator<Chunk> {
  if (!res.body) throw new Error('The model sent nothing back.');
  const decoder = new TextDecoder();
  let buffer = '';
  const data = (block: string): Chunk | null => {
    const text = block
      .split(/\r?\n/)
      .filter((l) => l.startsWith('data:'))
      .map((l) => l.slice(5).trimStart())
      .join('\n');
    return text && text !== '[DONE]' ? (JSON.parse(text) as Chunk) : null;
  };
  for await (const bytes of res.body as unknown as AsyncIterable<Uint8Array>) {
    buffer += decoder.decode(bytes, { stream: true });
    const blocks = buffer.split(/\r?\n\r?\n/);
    buffer = blocks.pop() ?? '';
    for (const b of blocks) {
      const c = data(b);
      if (c) yield c;
    }
  }
  const last = data(buffer + decoder.decode());
  if (last) yield last;
}

/** The version in an id such as gemini-3.8-flash. The newest ones have a name and no number, such as gemini-helium. 0 when it cannot be told. */
export const generation = (model: string): number => Number(/^gemini-(\d+(?:\.\d+)?)/.exec(model)?.[1] ?? (/^gemini-[a-z]/.test(model) ? 4 : 0));

/** How hard a model can be told to think. Asking for a level it does not have is an error.
 *  https://ai.google.dev/gemini-api/docs/thinking, read 2027-01-01 */
export function geminiEfforts(model: string): string[] {
  const g = generation(model);
  if (g < 3) return [];
  return [...(g >= 4 || (g < 3.7 && model.includes('flash')) ? ['minimal'] : []), 'low', 'medium', 'high', ...(g >= 4 ? ['xhigh'] : [])];
}

const ORDER = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'];
/** The level nearest to the one you chose that this model has. */
const level = (effort: string, has: string[]): string => {
  const away = (e: string) => Math.abs(ORDER.indexOf(e) - ORDER.indexOf(effort));
  return has.reduce((best, e) => (away(e) < away(best) ? e : best));
};

const isText = (p: GeminiPart): boolean => typeof p.text === 'string' && !p.thoughtSignature && Object.keys(p).every((k) => k === 'text' || k === 'thought');

/** Removes the ids that were made up here, which the API does not know. */
function outgoing(history: GeminiContent[]): GeminiContent[] {
  const clean = <T extends { id?: string }>(v: T): T => {
    if (!v.id?.startsWith(OURS)) return v;
    const { id: _ours, ...rest } = v;
    return rest as T;
  };
  return history.map((c) => ({
    role: c.role,
    parts: c.parts.map((p) => (p.functionCall ? { ...p, functionCall: clean(p.functionCall) } : p.functionResponse ? { ...p, functionResponse: clean(p.functionResponse) } : p)),
  }));
}

export class GeminiClient implements ModelClient {
  readonly model: string;
  readonly window: number | null;
  private readonly api: GeminiApi;
  /** Google's search beside our own tools: only newer models can, and some keys may not. */
  private search: boolean;
  private levels: string[];

  constructor(api: GeminiApi, model: string, window: number | null) {
    this.api = api;
    this.model = model;
    this.window = window;
    this.search = generation(model) >= 3;
    this.levels = geminiEfforts(model);
  }

  async step(req: StepRequest): Promise<ModelStep> {
    try {
      return await this.request(req);
    } catch (e) {
      const status = (e as { status?: number }).status;
      if (this.search && status === 400 && /server.?side|google.?search|tool.?config|built.?in tool|VALIDATED/i.test((e as Error).message)) {
        this.search = false;
        return this.step(req);
      }
      // A model newer than this list may have other levels. Then it decides itself.
      if (this.levels.length && req.effort && status === 400 && /thinking.?level|thinking.?config/i.test((e as Error).message)) {
        this.levels = [];
        return this.step(req);
      }
      throw e;
    }
  }

  private body(req: StepRequest): Record<string, unknown> {
    const history = req.history as GeminiContent[];
    const searching = this.search && !req.forbidTools;
    const circulated = this.search && history.some((c) => c.parts.some((p) => p.toolCall || p.toolResponse));
    const tools = [
      ...(req.tools.length ? [{ functionDeclarations: req.tools.map((t) => ({ name: t.name, description: t.description, parametersJsonSchema: t.schema })) }] : []),
      ...(searching ? [{ googleSearch: {} }] : []),
    ];
    const toolConfig = {
      ...(searching || circulated ? { includeServerSideToolInvocations: true } : {}),
      ...(req.forbidTools && req.tools.length ? { functionCallingConfig: { mode: 'NONE' } } : searching ? { functionCallingConfig: { mode: 'VALIDATED' } } : {}),
    };
    const version = generation(this.model);
    return {
      systemInstruction: { parts: [{ text: req.system }] },
      contents: outgoing(history),
      ...(tools.length ? { tools } : {}),
      ...(Object.keys(toolConfig).length ? { toolConfig } : {}),
      ...(version >= 2.5 ? { generationConfig: { thinkingConfig: { includeThoughts: true, ...(req.effort && this.levels.length ? { thinkingLevel: level(req.effort, this.levels) } : {}) } } } : {}),
    };
  }

  private async request(req: StepRequest): Promise<ModelStep> {
    const res = await this.api.fetch(`models/${encodeURIComponent(this.model)}:streamGenerateContent?alt=sse`, { body: this.body(req), signal: req.signal });
    const parts: GeminiPart[] = [];
    const said: ModelStep['said'] = [];
    const calls: ToolCall[] = [];
    const queries = new Set<string>();
    const sources = new Map<string, string>();
    let id = `gemini_${randomUUID().slice(0, 8)}`;
    let usage = noUsage();
    let finish: string | null = null;
    let blocked: string | null = null;
    let segment = null as Piece | null;

    for await (const chunk of events(res)) {
      if (chunk.error) throw apiError(chunk.error.code ?? 500, JSON.stringify(chunk));
      if (chunk.responseId) id = chunk.responseId;
      if (chunk.promptFeedback?.blockReason) blocked = chunk.promptFeedback.blockReason;
      const u = chunk.usageMetadata;
      if (u?.promptTokenCount !== undefined) {
        const cached = u.cachedContentTokenCount ?? 0;
        usage = {
          inputTokens: Math.max(0, u.promptTokenCount - cached) + (u.toolUsePromptTokenCount ?? 0),
          outputTokens: (u.candidatesTokenCount ?? 0) + (u.thoughtsTokenCount ?? 0),
          cacheReadTokens: cached,
          cacheWriteTokens: 0,
        };
      }
      const c = chunk.candidates?.[0];
      if (!c) continue;
      finish = c.finishReason ?? finish;
      for (const q of c.groundingMetadata?.webSearchQueries ?? []) queries.add(q);
      for (const g of c.groundingMetadata?.groundingChunks ?? []) if (g.web?.uri) sources.set(g.web.uri, g.web.title ?? g.web.uri);

      for (const part of c.content?.parts ?? []) {
        const last = parts.at(-1);
        if (last && isText(part) && isText(last) && !!part.thought === !!last.thought) last.text = `${last.text}${part.text}`;
        else parts.push({ ...part });

        if (part.functionCall) {
          const callId = part.functionCall.id ?? `${OURS}${randomUUID().slice(0, 12)}`;
          parts[parts.length - 1] = { ...part, functionCall: { ...part.functionCall, id: callId } };
          const input = part.functionCall.args ?? {};
          calls.push({ id: callId, name: part.functionCall.name, input });
          req.emit({ kind: 'tool-json', id: callId, name: part.functionCall.name, json: JSON.stringify(input) });
          segment = null;
        } else if (part.text) {
          const kind: Piece['kind'] = part.thought ? 'reasoning' : 'text';
          let open: Piece | null = segment;
          if (!open || open.kind !== kind) {
            open = { kind, id: `${id}:${said.length}`, text: '' };
            said.push(open);
            segment = open;
          }
          open.text += part.text;
          req.emit({ kind, id: open.id, text: part.text });
        }
      }
    }

    if (!finish && !blocked) throw new Error('The connection to the model was cut off.');
    if (!calls.length && /MALFORMED_FUNCTION_CALL|UNEXPECTED_TOOL_CALL/.test(finish ?? '')) throw new Error('The model wrote a tool call that could not be read. Send a message to try again.');
    if (queries.size) {
      const query = [...queries].join(' · ');
      req.emit({ kind: 'hosted-start', id: `${id}:search`, name: 'web_search', input: { query } });
      req.emit({ kind: 'hosted-end', id: `${id}:search`, ok: true, output: [...sources].map(([uri, title]) => `${title}\n${uri}`).join('\n') || query });
    }
    const refused = !!blocked || /SAFETY|PROHIBITED|BLOCKLIST|SPII|RECITATION/.test(finish ?? '');
    return {
      said,
      calls,
      usage,
      stop: calls.length ? 'tools' : refused ? 'refusal' : finish === 'MAX_TOKENS' ? 'length' : 'end',
      items: parts.length ? [{ role: 'model', parts } satisfies GeminiContent] : [],
    };
  }

  private parts(m: Said): GeminiPart[] {
    return [...m.pictures.map((p) => ({ inlineData: { mimeType: p.mime, data: p.data } })), { text: m.text }];
  }
  user(m: Said): GeminiContent {
    return { role: 'user', parts: this.parts(m) };
  }

  results(results: { call: ToolCall; ok: boolean; output: string }[], extra: Said[]): GeminiContent[] {
    return [
      {
        role: 'user',
        parts: [
          ...results.map((r): GeminiPart => ({ functionResponse: { id: r.call.id, name: r.call.name, response: r.ok ? { output: r.output || '[no output]' } : { error: r.output || 'It failed.' } } })),
          ...extra.flatMap((m) => this.parts(m)),
        ],
      },
    ];
  }

  openCalls(history: unknown[]): ToolCall[] {
    const items = history as GeminiContent[];
    const done = new Set(items.flatMap((c) => c.parts.flatMap((p) => (p.functionResponse?.id ? [p.functionResponse.id] : []))));
    return items.flatMap((c) => c.parts.flatMap((p) => (p.functionCall?.id && !done.has(p.functionCall.id) ? [{ id: p.functionCall.id, name: p.functionCall.name, input: p.functionCall.args ?? {} }] : [])));
  }

  shrink(history: unknown[], keepLast: number): unknown[] {
    const cut = history.length - keepLast;
    return (history as GeminiContent[]).map((c, i) =>
      i >= cut || c.role !== 'user'
        ? c
        : { ...c, parts: c.parts.map((p) => (p.functionResponse && JSON.stringify(p.functionResponse.response).length > 240 ? { ...p, functionResponse: { ...p.functionResponse, response: { output: CLEARED } } } : p)) },
    );
  }
}

const NOT_FOR_WORK = /(image|tts|audio|live|embedding|robotics|computer-use|vision|learnlm|aqa)/;

interface RawModel {
  name: string;
  displayName?: string;
  supportedGenerationMethods?: string[];
  inputTokenLimit?: number;
}

/** The Gemini models a key can use for work, newest first. */
export async function geminiModels(api: GeminiApi, signal: AbortSignal): Promise<ModelOption[]> {
  const out: RawModel[] = [];
  let token = '';
  do {
    const page = await api.json<{ models?: RawModel[]; nextPageToken?: string }>(`models?pageSize=1000${token ? `&pageToken=${encodeURIComponent(token)}` : ''}`, { signal, retries: 1 });
    out.push(...(page.models ?? []));
    token = page.nextPageToken ?? '';
  } while (token && out.length < 3000);
  return out
    .filter((m) => m.name.startsWith('models/gemini-') && (m.supportedGenerationMethods ?? []).includes('generateContent') && !NOT_FOR_WORK.test(m.name))
    .map((m) => {
      const id = m.name.slice('models/'.length);
      const efforts = geminiEfforts(id);
      return { id, label: m.displayName || id, ...(efforts.length ? { efforts } : {}) };
    })
    .sort((a, b) => generation(b.id) - generation(a.id) || a.id.localeCompare(b.id));
}

/** How much a model can read, where the API says so. A model that does not exist is an error. */
export async function geminiWindow(api: GeminiApi, model: string, signal: AbortSignal): Promise<number | null> {
  return (await api.json<RawModel>(`models/${encodeURIComponent(model)}`, { signal, retries: 1 })).inputTokenLimit ?? null;
}

export async function geminiJson(api: GeminiApi, model: string, prompt: string, schema: Record<string, unknown>, signal: AbortSignal): Promise<unknown> {
  const r = await api.json<Chunk>(`models/${encodeURIComponent(model)}:generateContent`, {
    body: { contents: [{ role: 'user', parts: [{ text: prompt }] }], generationConfig: { responseMimeType: 'application/json', responseJsonSchema: schema } },
    signal,
  });
  return JSON.parse((r.candidates?.[0]?.content?.parts ?? []).filter((p) => !p.thought).map((p) => p.text ?? '').join(''));
}
