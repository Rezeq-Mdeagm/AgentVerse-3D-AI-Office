// Starts the built server for the browser tests. No key from this computer reaches it.
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = mkdtempSync(path.join(os.tmpdir(), 'agentverse-e2e-'));
const keep = ['PATH', 'Path', 'SystemRoot', 'SYSTEMROOT', 'ComSpec', 'TEMP', 'TMP', 'TMPDIR', 'windir', 'PATHEXT', 'npm_execpath'];
const env = { ...Object.fromEntries(keep.flatMap((k) => (process.env[k] ? [[k, process.env[k]]] : []))), HOME: dir, USERPROFILE: dir, DATA_DIR: path.join(dir, 'data'), PORT: process.argv[2] ?? '4391', DEMO_SPEED: process.env.DEMO_SPEED ?? '3', LOG_FORMAT: 'text' };
const child = spawn(process.execPath, ['scripts/start.mjs'], { env, stdio: 'inherit' });
const end = () => child.kill();
process.on('SIGINT', end);
process.on('SIGTERM', end);
child.on('exit', (code) => {
  rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  process.exit(code ?? 0);
});
