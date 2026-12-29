import { spawn } from 'node:child_process';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import type { Config } from '../../config.ts';
import { errorMessage } from '../../lib/errors.ts';

/** The version this connection was tested with. It is only installed when you ask for it. */
export const CODEX_VERSION = '0.180.0';
export const CODEX_SIZE = 'about 500 MB';

export interface Program {
  command: string;
  args: string[];
}

const isFile = async (p: string): Promise<boolean> => (await fs.stat(p).catch(() => null))?.isFile() ?? false;
const viaNode = (js: string): Program => ({ command: process.execPath, args: [js] });
const PACKAGE = path.join('node_modules', '@openai', 'codex', 'bin', 'codex.js');
const toolsDir = (config: Config): string => path.join(config.dataDir, 'tools');

/** Your own Codex comes first, so only one version ever works on its files. */
export async function findCodex(config: Config): Promise<Program | null> {
  if (config.codexPath) return /\.[cm]?js$/.test(config.codexPath) ? viaNode(config.codexPath) : { command: config.codexPath, args: [] };
  const PATH = Object.entries(config.shellEnv).find(([k]) => k.toUpperCase() === 'PATH')?.[1] ?? '';
  for (const dir of PATH.split(path.delimiter).filter(Boolean)) {
    if (process.platform !== 'win32') {
      if (await isFile(path.join(dir, 'codex'))) return { command: path.join(dir, 'codex'), args: [] };
    } else if (await isFile(path.join(dir, 'codex.exe'))) return { command: path.join(dir, 'codex.exe'), args: [] };
    // npm puts a batch file there, which needs a shell. The script behind it does not.
    else if ((await isFile(path.join(dir, 'codex.cmd'))) && (await isFile(path.join(dir, PACKAGE)))) return viaNode(path.join(dir, PACKAGE));
  }
  const own = path.join(toolsDir(config), PACKAGE);
  return (await isFile(own)) ? viaNode(own) : null;
}

async function findNpm(): Promise<string | null> {
  const node = path.dirname(process.execPath);
  for (const p of [process.env.npm_execpath ?? '', path.join(node, 'node_modules/npm/bin/npm-cli.js'), path.join(node, '../lib/node_modules/npm/bin/npm-cli.js')]) if (/npm-cli\.c?js$/.test(p) && (await isFile(p))) return p;
  return null;
}

/** Puts Codex into the data folder. Nothing else on the computer changes. */
export async function installCodex(config: Config): Promise<void> {
  const npm = await findNpm();
  if (!npm) throw new Error('npm was not found next to Node.js. Install Codex yourself with: npm install -g @openai/codex');
  const dir = toolsDir(config);
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, 'package.json'), '{ "name": "agentverse-tools", "private": true }\n');
  await new Promise<void>((resolve, reject) => {
    const child = spawn(process.execPath, [npm, 'install', '--prefix', dir, '--no-audit', '--no-fund', '--ignore-scripts', '--save-exact', `@openai/codex@${CODEX_VERSION}`], { cwd: dir, stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true });
    let said = '';
    child.stderr.on('data', (d: Buffer) => (said = (said + d.toString()).slice(-2000)));
    child.on('error', (e) => reject(new Error(errorMessage(e))));
    child.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`npm could not install Codex. ${said.split('\n').filter((l) => /ERR!|error/i.test(l)).slice(0, 3).join(' ') || `It ended with code ${code}.`}`))));
  });
}
