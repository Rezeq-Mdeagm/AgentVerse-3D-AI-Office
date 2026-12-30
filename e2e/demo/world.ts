/* The office of the demo video: a few folders that have seen work, and an empty one for the new shop. */
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { cleanEnv, furnish } from '../world.ts';
import { demoModels, type Models } from './models.ts';

export interface DemoWorld {
  url: string;
  folder: string;
  models: Models;
  stop(): Promise<void>;
}

export async function demoWorld(port = 4393): Promise<DemoWorld> {
  const home = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'agentverse-demo-')));
  const folder = path.join(home, 'code', 'coffee-shop');
  mkdirSync(folder, { recursive: true });
  writeFileSync(path.join(folder, 'README.md'), '# Harbor Beans\n\nA new coffee shop by the water.\n');
  const models = await demoModels(folder);
  const env = cleanEnv(home, {
    ANTHROPIC_BASE_URL: models.claude.url, ANTHROPIC_AUTH_TOKEN: 'test-key',
    OPENAI_API_KEY: 'test-key', OPENAI_BASE_URL: `${models.openai.url}/v1`,
    GEMINI_API_KEY: 'test-key', GEMINI_BASE_URL: `${models.gemini.url}/v1beta`,
    DATA_DIR: path.join(home, 'data'), PORT: String(port), LOG_FORMAT: 'text',
  });
  await furnish(home, env);
  const child = spawn(process.execPath, ['scripts/start.mjs'], { env, stdio: ['ignore', 'inherit', 'inherit'] });
  const url = `http://127.0.0.1:${port}`;
  for (let i = 0; ; i++) {
    if (await fetch(`${url}/api/health`).then((r) => r.ok, () => false)) break;
    if (i > 240 || child.exitCode !== null) throw new Error('The office did not start.');
    await new Promise((r) => setTimeout(r, 500));
  }
  return {
    url,
    folder,
    models,
    stop: async () => {
      child.kill();
      await models.close();
    },
  };
}
