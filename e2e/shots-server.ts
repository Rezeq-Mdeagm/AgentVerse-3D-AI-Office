// Temporary: the built server with every AI that can be faked, for pictures of the screens.
import { spawn } from 'node:child_process';
import { chmodSync, mkdtempSync, realpathSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fakeGemini, fakeOpenAi } from '../apps/server/test/fakes.ts';
import { standIn } from './stand-in.ts';
import { cleanEnv, furnish } from './world.ts';

const home = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'agentverse-shots-')));
const claude = await standIn(60);
const openai = await fakeOpenAi(() => ({ text: 'Start with a small pilot:\n\n1. Pick one team.\n2. Measure for two weeks.\n\n```js\nconst pilot = { team: "shop", weeks: 2 };\n```' }));
const gemini = await fakeGemini(() => ({ text: 'I would ship it behind a **feature flag**, so it can be turned off at once if the numbers drop.' }));
const agent = fileURLToPath(new URL('../apps/server/test/fake-acp.mjs', import.meta.url));
chmodSync(agent, 0o755);
const env = cleanEnv(home, {
  ANTHROPIC_BASE_URL: claude.url, ANTHROPIC_API_KEY: 'test-key',
  OPENAI_API_KEY: 'test-key', OPENAI_BASE_URL: `${openai.url}/v1`,
  GEMINI_API_KEY: 'test-key', GEMINI_BASE_URL: `${gemini.url}/v1beta`,
  GEMINI_CLI_PATH: agent, COPILOT_CLI_PATH: agent,
  DATA_DIR: path.join(home, 'data'), PORT: process.argv[2] ?? '4392', LOG_FORMAT: 'text',
});
await furnish(home, env);
const child = spawn(process.execPath, ['scripts/start.mjs'], { env, stdio: 'inherit' });
process.on('SIGTERM', () => child.kill());
