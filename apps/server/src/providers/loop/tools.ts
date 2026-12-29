import { promises as fs } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { isTestCommand, oneLine, type Autonomy, type PlanStep } from '@agentverse/shared';
import { refusal, type SessionContext } from '../types.ts';
import { diffText, isInside, looksBinary, relativeTo, resolveInside, walk } from '../../lib/files.ts';
import { runCommand } from '../../lib/run.ts';
import { isAbort, errorMessage } from '../../lib/errors.ts';

export interface ToolSpec {
  name: string;
  description: string;
  schema: Record<string, unknown>;
}
export interface ToolCall {
  id: string;
  name: string;
  input: Record<string, unknown>;
  /** Set when the model produced arguments that are not valid JSON. */
  invalid?: string;
}
export interface ToolResult {
  ok: boolean;
  output: string;
}

const MAX_READ = 200_000;

const defs = {
  read_file: {
    description: 'Read a text file in the project. Returns numbered lines. Use offset and limit for long files.',
    schema: z.object({ path: z.string(), offset: z.number().int().min(1).optional().describe('First line, from 1'), limit: z.number().int().min(1).max(4000).optional() }),
    writes: false,
  },
  list_files: {
    description: 'List files below a folder of the project. Dependency and build folders are skipped.',
    schema: z.object({ path: z.string().default('.') }),
    writes: false,
  },
  search_files: {
    description: 'Search the text of project files with a regular expression. Returns path:line: text.',
    schema: z.object({ pattern: z.string(), path: z.string().default('.') }),
    writes: false,
  },
  write_file: {
    description: 'Create a file or replace its whole content.',
    schema: z.object({ path: z.string(), content: z.string() }),
    writes: true,
  },
  edit_file: {
    description: 'Replace one exact piece of text in a file. old_text must occur exactly once unless replace_all is true.',
    schema: z.object({ path: z.string(), old_text: z.string().min(1), new_text: z.string(), replace_all: z.boolean().default(false) }),
    writes: true,
  },
  run_command: {
    description: `Run a shell command in the project folder and return its output. The shell is ${process.platform === 'win32' ? 'cmd.exe on Windows, so give one line and join commands with &&' : '/bin/sh'}. It has no terminal, so avoid interactive commands.`,
    schema: z.object({ command: z.string(), timeout_seconds: z.number().int().min(1).max(900).default(120) }),
    writes: true,
  },
  update_plan: {
    description: 'Share your plan for the task as short steps and keep it current. Exactly the steps you give replace the old plan. Call it when you start, and again whenever a step is finished.',
    schema: z.object({ steps: z.array(z.object({ title: z.string(), status: z.enum(['pending', 'active', 'done']) })).max(40) }),
    writes: false,
  },
} as const;
type ToolName = keyof typeof defs;

/**
 * Runs tools for agents that AgentVerse drives itself.
 * Every call is announced, checked against the employee's permissions, and
 * reported with its real result.
 */
export class ToolRunner {
  private readonly ctx: SessionContext;
  private readonly env: NodeJS.ProcessEnv;
  private autonomy: Autonomy;
  private alwaysAllowed = new Set<string>();
  /** A message was written instead of an answer. Nothing else is asked before the model has read it. */
  unheard = false;

  constructor(ctx: SessionContext, env: NodeJS.ProcessEnv) {
    this.ctx = ctx;
    this.env = env;
    this.autonomy = ctx.autonomy;
  }

  setAutonomy(a: Autonomy): void {
    this.autonomy = a;
    this.alwaysAllowed.clear();
  }

  specs(): ToolSpec[] {
    const own = (Object.keys(defs) as ToolName[])
      .filter((n) => this.autonomy !== 'plan' || !defs[n].writes)
      .map((n) => ({ name: n, description: defs[n].description, schema: jsonSchema(defs[n].schema) }));
    return [...own, ...this.ctx.tools.map((t) => ({ name: t.name, description: t.description, schema: jsonSchema(t.schema) }))];
  }

  async run(call: ToolCall, signal: AbortSignal): Promise<ToolResult> {
    this.ctx.emit({ type: 'tool-start', callId: call.id, name: call.name, input: call.input });
    let result: ToolResult & { exitCode?: number | null };
    try {
      result = call.invalid ? { ok: false, output: `The arguments were not valid JSON: ${call.invalid}` } : await this.execute(call, signal);
    } catch (e) {
      const text = isAbort(e) ? 'Stopped before it finished.' : errorMessage(e);
      this.ctx.emit({ type: 'tool-end', callId: call.id, ok: false, output: text });
      if (isAbort(e)) throw e;
      return { ok: false, output: text };
    }
    this.ctx.emit({ type: 'tool-end', callId: call.id, ok: result.ok, output: result.output, ...(result.exitCode !== undefined ? { exitCode: result.exitCode } : {}) });
    return result;
  }

  private async execute(call: ToolCall, signal: AbortSignal): Promise<ToolResult & { exitCode?: number | null }> {
    const office = this.ctx.tools.find((t) => t.name === call.name);
    if (office) {
      const p = office.schema.safeParse(call.input);
      if (!p.success) return { ok: false, output: z.prettifyError(p.error) };
      const r = await office.run(p.data, signal);
      return { ok: r.ok, output: r.text };
    }
    if (!(call.name in defs)) return { ok: false, output: `There is no tool called ${call.name}.` };
    const name = call.name as ToolName;
    if (defs[name].writes && this.autonomy === 'plan') return { ok: false, output: 'You may only read and plan right now. Ask the CEO to change your permissions.' };
    const parsed = defs[name].schema.safeParse(call.input);
    if (!parsed.success) return { ok: false, output: z.prettifyError(parsed.error) };
    const a = parsed.data as never;
    switch (name) {
      case 'read_file':
        return this.readFile(a);
      case 'list_files':
        return this.listFiles(a);
      case 'search_files':
        return this.search(a);
      case 'write_file':
        return this.writeFile(a, signal);
      case 'edit_file':
        return this.editFile(a, signal);
      case 'run_command':
        return this.command(call.id, a, signal);
      case 'update_plan': {
        const steps: PlanStep[] = (a as { steps: Omit<PlanStep, 'id'>[] }).steps.map((s, i) => ({ id: String(i + 1), ...s }));
        this.ctx.emit({ type: 'plan', steps });
        return { ok: true, output: 'Plan updated.' };
      }
    }
  }

  private async readFile(a: { path: string; offset?: number; limit?: number }): Promise<ToolResult> {
    // Files from the CEO lie outside the project. They can be read, not changed.
    const given = path.isAbsolute(a.path) && isInside(this.ctx.filesDir, a.path);
    const file = await resolveInside(given ? this.ctx.filesDir : this.ctx.cwd, a.path);
    const buf = await fs.readFile(file);
    if (looksBinary(buf)) return { ok: false, output: `${a.path} is a binary file (${buf.length} bytes).` };
    const lines = buf.toString('utf8').split('\n');
    const from = (a.offset ?? 1) - 1;
    const part = lines.slice(from, from + (a.limit ?? 2000));
    const text = part.map((l, i) => `${from + i + 1}\t${l}`).join('\n').slice(0, MAX_READ);
    const rest = lines.length - from - part.length;
    return { ok: true, output: rest > 0 ? `${text}\n[${rest} more lines]` : text || '[empty file]' };
  }

  private async listFiles(a: { path: string }): Promise<ToolResult> {
    const dir = await resolveInside(this.ctx.cwd, a.path);
    const files = await walk(dir, { limit: 500 });
    const root = await fs.realpath(this.ctx.cwd);
    return { ok: true, output: files.map((f) => `${relativeTo(root, f.path)}  (${f.size} bytes)`).join('\n') || 'No files yet.' };
  }

  private async search(a: { pattern: string; path: string }): Promise<ToolResult> {
    let re: RegExp;
    try {
      re = new RegExp(a.pattern, 'i');
    } catch (e) {
      return { ok: false, output: `That is not a valid regular expression: ${errorMessage(e)}` };
    }
    const dir = await resolveInside(this.ctx.cwd, a.path);
    const root = await fs.realpath(this.ctx.cwd);
    const hits: string[] = [];
    for (const f of await walk(dir, { limit: 3000 })) {
      if (f.size > 1_000_000) continue;
      const buf = await fs.readFile(f.path).catch(() => null);
      if (!buf || looksBinary(buf)) continue;
      for (const [i, line] of buf.toString('utf8').split('\n').entries()) {
        // Long lines are cut before matching so a bad pattern cannot stall the server.
        if (re.test(line.slice(0, 2000))) hits.push(`${relativeTo(root, f.path)}:${i + 1}: ${line.trim().slice(0, 240)}`);
        if (hits.length >= 200) return { ok: true, output: hits.join('\n') + '\n[more matches left out]' };
      }
    }
    return { ok: true, output: hits.join('\n') || 'No matches.' };
  }

  private async permit(kind: 'files' | 'commands', signal: AbortSignal, req: { title: string; tool: string; detail: Record<string, unknown> }): Promise<string | null> {
    if (this.autonomy === 'full' || (kind === 'files' && this.autonomy === 'edits') || this.alwaysAllowed.has(kind)) return null;
    if (this.unheard) return refusal({ decision: 'expired', instead: true });
    const a = await this.ctx.approve({ kind: 'tool', toolName: req.tool, title: req.title, detail: req.detail, canAlwaysAllow: true }, signal);
    if (a.decision === 'approved') {
      if (a.always) this.alwaysAllowed.add(kind);
      return null;
    }
    this.unheard = !!a.instead;
    return refusal(a);
  }

  private async writeChecked(rel: string, before: string | null, after: string, tool: string, signal: AbortSignal): Promise<ToolResult> {
    const file = await resolveInside(this.ctx.cwd, rel);
    const root = await fs.realpath(this.ctx.cwd);
    const shown = relativeTo(root, file);
    if (shown.split('/').includes('.git')) return { ok: false, output: 'Files inside .git cannot be edited directly.' };
    const d = diffText(before ?? '', after);
    const no = await this.permit('files', signal, { title: `${before === null ? 'Create' : 'Change'} ${shown}`, tool, detail: { path: shown, diff: d.diff.slice(0, 60_000) } });
    if (no) return { ok: false, output: no };
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, after, 'utf8');
    this.ctx.emit({ type: 'file', path: shown, op: before === null ? 'create' : 'edit', ...d });
    return { ok: true, output: `${before === null ? 'Created' : 'Updated'} ${shown} (+${d.added} −${d.removed}).` };
  }

  private async writeFile(a: { path: string; content: string }, signal: AbortSignal): Promise<ToolResult> {
    const file = await resolveInside(this.ctx.cwd, a.path);
    const before = await fs.readFile(file, 'utf8').catch(() => null);
    return this.writeChecked(a.path, before, a.content, 'write_file', signal);
  }

  private async editFile(a: { path: string; old_text: string; new_text: string; replace_all: boolean }, signal: AbortSignal): Promise<ToolResult> {
    const file = await resolveInside(this.ctx.cwd, a.path);
    const before = await fs.readFile(file, 'utf8').catch(() => null);
    if (before === null) return { ok: false, output: `${a.path} does not exist.` };
    const count = before.split(a.old_text).length - 1;
    if (count === 0) return { ok: false, output: 'old_text was not found in the file. Read the file again and copy the text exactly.' };
    if (count > 1 && !a.replace_all) return { ok: false, output: `old_text occurs ${count} times. Include more surrounding text, or set replace_all.` };
    const after = a.replace_all ? before.split(a.old_text).join(a.new_text) : before.replace(a.old_text, () => a.new_text);
    return this.writeChecked(a.path, before, after, 'edit_file', signal);
  }

  private async command(callId: string, a: { command: string; timeout_seconds: number }, signal: AbortSignal): Promise<ToolResult & { exitCode?: number | null }> {
    const no = await this.permit('commands', signal, { title: `Run ${oneLine(a.command, 80)}`, tool: 'run_command', detail: { command: a.command, reason: isTestCommand(a.command) ? 'Runs the tests' : undefined } });
    if (no) return { ok: false, output: no };
    const r = await runCommand(a.command, { cwd: this.ctx.cwd, env: this.env, timeoutMs: a.timeout_seconds * 1000, signal, onOutput: (text) => this.ctx.emit({ type: 'tool-output-delta', callId, text }) });
    const tail = r.timedOut ? `\n[stopped after ${a.timeout_seconds} seconds]` : r.exitCode ? `\n[exit code ${r.exitCode}]` : '';
    return { ok: !r.timedOut && r.exitCode === 0, output: (r.output.trim() || '[no output]') + tail, exitCode: r.exitCode };
  }
}

/** Plain JSON schema without the parts some model APIs reject. */
export function jsonSchema(s: z.ZodType): Record<string, unknown> {
  const { $schema: _drop, ...rest } = z.toJSONSchema(s, { io: 'input', target: 'draft-2020-12' }) as Record<string, unknown>;
  return rest;
}

export const newCallId = (): string => `call_${randomUUID().replaceAll('-', '').slice(0, 20)}`;
