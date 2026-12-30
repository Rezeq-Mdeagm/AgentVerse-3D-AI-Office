import { promises as fs } from 'node:fs';
import path from 'node:path';
import { crestFor, type ModelOption, type ProviderCapabilities } from '@agentverse/shared';
import type { Config } from '../../config.ts';
import { AppError, errorMessage } from '../../lib/errors.ts';
import type { Log } from '../../lib/log.ts';
import type { AgentProvider, AgentSession, CheckResult, ProviderSettings, SessionContext } from '../types.ts';
import { AcpConnection, type Launch } from './rpc.ts';
import { AcpSession, type AcpAgent } from './session.ts';
import { OfficeToolsServer } from './office-tools.ts';

/* Agents that are programs of their own and speak the Agent Client Protocol: Gemini CLI,
 * GitHub Copilot CLI, OpenCode, and any other one, given as a command line. */

export interface AcpPreset {
  id: string;
  label: string;
  description: string;
  docsUrl: string | null;
  lead: AgentProvider['lead'];
  /** The program's name on PATH, or null when the command line comes from `commandEnv`. */
  program: string | null;
  args: string[];
  /** A variable that names the program, or for a custom agent its whole command line. */
  commandEnv: string;
  setup: string[];
  signIn: string;
  /** How the program is told which model to use. */
  modelFlag?: string;
}

export const ACP_PRESETS: AcpPreset[] = [
  {
    id: 'gemini-cli',
    label: 'Gemini CLI',
    description: "Google's own coding agent, run on this computer. It works with its own tools and settings.",
    docsUrl: 'https://geminicli.com/docs/cli/acp-mode/',
    lead: { name: 'Gemini', head: 'lens', color: crestFor('gemini-cli').color },
    program: 'gemini',
    args: ['--acp'],
    commandEnv: 'GEMINI_CLI_PATH',
    setup: ['Install Gemini CLI (see the documentation).', 'Run gemini once in a terminal and sign in, or add a Gemini API key under Gemini API.', 'Test the connection again.'],
    signIn: 'Run gemini once in a terminal and sign in, or add a Gemini API key under Gemini API.',
    modelFlag: '--model',
  },
  {
    id: 'copilot',
    label: 'GitHub Copilot CLI',
    description: "GitHub's coding agent, run on this computer with your Copilot plan.",
    docsUrl: 'https://docs.github.com/en/copilot/reference/copilot-cli-reference/acp-server',
    lead: { name: 'Copilot', head: 'visor', color: crestFor('copilot').color },
    program: 'copilot',
    args: ['--acp', '--stdio'],
    commandEnv: 'COPILOT_CLI_PATH',
    setup: ['Install GitHub Copilot CLI (see the documentation).', 'Run copilot once in a terminal and sign in.', 'Test the connection again.'],
    signIn: 'Run copilot once in a terminal and sign in.',
  },
  {
    id: 'opencode',
    label: 'OpenCode',
    description: 'The open source coding agent that works with many model providers, run on this computer.',
    docsUrl: 'https://opencode.ai/docs/acp/',
    lead: { name: 'OpenCode', head: 'braces', color: crestFor('opencode').color },
    program: 'opencode',
    args: ['acp'],
    commandEnv: 'OPENCODE_PATH',
    setup: ['Install OpenCode (see the documentation).', 'Run opencode once in a terminal and connect a model provider.', 'Test the connection again.'],
    signIn: 'Run opencode once in a terminal and connect a model provider.',
  },
  {
    id: 'acp',
    label: 'Another agent (ACP)',
    description: 'Any program that speaks the Agent Client Protocol, such as Goose or Qwen Code, started with the command you set.',
    docsUrl: 'https://agentclientprotocol.com/get-started/agents',
    lead: { name: 'Visitor', head: 'plug', color: crestFor('acp').color },
    program: null,
    args: [],
    commandEnv: 'ACP_COMMAND',
    setup: ['Put the command that starts the agent in ACP mode into the .env file, for example ACP_COMMAND=goose acp', 'Restart AgentVerse.'],
    signIn: 'Sign in to that program once in a terminal.',
  },
];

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

const isFile = async (p: string): Promise<boolean> => (await fs.stat(p).catch(() => null))?.isFile() ?? false;
/** Model names go on a command line, so only the characters model names have are let through. */
const SAFE_MODEL = /^[\w.:/-]{1,100}$/;

/** Where the program is, the way a terminal would find it. */
export async function findProgram(preset: AcpPreset, config: Config, platform = process.platform): Promise<Launch | null> {
  const set = config.env[preset.commandEnv]?.trim();
  if (preset.program === null) return set ? { command: set, args: [], shell: true } : null;
  const viaNode = (js: string): Launch => ({ command: process.execPath, args: [js, ...preset.args] });
  const direct = (p: string): Launch => (/\.[cm]?js$/.test(p) ? viaNode(p) : /\.(cmd|bat)$/i.test(p) ? { command: `"${p}"`, args: preset.args, shell: true } : { command: p, args: preset.args });
  if (set) return (await isFile(set)) ? direct(set) : null;
  const PATH = Object.entries(config.shellEnv).find(([k]) => k.toUpperCase() === 'PATH')?.[1] ?? '';
  const names = platform === 'win32' ? [`${preset.program}.exe`, `${preset.program}.cmd`] : [preset.program];
  for (const dir of PATH.split(path.delimiter).filter(Boolean)) for (const name of names) if (await isFile(path.join(dir, name))) return direct(path.join(dir, name));
  return null;
}

export class AcpProvider implements AgentProvider {
  readonly id: string;
  readonly label: string;
  readonly description: string;
  readonly docsUrl: string | null;
  readonly lead: AgentProvider['lead'];
  readonly capabilities = CAPABILITIES;
  readonly fields: AgentProvider['fields'] = [];
  private readonly preset: AcpPreset;
  private readonly config: Config;
  private readonly log: Log;
  /** The key saved for the Gemini API also signs Gemini CLI in. */
  private readonly geminiKey: ProviderSettings | null;
  private readonly officeTools = new OfficeToolsServer();

  constructor(preset: AcpPreset, config: Config, log: Log, geminiKey: ProviderSettings | null = null) {
    this.preset = preset;
    this.config = config;
    this.log = log;
    this.geminiKey = geminiKey;
    this.id = preset.id;
    this.label = preset.label;
    this.description = preset.description;
    this.docsUrl = preset.docsUrl;
    this.lead = preset.lead;
  }

  private async env(): Promise<NodeJS.ProcessEnv> {
    const key = await this.geminiKey?.get('apiKey');
    return { ...this.config.shellEnv, ...(key ? { GEMINI_API_KEY: key } : {}) };
  }

  private get agent(): AcpAgent {
    return { name: this.label, signIn: this.preset.signIn };
  }

  private async launch(model: string | null): Promise<Launch> {
    const found = await findProgram(this.preset, this.config);
    if (!found) throw new AppError(409, `${this.label} was not found on this computer.`, { hint: this.preset.setup[0]! });
    const flag = this.preset.modelFlag;
    return model && flag && SAFE_MODEL.test(model) ? { ...found, args: [...found.args, flag, model] } : found;
  }

  async check(): Promise<CheckResult> {
    const found = await findProgram(this.preset, this.config);
    if (!found) return { state: 'needs_setup', detail: this.preset.program ? `The command ${this.preset.program} was not found.` : 'No command is set.', setup: this.preset.setup };
    const conn = new AcpConnection(this.label, found, await this.env(), this.config.dataDir, { request: () => Promise.reject(new Error('Not now.')), notify: () => undefined, lost: () => undefined }, this.log);
    try {
      const r = await conn.call('initialize', { protocolVersion: 1, clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false }, clientInfo: { name: 'agentverse', title: 'AgentVerse', version: '0.3.0' } }, 30_000);
      const info = r.agentInfo as { name?: string; version?: string } | undefined;
      return { state: 'ready', detail: `${info?.name ?? this.label}${info?.version ? ` ${info.version}` : ''} answers.`, setup: [] };
    } catch (e) {
      return { state: 'error', detail: errorMessage(e), setup: ['Update the program, then test the connection again.'] };
    } finally {
      await conn.close();
    }
  }

  async models(): Promise<ModelOption[]> {
    return [];
  }

  async open(ctx: SessionContext): Promise<AgentSession> {
    const launch = await this.launch(ctx.model);
    const env = await this.env();
    return AcpSession.open(this.agent, launch, env, ctx, ctx.tools.length ? await this.officeTools.lend(ctx.tools) : null);
  }

  async close(): Promise<void> {
    this.officeTools.close();
  }
}
