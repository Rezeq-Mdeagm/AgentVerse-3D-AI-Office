import type { ModelOption, ProviderInfo } from '@agentverse/shared';
import type { SecretBox } from '../auth/secrets.ts';
import type { Config } from '../config.ts';
import type { Db } from '../db/db.ts';
import type { Live } from '../events/live.ts';
import type { Log } from '../lib/log.ts';
import { AppError, errorMessage } from '../lib/errors.ts';
import type { AgentProvider, CheckResult, ProviderSettings } from './types.ts';
import { AnthropicProvider, GeminiProvider, OpenAiProvider } from './api-providers.ts';
import { CHAT_PRESETS, ChatProvider } from './chat-providers.ts';
import { ClaudeAgentProvider } from './claude-agent.ts';
import { CodexProvider } from './codex/codex.ts';
import { AcpProvider } from './acp/provider.ts';
import { ACP_PRESETS } from './acp/presets.ts';

type Field = ProviderInfo['fields'][number]['key'];
const LABEL: Record<Field, { label: string; placeholder: string }> = {
  apiKey: { label: 'API key', placeholder: 'Paste a key' },
  baseUrl: { label: 'Server address', placeholder: 'http://localhost:11434/v1' },
  defaultModel: { label: 'Default model', placeholder: 'Used when an employee has none' },
};
const ENV: Record<string, Partial<Record<Field, string>>> = {
  anthropic: { apiKey: 'ANTHROPIC_API_KEY', baseUrl: 'ANTHROPIC_API_BASE_URL', defaultModel: 'ANTHROPIC_MODEL_DEFAULT' },
  openai: { apiKey: 'OPENAI_API_KEY', baseUrl: 'OPENAI_BASE_URL', defaultModel: 'OPENAI_MODEL_DEFAULT' },
  gemini: { apiKey: 'GEMINI_API_KEY', baseUrl: 'GEMINI_BASE_URL', defaultModel: 'GEMINI_MODEL_DEFAULT' },
  // XAI_API_KEY gives XAI_BASE_URL and XAI_MODEL_DEFAULT, and so on for the others.
  ...Object.fromEntries(CHAT_PRESETS.map((p) => [p.id, { apiKey: p.env, baseUrl: p.env.replace('API_KEY', 'BASE_URL'), defaultModel: p.env.replace('API_KEY', 'MODEL_DEFAULT') }])),
  'claude-agent': { defaultModel: 'CLAUDE_AGENT_MODEL_DEFAULT' },
  codex: { defaultModel: 'CODEX_MODEL_DEFAULT' },
};

/** Every agent runtime the office knows. Add an adapter here to support a new one. */
export class ProviderRegistry {
  private readonly providers = new Map<string, AgentProvider>();
  private readonly status = new Map<string, Pick<ProviderInfo, 'state' | 'detail' | 'setup' | 'checkedAt' | 'action' | 'limits'>>();
  /** Installations and sign-ins that are under way. */
  private readonly preparing = new Set<string>();
  /** Called whenever a tool became ready, or stopped being it. */
  onChecked: (info: ProviderInfo) => void = () => undefined;
  private readonly db: Db;
  private readonly secrets: SecretBox;
  private readonly live: Live;
  private readonly config: Config;
  private readonly log: Log;

  constructor(config: Config, db: Db, secrets: SecretBox, live: Live, log: Log) {
    this.config = config;
    this.db = db;
    this.secrets = secrets;
    this.live = live;
    this.log = log;
    // The order is the one in which a tool is chosen when nobody says which. What runs on your own computer comes last.
    for (const p of [
      new ClaudeAgentProvider(config, this.settingsFor('claude-agent'), log),
      new CodexProvider(config, this.settingsFor('codex'), log),
      new AnthropicProvider(this.settingsFor('anthropic'), config.env),
      new OpenAiProvider(this.settingsFor('openai'), config.env),
      new GeminiProvider(this.settingsFor('gemini'), config.env),
      ...ACP_PRESETS.map((preset) => new AcpProvider(preset, config, log, preset.key ? this.settingsFor(preset.key.from) : null)),
      ...CHAT_PRESETS.map((preset) => new ChatProvider(preset, this.settingsFor(preset.id), config.env)),
    ]) this.register(p);
  }

  register(p: AgentProvider): void {
    this.providers.set(p.id, p);
    this.status.set(p.id, { state: 'checking', detail: 'Not checked yet.', setup: [], checkedAt: null, action: null, limits: [] });
  }

  settingsFor(id: string): ProviderSettings {
    return {
      get: async (field) => {
        const saved = field === 'apiKey' ? await this.secrets.get(`${id}.apiKey`) : ((await this.db.query<{ value: string }>('SELECT value FROM settings WHERE key = $1', [`provider.${id}.${field}`]))[0]?.value ?? null);
        const name = ENV[id]?.[field];
        return saved || (name ? this.config.env[name] : undefined) || null;
      },
    };
  }

  get(id: string): AgentProvider {
    const p = this.providers.get(id);
    if (!p) throw new AppError(400, `There is no provider called ${id}.`);
    return p;
  }
  has(id: string): boolean {
    return this.providers.has(id);
  }
  ids(): string[] {
    return [...this.providers.keys()];
  }
  all(): AgentProvider[] {
    return [...this.providers.values()];
  }
  isReady(id: string): boolean {
    return this.status.get(id)?.state === 'ready';
  }
  /** The tool that is used when nobody says which: the first one that works. */
  usual(): string {
    return this.ids().find((id) => this.isReady(id)) ?? 'claude-agent';
  }

  async info(id: string): Promise<ProviderInfo> {
    const p = this.get(id);
    const settings = this.settingsFor(id);
    const fields = await Promise.all(
      p.fields.map(async (key) => {
        let value: string | null;
        if (key === 'apiKey') {
          const env = ENV[id]?.apiKey ? this.config.env[ENV[id].apiKey] : undefined;
          value = (await this.secrets.hint(`${id}.apiKey`)) ?? (env ? `…${env.slice(-4)} (from the environment)` : null);
        } else value = await settings.get(key);
        return { key, secret: key === 'apiKey', value, ...LABEL[key] };
      }),
    );
    return { id, label: p.label, description: p.description, docsUrl: p.docsUrl, capabilities: p.capabilities, lead: p.lead, fields, defaultModel: p.fields.includes('defaultModel') ? await settings.get('defaultModel') : null, ...this.status.get(id)! };
  }
  infos(): Promise<ProviderInfo[]> {
    return Promise.all(this.ids().map((id) => this.info(id)));
  }

  async check(id: string): Promise<ProviderInfo> {
    const p = this.get(id);
    if (this.preparing.has(id)) return this.info(id);
    // Somebody who works with it should not see it flicker while it is looked at again.
    if (this.status.get(id)!.state !== 'ready') {
      this.status.set(id, { ...this.status.get(id)!, state: 'checking', action: null });
      this.live.upsert('providers', await this.info(id));
    }
    let r: CheckResult;
    try {
      r = await p.check();
    } catch (e) {
      r = { state: 'error', detail: errorMessage(e), setup: [] };
    }
    if (this.preparing.has(id)) return this.info(id);
    this.status.set(id, { action: null, limits: [], ...r, checkedAt: new Date().toISOString() });
    this.log.info({ provider: id, state: r.state }, 'provider checked');
    const info = await this.info(id);
    this.live.upsert('providers', info);
    this.onChecked(info);
    return info;
  }

  /** Installs a tool or signs in to it. The page to open comes back at once, the rest shows up as it happens. */
  async prepare(id: string, kind: 'install' | 'signIn'): Promise<{ url: string | null; text: string }> {
    const p = this.get(id);
    if (!p.prepare || this.status.get(id)!.action?.kind !== kind) throw new AppError(409, `There is nothing to prepare for ${p.label} right now.`, { hint: 'Test the connection first.' });
    const before = this.status.get(id)!;
    const { url, text, done } = await p.prepare(kind);
    const show = async (s: Partial<CheckResult>) => {
      this.status.set(id, { ...before, ...s });
      this.live.upsert('providers', await this.info(id));
    };
    if (kind === 'install') this.preparing.add(id);
    await show(kind === 'install' ? { state: 'checking', detail: text, setup: [], action: null } : { detail: text });
    void done.then(
      () => {
        this.preparing.delete(id);
        return this.check(id);
      },
      async (e: unknown) => {
        this.preparing.delete(id);
        this.log.warn({ provider: id, err: errorMessage(e) }, 'preparing a provider failed');
        await show({ detail: `${before.detail} ${errorMessage(e)}` });
      },
    ).catch((e: unknown) => this.log.warn({ provider: id, err: errorMessage(e) }, 'could not show a provider'));
    return { url, text };
  }
  async checkAll(): Promise<void> {
    await Promise.all(this.ids().map((id) => this.check(id)));
  }

  async configure(id: string, c: { apiKey?: string | null | undefined; baseUrl?: string | undefined; defaultModel?: string | undefined }): Promise<ProviderInfo> {
    const p = this.get(id);
    for (const field of ['apiKey', 'baseUrl', 'defaultModel'] as const) {
      if (c[field] === undefined) continue;
      if (!p.fields.includes(field)) throw new AppError(400, `${p.label} has no ${LABEL[field].label.toLowerCase()} setting.`);
      if (field === 'apiKey') {
        if (c.apiKey) await this.secrets.set(`${id}.apiKey`, c.apiKey);
        else await this.secrets.remove(`${id}.apiKey`);
      } else if (c[field]) await this.db.query('INSERT INTO settings (key, value) VALUES ($1, $2::jsonb) ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = now()', [`provider.${id}.${field}`, JSON.stringify(c[field])]);
      else await this.db.query('DELETE FROM settings WHERE key = $1', [`provider.${id}.${field}`]);
    }
    // A key can open a program as well, such as Gemini CLI with the key for the Gemini API.
    if (c.apiKey !== undefined) for (const other of this.all()) if (other.keyFrom === id) void this.check(other.id).catch((e: unknown) => this.log.warn({ provider: other.id, err: errorMessage(e) }, 'could not check a provider'));
    return this.check(id);
  }

  models(id: string): Promise<ModelOption[]> {
    return this.get(id).models();
  }

  async close(): Promise<void> {
    await Promise.all(this.all().map((p) => p.close?.()));
  }
}
