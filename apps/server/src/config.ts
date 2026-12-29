import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export interface Config {
  host: string;
  port: number;
  dataDir: string;
  databaseUrl: string | null;
  redisUrl: string | null;
  /** Extra browser origins allowed to call the API, besides the server's own. */
  origins: string[];
  secret: Buffer;
  secureCookies: boolean;
  /** Set when a reverse proxy sits in front, so its X-Forwarded headers can be believed. */
  trustProxy: boolean;
  logLevel: string;
  claudePath: string | null;
  /** Your own Codex program, instead of one on the PATH or the one the office installs. */
  codexPath: string | null;
  webDir: string | null;
  env: NodeJS.ProcessEnv;
  /** The environment before .env was read: what Claude Code would see in the person's own terminal. */
  shellEnv: NodeJS.ProcessEnv;
}

const here = path.dirname(fileURLToPath(import.meta.url));

/** Walks up from this file to the folder that holds the workspace package.json. */
export function repoRoot(): string {
  let dir = here;
  for (let i = 0; i < 6; i++) {
    const p = path.join(dir, 'package.json');
    if (existsSync(p) && (JSON.parse(readFileSync(p, 'utf8')) as { name?: string }).name === 'agentverse') return dir;
    dir = path.dirname(dir);
  }
  return process.cwd();
}

function loadSecret(dataDir: string, fromEnv: string | undefined): Buffer {
  if (fromEnv) {
    if (fromEnv.length < 32) throw new Error('AGENTVERSE_SECRET must be at least 32 characters long.');
    return Buffer.from(fromEnv, 'utf8');
  }
  const file = path.join(dataDir, 'secret.key');
  if (!existsSync(file)) writeFileSync(file, randomBytes(48).toString('base64url'), { mode: 0o600 });
  return Buffer.from(readFileSync(file, 'utf8').trim(), 'utf8');
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const root = repoRoot();
  const envFile = path.join(root, '.env');
  const shellEnv = { ...env };
  if (env === process.env && existsSync(envFile)) process.loadEnvFile(envFile);
  const dataDir = path.resolve(root, env.DATA_DIR || 'data');
  mkdirSync(dataDir, { recursive: true });
  const port = Number(env.PORT || 4300);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error(`PORT is not a valid port number: ${env.PORT}`);
  const webDir = [path.join(root, 'apps/web/dist'), path.join(here, '../../web/dist')].find((d) => existsSync(path.join(d, 'index.html'))) ?? null;
  return {
    host: env.HOST || '127.0.0.1',
    port,
    dataDir,
    databaseUrl: env.DATABASE_URL || null,
    redisUrl: env.REDIS_URL || null,
    origins: (env.ALLOWED_ORIGINS || 'http://localhost:5173,http://127.0.0.1:5173').split(',').map((s) => s.trim()).filter(Boolean),
    secret: loadSecret(dataDir, env.AGENTVERSE_SECRET),
    secureCookies: env.SECURE_COOKIES === 'true',
    trustProxy: env.TRUST_PROXY === 'true',
    logLevel: env.LOG_LEVEL || 'info',
    claudePath: env.CLAUDE_CODE_PATH || null,
    codexPath: env.CODEX_PATH || null,
    webDir,
    env,
    shellEnv,
  };
}

export const isLoopback = (host: string): boolean => host === '127.0.0.1' || host === 'localhost' || host === '::1';
