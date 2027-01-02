import type { EmployeeRole } from './model.ts';

/** Every state an employee can be in. The server derives it from real runtime events. */
export const EMPLOYEE_STATUSES = [
  'offline',
  'idle',
  'thinking',
  'generating',
  'working',
  'executing',
  'waiting_input',
  'waiting_approval',
  'blocked',
  'error',
  'completed',
  'paused',
  'meeting',
] as const;
export type EmployeeStatus = (typeof EMPLOYEE_STATUSES)[number];

export const STATUS_LABEL: Record<EmployeeStatus, string> = {
  offline: 'Not connected',
  idle: 'Idle',
  thinking: 'Thinking',
  generating: 'Generating',
  working: 'Working',
  executing: 'Executing tools',
  waiting_input: 'Waiting for instructions',
  waiting_approval: 'Waiting for approval',
  blocked: 'Blocked',
  error: 'Error',
  completed: 'Completed',
  paused: 'Paused',
  meeting: 'In a meeting',
};

/**
 * The state in words that fit the person. A session that is not running only rests: it goes on with your next
 * message. And whoever leads the front desk is there for you, whether a conversation has begun or not.
 */
export const statusLabel = (e: { status: EmployeeStatus; role: EmployeeRole; sessionId: string | null }): string =>
  e.status !== 'offline' ? STATUS_LABEL[e.status] : e.role === 'lead' ? 'Ready to chat' : e.role === 'session' ? 'Resting' : e.sessionId ? STATUS_LABEL.offline : 'No session yet';

/** The colour family each status uses everywhere: chips, lamps in 3D, charts. */
export type StatusTone = 'busy' | 'needs-you' | 'trouble' | 'done' | 'quiet';
export const STATUS_TONE: Record<EmployeeStatus, StatusTone> = {
  offline: 'quiet',
  idle: 'quiet',
  thinking: 'busy',
  generating: 'busy',
  working: 'busy',
  executing: 'busy',
  waiting_input: 'needs-you',
  waiting_approval: 'needs-you',
  blocked: 'trouble',
  error: 'trouble',
  completed: 'done',
  paused: 'quiet',
  meeting: 'busy',
};

export const isBusy = (s: EmployeeStatus): boolean => STATUS_TONE[s] === 'busy';
/** In the middle of something, also while they wait for you or are paused. */
export const inTurn = (s: EmployeeStatus): boolean => isBusy(s) || s.startsWith('waiting') || s === 'paused';

export interface StatusInputs {
  hasSession: boolean;
  /** A turn is in flight in the agent runtime. */
  turnActive: boolean;
  /** Text is streaming right now. */
  streamingText: boolean;
  /** Categories of tools currently running. */
  openTools: ToolCategory[];
  pendingApproval: boolean;
  pendingQuestion: boolean;
  paused: boolean;
  inMeeting: boolean;
  blocked: boolean;
  lastOutcome: 'success' | 'interrupted' | 'error' | 'limit' | null;
  /** ms since the last turn ended, or null. */
  sinceLastTurn: number | null;
}

export const COMPLETED_WINDOW_MS = 5 * 60_000;

/** The single place where runtime facts become a visible status. */
export function deriveStatus(i: StatusInputs): EmployeeStatus {
  if (!i.hasSession) return i.lastOutcome === 'error' ? 'error' : 'offline';
  if (i.pendingApproval) return 'waiting_approval';
  if (i.pendingQuestion) return 'waiting_input';
  if (i.paused) return 'paused';
  if (i.turnActive) {
    if (i.inMeeting) return 'meeting';
    if (i.openTools.length > 0) return i.openTools.some((c) => c === 'write') ? 'working' : 'executing';
    return i.streamingText ? 'generating' : 'thinking';
  }
  if (i.inMeeting) return 'meeting';
  if (i.blocked) return 'blocked';
  if (i.lastOutcome === 'error' || i.lastOutcome === 'limit') return 'error';
  if (i.lastOutcome === 'success' && i.sinceLastTurn !== null && i.sinceLastTurn < COMPLETED_WINDOW_MS) return 'completed';
  return 'idle';
}

export type ToolCategory = 'read' | 'write' | 'command' | 'test' | 'search' | 'web' | 'plan' | 'team' | 'agent' | 'other';

const TEST_RE = /\b(vitest|jest|mocha|pytest|playwright|cypress|ava|phpunit|rspec|ctest|(npm|pnpm|yarn|bun)( run)? (test|e2e)|node --test|go test|cargo test|dotnet test|mvn test|gradle test|unittest)\b/;
const BUILD_RE = /\b((npm|pnpm|yarn|bun)( run)? build|tsc|vite build|webpack|make|cmake|cargo build|go build|dotnet build|mvn package|gradle build|next build)\b/;

export const isTestCommand = (cmd: string): boolean => TEST_RE.test(cmd);
export const isBuildCommand = (cmd: string): boolean => BUILD_RE.test(cmd);

const TEAM_TOOLS: ReadonlySet<string> = new Set(['delegate_task', 'ask_colleague', 'share_deliverable', 'report_blocker', 'ask_ceo', 'request_meeting', 'list_colleagues', 'submit_deliverable', 'list_sessions', 'check_task', 'hire_employee', 'start_session']);

/** Maps any provider's tool name onto a category the office understands. */
export function toolCategory(name: string, input?: Record<string, unknown>): ToolCategory {
  const n = name.replace(/^mcp__office__/, 'office:').toLowerCase();
  if (n.startsWith('office:') || TEAM_TOOLS.has(n)) return 'team';
  if (/^(write|edit|multiedit|notebookedit|write_file|edit_file|apply_patch|delete_file)$/.test(n)) return 'write';
  if (/^(read|ls|list_files|read_file|view_image|notebookread)$/.test(n)) return 'read';
  if (/^(glob|grep|search_files|toolsearch|lsp)$/.test(n)) return 'search';
  if (/^(websearch|webfetch|web_search|web_fetch)$/.test(n)) return 'web';
  if (/^(todowrite|taskcreate|taskupdate|tasklist|taskget|update_plan|enterplanmode|exitplanmode)$/.test(n)) return 'plan';
  if (/^(task|agent|workflow|subagent_\w+)$/.test(n)) return 'agent';
  if (/^(bash|powershell|run_command|shell|local_shell)$/.test(n)) {
    const cmd = String(input?.command ?? '');
    return isTestCommand(cmd) ? 'test' : 'command';
  }
  return 'other';
}
