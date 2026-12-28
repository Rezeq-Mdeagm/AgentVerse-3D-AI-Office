import type { ExternalSession, ModelOption, ProviderInfo } from '@agentverse/shared';
import type { SecretBox } from '../auth/secrets.ts';
import type { Config } from '../config.ts';
import type { Db } from '../db/db.ts';
import type { Live } from '../events/live.ts';
import type { Log } from '../lib/log.ts';
import { AppError, errorMessage } from '../lib/errors.ts';
import type { AgentProvider, ProviderSettings } from './types.ts';
import { AnthropicProvider, CompatibleProvider, OpenAiProvider } from './api-providers.ts';
import { ClaudeAgentProvider } from './claude-agent.ts';
import { DemoProvider } from './demo.ts';

type Field = ProviderInfo['fields'][number]['key'];
const LABEL: Record<Field, { label: string; placeholder: string }> = {
  apiKey: { label: 'API key', placeholder: 'Paste a key' },
  baseUrl: { label: 'Server address', placeholder: 'http://localhost:11434/v1' },
  defaultModel: { label: 'Default model', placeholder: 'Used when an employee has none' },
};
const ENV: Record<string, Partial<Record<Field, string>>> = {
  anthropic: { apiKey: 'ANTHROPIC_API_KEY', baseUrl: 'ANTHROPIC_API_BASE_URL', defaultModel: 'ANTHROPIC_MODEL_DEFAULT' },
  openai: { apiKey: 'OPENAI_API_KEY', baseUrl: 'OPENAI_BASE_URL', defaultModel: 'OPENAI_MODEL_DEFAULT' },
  compatible: { apiKey: 'COMPATIBLE_API_KEY', baseUrl: 'COMPATIBLE_BASE_URL', defaultModel: 'COMPATIBLE_MODEL_DEFAULT' },
  'claude-agent': { defaultModel: 'CLAUDE_AGENT_MODEL_DEFAULT' },
};

/** Every agent runtime the office knows. Add an adapter here to support a new one. */
export class ProviderRegistry {
  private readonly providers = new Map<string, AgentProvider>();
  private readonly status = new Map<string, Pick<ProviderInfo, 'state' | 'detail' | 'setup' | 'checkedAt'>>();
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
    for (const p of [
      new ClaudeAgentProvider(config, this.settingsFor('claude-agent'), log),
      new AnthropicProvider(this.settingsFor('anthropic'), config.env),
      new OpenAiProvider(this.settingsFor('openai'), config.env),
      new CompatibleProvider(this.settingsFor('compatible'), config.env),
      new DemoProvider(config.env, config.demoSpeed),
    ]) this.register(p);
  }

  register(p: AgentProvider): void {
    this.providers.set(p.id, p);
    this.status.set(p.id, { state: 'checking', detail: 'Not checked yet.', setup: [], checkedAt: null });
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
  isReady(id: string): boolean {
    return this.status.get(id)?.state === 'ready';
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
    return { id, label: p.label, description: p.description, docsUrl: p.docsUrl, capabilities: p.capabilities, demo: p.demo, fields, defaultModel: p.fields.includes('defaultModel') ? await settings.get('defaultModel') : null, ...this.status.get(id)! };
  }
  all(): Promise<ProviderInfo[]> {
    return Promise.all(this.ids().map((id) => this.info(id)));
  }

  async check(id: string): Promise<ProviderInfo> {
    const p = this.get(id);
    this.status.set(id, { ...this.status.get(id)!, state: 'checking' });
    this.live.upsert('providers', await this.info(id));
    let r: Pick<ProviderInfo, 'state' | 'detail' | 'setup'>;
    try {
      r = await p.check();
    } catch (e) {
      r = { state: 'error', detail: errorMessage(e), setup: [] };
    }
    this.status.set(id, { ...r, checkedAt: new Date().toISOString() });
    this.log.info({ provider: id, state: r.state }, 'provider checked');
    const info = await this.info(id);
    this.live.upsert('providers', info);
    return info;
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
    return this.check(id);
  }

  models(id: string): Promise<ModelOption[]> {
    return this.get(id).models();
  }

  async existingSessions(id: string, limit = 100): Promise<ExternalSession[]> {
    const p = this.get(id);
    if (!p.existingSessions) return [];
    const list = await p.existingSessions(limit);
    const held = await this.db.query<{ provider_session_id: string; id: string }>('SELECT s.provider_session_id, e.id FROM employees e JOIN agent_sessions s ON s.id = e.session_id WHERE e.archived_at IS NULL AND s.provider = $1', [id]);
    const by = new Map(held.map((h) => [h.provider_session_id, h.id]));
    return list.map((s) => ({ ...s, employeeId: by.get(s.id) ?? null }));
  }
}
