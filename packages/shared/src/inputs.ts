import { z } from 'zod';
import { FACIAL_HAIR, GLASSES, HAIR_STYLES, HEADS, OUTFITS } from './appearance.ts';

/* Request bodies. The server validates with these. The web app only gets the types, and its build leaves the rest out. */

const id = z.uuid();
const name = z.string().trim().min(1, 'Enter a name').max(60);
const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/);
const priority = z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(3)]);
export const autonomySchema = z.enum(['plan', 'ask', 'edits', 'full']);
export const voiceSchema = z.object({
  enabled: z.boolean(),
  voice: z.string().max(200),
  pitch: z.number().min(0.5).max(2),
  rate: z.number().min(0.5).max(2),
  volume: z.number().min(0).max(1),
});
export const appearanceSchema = z.object({
  skin: hex,
  hair: z.enum(HAIR_STYLES),
  hairColor: hex,
  outfit: z.enum(OUTFITS),
  outfitColor: hex,
  accentColor: hex,
  trousers: hex,
  glasses: z.enum(GLASSES),
  facialHair: z.enum(FACIAL_HAIR),
  headphones: z.boolean(),
  height: z.number().min(0.88).max(1.12),
  build: z.number().min(0.85).max(1.2),
  /** Left out for an ordinary person. */
  head: z.enum(HEADS).optional(),
});
export const deskStyleSchema = z.object({
  top: z.enum(['oak', 'walnut', 'white', 'black']),
  extra: z.enum(['plant', 'lamp', 'books', 'figurine', 'none']),
  mat: hex,
});

export const credentialsSchema = z.object({
  username: z.string().trim().toLowerCase().regex(/^[a-z0-9._-]{3,32}$/, 'Use 3 to 32 letters, numbers, dots, dashes or underscores'),
  password: z.string().min(1).max(200),
});
export const setupSchema = credentialsSchema.extend({
  password: z.string().min(10, 'Use at least 10 characters').max(200),
  displayName: name,
  companyName: name,
  setupCode: z.string().max(64).optional(),
});
export const userSchema = credentialsSchema.extend({
  password: z.string().min(10, 'Use at least 10 characters').max(200),
  displayName: name,
  role: z.enum(['manager', 'viewer', 'owner']),
});

const effort = z.string().trim().regex(/^[a-z]{2,20}$/).nullable();
export const employeeCreateSchema = z.object({
  /** Left empty, the office finds a name and a title that fit the responsibilities. */
  name: z.string().trim().max(60).default(''),
  title: z.string().trim().max(80).default(''),
  departmentId: id.nullable().default(null),
  projectId: id.nullable().default(null),
  roomId: id.nullable().default(null),
  desk: z.number().int().min(0).max(200).nullable().default(null),
  appearance: appearanceSchema.optional(),
  deskStyle: deskStyleSchema.optional(),
  personality: z.string().max(600).default(''),
  humor: z.enum(['cheerful', 'dry', 'dramatic', 'shy', 'grumpy']).default('cheerful'),
  responsibilities: z.string().max(4000).default(''),
  voice: voiceSchema.optional(),
  provider: z.string().min(1).max(60),
  model: z.string().trim().max(120).nullable().default(null),
  effort: effort.default(null),
  autonomy: autonomySchema.default('ask'),
});
export type EmployeeCreate = z.input<typeof employeeCreateSchema>;
export const employeePatchSchema = employeeCreateSchema.partial().extend({
  name: name.optional(),
  title: z.string().trim().min(1, 'Enter a job title').max(80).optional(),
  /** Changing provider ends the link to the current session; the person has to say so. */
  confirmProviderChange: z.boolean().optional(),
});
export type EmployeePatch = z.input<typeof employeePatchSchema>;

export const sessionStartSchema = z.discriminatedUnion('mode', [
  z.object({ mode: z.literal('launch') }),
  z.object({ mode: z.literal('attach'), providerSessionId: z.string().min(1).max(200) }),
  z.object({ mode: z.literal('observe'), providerSessionId: z.string().min(1).max(200) }),
  /** Back to an earlier session of the same employee. */
  z.object({ mode: z.literal('open'), sessionId: id }),
]);
export type SessionStart = z.input<typeof sessionStartSchema>;

const files = z.array(id).max(20, 'Attach at most 20 files').default([]);
/** A new session in a folder, with someone at a desk for it. */
export const sessionCreateSchema = z.object({
  provider: z.string().min(1).max(60),
  projectId: id.nullable().default(null),
  /** A folder that has no room yet. */
  path: z.string().trim().max(1000).default(''),
  model: z.string().trim().max(120).nullable().default(null),
  effort: effort.default(null),
  autonomy: autonomySchema.default('ask'),
  text: z.string().trim().max(20_000).default(''),
  attachments: files,
});
export type SessionCreate = z.input<typeof sessionCreateSchema>;

/** Another tool takes over a conversation. */
export const switchSchema = z.object({
  provider: z.string().min(1).max(60),
  model: z.string().trim().max(120).nullable().default(null),
  effort: effort.default(null),
  /** Tell the new tool what was said so far. */
  bring: z.boolean().default(true),
});
export type SwitchInput = z.input<typeof switchSchema>;

/** One session of a tool, by the tool's own id. */
export const foundSessionSchema = z.object({ provider: z.string().min(1).max(60), id: z.string().min(1).max(200) });
export const suggestSchema = z.object({
  description: z.string().trim().min(1, 'Describe the job first').max(4000),
  provider: z.string().max(60).default(''),
  /** Ask a small model of a connected tool. Otherwise simple rules answer at once. */
  ai: z.boolean().default(false),
});
export interface Suggestion {
  name: string;
  title: string;
  /** Which tool thought of it. Null when rules did. */
  by: string | null;
}

export const messageSchema = z.object({
  text: z.string().trim().max(20_000),
  mode: z.enum(['instruction', 'question', 'feedback', 'report']).default('instruction'),
  /** Stop what the agent is doing and handle this first. */
  interrupt: z.boolean().default(false),
  voice: z.boolean().default(false),
  attachments: files,
  /** Continue a session here although another program still has it open. */
  takeOver: z.boolean().default(false),
}).refine((m) => m.text || m.attachments.length || m.mode === 'report', { message: 'Write a message first', path: ['text'] });
export type MessageInput = z.input<typeof messageSchema>;

export const taskCreateSchema = z.object({
  title: z.string().trim().min(1, 'Describe the task').max(200),
  details: z.string().max(20_000).default(''),
  projectId: id.nullable().default(null),
  employeeId: id.nullable().default(null),
  priority: priority.default(1),
  dependsOn: z.array(id).max(30).default([]),
  requiresReview: z.boolean().default(false),
  effort: effort.default(null),
  attachments: files,
  /** Interrupt the current task and do this one now. The interrupted task goes back in the queue. */
  interrupt: z.boolean().default(false),
});
export type TaskCreate = z.input<typeof taskCreateSchema>;
export const taskPatchSchema = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  details: z.string().max(20_000).optional(),
  projectId: id.nullable().optional(),
  employeeId: id.nullable().optional(),
  priority: priority.optional(),
  dependsOn: z.array(id).max(30).optional(),
  requiresReview: z.boolean().optional(),
  effort: effort.optional(),
  attachments: z.array(id).max(20).optional(),
});
export type TaskPatch = z.input<typeof taskPatchSchema>;
export const taskActionSchema = z.object({
  action: z.enum(['start', 'cancel', 'retry', 'approve', 'request_changes', 'prioritise']),
  note: z.string().max(4000).optional(),
});

export const approvalDecisionSchema = z.object({
  decision: z.enum(['approve', 'deny', 'answer']),
  note: z.string().max(4000).optional(),
  /** Stop asking for this kind of action for the rest of the session. */
  always: z.boolean().default(false),
  answers: z.record(z.string(), z.string().max(4000)).optional(),
});
export type ApprovalDecision = z.input<typeof approvalDecisionSchema>;

export const reviewSchema = z.object({
  status: z.enum(['approved', 'rejected', 'changes_requested', 'unreviewed']),
  note: z.string().max(4000).optional(),
});

export const floorSchema = z.object({ name: z.string().trim().max(60).default('') });
export const roomSchema = z.object({
  name,
  kind: z.enum(['ceo', 'team', 'project', 'private', 'meeting', 'kitchen', 'recreation', 'lounge', 'lobby']),
  floorId: id,
  departmentId: id.nullable().default(null),
  projectId: id.nullable().default(null),
  x: z.number().min(-200).max(200),
  z: z.number().min(-200).max(200),
  w: z.number().min(3).max(40),
  d: z.number().min(3).max(40),
  doorSide: z.enum(['n', 's', 'e', 'w']),
  doorAt: z.number().min(0).max(1),
  color: hex,
  floor: z.enum(['oak', 'walnut', 'carpet', 'tile', 'concrete']),
  desks: z.number().int().min(0).max(60),
});
export type RoomInput = z.input<typeof roomSchema>;
export const roomCreateSchema = roomSchema.partial().extend({ name, kind: roomSchema.shape.kind, /** Makes it the room of this folder. */ path: z.string().trim().max(1000).optional() });
export const planSchema = z.object({ floorId: id, rooms: z.array(roomSchema.extend({ id: z.string().min(1).max(60) })).max(120) });

export const departmentSchema = z.object({ name, color: hex });
export const projectSchema = z.object({
  name,
  description: z.string().max(4000).default(''),
  color: hex.optional(),
  /** Leave empty to let AgentVerse create a folder. */
  workspacePath: z.string().trim().max(1000).default(''),
});
export const projectPatchSchema = projectSchema.partial().extend({ status: z.enum(['active', 'paused', 'done']).optional() });

export const meetingSchema = z.object({
  topic: z.string().trim().min(1, 'Say what the meeting is about').max(500),
  participantIds: z.array(id).min(2, 'Pick at least two people').max(8),
  projectId: id.nullable().default(null),
  rounds: z.number().int().min(1).max(4).default(2),
  /** In a council everybody answers on their own, so you can compare what different agents say. */
  kind: z.enum(['talk', 'council']).default('talk'),
  /** Hides who said what until you have chosen the best answer. */
  blind: z.boolean().default(false),
});
/** The best answer of a council. Null takes the choice back. */
export const bestSchema = z.object({ employeeId: id.nullable() });

export const providerConfigSchema = z.object({
  /** null removes the stored key. */
  apiKey: z.string().trim().min(8).max(500).nullable().optional(),
  baseUrl: z.union([z.literal(''), z.url()]).optional(),
  defaultModel: z.string().trim().max(120).optional(),
});

export const settingsPatchSchema = z.object({
  companyName: name.optional(),
  handoffPolicy: z.enum(['ask', 'auto']).optional(),
  shareOnlyApproved: z.boolean().optional(),
  idleAlertMinutes: z.number().int().min(1).max(1440).optional(),
  reconnectOnStart: z.boolean().optional(),
  resumeAfterRestart: z.boolean().optional(),
  monthlyBudgetUsd: z.number().min(0).max(1_000_000).nullable().optional(),
  showSessions: z.boolean().optional(),
  sessionDays: z.number().int().min(1).max(3650).optional(),
  sessionsPerRoom: z.number().int().min(1).max(12).optional(),
});

export const commandSchema = z.object({ text: z.string().trim().min(1).max(4000) });
export const speakSchema = z.object({ text: z.string().trim().min(1).max(4000), voice: z.string().max(60).default('') });
