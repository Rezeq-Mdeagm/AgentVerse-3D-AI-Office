import type {
  AgentEvent, AgentFile, Approval, ApprovalDecision, Artifact, ArtifactVersion, Attachment, CommandAction, CommandPlan, CommandResult, CompanySettings, Department, Employee, EmployeeCreate, EmployeePatch, Floor, FormerEmployee,
  FoundSession, Library, Meeting, MessageInput, ModelOption, Project, ProviderInfo, ReviewStatus, Room, RoomInput, RoomKind, SaidFound, Score, SessionCreate, SessionRecord, SessionStart, Suggestion, SwitchInput, Task, TaskCreate, TaskPatch, UsageReport, User,
  VoiceOptions,
} from '@agentverse/shared';

/** An error the server explained. `message` can be shown as it is. */
export class ApiFailure extends Error {
  readonly status: number;
  readonly hint: string | undefined;
  readonly code: string | undefined;
  constructor(status: number, message: string, hint?: string, code?: string) {
    super(message);
    this.name = 'ApiFailure';
    this.status = status;
    this.hint = hint;
    this.code = code;
  }
}

async function call<T>(method: string, url: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  let r: Response;
  try {
    r = await fetch(url, {
      method,
      credentials: 'same-origin',
      ...(body instanceof FormData ? { body } : body instanceof Blob ? { headers: { 'content-type': 'application/octet-stream' }, body } : body !== undefined ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : method === 'GET' ? {} : { headers: { 'content-type': 'application/json' }, body: '{}' }),
      ...(signal ? { signal } : {}),
    });
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw e;
    throw new ApiFailure(0, 'The server does not answer.', 'Check that AgentVerse is still running.');
  }
  const data = (await r.json().catch(() => null)) as (T & { error?: string; hint?: string; code?: string }) | null;
  if (!r.ok) {
    if (r.status === 401 && url !== '/api/login') window.dispatchEvent(new Event('agentverse:signed-out'));
    throw new ApiFailure(r.status, data?.error ?? (r.status >= 500 ? 'The server does not answer.' : `The request failed (${r.status}).`), data?.hint, data?.code);
  }
  return data as T;
}
const get = <T,>(u: string, s?: AbortSignal) => call<T>('GET', u, undefined, s);
const post = <T,>(u: string, b?: unknown) => call<T>('POST', u, b);
const patch = <T,>(u: string, b: unknown) => call<T>('PATCH', u, b);
const del = <T,>(u: string) => call<T>('DELETE', u, {});

export interface Me {
  user: User | null;
  needsSetup: boolean;
  needsSetupCode: boolean;
  companyName: string;
}
export interface Folders {
  path: string;
  parent: string | null;
  separator: string;
  folders: string[];
  isRepo: boolean;
}

export const api = {
  me: () => get<Me>('/api/me'),
  setup: (b: { username: string; password: string; displayName: string; companyName: string; setupCode?: string }) => post<{ user: User }>('/api/setup', b),
  login: (username: string, password: string) => post<{ user: User }>('/api/login', { username, password }),
  logout: () => post('/api/logout'),
  password: (current: string, next: string) => post('/api/me/password', { current, next }),
  users: () => get<User[]>('/api/users'),
  addUser: (b: { username: string; password: string; displayName: string; role: string }) => post<User>('/api/users', b),
  removeUser: (id: string) => del(`/api/users/${id}`),

  settings: (b: Partial<CompanySettings>) => patch<CompanySettings>('/api/settings', b),
  usage: (days: number) => get<UsageReport>(`/api/usage?days=${days}`),
  events: (q: { employeeId?: string; taskId?: string; before?: number; limit?: number; types?: string }) => get<AgentEvent[]>(`/api/events?${new URLSearchParams(Object.entries(q).filter(([, v]) => v !== undefined).map(([k, v]) => [k, String(v)]))}`),

  addFloor: (name: string) => post<Floor>('/api/floors', { name }),
  editFloor: (id: string, name: string) => patch<Floor>(`/api/floors/${id}`, { name }),
  removeFloor: (id: string) => del(`/api/floors/${id}`),
  /** With a path it becomes the room of that folder. */
  addRoom: (b: { name: string; kind: RoomKind; path?: string } & Partial<RoomInput>) => post<Room>('/api/rooms', b),
  editRoom: (id: string, b: Partial<RoomInput>) => patch<Room>(`/api/rooms/${id}`, b),
  removeRoom: (id: string) => del(`/api/rooms/${id}`),
  savePlan: (floorId: string, rooms: Room[]) => call<Room[]>('PUT', '/api/rooms', { floorId, rooms }),
  addDepartment: (b: { name: string; color: string }) => post<Department>('/api/departments', b),
  editDepartment: (id: string, b: Partial<{ name: string; color: string }>) => patch<Department>(`/api/departments/${id}`, b),
  removeDepartment: (id: string) => del(`/api/departments/${id}`),
  addProject: (b: { name: string; description?: string; workspacePath?: string; color?: string }) => post<Project>('/api/projects', b),
  editProject: (id: string, b: object) => patch<Project>(`/api/projects/${id}`, b),
  removeProject: (id: string) => del<{ workspacePath: string }>(`/api/projects/${id}`),
  folders: (path: string) => get<Folders>(`/api/folders?path=${encodeURIComponent(path)}`),

  hire: (b: EmployeeCreate) => post<Employee>('/api/employees', b),
  editEmployee: (id: string, b: EmployeePatch) => patch<Employee>(`/api/employees/${id}`, b),
  letGo: (id: string, stop: boolean) => del<{ name: string; providerSessionId: string | null; provider: string; workspace: string | null }>(`/api/employees/${id}${stop ? '?stop=true' : ''}`),
  suggest: (description: string, provider: string, ai: boolean) => post<Suggestion>('/api/suggest', { description, provider, ai }),
  agentFiles: (projectId?: string) => get<AgentFile[]>(`/api/agent-files${projectId ? `?projectId=${projectId}` : ''}`),
  former: () => get<FormerEmployee[]>('/api/former'),
  bringBack: (id: string) => post<Employee>(`/api/former/${id}/return`),
  startSession: (id: string, b: SessionStart) => post<SessionRecord>(`/api/employees/${id}/session`, b),
  /** Every session this person has had here, newest first. */
  sessionsOf: (id: string) => get<SessionRecord[]>(`/api/employees/${id}/sessions`),
  /** Files in their folder that fit, for naming one in a message. */
  files: (id: string, q: string) => get<string[]>(`/api/employees/${id}/files?q=${encodeURIComponent(q)}`),
  /** Another AI, or another model of the same one. Answers with whoever talks to you from now on. */
  switchAi: (id: string, b: SwitchInput) => post<Employee>(`/api/employees/${id}/switch`, b),
  renameSession: (id: string, title: string) => post(`/api/employees/${id}/session-title`, { title }),
  /** Reads what was said before the session came into this office. */
  loadPast: (id: string) => post<{ imported: number }>(`/api/employees/${id}/past`),
  compact: (id: string) => post(`/api/employees/${id}/compact`),
  exportUrl: (id: string, session: string) => `/api/employees/${id}/export?session=${session}`,
  session: (id: string, action: 'reconnect' | 'disconnect' | 'end') => post(`/api/employees/${id}/session/${action}`),
  message: (id: string, b: MessageInput) => post<{ delivery: 'now' | 'queued' | 'aside'; reply?: string }>(`/api/employees/${id}/messages`, b),
  interrupt: (id: string) => post(`/api/employees/${id}/interrupt`),
  pause: (id: string) => post<{ effective: boolean }>(`/api/employees/${id}/pause`),
  resume: (id: string) => post(`/api/employees/${id}/resume`),

  library: () => get<Library>('/api/library'),
  scan: () => post<Library>('/api/library/scan'),
  search: (q: string) => get<SaidFound[]>(`/api/search?q=${encodeURIComponent(q)}`),
  giveDesk: (s: Pick<FoundSession, 'provider' | 'id'>) => post<Employee>('/api/library/desk', { provider: s.provider, id: s.id }),
  showFolder: (path: string, visible: boolean) => post('/api/library/folder', { path, visible }),
  newSession: (b: SessionCreate) => post<Employee>('/api/sessions', b),
  attach: (f: File) => call<Attachment>('POST', `/api/attachments?name=${encodeURIComponent(f.name || 'picture.png')}`, f),
  attachmentUrl: (id: string) => `/api/attachments/${id}`,

  addTask: (b: TaskCreate) => post<Task>('/api/tasks', b),
  editTask: (id: string, b: TaskPatch) => patch<Task>(`/api/tasks/${id}`, b),
  removeTask: (id: string) => del(`/api/tasks/${id}`),
  taskAction: (id: string, action: 'start' | 'cancel' | 'retry' | 'approve' | 'request_changes' | 'prioritise', note?: string) => post<Task>(`/api/tasks/${id}/action`, { action, ...(note ? { note } : {}) }),
  decide: (id: string, b: ApprovalDecision) => post<Approval>(`/api/approvals/${id}`, b),
  meeting: (b: { topic: string; participantIds: string[]; projectId?: string | null; rounds?: number; kind?: Meeting['kind']; blind?: boolean }) => post<Meeting>('/api/meetings', b),
  endMeeting: (id: string) => post(`/api/meetings/${id}/end`),
  bestAnswer: (id: string, employeeId: string | null) => post<Meeting>(`/api/meetings/${id}/best`, { employeeId }),
  scores: () => get<Score[]>('/api/scores'),
  markRead: (ids: string[] | 'all') => post('/api/notifications/read', { ids }),
  interpret: (text: string) => post<CommandPlan>('/api/command/interpret', { text }),
  execute: (actions: CommandAction[]) => post<CommandResult[]>('/api/command/execute', { actions }),

  versions: (id: string) => get<ArtifactVersion[]>(`/api/artifacts/${id}/versions`),
  contentUrl: (id: string, version?: number, download = false) => `/api/artifacts/${id}/content?${version ? `version=${version}` : ''}${download ? '&download=1' : ''}`,
  text: async (id: string, version?: number): Promise<string> => {
    const r = await fetch(api.contentUrl(id, version), { credentials: 'same-origin' });
    if (!r.ok) {
      const e = (await r.json().catch(() => null)) as { error?: string; hint?: string } | null;
      throw new ApiFailure(r.status, e?.error ?? 'The file could not be opened.', e?.hint);
    }
    return r.text();
  },
  preview: (id: string) => post<{ url: string }>(`/api/artifacts/${id}/preview`),
  review: (id: string, status: ReviewStatus, note?: string) => post<Artifact>(`/api/artifacts/${id}/review`, { status, ...(note ? { note } : {}) }),

  checkProvider: (id: string) => post<ProviderInfo>(`/api/providers/${id}/check`),
  setProvider: (id: string, b: { apiKey?: string | null; baseUrl?: string; defaultModel?: string }) => call<ProviderInfo>('PUT', `/api/providers/${id}`, b),
  models: (id: string) => get<ModelOption[]>(`/api/providers/${id}/models`),
  sessions: (id: string) => get<FoundSession[]>(`/api/providers/${id}/sessions`),
  /** Installs a tool, or begins its sign-in. An address in the answer is for you to open. */
  prepare: (id: string, kind: 'install' | 'signIn') => post<{ url: string | null; text: string }>(`/api/providers/${id}/prepare`, { kind }),

  voice: () => get<VoiceOptions>('/api/voice'),
  transcribe: (audio: Blob) => {
    const f = new FormData();
    f.append('audio', audio, 'speech');
    return call<{ text: string }>('POST', '/api/voice/transcribe', f);
  },
};
