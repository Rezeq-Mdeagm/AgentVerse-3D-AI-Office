import { spawn } from 'node:child_process';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Config } from '../../config.ts';
import { AppError } from '../../lib/errors.ts';
import { isFile, toolsDir } from '../install.ts';
import type { Prepared } from '../types.ts';
import type { AcpPreset } from './presets.ts';
import type { Launch } from './rpc.ts';

const SIGN_IN_MS = 10 * 60_000;

/** Folders that a terminal knows and that a program started from an icon often does not. */
const USUAL = process.platform === 'win32' ? ['%APPDATA%\\npm'] : ['~/.local/bin', '~/.npm-global/bin', '~/.bun/bin', '/opt/homebrew/bin', '/usr/local/bin'];

/** The folder in which the office installs a program itself. */
export const ownFolder = (preset: AcpPreset, config: Config): string => path.join(toolsDir(config), preset.id);

const viaNode = (js: string): Launch => ({ command: process.execPath, args: [js] });

/** An npm package says itself which file to start. Scripts run with our own Node.js, so Windows needs no shell in between. */
async function fromPackage(root: string, preset: AcpPreset): Promise<Launch | null> {
  if (!preset.npm) return null;
  const dir = path.join(root, 'node_modules', ...preset.npm.name.split('/'));
  const { bin } = JSON.parse(await fs.readFile(path.join(dir, 'package.json'), 'utf8').catch(() => '{}')) as { bin?: string | Record<string, string> };
  const entry = typeof bin === 'string' ? bin : bin?.[preset.program ?? ''];
  if (!entry) return null;
  const file = path.join(dir, entry);
  if (!(await isFile(file))) return null;
  if (/\.[cm]?js$/.test(file)) return viaNode(file);
  const h = await fs.open(file);
  const head = (await h.read(Buffer.alloc(64), 0, 64, 0).finally(() => h.close())).buffer.toString('latin1');
  return /^#!.*\bnode\b/.test(head) ? viaNode(file) : { command: file, args: [] };
}

/** Where the program is, the way a terminal would find it. What makes it speak the protocol is added later. */
export async function findProgram(preset: AcpPreset, config: Config, platform: NodeJS.Platform = process.platform): Promise<Launch | null> {
  const set = config.env[preset.commandEnv]?.trim();
  if (preset.program === null) return set ? { command: set, args: [], shell: true } : null;
  const direct = (p: string): Launch => (/\.[cm]?js$/.test(p) ? viaNode(p) : /\.(cmd|bat)$/i.test(p) ? { command: `"${p}"`, args: [], shell: true } : { command: p, args: [] });
  if (set) return (await isFile(set)) ? direct(set) : null;
  const env = new Map(Object.entries(config.shellEnv).map(([k, v]) => [k.toUpperCase(), v ?? '']));
  const home = env.get('HOME') || env.get('USERPROFILE') || os.homedir();
  const known = [...(preset.places ?? []), ...USUAL].map((p) => p.replace(/^~/, () => home).replace(/%(\w+)%/g, (_, k: string) => env.get(k) ?? '')).filter((p) => path.isAbsolute(p));
  const names = platform === 'win32' ? [`${preset.program}.exe`, `${preset.program}.cmd`] : [preset.program];
  for (const dir of [...(env.get('PATH') ?? '').split(path.delimiter).filter(Boolean), ...known]) {
    for (const name of names) {
      const file = path.join(dir, name);
      if (await isFile(file)) return (name.endsWith('.cmd') ? await fromPackage(dir, preset) : null) ?? direct(file);
    }
  }
  return fromPackage(ownFolder(preset, config), preset);
}

// eslint-disable-next-line no-control-regex
const plain = (s: string): string => s.replace(/\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07]*\x07/g, '');
/** The page and the code that a sign-in command prints for people. */
export function readSignIn(said: string): { url: string | null; code: string | null } {
  const text = plain(said);
  return { url: text.match(/https:\/\/[^\s"'<>)]+/)?.[0]?.replace(/[.,]$/, '') ?? null, code: text.match(/\b[A-Z0-9]{4}-[A-Z0-9]{4}\b/)?.[0] ?? null };
}

/** Runs the sign-in command of a program, which waits until somebody has signed in on a web page. */
export async function signIn(preset: AcpPreset, found: Launch, env: NodeJS.ProcessEnv, cwd: string, running: Set<() => void>): Promise<Prepared> {
  const login = preset.login!;
  const child = spawn(found.shell ? [found.command, ...found.args, ...login.args].join(' ') : found.command, found.shell ? [] : [...found.args, ...login.args], { cwd, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, ...(found.shell ? { shell: true } : {}) });
  let said = '';
  let heard = () => {};
  for (const s of [child.stdout, child.stderr]) s.on('data', (d: Buffer) => {
    said = (said + d.toString()).slice(-8000);
    heard();
  });
  const stop = () => void child.kill();
  running.add(stop);
  const done = new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      stop();
      reject(new Error('Nobody signed in within ten minutes.'));
    }, SIGN_IN_MS);
    timer.unref();
    child.on('error', (e) => reject(new Error(`${preset.label} could not be started: ${e.message}`)));
    child.on('exit', (code) => {
      clearTimeout(timer);
      running.delete(stop);
      code === 0 ? resolve() : reject(new Error(plain(said).trim().split('\n').filter((l) => l.trim()).at(-1)?.trim() || 'The sign-in did not work.'));
    });
  });
  if (login.opens) return { url: null, text: 'Finish signing in on the page that opened in your browser.', done };
  // The address comes first, and the code in the same breath.
  const printed = new Promise<boolean>((resolve) => {
    heard = () => readSignIn(said).url && setTimeout(() => resolve(true), 300);
    setTimeout(() => resolve(false), 25_000).unref();
  });
  await Promise.race([printed, done]).catch((e: Error) => {
    throw new AppError(502, `${preset.label} could not start the sign-in: ${e.message}`, { hint: preset.signIn });
  });
  const { url, code } = readSignIn(said);
  return { url, text: code ? `Enter this code on the page that opened: ${code}` : url ? 'Finish signing in on the page that opened.' : 'Already signed in.', done };
}
