// Starts AgentVerse. Builds it first when it was never built, or when the code is newer than the build.
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const at = (...p) => path.join(root, ...p);

function newest(dir) {
  let t = 0;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    t = Math.max(t, e.isDirectory() ? newest(p) : statSync(p).mtimeMs);
  }
  return t;
}

if (Number(process.versions.node.split('.')[0]) < 22) {
  console.error(`AgentVerse needs Node.js 22.12 or newer. This is ${process.versions.node}. Get it from https://nodejs.org`);
  process.exit(1);
}
if (!existsSync(at('node_modules'))) {
  console.error('The packages are missing. Run this first:  npm install');
  process.exit(1);
}

const built = [at('apps/web/dist/index.html'), at('apps/server/dist/index.js')];
const code = Math.max(...['apps/web/src', 'apps/server/src', 'packages/shared/src'].map((d) => newest(at(d))));
if (built.some((f) => !existsSync(f) || statSync(f).mtimeMs < code)) {
  console.log('Building AgentVerse. This takes a few seconds and only happens after changes.');
  const vite = path.join(path.dirname(createRequire(at('apps/web/package.json')).resolve('vite/package.json')), 'bin/vite.js');
  for (const [folder, args] of [['apps/web', [vite, 'build']], ['apps/server', ['build.mjs']]]) {
    const r = spawnSync(process.execPath, args, { cwd: at(folder), stdio: process.env.VERBOSE ? 'inherit' : ['ignore', 'pipe', 'pipe'], encoding: 'utf8' });
    if (r.status === 0) continue;
    console.error(`The build failed.\n${r.stdout ?? ''}${r.stderr ?? ''}`);
    process.exit(1);
  }
}
await import(pathToFileURL(at('apps/server/dist/index.js')).href);
