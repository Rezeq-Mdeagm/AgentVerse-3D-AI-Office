import { crestFor } from '@agentverse/shared';
import type { AgentProvider } from '../types.ts';

/* The agents that are programs of their own and speak the Agent Client Protocol.
 * Everything the office has to know about one of them is in its entry here. */

export interface AcpPreset {
  id: string;
  label: string;
  description: string;
  docsUrl: string | null;
  lead: AgentProvider['lead'];
  /** The program's name on PATH, or null when the command line comes from `commandEnv`. */
  program: string | null;
  /** What makes it speak the protocol. */
  args: string[];
  /** A variable that names the program, or for a custom agent its whole command line. */
  commandEnv: string;
  /** Where its own installer puts it, which is not always on the PATH. `~` is the home folder. */
  places?: string[];
  /** Lets the office install it with one click. The version is the one this connection was tested with, or a later one that fits it. */
  npm?: { name: string; version: string; size: string; scripts?: boolean };
  setup: string[];
  /** What to do when nobody is signed in. */
  signIn: string;
  /** A command that signs somebody in. With `opens`, it opens the browser itself. Otherwise it prints an address and a code. */
  login?: { args: string[]; label: string; note: string; opens?: boolean };
  /** A key that is saved for another connection and opens this program too. */
  key?: { from: string; env: string };
  /** How the program is told which model to use when it starts. Most offer a list once a session is open. */
  modelFlag?: string;
  /** Settings it is started with, so that it asks the office before it changes something. */
  env?: (env: NodeJS.ProcessEnv) => Record<string, string>;
}

const windows = process.platform === 'win32';

/** OpenCode changes files and runs commands without asking unless its settings say otherwise. Here the office decides, so it has to ask. */
function openCodeAsks(env: NodeJS.ProcessEnv): Record<string, string> {
  let own: Record<string, unknown> = {};
  try {
    own = JSON.parse(env.OPENCODE_CONFIG_CONTENT ?? '{}') as Record<string, unknown>;
  } catch {
    /* Not readable for OpenCode either. */
  }
  return { OPENCODE_CONFIG_CONTENT: JSON.stringify({ ...own, permission: { ...(own.permission as object | undefined), edit: 'ask', bash: 'ask' } }) };
}

export const ACP_PRESETS: AcpPreset[] = [
  {
    id: 'antigravity',
    label: 'Gemini (Antigravity)',
    description: 'Gemini with your own Google account, through Google’s agent program Antigravity on this computer. No API key is needed.',
    docsUrl: 'https://antigravity.google/docs/cli/acp',
    lead: { name: 'Gemini', head: 'star', color: crestFor('antigravity').color },
    program: 'agy',
    args: ['acp'],
    commandEnv: 'ANTIGRAVITY_PATH',
    places: windows ? ['%LOCALAPPDATA%\\agy\\bin'] : ['~/.local/bin'],
    setup: [
      windows ? 'Install it in PowerShell with: `irm https://antigravity.google/cli/install.ps1 | iex`' : 'Install it in a terminal with: `curl -fsSL https://antigravity.google/cli/install.sh | bash`',
      'Sign in with your Google account: `agy login`',
      'Test the connection again.',
    ],
    signIn: 'Sign in with your Google account, here or in a terminal with: `agy login`',
    login: { args: ['login'], label: 'Sign in with Google', note: 'Opens Google’s sign-in page in your browser. The sign-in is kept by Antigravity, in your user folder.', opens: true },
  },
  {
    id: 'gemini-cli',
    label: 'Gemini CLI',
    description: 'Google’s open source coding agent, run on this computer. It needs a Gemini API key or a company licence.',
    docsUrl: 'https://geminicli.com/docs/cli/acp-mode/',
    lead: { name: 'Gemini CLI', head: 'lens', color: crestFor('gemini-cli').color },
    program: 'gemini',
    args: ['--acp'],
    commandEnv: 'GEMINI_CLI_PATH',
    npm: { name: '@google/gemini-cli', version: '^0.74.1', size: 'about 125 MB' },
    setup: ['Install it here with the button, or yourself with: `npm install -g @google/gemini-cli`', 'Save a Gemini API key under Gemini API. This program uses it too.'],
    signIn: 'Save a Gemini API key under Gemini API. With a company licence, run `gemini` once in a terminal and sign in there.',
    key: { from: 'gemini', env: 'GEMINI_API_KEY' },
    modelFlag: '--model',
  },
  {
    id: 'copilot',
    label: 'GitHub Copilot',
    description: 'GitHub’s coding agent, run on this computer with your Copilot plan. It offers models from several makers.',
    docsUrl: 'https://docs.github.com/en/copilot/reference/copilot-cli-reference/acp-server',
    lead: { name: 'Copilot', head: 'visor', color: crestFor('copilot').color },
    program: 'copilot',
    args: ['--acp', '--stdio'],
    commandEnv: 'COPILOT_CLI_PATH',
    npm: { name: '@github/copilot', version: '^1.0.129', size: 'about 250 MB' },
    setup: ['Install it here with the button, or yourself with: `npm install -g @github/copilot`', 'Sign in with your GitHub account.'],
    signIn: 'Sign in with the button, or in a terminal with: `copilot login`',
    login: { args: ['login', '--device-code'], label: 'Sign in with GitHub', note: 'Opens GitHub’s page for signing in a device. The sign-in is kept by Copilot, in your user folder.' },
  },
  {
    id: 'grok-cli',
    label: 'Grok Build',
    description: 'xAI’s coding agent, run on this computer with your Grok plan or an xAI key.',
    docsUrl: 'https://docs.grok.com/build/cli/headless-scripting',
    lead: { name: 'Grok Build', head: 'rocket', color: crestFor('grok-cli').color },
    program: 'grok',
    args: ['agent', 'stdio'],
    commandEnv: 'GROK_CLI_PATH',
    places: ['~/.grok/bin'],
    npm: { name: '@xai-official/grok', version: '^1.0.122', size: 'about 290 MB' },
    setup: ['Install it here with the button, or yourself with: `npm install -g @xai-official/grok`', 'Sign in with your Grok account, or save an xAI key under Grok API. This program uses it too.'],
    signIn: 'Sign in with the button, or in a terminal with: `grok login`. A key saved under Grok API works as well.',
    login: { args: ['login', '--device-auth'], label: 'Sign in with Grok', note: 'Opens xAI’s page for signing in a device. The sign-in is kept by Grok Build, in your user folder.' },
    key: { from: 'grok', env: 'XAI_API_KEY' },
  },
  {
    id: 'qwen',
    label: 'Qwen Code',
    description: 'Alibaba’s open source coding agent, run on this computer with the models you connect to it.',
    docsUrl: 'https://qwenlm.github.io/qwen-code-docs/',
    lead: { name: 'Qwen', head: 'lantern', color: crestFor('qwen').color },
    program: 'qwen',
    args: ['--acp'],
    commandEnv: 'QWEN_CODE_PATH',
    npm: { name: '@qwen-code/qwen-code', version: '^0.36.0', size: 'about 290 MB' },
    setup: ['Install it here with the button, or yourself with: `npm install -g @qwen-code/qwen-code`', 'Run `qwen` once in a terminal and connect a model with /auth.'],
    signIn: 'Run `qwen` once in a terminal and connect a model with /auth. Then test the connection again.',
  },
  {
    id: 'opencode',
    label: 'OpenCode',
    description: 'The open source coding agent that works with almost every model. It comes with free models, so you can start without any account.',
    docsUrl: 'https://opencode.ai/docs/acp/',
    lead: { name: 'OpenCode', head: 'braces', color: crestFor('opencode').color },
    program: 'opencode',
    args: ['acp'],
    commandEnv: 'OPENCODE_PATH',
    places: ['~/.opencode/bin'],
    npm: { name: 'opencode-ai', version: '^1.19.6', size: 'about 415 MB', scripts: true },
    setup: ['Install it here with the button, or yourself with: `npm install -g opencode-ai`', 'For more than the free models, connect your own accounts with: `opencode auth login`'],
    signIn: 'Connect a model in a terminal with: `opencode auth login`',
    env: openCodeAsks,
  },
  {
    id: 'acp',
    label: 'Another agent (ACP)',
    description: 'Any other program that speaks the Agent Client Protocol, such as Goose, Kimi or Cline, started with the command you set.',
    docsUrl: 'https://agentclientprotocol.com/get-started/agents',
    lead: { name: 'Visitor', head: 'plug', color: crestFor('acp').color },
    program: null,
    args: [],
    commandEnv: 'ACP_COMMAND',
    setup: ['Put the command that starts the agent in ACP mode into the .env file, for example: `ACP_COMMAND=goose acp`', 'Restart AgentVerse.'],
    signIn: 'Sign in to that program once in a terminal.',
  },
];
