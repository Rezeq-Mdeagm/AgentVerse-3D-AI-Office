import path from 'node:path';
import type { Config } from '../../config.ts';
import { isFile, npmInstall, toolsDir } from '../install.ts';

/** The version this connection was tested with. It is only installed when you ask for it. */
export const CODEX_VERSION = '0.180.0';
export const CODEX_SIZE = 'about 500 MB';

export interface Program {
  command: string;
  args: string[];
}

const viaNode = (js: string): Program => ({ command: process.execPath, args: [js] });
const PACKAGE = path.join('node_modules', '@openai', 'codex', 'bin', 'codex.js');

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

/** Puts Codex into the data folder. Nothing else on the computer changes. */
export const installCodex = (config: Config): Promise<void> => npmInstall(toolsDir(config), `@openai/codex@${CODEX_VERSION}`, 'Codex');
