import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { query } from '@anthropic-ai/claude-agent-sdk';

/* A computer on which somebody has worked with Claude Code for a while: three folders, and a few
 * sessions in each of them, made by the real program. */

export const FOLDERS: Record<string, { files: Record<string, string>; asked: string[] }> = {
  shop: {
    files: { 'package.json': '{ "name": "shop", "private": true }\n', 'src/cart.mjs': 'export const total = (items) => items.reduce((s, i) => s + i.price * i.count, 0);\n', 'old.log': 'nobody reads this\n' },
    asked: ['Fix the rounding in the cart total', 'Add a coupon field to the checkout', 'Why is the product page so slow?'],
  },
  'weather-app': { files: { 'README.md': '# Weather\n' }, asked: ['Show the wind direction on the map', 'Set up the release build'] },
  api: { files: { 'server.mjs': "import { createServer } from 'node:http';\n" }, asked: ['Write tests for the login endpoint'] },
};

/** Nothing from this computer may leak in, above all no real credentials. */
export function cleanEnv(home: string, extra: Record<string, string> = {}): Record<string, string> {
  const keep = ['PATH', 'Path', 'SystemRoot', 'SYSTEMROOT', 'ComSpec', 'TEMP', 'TMP', 'TMPDIR', 'windir', 'PATHEXT', 'npm_execpath'];
  return { ...Object.fromEntries(keep.flatMap((k) => (process.env[k] ? [[k, process.env[k]!]] : []))), HOME: home, USERPROFILE: home, CLAUDE_CONFIG_DIR: path.join(home, '.claude'), ...extra };
}

export async function furnish(home: string, env: Record<string, string>): Promise<Record<string, string>> {
  const dirs: Record<string, string> = {};
  const jobs: { cwd: string; prompt: string }[] = [];
  for (const [name, f] of Object.entries(FOLDERS)) {
    const dir = (dirs[name] = path.join(home, 'code', name));
    for (const [file, text] of Object.entries(f.files)) {
      mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
      writeFileSync(path.join(dir, file), text);
    }
    jobs.push(...f.asked.map((prompt) => ({ cwd: dir, prompt })));
  }
  const agents = path.join(home, '.claude', 'agents');
  mkdirSync(agents, { recursive: true });
  writeFileSync(path.join(agents, 'release-notes.md'), '---\nname: release-notes-writer\ndescription: Turns merged changes into release notes people like to read\nmodel: haiku\n---\n\nYou write short, friendly release notes.\n');
  const one = async ({ cwd, prompt }: (typeof jobs)[number]) => {
    for await (const m of query({ prompt, options: { cwd, env } })) if (m.type === 'result' && m.subtype !== 'success') throw new Error(`Could not prepare "${prompt}"`);
  };
  // Two at a time: each of them is a whole program.
  while (jobs.length) await Promise.all(jobs.splice(0, 2).map(one));
  // Nobody can type into a terminal here, so the sessions get the mark of one afterwards.
  const kept = path.join(home, '.claude', 'projects');
  for (const f of readdirSync(kept, { recursive: true, encoding: 'utf8' }).filter((x) => x.endsWith('.jsonl'))) {
    const file = path.join(kept, f);
    writeFileSync(file, readFileSync(file, 'utf8').replaceAll('"entrypoint":"sdk-cli"', '"entrypoint":"cli"').replaceAll('"entrypoint":"sdk-ts"', '"entrypoint":"cli"').replaceAll('"promptSource":"sdk"', '"promptSource":"typed"'));
  }
  return dirs;
}
