// Starts the built server for the browser tests, next to a stand-in for the model.
// Usage: node --import tsx e2e/server.ts <port>
import { spawn } from 'node:child_process';
import { mkdtempSync, realpathSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { standIn } from './stand-in.ts';
import { cleanEnv, furnish } from './world.ts';

const home = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'agentverse-e2e-')));
const model = await standIn(Number(process.env.PACE ?? 60));
const env = cleanEnv(home, { ANTHROPIC_BASE_URL: model.url, ANTHROPIC_API_KEY: 'test-key', DATA_DIR: path.join(home, 'data'), PORT: process.argv[2] ?? '4391', LOG_FORMAT: 'text' });
await furnish(home, env);
const child = spawn(process.execPath, process.env.FROM_SOURCE ? ['--import', 'tsx', 'apps/server/src/index.ts'] : ['scripts/start.mjs'], { env, stdio: 'inherit' });
const end = (): void => void child.kill();
process.on('SIGINT', end);
process.on('SIGTERM', end);
child.on('exit', (code) => void leave(code ?? 0));
async function leave(code: number): Promise<void> {
  void model.close();
  // An agent program that is just ending may still write its last lines.
  if (!process.env.KEEP) await rm(home, { recursive: true, force: true, maxRetries: 20, retryDelay: 150 }).catch(() => undefined);
  process.exit(code);
}
