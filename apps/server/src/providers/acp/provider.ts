import { promises as fs } from 'node:fs';
import path from 'node:path';
import type { ModelOption, ProviderCapabilities, ProviderInfo } from '@agentverse/shared';
import { isLoopback, type Config } from '../../config.ts';
import { AppError, errorMessage } from '../../lib/errors.ts';
import type { Log } from '../../lib/log.ts';
import { npmInstall, toolsDir } from '../install.ts';
import type { AgentProvider, AgentSession, CheckResult, Prepared, ProviderSettings, SessionContext } from '../types.ts';
import { AcpConnection, enter, greet, notSignedIn, type AcpHandlers, type Launch, type Params } from './rpc.ts';
import { AcpSession, type AcpAgent } from './session.ts';
import { OfficeToolsServer } from './office-tools.ts';
import { Options } from './options.ts';
import type { AcpPreset } from './presets.ts';
import { findProgram, ownFolder, signIn } from './program.ts';

const CAPABILITIES: ProviderCapabilities = {
  tools: true,
  interrupt: true,
  pause: false,
  resumeSessions: true,
  attachExisting: false,
  observe: false,
  switchModel: false,
  effort: false,
  rename: false,
  compact: false,
  approvals: true,
  asides: false,
  webSearch: true,
};

/** Model names go on a command line, so only the characters model names have are let through. */
const SAFE_MODEL = /^[\w.:/-]{1,100}$/;
const nobody: AcpHandlers = { request: () => Promise.reject(new Error('Not now.')), notify: () => undefined, lost: () => undefined };

/** An agent that is a program of its own: Gemini CLI, Antigravity, GitHub Copilot, OpenCode and others. */
export class AcpProvider implements AgentProvider {
  readonly id: string;
  readonly label: string;
  readonly description: string;
  readonly docsUrl: string | null;
  readonly lead: AgentProvider['lead'];
  readonly fields: AgentProvider['fields'] = [];
  /** Another connection whose saved key opens this program too. */
  readonly keyFrom: string | null;
  private readonly preset: AcpPreset;
  private readonly config: Config;
  private readonly log: Log;
  private readonly key: ProviderSettings | null;
  private readonly officeTools = new OfficeToolsServer();
  /** What the program offered when it was last looked at. */
  private known: Options | null = null;
  /** Sign-ins that wait for somebody. They end with the office. */
  private readonly waiting = new Set<() => void>();

  constructor(preset: AcpPreset, config: Config, log: Log, key: ProviderSettings | null = null) {
    this.preset = preset;
    this.config = config;
    this.log = log;
    this.key = key;
    this.keyFrom = preset.key?.from ?? null;
    this.id = preset.id;
    this.label = preset.label;
    this.description = preset.description;
    this.docsUrl = preset.docsUrl;
    this.lead = preset.lead;
  }

  /** Programs differ in what they let others change, so this is known once one has answered. */
  get capabilities(): ProviderCapabilities {
    return { ...CAPABILITIES, switchModel: !!this.known?.offers('model'), effort: !!this.known?.offers('effort') };
  }

  private async env(): Promise<{ env: NodeJS.ProcessEnv; hasKey: boolean }> {
    const { key, env } = this.preset, saved = key ? await this.key?.get('apiKey') : null;
    const all = { ...this.config.shellEnv, ...(key && saved ? { [key.env]: saved } : {}) };
    return { env: { ...all, ...env?.(all) }, hasKey: !!key && !!all[key.env] };
  }

  /** The command that starts it as an agent. */
  private async program(): Promise<Launch | null> {
    const found = await findProgram(this.preset, this.config);
    return found && { ...found, args: [...found.args, ...this.preset.args] };
  }

  /** An empty folder, for short visits that are about nothing in particular. */
  private async nowhere(): Promise<string> {
    const dir = path.join(toolsDir(this.config), 'empty');
    await fs.mkdir(dir, { recursive: true });
    return dir;
  }

  private get action(): ProviderInfo['action'] {
    const { npm } = this.preset;
    return npm ? { kind: 'install', label: `Install ${this.label}`, note: `Downloads the program into AgentVerse’s data folder. It needs ${npm.size} of disk space.` } : null;
  }
  private get signInAction(): ProviderInfo['action'] {
    const { login } = this.preset;
    // Without an address that can be passed on, the page opens on the computer where the office runs.
    return login && (!login.opens || isLoopback(this.config.host)) ? { kind: 'signIn', label: login.label, note: login.note } : null;
  }

  async check(): Promise<CheckResult> {
    const found = await this.program();
    if (!found) return { state: 'needs_setup', detail: this.preset.program ? `${this.label} is not installed on this computer.` : 'No command is set.', setup: this.preset.setup, action: this.action };
    const cwd = await this.nowhere(), { env, hasKey } = await this.env();
    const conn = new AcpConnection(this.label, found, env, cwd, nobody, this.log);
    try {
      const hello = await greet(conn, false), info = hello.agentInfo as { name?: string; version?: string } | undefined;
      try {
        this.known = new Options(await this.visit(conn, hello, hasKey, cwd));
      } catch (e) {
        if (!notSignedIn(e)) throw e;
        return { state: 'needs_setup', detail: `${this.label} is installed, but nobody is signed in.`, setup: [this.preset.signIn], action: this.signInAction };
      }
      return { state: 'ready', detail: `${info?.name ?? this.label}${info?.version ? ` ${info.version}` : ''} answers.`, setup: [] };
    } catch (e) {
      return { state: 'error', detail: errorMessage(e), setup: [this.preset.signIn, 'Update the program if it is an old one, then test the connection again.'] };
    } finally {
      await conn.close();
    }
  }

  /** Only an open session shows whether somebody is signed in and which models there are. One empty session
   *  serves every visit, so the program's own list does not fill up with them. */
  private async visit(conn: AcpConnection, hello: Params, hasKey: boolean, cwd: string): Promise<Params | null> {
    const caps = (hello.agentCapabilities ?? {}) as Params, sessions = (caps.sessionCapabilities ?? {}) as Params;
    const open = (method: string, params: Params) => enter(conn, hello, hasKey, () => conn.call<Params | null>(method, { ...params, cwd, mcpServers: [] }, 60_000));
    const note = path.join(toolsDir(this.config), `${this.id}.visit`), last = await fs.readFile(note, 'utf8').catch(() => null);
    const again = sessions.resume ? 'session/resume' : caps.loadSession ? 'session/load' : null;
    if (last && again) {
      const r = await open(again, { sessionId: last }).catch((e: unknown) => {
        if (notSignedIn(e)) throw e;
        return null;
      });
      if (r) return r;
    }
    const r = await open('session/new', {});
    if (sessions.delete) await conn.call('session/delete', { sessionId: r?.sessionId }, 10_000).catch(() => undefined);
    else if (r?.sessionId) await fs.writeFile(note, String(r.sessionId)).catch(() => undefined);
    return r;
  }

  async prepare(kind: 'install' | 'signIn'): Promise<Prepared> {
    const { npm, login } = this.preset;
    if (kind === 'install' && npm) return { url: null, text: `Installing ${this.label}. This can take a few minutes.`, done: npmInstall(ownFolder(this.preset, this.config), `${npm.name}@${npm.version}`, this.label, npm.scripts) };
    const found = await findProgram(this.preset, this.config);
    if (!found || !login) throw new AppError(409, `${this.label} cannot be prepared from here.`, { hint: this.preset.signIn });
    return signIn(this.preset, found, (await this.env()).env, await this.nowhere(), this.waiting);
  }

  async models(): Promise<ModelOption[]> {
    return this.known?.models() ?? [];
  }

  async open(ctx: SessionContext): Promise<AgentSession> {
    const found = await this.program();
    if (!found) throw new AppError(409, `${this.label} was not found on this computer.`, { hint: 'Install it in the settings, under Tools and keys.' });
    const flag = this.preset.modelFlag;
    const launch = ctx.model && flag && SAFE_MODEL.test(ctx.model) ? { ...found, args: [...found.args, flag, ctx.model] } : found;
    const { env, hasKey } = await this.env();
    const agent: AcpAgent = { name: this.label, signIn: this.preset.signIn, hasKey };
    return AcpSession.open(agent, launch, env, ctx, ctx.tools.length ? await this.officeTools.lend(ctx.tools) : null);
  }

  /** One answer in a conversation of its own, in an empty folder, where nothing may be changed. */
  async completeJson(prompt: string, schema: Record<string, unknown>, signal: AbortSignal): Promise<unknown> {
    const found = await this.program();
    if (!found) throw new AppError(409, `${this.label} was not found on this computer.`);
    const cwd = await this.nowhere(), { env, hasKey } = await this.env();
    let text = '';
    const conn = new AcpConnection(this.label, found, env, cwd, {
      request: (method) => (method === 'session/request_permission' ? Promise.resolve({ outcome: { outcome: 'cancelled' } }) : Promise.reject(new Error('Only an answer is wanted here.'))),
      notify: (method, p) => {
        const u = p.update as Params | undefined;
        if (method === 'session/update' && u?.sessionUpdate === 'agent_message_chunk' && u.content?.type === 'text') text += String(u.content.text ?? '');
      },
      lost: () => undefined,
    }, this.log);
    const stop = () => void conn.close();
    signal.addEventListener('abort', stop, { once: true });
    try {
      const hello = await greet(conn, false);
      const r = await enter(conn, hello, hasKey, () => conn.call('session/new', { cwd, mcpServers: [] }, 60_000)), sessionId = String(r.sessionId);
      const o = new Options(r), calm = o.change('mode', o.modeFor('plan'));
      if (calm) await conn.call(calm[0], { sessionId, ...calm[1] }).catch(() => undefined);
      text = '';
      await conn.call('session/prompt', { sessionId, prompt: [{ type: 'text', text: `${prompt}\n\nUse no tools. Answer with one JSON object and nothing else. It has to fit this JSON schema:\n${JSON.stringify(schema)}` }] }, null);
      if ((hello.agentCapabilities?.sessionCapabilities as Params | undefined)?.delete) await conn.call('session/delete', { sessionId }, 10_000).catch(() => undefined);
      return JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1));
    } finally {
      signal.removeEventListener('abort', stop);
      await conn.close();
    }
  }

  async close(): Promise<void> {
    for (const stop of this.waiting) stop();
    this.officeTools.close();
  }
}
