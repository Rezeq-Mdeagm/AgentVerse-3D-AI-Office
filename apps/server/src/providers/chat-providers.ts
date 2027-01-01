import OpenAI from 'openai';
import { COMMON_EFFORTS, crestFor, type ModelOption } from '@agentverse/shared';
import type { AgentProvider, AgentSession, CheckResult, ProviderSettings, SessionContext } from './types.ts';
import { LOOP } from './api-providers.ts';
import { ChatClient, type ChatOptions } from './loop/openai.ts';
import { LoopSession, explain } from './loop/session.ts';
import { AppError } from '../lib/errors.ts';

/* Model services that speak the Chat Completions protocol. Each one only needs a key and a good
 * description here. Whatever is not listed can be reached through "Other (OpenAI-compatible)". */

const TIMEOUT = 15_000;

export interface ChatPreset {
  id: string;
  label: string;
  description: string;
  docsUrl: string | null;
  lead: AgentProvider['lead'];
  /** Where it answers, or null when you have to say so. */
  baseUrl: string | null;
  /** The page on which you get a key. Null where none is needed. */
  keys: string | null;
  /** The variable the key can come from. */
  env: string;
  /** Used when nobody chose a model. */
  model: string | null;
  /** A request that only works with a good key, where the list of models is open to everybody. */
  proof?: string;
  /** Leaves out what is not for work, such as models for pictures. */
  not?: RegExp;
  efforts?: (model: string) => string[];
  windows?: Record<string, number>;
  /** Runs on your own computer, so it costs nothing and may simply not be started. */
  local?: boolean;
  setup: string[];
}

const withKey = (maker: string, url: string, env: string): string[] => [`Create a key at ${url}`, `Paste it below, or put ${env} in the .env file and restart.`, `You pay ${maker} for what you use. Most offer a spending limit on the same page.`];

export const CHAT_PRESETS: ChatPreset[] = [
  {
    id: 'grok',
    label: 'Grok API',
    description: 'Grok models through the xAI API. AgentVerse runs the tools: files and commands.',
    docsUrl: 'https://docs.grok.com',
    lead: { name: 'Grok', head: 'planet', color: crestFor('grok').color },
    baseUrl: 'https://api.x.ai/v1',
    keys: 'https://console.x.ai',
    env: 'XAI_API_KEY',
    model: 'grok-4.7',
    not: /image|video|voice|tts|stt|embed/i,
    efforts: (m) => (/^grok-4\.7/.test(m) ? [...COMMON_EFFORTS, 'xhigh'] : COMMON_EFFORTS),
    windows: { 'grok-4.7': 500_000, 'grok-4.7-latest': 500_000 },
    setup: withKey('xAI', 'https://console.x.ai', 'XAI_API_KEY'),
  },
  {
    id: 'deepseek',
    label: 'DeepSeek API',
    description: 'DeepSeek models through their own API, which costs little. AgentVerse runs the tools: files and commands.',
    docsUrl: 'https://api-docs.deepseek.com',
    lead: { name: 'DeepSeek', head: 'diver', color: crestFor('deepseek').color },
    baseUrl: 'https://api.deepseek.com',
    keys: 'https://platform.deepseek.com/api_keys',
    env: 'DEEPSEEK_API_KEY',
    model: 'deepseek-flash',
    efforts: () => ['low', 'high', 'max'],
    windows: { 'deepseek-flash': 1_000_000, 'deepseek-v4-pro': 1_000_000 },
    setup: withKey('DeepSeek', 'https://platform.deepseek.com/api_keys', 'DEEPSEEK_API_KEY'),
  },
  {
    id: 'mistral',
    label: 'Mistral API',
    description: 'Models from Mistral in Europe, through their own API. AgentVerse runs the tools: files and commands.',
    docsUrl: 'https://docs.mistral.ai',
    lead: { name: 'Mistral', head: 'kite', color: crestFor('mistral').color },
    baseUrl: 'https://api.mistral.ai/v1',
    keys: 'https://console.mistral.ai/api-keys',
    env: 'MISTRAL_API_KEY',
    model: 'mistral-large-4-0',
    not: /embed|ocr|moderation|voxtral|tts|transcribe|image/i,
    efforts: (m) => (/glm/.test(m) ? ['low', 'high', 'max'] : ['none', 'high']),
    setup: withKey('Mistral', 'https://console.mistral.ai/api-keys', 'MISTRAL_API_KEY'),
  },
  {
    id: 'openrouter',
    label: 'OpenRouter',
    description: 'Hundreds of models from almost every maker, with one key. Some of them are free.',
    docsUrl: 'https://openrouter.ai/docs',
    lead: { name: 'OpenRouter', head: 'signpost', color: crestFor('openrouter').color },
    baseUrl: 'https://openrouter.ai/api/v1',
    keys: 'https://openrouter.ai/settings/keys',
    env: 'OPENROUTER_API_KEY',
    model: 'openrouter/auto',
    proof: '/key',
    setup: withKey('OpenRouter', 'https://openrouter.ai/settings/keys', 'OPENROUTER_API_KEY'),
  },
  {
    id: 'ollama',
    label: 'Ollama',
    description: 'Open models that run on your own computer. Nothing leaves it, and nothing costs anything.',
    docsUrl: 'https://docs.ollama.com',
    lead: { name: 'Ollama', head: 'house', color: crestFor('ollama').color },
    baseUrl: 'http://localhost:11434/v1',
    keys: null,
    env: 'OLLAMA_API_KEY',
    model: null,
    efforts: () => COMMON_EFFORTS,
    local: true,
    setup: ['Install Ollama from https://ollama.com/download and start it.', 'Get a model that can use tools: `ollama pull gpt-oss:20b`', 'Give it room to remember: set OLLAMA_CONTEXT_LENGTH=64000 before you start Ollama.', 'Test the connection again.'],
  },
  {
    id: 'compatible',
    label: 'Other (OpenAI-compatible)',
    description: 'Any other server that speaks the Chat Completions protocol, such as LM Studio, vLLM or Groq.',
    docsUrl: null,
    lead: { name: 'Guest', head: 'crate', color: crestFor('compatible').color },
    baseUrl: null,
    keys: null,
    env: 'COMPATIBLE_API_KEY',
    model: null,
    setup: ['Start your model server. For LM Studio the address is http://localhost:1234/v1', 'Enter the address, and a key if the server needs one.', 'Choose a model that supports tool calling.'],
  },
];

/** What servers add to the plain list of models. */
interface RawModel {
  id: string;
  name?: string;
  context_length?: number;
  supported_parameters?: string[];
  pricing?: { prompt?: string; completion?: string };
}

const isHere = (url: string): boolean => /^https?:\/\/(localhost|127\.|\[::1\]|host\.docker\.internal|0\.0\.0\.0)/.test(url);

export class ChatProvider implements AgentProvider {
  readonly id: string;
  readonly label: string;
  readonly description: string;
  readonly docsUrl: string | null;
  readonly lead: AgentProvider['lead'];
  readonly capabilities = { ...LOOP, webSearch: false };
  readonly fields: AgentProvider['fields'];
  private readonly preset: ChatPreset;
  private readonly settings: ProviderSettings;
  private readonly env: NodeJS.ProcessEnv;
  private listed: RawModel[] = [];

  constructor(preset: ChatPreset, settings: ProviderSettings, env: NodeJS.ProcessEnv) {
    this.preset = preset;
    this.settings = settings;
    this.env = env;
    this.id = preset.id;
    this.label = preset.label;
    this.description = preset.description;
    this.docsUrl = preset.docsUrl;
    this.lead = preset.lead;
    this.fields = preset.keys ? ['apiKey', 'defaultModel'] : preset.baseUrl ? ['baseUrl', 'defaultModel'] : ['baseUrl', 'apiKey', 'defaultModel'];
  }

  private async address(): Promise<string | null> {
    return (await this.settings.get('baseUrl')) ?? this.preset.baseUrl;
  }
  private async sdk(): Promise<OpenAI> {
    const baseURL = await this.address(), apiKey = await this.settings.get('apiKey');
    if (!baseURL) throw new AppError(409, 'No server address is set.', { hint: 'Add one in the settings, under Tools and keys.' });
    if (this.preset.keys && !apiKey) throw new AppError(409, `No key for ${this.label} is set.`, { hint: 'Add one in the settings, under Tools and keys.' });
    return new OpenAI({ baseURL, apiKey: apiKey ?? 'not-needed', maxRetries: 2 });
  }

  async check(): Promise<CheckResult> {
    const { preset: p } = this;
    const todo = (detail: string): CheckResult => ({ state: 'needs_setup', detail, setup: p.setup });
    if (!(await this.address())) return todo('No server address yet.');
    if (p.keys && !(await this.settings.get('apiKey'))) return todo('No API key yet.');
    try {
      const sdk = await this.sdk();
      if (p.proof) await sdk.get(p.proof, { timeout: TIMEOUT, maxRetries: 0 });
      this.listed = (await sdk.models.list({ timeout: p.local ? 4000 : TIMEOUT, maxRetries: 0 })).data as unknown as RawModel[];
      const n = this.listed.length;
      if (p.local && !n) return todo(`${this.label} runs, but it has no model yet.`);
      return { state: 'ready', detail: p.keys ? 'The key works.' : `The server answers and lists ${n} model${n === 1 ? '' : 's'}.`, setup: [] };
    } catch (e) {
      if (p.local && (e as { status?: number }).status === undefined) return todo(`${this.label} is not running on this computer.`);
      return { state: 'error', detail: explain(e), setup: [p.keys ? 'Check the key, then test the connection again.' : 'Check that the server is running and the address ends in /v1.'] };
    }
  }

  async models(): Promise<ModelOption[]> {
    const { preset: p } = this;
    this.listed = (await (await this.sdk()).models.list({ timeout: TIMEOUT })).data as unknown as RawModel[];
    // Where a server says what its models can do, those that cannot use tools are left out.
    const work = this.listed.filter((m) => !p.not?.test(m.id) && (!m.supported_parameters || m.supported_parameters.includes('tools')));
    return work.map((m) => {
      const efforts = m.supported_parameters ? (m.supported_parameters.includes('reasoning') ? COMMON_EFFORTS : []) : (p.efforts?.(m.id) ?? []);
      const free = !!m.pricing && Number(m.pricing.prompt) === 0 && Number(m.pricing.completion) === 0;
      return { id: m.id, label: m.name ?? m.id, ...(free ? { note: 'Free, with limits on how often you may ask.' } : {}), ...(efforts.length ? { efforts } : {}) };
    });
  }

  private async usual(): Promise<string> {
    const set = (await this.settings.get('defaultModel')) ?? this.preset.model;
    if (set) return set;
    // On your own computer the newest model you got is most likely the one you want.
    if (this.preset.local) {
      if (!this.listed.length) await this.models();
      if (this.listed[0]) return this.listed[0].id;
    }
    throw new AppError(400, 'Choose a model for this employee first.');
  }

  private async client(wanted: string | null): Promise<ChatClient> {
    const model = wanted ?? (await this.usual()), base = (await this.address()) ?? '', here = isHere(base);
    const known = this.preset.windows?.[model] ?? this.listed.find((m) => m.id === model)?.context_length ?? null;
    const o: ChatOptions = { free: here, window: this.id === 'ollama' ? () => ollamaWindow(base, model) : known };
    return new ChatClient(await this.sdk(), model, o);
  }

  open(ctx: SessionContext): Promise<AgentSession> {
    return LoopSession.open(ctx, (m) => this.client(m), this.env);
  }

  /** One structured answer. Not every server can be held to a form, so it is described in words as well. */
  async completeJson(prompt: string, schema: Record<string, unknown>, signal: AbortSignal): Promise<unknown> {
    const sdk = await this.sdk(), model = await this.usual();
    const content = `${prompt}\n\nAnswer with one JSON object and nothing else. It has to fit this JSON schema:\n${JSON.stringify(schema)}`;
    const ask = (strict: boolean) => sdk.chat.completions.create({ model, messages: [{ role: 'user', content }], ...(strict ? { response_format: { type: 'json_object' as const } } : {}) }, { signal });
    const r = await ask(true).catch((e: unknown) => {
      const status = (e as { status?: number }).status ?? 0;
      if (status < 400 || status === 401 || status === 403 || status === 429) throw e;
      return ask(false);
    });
    const said = r.choices[0]?.message.content as unknown;
    const text = typeof said === 'string' ? said : Array.isArray(said) ? (said as { text?: string }[]).map((p) => p.text ?? '').join('') : '';
    return JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1));
  }
}

/** How much a model on Ollama remembers depends on how Ollama was started, and it only says so once the model is loaded. */
async function ollamaWindow(base: string, model: string): Promise<number | null> {
  const r = await fetch(`${base.replace(/\/v1\/?$/, '')}/api/ps`, { signal: AbortSignal.timeout(3000) });
  const all = ((await r.json()) as { models?: { name?: string; model?: string; context_length?: number }[] }).models ?? [];
  return all.find((m) => m.name === model || m.model === model || m.name === `${model}:latest`)?.context_length ?? null;
}
