import { spawn } from 'node:child_process';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import type { Config } from '../config.ts';
import { errorMessage } from '../lib/errors.ts';

/* Agent programs that come from npm can be put into the office's own data folder with one click.
 * Nothing else on the computer changes, and nothing is installed without being asked for. */

export const isFile = async (p: string): Promise<boolean> => (await fs.stat(p).catch(() => null))?.isFile() ?? false;
export const toolsDir = (config: Config): string => path.join(config.dataDir, 'tools');

async function findNpm(): Promise<string | null> {
  const node = path.dirname(process.execPath);
  for (const p of [process.env.npm_execpath ?? '', path.join(node, 'node_modules/npm/bin/npm-cli.js'), path.join(node, '../lib/node_modules/npm/bin/npm-cli.js')]) if (/npm-cli\.c?js$/.test(p) && (await isFile(p))) return p;
  return null;
}

/** `scripts` is only for packages that cannot run before their own install script has put the program in place. */
export async function npmInstall(dir: string, pack: string, name: string, scripts = false): Promise<void> {
  const npm = await findNpm(), bare = pack.replace(/(?<=.)@.*$/, '');
  if (!npm) throw new Error(`npm was not found next to Node.js. Install ${name} yourself with: npm install -g ${bare}`);
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, 'package.json'), '{ "name": "agentverse-tools", "private": true }\n');
  await new Promise<void>((resolve, reject) => {
    const child = spawn(process.execPath, [npm, 'install', '--prefix', dir, '--no-audit', '--no-fund', ...(scripts ? [] : ['--ignore-scripts']), '--save-exact', pack], { cwd: dir, stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true });
    let said = '';
    child.stderr.on('data', (d: Buffer) => (said = (said + d.toString()).slice(-2000)));
    child.on('error', (e) => reject(new Error(errorMessage(e))));
    child.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`npm could not install ${name}. ${said.split('\n').filter((l) => /ERR!|error/i.test(l)).slice(0, 3).join(' ') || `It ended with code ${code}.`}`))));
  });
}
