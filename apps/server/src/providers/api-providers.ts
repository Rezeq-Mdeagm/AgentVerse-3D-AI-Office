import Anthropic from '@anthropic-ai/sdk';
import type { ModelInfo } from '@anthropic-ai/sdk/resources/models';
import OpenAI from 'openai';
import { COMMON_EFFORTS, crestFor, type ModelOption, type ProviderCapabilities } from '@agentverse/shared';
import type { AgentProvider, AgentSession, CheckResult, ProviderSettings, SessionContext } from './types.ts';
import { AnthropicClient } from './loop/anthropic.ts';
import { ChatClient, REASONS, ResponsesClient } from './loop/openai.ts';
import { GeminiApi, GeminiClient, geminiJson, geminiModels, geminiWindow } from './loop/gemini.ts';
import { LoopSession, explain } from './loop/session.ts';
import { AppError } from '../lib/errors.ts';

const LOOP: ProviderCapabilities = {
  tools: true,
  interrupt: true,
  pause: 'between-steps',
  resumeSessions: true,
  attachExisting: false,
  observe: false,
  switchModel: true,
  effort: true,
  rename: false,
  compact: false,
  approvals: true,
  asides: true,
  webSearch: true,
};

const TIMEOUT = 15_000;

export class AnthropicProvider implements AgentProvider {
  readonly id = 'anthropic';
  readonly label = 'Claude API';
  readonly description = 'Claude models through the Anthropic API. AgentVerse runs the tools: files, commands and web search.';
  readonly docsUrl = 'https://platform.claude.com/docs/en/home';
  readonly lead = { name: 'Claude API', head: 'bulb' as const, color: crestFor('anthropic').color };
  readonly capabilities = LOOP;
  readonly fields: AgentProvider['fields'] = ['apiKey', 'defaultModel'];
  private readonly settings: ProviderSettings;
  private readonly env: NodeJS.ProcessEnv;
  constructor(settings: ProviderSettings, env: NodeJS.ProcessEnv) {
    this.settings = settings;
    this.env = env;
  }

  private async sdk(): Promise<Anthropic> {
    const apiKey = await this.settings.get('apiKey');
    if (!apiKey) throw new AppError(409, 'No Anthropic API key is set.', { hint: 'Add one in the settings, under Tools and keys.' });
    return new Anthropic({ apiKey, authToken: null, baseURL: (await this.settings.get('baseUrl')) ?? undefined, maxRetries: 3 });
  }

  async check(): Promise<CheckResult> {
    if (!(await this.settings.get('apiKey'))) {
      return {
        state: 'needs_setup',
        detail: 'No API key yet.',
        setup: ['Create a key at https://platform.claude.com/settings/keys', 'Enter it in the settings under Tools and keys, or put ANTHROPIC_API_KEY in the .env file and restart.'],
      };
    }
    try {
      const page = await (await this.sdk()).models.list({ limit: 1 }, { timeout: TIMEOUT, maxRetries: 0 });
      return { state: 'ready', detail: page.data.length ? 'The key works.' : 'The key works, but no models are available to it.', setup: [] };
    } catch (e) {
      return { state: 'error', detail: explain(e), setup: ['Check the key, then test the connection again.'] };
    }
  }

  async models(): Promise<ModelOption[]> {
    const out: ModelOption[] = [];
    for await (const m of (await this.sdk()).models.list({ limit: 100 }, { timeout: TIMEOUT })) {
      if (m.lifecycle === 'retired') continue;
      const e = m.capabilities?.effort, efforts = e?.supported ? (['low', 'medium', 'high', 'xhigh', 'max'] as const).filter((k) => e[k]?.supported) : [];
      out.push({ id: m.id, label: m.display_name, ...(m.lifecycle === 'deprecated' ? { note: 'Being retired' } : {}), ...(efforts.length ? { efforts } : {}) });
    }
    return out;
  }

  private async client(model: string | null): Promise<AnthropicClient> {
    const sdk = await this.sdk();
    const id = model ?? (await this.settings.get('defaultModel')) ?? 'claude-sonnet-5-6';
    const info: ModelInfo | null = await sdk.models.retrieve(id, null, { timeout: TIMEOUT }).catch((e: unknown) => {
      if ((e as { status?: number }).status === 404) throw new AppError(400, `The model ${id} is not available to this API key.`);
      if ((e as { status?: number }).status === 401) throw new AppError(409, explain(e));
      return null;
    });
    return new AnthropicClient(sdk, id, info);
  }

  open(ctx: SessionContext): Promise<AgentSession> {
    return LoopSession.open(ctx, (m) => this.client(m), this.env);
  }

  async completeJson(prompt: string, schema: Record<string, unknown>, signal: AbortSignal): Promise<unknown> {
    const c = await this.client(null);
    const m = await (await this.sdk()).messages.create({ model: c.model, max_tokens: 4000, messages: [{ role: 'user', content: prompt }], output_config: { format: { type: 'json_schema', schema } } }, { signal });
    const text = m.content.find((b) => b.type === 'text');
    return JSON.parse(text?.type === 'text' ? text.text : '');
  }
}

export class OpenAiProvider implements AgentProvider {
  readonly id = 'openai';
  readonly label = 'OpenAI API';
  readonly description = 'GPT models through the OpenAI Responses API. AgentVerse runs the tools: files, commands and web search.';
  readonly docsUrl = 'https://developers.openai.com/api/docs';
  readonly lead = { name: 'OpenAI', head: 'radio' as const, color: crestFor('openai').color };
  readonly capabilities = LOOP;
  readonly fields: AgentProvider['fields'] = ['apiKey', 'defaultModel'];
  private readonly settings: ProviderSettings;
  private readonly env: NodeJS.ProcessEnv;
  constructor(settings: ProviderSettings, env: NodeJS.ProcessEnv) {
    this.settings = settings;
    this.env = env;
  }

  async sdk(): Promise<OpenAI> {
    const apiKey = await this.settings.get('apiKey');
    if (!apiKey) throw new AppError(409, 'No OpenAI API key is set.', { hint: 'Add one in the settings, under Tools and keys.' });
    return new OpenAI({ apiKey, baseURL: (await this.settings.get('baseUrl')) ?? undefined, maxRetries: 3 });
  }

  async check(): Promise<CheckResult> {
    if (!(await this.settings.get('apiKey'))) {
      return {
        state: 'needs_setup',
        detail: 'No API key yet.',
        setup: ['Create a key at https://platform.openai.com/api-keys', 'Enter it in the settings under Tools and keys, or put OPENAI_API_KEY in the .env file and restart.'],
      };
    }
    try {
      await (await this.sdk()).models.list({ timeout: TIMEOUT, maxRetries: 0 });
      return { state: 'ready', detail: 'The key works.', setup: [] };
    } catch (e) {
      return { state: 'error', detail: explain(e), setup: ['Check the key, then test the connection again.'] };
    }
  }

  async models(): Promise<ModelOption[]> {
    const all = await (await this.sdk()).models.list({ timeout: TIMEOUT });
    return all.data
      .filter((m) => /^(gpt-\d|o\d|chat-latest)/.test(m.id) && !/(audio|realtime|transcribe|tts|image|search|instruct|live|embedding|moderation)/.test(m.id))
      .sort((a, b) => b.created - a.created)
      .map((m) => ({ id: m.id, label: m.id, ...(REASONS.test(m.id) ? { efforts: COMMON_EFFORTS } : {}) }));
  }

  open(ctx: SessionContext): Promise<AgentSession> {
    return LoopSession.open(ctx, async (m) => new ResponsesClient(await this.sdk(), m ?? (await this.settings.get('defaultModel')) ?? 'gpt-6.2-sol', ctx.sessionId), this.env);
  }

  async completeJson(prompt: string, schema: Record<string, unknown>, signal: AbortSignal): Promise<unknown> {
    const r = await (await this.sdk()).responses.create(
      { model: (await this.settings.get('defaultModel')) ?? 'gpt-6.2-sol', input: prompt, store: false, text: { format: { type: 'json_schema', name: 'plan', schema, strict: false } } },
      { signal },
    );
    return JSON.parse(r.output_text);
  }
}

export class GeminiProvider implements AgentProvider {
  readonly id = 'gemini';
  readonly label = 'Gemini API';
  readonly description = 'Gemini models through the Google Gemini API. AgentVerse runs the tools: files, commands and web search.';
  readonly docsUrl = 'https://ai.google.dev/gemini-api/docs';
  readonly lead = { name: 'Gemini API', head: 'globe' as const, color: crestFor('gemini').color };
  readonly capabilities = LOOP;
  readonly fields: AgentProvider['fields'] = ['apiKey', 'defaultModel'];
  private readonly settings: ProviderSettings;
  private readonly env: NodeJS.ProcessEnv;
  constructor(settings: ProviderSettings, env: NodeJS.ProcessEnv) {
    this.settings = settings;
    this.env = env;
  }

  private async api(): Promise<GeminiApi> {
    const apiKey = await this.settings.get('apiKey');
    if (!apiKey) throw new AppError(409, 'No Gemini API key is set.', { hint: 'Add one in the settings, under Tools and keys.' });
    return new GeminiApi(apiKey, await this.settings.get('baseUrl'));
  }

  private async model(wanted: string | null): Promise<string> {
    return (wanted ?? (await this.settings.get('defaultModel')) ?? 'gemini-3.8-flash').replace(/^models\//, '');
  }

  async check(): Promise<CheckResult> {
    if (!(await this.settings.get('apiKey'))) {
      return {
        state: 'needs_setup',
        detail: 'No API key yet.',
        setup: ['Create a key at https://aistudio.google.com/apikey', 'Enter it in the settings under Tools and keys, or put GEMINI_API_KEY in the .env file and restart.'],
      };
    }
    try {
      await (await this.api()).json('models?pageSize=1', { signal: AbortSignal.timeout(TIMEOUT), retries: 0 });
      return { state: 'ready', detail: 'The key works.', setup: [] };
    } catch (e) {
      return { state: 'error', detail: explain(e), setup: ['Check the key, then test the connection again.'] };
    }
  }

  async models(): Promise<ModelOption[]> {
    return geminiModels(await this.api(), AbortSignal.timeout(TIMEOUT));
  }

  private async client(wanted: string | null): Promise<GeminiClient> {
    const api = await this.api();
    const id = await this.model(wanted);
    const window = await geminiWindow(api, id, AbortSignal.timeout(TIMEOUT)).catch((e: unknown) => {
      if ((e as { status?: number }).status === 404) throw new AppError(400, `The model ${id} is not available to this API key.`);
      if ((e as { status?: number }).status === 401) throw new AppError(409, explain(e));
      return null;
    });
    return new GeminiClient(api, id, window);
  }

  open(ctx: SessionContext): Promise<AgentSession> {
    return LoopSession.open(ctx, (m) => this.client(m), this.env);
  }

  async completeJson(prompt: string, schema: Record<string, unknown>, signal: AbortSignal): Promise<unknown> {
    return geminiJson(await this.api(), await this.model(null), prompt, schema, signal);
  }
}

export class CompatibleProvider implements AgentProvider {
  readonly id = 'compatible';
  readonly label = 'Other (OpenAI-compatible)';
  readonly description = 'Any server that speaks the Chat Completions protocol, such as Ollama, LM Studio, vLLM, OpenRouter or Groq.';
  readonly docsUrl = null;
  readonly lead = { name: 'Guest', head: 'crate' as const, color: crestFor('compatible').color };
  readonly capabilities = { ...LOOP, webSearch: false };
  readonly fields: AgentProvider['fields'] = ['baseUrl', 'apiKey', 'defaultModel'];
  private readonly settings: ProviderSettings;
  private readonly env: NodeJS.ProcessEnv;
  constructor(settings: ProviderSettings, env: NodeJS.ProcessEnv) {
    this.settings = settings;
    this.env = env;
  }

  private async sdk(): Promise<OpenAI> {
    const baseURL = await this.settings.get('baseUrl');
    if (!baseURL) throw new AppError(409, 'No server address is set.', { hint: 'Add one in the settings, under Tools and keys.' });
    return new OpenAI({ baseURL, apiKey: (await this.settings.get('apiKey')) ?? 'not-needed', maxRetries: 2 });
  }

  async check(): Promise<CheckResult> {
    if (!(await this.settings.get('baseUrl'))) {
      return { state: 'needs_setup', detail: 'No server address yet.', setup: ['Start your model server. For Ollama the address is http://localhost:11434/v1', 'Enter the address, and a key if the server needs one.', 'Choose a model that supports tool calling.'] };
    }
    try {
      const n = (await (await this.sdk()).models.list({ timeout: TIMEOUT, maxRetries: 0 })).data.length;
      return { state: 'ready', detail: `The server answers and lists ${n} model${n === 1 ? '' : 's'}.`, setup: [] };
    } catch (e) {
      return { state: 'error', detail: explain(e), setup: ['Check that the server is running and the address ends in /v1.'] };
    }
  }

  async models(): Promise<ModelOption[]> {
    return (await (await this.sdk()).models.list({ timeout: TIMEOUT })).data.map((m) => ({ id: m.id, label: m.id }));
  }

  open(ctx: SessionContext): Promise<AgentSession> {
    return LoopSession.open(
      ctx,
      async (m) => {
        const model = m ?? (await this.settings.get('defaultModel'));
        if (!model) throw new AppError(400, 'Choose a model for this employee first.');
        return new ChatClient(await this.sdk(), model);
      },
      this.env,
    );
  }
}
