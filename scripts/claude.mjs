// Starts the Claude Code program that AgentVerse uses, for example to sign in:  npm run claude
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const { platform, arch } = process;
// Alpine and a few other Linux systems use musl instead of glibc.
const musl = platform === 'linux' && !process.report.getReport().header.glibcVersionRuntime ? '-musl' : '';
const file = path.join(root, 'node_modules/@anthropic-ai', `claude-agent-sdk-${platform}-${arch}${musl}`, platform === 'win32' ? 'claude.exe' : 'claude');
const program = process.env.CLAUDE_CODE_PATH || file;
if (!existsSync(program)) {
  console.error(`Claude Code was not found at ${program}.\nRun "npm install" again, or install Claude Code yourself: https://code.claude.com/docs/en/setup`);
  process.exit(1);
}
const child = spawn(program, process.argv.slice(2), { stdio: 'inherit' });
child.on('error', (e) => {
  console.error(e.message);
  process.exit(1);
});
child.on('exit', (code) => process.exit(code ?? 1));
// Ctrl+C belongs to Claude Code, which asks before it quits.
process.on('SIGINT', () => undefined);
