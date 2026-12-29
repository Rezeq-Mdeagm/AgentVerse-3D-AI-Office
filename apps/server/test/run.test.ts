import os from 'node:os';
import { describe, expect, it } from 'vitest';
import { commandEnv, runCommand } from '../src/lib/run.ts';

const run = (command: string, o: Partial<Parameters<typeof runCommand>[1]> = {}) => runCommand(command, { cwd: os.tmpdir(), env: process.env, timeoutMs: 20_000, ...o });

describe('commands that agents run', () => {
  it('keeps letters of every language intact, from programs and from the shell itself', async () => {
    expect((await run('echo héllo مرحبا')).output.trim()).toBe('héllo مرحبا');
    expect((await run(`node -e "console.log('шалом שלום')"`)).output.trim()).toBe('шалом שלום');
  });

  it('passes on quotes and special signs untouched', async () => {
    expect((await run(`node -e "console.log('a & b | c > d % ! ^')" && echo "x & y"`)).output.trim().split(/\r?\n/)).toEqual(['a & b | c > d % ! ^', expect.stringContaining('x & y')]);
    expect((await run(`"${process.execPath}" -e "console.log('ok')"`)).output.trim()).toBe('ok');
  });

  it('reports the exit code and both outputs', async () => {
    const r = await run(`node -e "console.log('out'); console.error('err'); process.exit(3)"`);
    expect(r).toMatchObject({ exitCode: 3, timedOut: false });
    expect(r.output).toContain('out');
    expect(r.output).toContain('err');
  });

  it('stops the whole process tree when it takes too long, or when the CEO stops it', async () => {
    const began = Date.now();
    expect(await run('node -e "setInterval(() => {}, 1000)"', { timeoutMs: 600 })).toMatchObject({ timedOut: true });
    const abort = new AbortController();
    setTimeout(() => abort.abort(), 400);
    await expect(run('node -e "setInterval(() => {}, 1000)"', { signal: abort.signal })).rejects.toThrow();
    expect(Date.now() - began).toBeLessThan(15_000);
  });

  it('keeps the start and the end of very long output', async () => {
    const r = await run(`node -e "for (let i = 0; i < 40000; i++) console.log('line ' + i)"`);
    expect(r.output).toMatch(/^line 0\s/);
    expect(r.output.trim()).toMatch(/line 39999$/);
    expect(r.output).toContain('characters left out');
    expect(r.output.length).toBeLessThan(200_000);
  });

  it('hides keys and addresses of the server', () => {
    const env = commandEnv({ PATH: '/bin', ANTHROPIC_API_KEY: 'x', MY_TOKEN: 'x', DATABASE_URL: 'x', AGENTVERSE_SECRET: 'x', KEYBOARD: 'de', AUTHOR: 'me' });
    expect(Object.keys(env).sort()).toEqual(['AUTHOR', 'CI', 'FORCE_COLOR', 'KEYBOARD', 'NO_COLOR', 'PATH']);
  });
});
