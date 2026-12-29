import { baseName, oneLine } from '@agentverse/shared';
import { relativeTo } from '../lib/files.ts';

const str = (v: unknown): string => (typeof v === 'string' ? v : '');

/** What a tool call does, in words. Built only from the call itself. */
export function summarizeTool(name: string, input: Record<string, unknown>, cwd: string): string {
  const file = str(input.file_path) || str(input.path) || str(input.notebook_path);
  const at = file ? relativeTo(cwd, file) : '';
  const n = name.replace(/^mcp__office__/, '');
  switch (n) {
    case 'Read':
    case 'read_file':
      return `Reading ${at}`;
    case 'Write':
    case 'write_file':
      return `Writing ${at}`;
    case 'Edit':
    case 'MultiEdit':
    case 'NotebookEdit':
    case 'edit_file':
    case 'apply_patch':
      return `Editing ${at}`;
    case 'view_image':
      return `Looking at ${at}`;
    case 'generate_image':
      return 'Making a picture';
    case 'Bash':
    case 'PowerShell':
    case 'run_command':
      return `Running ${oneLine(str(input.command), 90)}`;
    case 'Glob':
      return `Looking for files like ${str(input.pattern)}`;
    case 'Grep':
    case 'search_files':
      return `Searching for "${oneLine(str(input.pattern), 60)}"`;
    case 'list_files':
      return `Listing ${at || 'the project'}`;
    case 'WebSearch':
    case 'web_search':
      return `Searching the web for "${oneLine(str(input.query), 70)}"`;
    case 'WebFetch':
      return `Reading ${oneLine(str(input.url), 80)}`;
    case 'TodoWrite':
    case 'TaskCreate':
    case 'TaskUpdate':
    case 'TaskList':
    case 'update_plan':
      return 'Updating the plan';
    case 'EnterPlanMode':
      return 'Making a plan first';
    case 'ExitPlanMode':
      return 'Presenting the plan';
    case 'AskUserQuestion':
    case 'ask_ceo':
      return 'Asking you a question';
    case 'Agent':
    case 'Task':
      return `Starting a subagent: ${oneLine(str(input.description), 70)}`;
    case 'subagent_wait':
      return 'Waiting for the subagents';
    case 'subagent_listAgents':
      return 'Checking on the subagents';
    case 'subagent_closeAgent':
    case 'subagent_interruptAgent':
      return 'Stopping a subagent';
    case 'subagent_sendInput':
    case 'subagent_sendMessage':
    case 'subagent_followupTask':
    case 'subagent_resumeAgent':
      return 'Writing to a subagent';
    case 'Skill':
      return `Using the skill ${str(input.skill)}`;
    case 'ask_colleague':
      return `Asking ${str(input.colleague)}`;
    case 'delegate_task':
      return `Handing "${oneLine(str(input.title), 60)}" to ${str(input.colleague)}`;
    case 'share_deliverable':
      return `Sharing ${baseName(str(input.path))} with ${str(input.colleague)}`;
    case 'submit_deliverable':
      return `Handing in ${str(input.title) || baseName(str(input.path))}`;
    case 'report_blocker':
      return 'Reporting a blocker';
    case 'request_meeting':
      return `Calling a meeting: ${oneLine(str(input.topic), 60)}`;
    case 'list_colleagues':
      return 'Checking who is in the office';
    case 'list_sessions':
      return 'Looking through the folders and sessions';
    case 'check_task':
      return `Checking on "${oneLine(str(input.task), 60)}"`;
    case 'hire_employee':
      return `Hiring someone: ${oneLine(str(input.title) || str(input.instructions), 60)}`;
    case 'start_session':
      return `Starting a session in ${baseName(str(input.folder))}`;
    default: {
      const mcp = /^mcp__(.+?)__(.+)$/.exec(name);
      return mcp ? `Using ${mcp[2]} from ${mcp[1]}` : `Using ${n}`;
    }
  }
}

/** Keeps stored tool input small: long text fields are cut, structure stays. */
export function trimInput(input: Record<string, unknown>, max = 4000): Record<string, unknown> {
  const cut = (v: unknown, depth: number): unknown => {
    if (typeof v === 'string') return v.length > max ? `${v.slice(0, max)}\n[${v.length - max} more characters]` : v;
    if (depth > 4) return '[…]';
    if (Array.isArray(v)) return v.slice(0, 50).map((x) => cut(x, depth + 1));
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).slice(0, 50).map(([k, x]) => [k, cut(x, depth + 1)]));
    return v;
  };
  return cut(input, 0) as Record<string, unknown>;
}

/** Keeps the start and the end of long output, which is where the useful parts are. */
export function trimOutput(s: string, max = 24_000): string {
  // Postgres text cannot hold NUL characters.
  const clean = s.replaceAll('\u0000', '');
  if (clean.length <= max) return clean;
  const half = Math.floor(max / 2);
  return `${clean.slice(0, half)}\n[${clean.length - max} characters left out]\n${clean.slice(-half)}`;
}
