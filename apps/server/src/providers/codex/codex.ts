import { crestFor, type ModelOption, type ProviderCapabilities, type ProviderInfo } from '@agentverse/shared';
import { isLoopback, type Config } from '../../config.ts';
import { AppError, errorMessage } from '../../lib/errors.ts';
import type { Log } from '../../lib/log.ts';
import type { AgentProvider, AgentSession, CheckResult, Prepared, ProviderEvent, ProviderSettings, SessionContext, StoredSession } from '../types.ts';
import { titleFrom } from '../pictures.ts';
import { CODEX_SIZE, findCodex, installCodex } from './program.ts';
import { strictSchema, withoutNulls } from '../strict.ts';
import { CodexServer, type Params } from './rpc.ts';
import { CodexSession, askOnce, type CodexDefaults } from './session.ts';
import { CodexTranslator } from './translate.ts';

/** How many of the latest turns of a stored thread are brought in. */
const PAST_TURNS = 60;
const SIGN_IN_MS = 10 * 60_000;
const iso = (seconds: number): string => new Date(seconds * 1000).toISOString();

const INSTALL: NonNullable<ProviderInfo['action']> = { kind: 'install', label: 'Install Codex', note: `Downloads OpenAI’s Codex program into AgentVerse’s data folder. It needs ${CODEX_SIZE} of disk space.` };
const SIGN_IN: NonNullable<ProviderInfo['action']> = { kind: 'signIn', label: 'Sign in with ChatGPT', note: 'Opens OpenAI’s sign-in page in your browser. The sign-in is kept by Codex, in your user folder.' };

/** OpenAI's coding agent, driven through its app server: the same interface that its editor extensions use. */
export class CodexProvider implements AgentProvider {
  readonly id = 'codex';
  readonly label = 'ChatGPT (Codex)';
  readonly description = 'Runs OpenAI’s Codex on this computer, with your ChatGPT plan, your own settings and your AGENTS.md files.';
  readonly docsUrl = 'https://developers.openai.com/codex';
  readonly lead = { name: 'ChatGPT', head: 'bubble' as const, color: crestFor('codex').color };
  readonly fields: AgentProvider['fields'] = ['defaultModel'];
  readonly capabilities: ProviderCapabilities = { tools: true, interrupt: true, pause: false, resumeSessions: true, attachExisting: true, observe: false, switchModel: true, effort: true, rename: true, compact: true, approvals: true, asides: true, webSearch: true };
  private readonly config: Config;
  private readonly settings: ProviderSettings;
  private readonly log: Log;
  private running: Promise<CodexServer> | null = null;
  private known: (ModelOption & { isDefault: boolean })[] | null = null;
  private limits: ProviderInfo['limits'] = [];

  constructor(config: Config, settings: ProviderSettings, log: Log) {
    this.config = config;
    this.settings = settings;
    this.log = log.child({ part: 'codex' });
  }

  private async server(): Promise<CodexServer> {
    const now = this.running, s = await now?.catch(() => null);
    if (s && !s.dead) return s;
    if (this.running !== now) return this.server();
    return (this.running = this.launch());
  }
  private async launch(): Promise<CodexServer> {
    const program = await findCodex(this.config);
    if (!program) throw new AppError(409, 'Codex is not installed on this computer.', { hint: 'Install it in the settings, under Your AIs.' });
    const env = { ...this.config.shellEnv, ...(this.config.env.CODEX_HOME ? { CODEX_HOME: this.config.env.CODEX_HOME } : {}) };
    const s = await CodexServer.start(program, env, this.config.dataDir, this.log);
    s.listen((method, p) => {
      if (method === 'account/rateLimits/updated') this.limits = limitsOf(p.rateLimits) ?? this.limits;
    });
    return s;
  }
  async close(): Promise<void> {
    const s = await this.running?.catch(() => null);
    this.running = null;
    await s?.close();
  }

  async check(): Promise<CheckResult> {
    if (!(await findCodex(this.config))) return { state: 'needs_setup', detail: 'Codex is not installed on this computer.', setup: ['Install it here with the button, or yourself with: npm install -g @openai/codex', 'Then sign in with your ChatGPT account.'], action: INSTALL };
    try {
      const s = await this.server();
      const { account, requiresOpenaiAuth } = await s.call<{ account: { type: string; email?: string | null; planType?: string } | null; requiresOpenaiAuth: boolean }>('account/read', { refreshToken: false });
      if (!account && requiresOpenaiAuth) return { state: 'needs_setup', detail: 'Codex is installed, but nobody is signed in.', setup: ['Sign in with the button, or run "codex login" in a terminal.'], action: SIGN_IN };
      await this.loadModels(s);
      if (account?.type === 'chatgpt') await s.call('account/rateLimits/read', {}, 10_000).then((r) => (this.limits = limitsOf(r.rateLimits) ?? this.limits), () => undefined);
      const who = !account ? 'It uses the model service from your Codex settings' : account.type === 'chatgpt' ? `Signed in as ${account.email ?? 'your ChatGPT account'}${account.planType && account.planType !== 'unknown' ? ` (${account.planType})` : ''}` : account.type === 'apiKey' ? 'Signed in with an API key' : `Signed in through ${account.type}`;
      return { state: 'ready', detail: `Codex is ready. ${who}.`, setup: [], limits: this.limits };
    } catch (e) {
      const text = errorMessage(e);
      this.log.warn({ err: text }, 'codex check failed');
      return { state: 'error', detail: text, setup: ['Check that Codex runs in a terminal on this computer: codex --version', 'This connection was made for version 0.180 and newer. Update an older one with: npm install -g @openai/codex@latest'] };
    }
  }

  async prepare(kind: 'install' | 'signIn'): Promise<Prepared> {
    if (kind === 'install') return { url: null, text: 'Installing Codex. This takes a few minutes.', done: installCodex(this.config) };
    const s = await this.server();
    // The page sends its answer to this computer, so from another one a code is needed instead.
    const here = isLoopback(this.config.host);
    let off = () => {};
    const done = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Nobody signed in within ten minutes.')), SIGN_IN_MS);
      timer.unref();
      off = s.listen((method, p) => {
        if (method !== 'account/login/completed') return;
        clearTimeout(timer);
        off();
        p.success ? resolve() : reject(new Error(p.error ?? 'The sign-in did not work.'));
      });
    });
    done.catch(() => off());
    const r = await s.call('account/login/start', { type: here ? 'chatgpt' : 'chatgptDeviceCode' }).catch((e: unknown) => {
      off();
      throw new AppError(502, `Codex could not start the sign-in: ${errorMessage(e)}`);
    });
    return { url: (r.authUrl ?? r.verificationUrl) as string, text: here ? 'Finish signing in on the page that opened.' : `Enter this code on the page that opened: ${r.userCode}`, done };
  }

  private async loadModels(s: CodexServer): Promise<void> {
    const r = await s.call<{ data: Params[] }>('model/list', {});
    this.known = r.data.filter((m) => !m.hidden).map((m) => ({
      id: m.model as string, label: m.displayName as string, note: m.description as string, isDefault: m.isDefault === true,
      ...(m.supportedReasoningEfforts?.length ? { efforts: (m.supportedReasoningEfforts as { reasoningEffort: string }[]).map((e) => e.reasoningEffort), defaultEffort: m.defaultReasoningEffort as string } : {}),
    }));
  }
  async models(): Promise<ModelOption[]> {
    if (!this.known) await this.loadModels(await this.server());
    return this.known!.map(({ isDefault: _drop, ...m }) => m);
  }
  private async defaults(): Promise<CodexDefaults> {
    const own = await this.settings.get('defaultModel');
    const first = () => this.known?.find((m) => m.isDefault)?.id ?? null;
    return { model: own ?? first(), effortOf: (model) => this.known?.find((m) => m.id === (model ?? first()))?.defaultEffort ?? null };
  }

  async open(ctx: SessionContext): Promise<AgentSession> {
    return CodexSession.open(await this.server(), { ...ctx, model: ctx.model ?? (await this.settings.get('defaultModel')) }, await this.defaults());
  }

  async existingSessions(limit: number): Promise<StoredSession[]> {
    const s = await this.server(), out: StoredSession[] = [];
    let cursor: string | null = null;
    do {
      const r: Params = await s.call('thread/list', { limit: Math.min(100, limit - out.length), cursor, sortKey: 'updated_at', sourceKinds: ['cli', 'vscode', 'exec', 'appServer'], modelProviders: [] });
      for (const t of r.data as Params[]) {
        out.push({ id: t.id, title: titleFrom(t.name || t.preview || 'Untitled session'), cwd: t.cwd || null, gitBranch: t.gitInfo?.branch ?? null, lastModified: iso(t.updatedAt), sizeBytes: null, archived: false, byProgram: t.source === 'exec' });
      }
      cursor = r.nextCursor;
    } while (cursor && out.length < limit);
    return out;
  }

  async readPast(id: string, cwd: string, since: number | null, emit: (e: ProviderEvent, at: string) => void): Promise<void> {
    const s = await this.server();
    const r = await s.call('thread/turns/list', { threadId: id, limit: PAST_TURNS, sortDirection: 'desc', itemsView: 'full' }, 90_000);
    let at = new Date().toISOString();
    const t = new CodexTranslator(cwd, (e) => emit(e, at));
    for (const turn of (r.data as Params[]).reverse()) for (const item of turn.items as Params[]) {
      const ms = (item.completedAtMs ?? item.startedAtMs ?? (turn.completedAt ?? turn.startedAt ?? 0) * 1000) as number;
      if (since !== null && ms && ms <= since) continue;
      if (ms) at = new Date(ms).toISOString();
      t.stored(item);
    }
  }

  async rename(id: string, title: string): Promise<void> {
    await (await this.server()).call('thread/name/set', { threadId: id, name: title });
  }

  async completeJson(prompt: string, schema: Record<string, unknown>, signal: AbortSignal, quick = false): Promise<unknown> {
    const s = await this.server(), model = await this.settings.get('defaultModel');
    const { thread } = await s.call('thread/start', { cwd: this.config.dataDir, ephemeral: true, approvalPolicy: 'never', sandbox: 'read-only', ...(model ? { model } : {}) });
    const text = await askOnce(s, thread.id, prompt, { signal, more: { outputSchema: strictSchema(schema), ...(quick ? { effort: 'low' } : {}) } });
    return withoutNulls(JSON.parse(text));
  }
}

function limitsOf(r: Params | null | undefined): ProviderInfo['limits'] | null {
  if (!r?.primary && !r?.secondary) return null;
  const label = (mins: number | null) => (!mins ? 'Limit' : mins >= 1440 ? `${Math.round(mins / 1440)} days` : `${Math.round(mins / 60)} hours`);
  return [r.primary, r.secondary].filter(Boolean).map((w: Params) => ({ label: label(w.windowDurationMins), usedPercent: w.usedPercent, resetsAt: w.resetsAt ? iso(w.resetsAt) : null }));
}
