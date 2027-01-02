import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { promises as fs } from 'node:fs';
import type { IncomingMessage } from 'node:http';
import path from 'node:path';
import os from 'node:os';
import cookie from '@fastify/cookie';
import helmet from '@fastify/helmet';
import multipart from '@fastify/multipart';
import rateLimit from '@fastify/rate-limit';
import serveStatic from '@fastify/static';
import Fastify, { LogController, type FastifyBaseLogger, type FastifyInstance, type FastifyReply, type FastifyRequest, type HTTPMethods } from 'fastify';
import { z } from 'zod';
import {
  approvalDecisionSchema, baseName, bestSchema, commandSchema, credentialsSchema, departmentSchema, employeeCreateSchema, employeePatchSchema, floorSchema, foundSessionSchema, meetingSchema, messageSchema, planSchema, projectPatchSchema,
  projectSchema, providerConfigSchema, reviewSchema, roomCreateSchema, roomSchema, sessionCreateSchema, sessionStartSchema, settingsPatchSchema, setupSchema, speakSchema, suggestSchema, switchSchema, taskActionSchema, taskCreateSchema,
  taskPatchSchema, userSchema,
  type AgentFile, type ApiError, type CommandAction, type Role, type SaidFound, type Snapshot, type Suggestion, type User,
} from '@agentverse/shared';
import { atLeast } from '../auth/auth.ts';
import { isLoopback } from '../config.ts';
import { eventFromRow } from '../events/live.ts';
import { AppError, badRequest, notFound } from '../lib/errors.ts';
import { matchPaths, relativeTo, walk } from '../lib/files.ts';
import type { Office } from '../office.ts';
import { classify } from '../orchestration/artifacts.ts';
import { MAX_ATTACHMENT } from '../orchestration/attachments.ts';
import { eventsIn, snippetAround, transcriptOf } from '../sessions/transcript.ts';
import { Voice } from '../voice/voice.ts';
import { Hub } from './hub.ts';

const COOKIE = 'agentverse_session';
const PREVIEW_MS = 30 * 60_000;

declare module 'fastify' {
  interface FastifyRequest {
    user: User | null;
  }
}

const idParam = z.object({ id: z.uuid('That link is not valid.') });

export interface App {
  http: FastifyInstance;
  hub: Hub;
  /** Starts answering the other servers of this office. Call it on the one that runs the agents. */
  lead(): Promise<void>;
}

export async function createApp(office: Office): Promise<App> {
  const { config, auth, sessions, people, tasks, store, library } = office;
  const local = isLoopback(config.host);
  const http = Fastify({ loggerInstance: office.log.child({ part: 'http' }) as FastifyBaseLogger, logController: new LogController({ disableRequestLogging: true }), bodyLimit: 2 * 1024 * 1024, trustProxy: config.trustProxy });
  const voice = new Voice(office.registry.settingsFor('openai'), config.env);

  await http.register(cookie);
  await http.register(rateLimit, { global: false });
  await http.register(multipart, { limits: { fileSize: 20 * 1024 * 1024, files: 1 } });
  // Files you attach arrive as they are, one per request.
  http.addContentTypeParser('application/octet-stream', { parseAs: 'buffer', bodyLimit: MAX_ATTACHMENT }, (_req, body, done) => done(null, body));
  await http.register(helmet, {
    // Set per route below: previews of agents' pages need other rules than the app.
    contentSecurityPolicy: false,
    crossOriginEmbedderPolicy: false,
    strictTransportSecurity: config.secureCookies,
  });

  /* ---------- who may talk to this server ---------- */

  const extraHosts = new Set(config.origins.flatMap((o) => (URL.canParse(o) ? [new URL(o).host] : [])));
  const hostname = (h: string): string => (h.startsWith('[') ? h.slice(0, h.indexOf(']') + 1) : h.split(':')[0]!).toLowerCase();
  /** A page on another site must not reach a local server by pointing its own name at 127.0.0.1. */
  const hostOk = (h: string | undefined): boolean => !!h && (!local || ['localhost', '127.0.0.1', '[::1]'].includes(hostname(h)) || extraHosts.has(h));
  const originOk = (origin: string | undefined, host: string | undefined): boolean => {
    if (!origin) return true;
    if (!URL.canParse(origin)) return false;
    return new URL(origin).host === host || config.origins.includes(origin);
  };

  // Requests that another server of this office has already checked. Only this process knows the token.
  const passOn = randomBytes(24).toString('hex');
  const relayed = (req: FastifyRequest): boolean => req.headers['x-agentverse-relay'] === passOn;

  http.decorateRequest('user', null);
  http.addHook('onRequest', async (req, reply) => {
    if (!relayed(req) && !hostOk(req.headers.host)) throw new AppError(403, 'This address is not allowed.', { hint: 'Open AgentVerse through localhost, or add the address to ALLOWED_ORIGINS.' });
    if (!relayed(req) && !['GET', 'HEAD', 'OPTIONS'].includes(req.method) && !originOk(req.headers.origin, req.headers.host)) throw new AppError(403, 'Requests from other sites are not allowed.');
    reply.header('content-security-policy', "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; media-src 'self' blob: data:; connect-src 'self' ws: wss: data: blob:; worker-src 'self' blob:; frame-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'");
    reply.header('permissions-policy', 'microphone=(self), camera=(), geolocation=()');
    if (req.url.startsWith('/api/')) {
      reply.header('cache-control', 'no-store');
      req.user = await auth.userFor(req.cookies[COOKIE]);
    }
  });

  http.setErrorHandler((err: unknown, req, reply) => {
    const e = err as Error & { statusCode?: number; validation?: unknown };
    let status = 500;
    let body: ApiError = { error: 'Something went wrong on the server. The details are in its log.' };
    if (err instanceof AppError) {
      status = err.status === 499 ? 409 : err.status;
      body = { error: err.message, ...(err.hint ? { hint: err.hint } : {}), ...(err.code ? { code: err.code } : {}) };
    } else if (err instanceof z.ZodError) {
      status = 400;
      const first = err.issues[0];
      body = { error: first ? `${first.path.length ? `${first.path.join('.')}: ` : ''}${first.message}` : 'The request was not valid.' };
    } else if (e.statusCode && e.statusCode < 500) {
      status = e.statusCode;
      body = { error: status === 429 ? 'Too many requests. Wait a moment and try again.' : e.message };
    } else req.log.error({ err: { message: e.message, stack: e.stack }, url: req.url }, 'request failed');
    void reply.status(status).send(body);
  });
  http.setNotFoundHandler((req, reply) => {
    // Every address of the app is index.html. A missing script is not, and saying so makes the mistake visible.
    if (/^\/(api|assets)\//.test(req.url) || !config.webDir) return reply.status(404).send({ error: 'There is nothing at this address.' });
    return reply.type('text/html').sendFile('index.html');
  });

  /* ---------- several servers for one office ---------- */

  const { relay } = office;
  // These need only the database and the voice service, so every server answers them itself.
  const OWN = /^\/api\/(health|me|login|logout|voice)(\/|\?|$)/;
  const KEEP = ['content-type', 'content-disposition', 'content-security-policy', 'cross-origin-resource-policy', 'access-control-allow-origin', 'x-frame-options', 'set-cookie'];
  if (relay) http.addHook('preHandler', async (req, reply) => {
    if (office.leads() || !/^\/(api|preview)\//.test(req.url) || OWN.test(req.url)) return;
    const head = (k: string) => (req.headers[k] ? { [k]: String(req.headers[k]) } : {});
    const raw = Buffer.isBuffer(req.body);
    const r = await relay.call({ method: req.method, url: req.url, headers: { ...head('cookie'), ...head('host'), ...head('user-agent'), 'x-agentverse-proto': req.protocol, ...(req.body === undefined ? {} : { 'content-type': raw ? 'application/octet-stream' : 'application/json' }) }, body: req.body === undefined ? null : raw ? (req.body as Buffer).toString('base64') : JSON.stringify(req.body) });
    return reply.status(r.status).headers(r.headers).send(Buffer.from(r.body, 'base64'));
  });
  const lead = async (): Promise<void> => relay?.serve(async (c) => {
    const r = await http.inject({ method: c.method as 'GET', url: c.url, headers: { ...c.headers, 'x-agentverse-relay': passOn }, ...(c.body === null ? {} : { payload: c.headers['content-type'] === 'application/octet-stream' ? Buffer.from(c.body, 'base64') : c.body }) });
    return { status: r.statusCode, headers: Object.fromEntries(KEEP.flatMap((k) => (r.headers[k] ? [[k, String(r.headers[k])]] : []))), body: r.rawPayload.toString('base64') };
  });
  const snapshot = async (token: string): Promise<Snapshot> => {
    if (!relay || office.leads()) return office.snapshot();
    const r = await relay.call({ method: 'GET', url: '/api/state', headers: { cookie: `${COOKIE}=${token}` }, body: null });
    return JSON.parse(Buffer.from(r.body, 'base64').toString()) as Snapshot;
  };

  /* ---------- small helpers ---------- */

  type Handler = (req: FastifyRequest & { user: User }, reply: FastifyReply) => Promise<unknown>;
  const route = (method: HTTPMethods, url: string, role: Role | 'anyone', fn: Handler, opts: { max?: number; bodyLimit?: number } = {}) => {
    http.route({
      method,
      url,
      ...(opts.bodyLimit ? { bodyLimit: opts.bodyLimit } : {}),
      ...(opts.max ? { config: { rateLimit: { max: opts.max, timeWindow: '1 minute' } } } : {}),
      handler: async (req, reply) => {
        if (role !== 'anyone') {
          if (!req.user) throw new AppError(401, 'Sign in first.');
          if (!atLeast(req.user, role)) throw new AppError(403, role === 'owner' ? 'Only an owner can do this.' : 'Your account can look, but not change anything.');
        }
        const out = await fn(req as never, reply);
        return reply.sent ? undefined : (out ?? { ok: true });
      },
    });
  };
  const id = (req: FastifyRequest): string => idParam.parse(req.params).id;
  const disposition = (name: string, inline: boolean) => `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(name)}`;
  const ceo = (u: User) => ({ kind: 'ceo' as const, name: u.displayName });
  const signIn = (reply: FastifyReply, token: string, expires: Date) => reply.setCookie(COOKIE, token, { path: '/', httpOnly: true, sameSite: 'strict', secure: config.secureCookies, expires });

  /* ---------- accounts ---------- */

  route('GET', '/api/health', 'anyone', async () => ({ ok: true }));
  route('GET', '/api/me', 'anyone', async (req) => {
    const needsSetup = await auth.needsSetup();
    return { user: req.user, needsSetup, needsSetupCode: needsSetup && !local, companyName: office.settings().companyName };
  });
  route('POST', '/api/setup', 'anyone', async (req, reply) => {
    const b = setupSchema.parse(req.body);
    if (!local && b.setupCode !== auth.setupCode) throw new AppError(403, 'The setup code is wrong.', { hint: 'It is printed in the terminal where the server runs.' });
    const user = await auth.createUser({ username: b.username, password: b.password, displayName: b.displayName, role: 'owner' }, true);
    await office.seed({ companyName: b.companyName });
    const s = await auth.openSession(user.id, req.headers['user-agent'] ?? '');
    signIn(reply, s.token, s.expires);
    return { user };
  }, { max: 10 });
  route('POST', '/api/login', 'anyone', async (req, reply) => {
    const b = credentialsSchema.parse(req.body);
    const s = await auth.login(b.username, b.password, req.ip, req.headers['user-agent'] ?? '');
    signIn(reply, s.token, s.expires);
    return { user: s.user };
  }, { max: 20 });
  route('POST', '/api/logout', 'anyone', async (req, reply) => {
    await auth.logout(req.cookies[COOKIE]);
    reply.clearCookie(COOKIE, { path: '/' });
  });
  route('POST', '/api/me/password', 'viewer', async (req) => {
    const b = z.object({ current: z.string().max(200), next: z.string().min(10, 'Use at least 10 characters').max(200) }).parse(req.body);
    await auth.changePassword(req.user.id, b.current, b.next, req.cookies[COOKIE]);
  }, { max: 10 });
  route('GET', '/api/users', 'owner', async () => auth.users());
  route('POST', '/api/users', 'owner', async (req) => auth.createUser(userSchema.parse(req.body)));
  route('DELETE', '/api/users/:id', 'owner', async (req) => {
    if (id(req) === req.user.id) throw badRequest('You cannot remove your own account.');
    await auth.removeUser(id(req));
  });

  /* ---------- the office ---------- */

  route('GET', '/api/state', 'viewer', async () => office.snapshot());
  route('PATCH', '/api/settings', 'owner', async (req) => office.saveSettings(settingsPatchSchema.parse(req.body) as never));
  route('GET', '/api/usage', 'viewer', async (req) => office.usage(z.object({ days: z.coerce.number().int().min(1).max(365).default(30) }).parse(req.query).days));
  route('GET', '/api/events', 'viewer', async (req) => {
    const q = z.object({ employeeId: z.uuid().optional(), taskId: z.uuid().optional(), before: z.coerce.number().int().optional(), limit: z.coerce.number().int().min(1).max(500).default(100), types: z.string().max(400).optional() }).parse(req.query);
    const rows = await office.db.query(
      `SELECT * FROM events WHERE ($1::uuid IS NULL OR employee_id = $1) AND ($2::uuid IS NULL OR task_id = $2) AND ($3::bigint IS NULL OR seq < $3) AND ($4::text[] IS NULL OR type = ANY($4)) ORDER BY seq DESC LIMIT $5`,
      [q.employeeId ?? null, q.taskId ?? null, q.before ?? null, q.types ? q.types.split(',') : null, q.limit],
    );
    return rows.map(eventFromRow).reverse();
  });

  /** Looks through everything that was said, newest first. */
  route('GET', '/api/search', 'viewer', async (req): Promise<SaidFound[]> => {
    const words = z.object({ q: z.string().max(200).default('') }).parse(req.query).q.trim().split(/\s+/).filter((w) => w.length > 1).slice(0, 6);
    if (!words.length) return [];
    const rows = await office.db.query<{ seq: string | number; at: string; type: string; employee_id: string; session_id: string | null; title: string | null; text: string; who: string | null }>(
      `SELECT e.seq, e.at, e.type, e.employee_id, e.session_id, s.title, e.body->>'text' AS text, e.body->'from'->>'kind' AS who FROM events e LEFT JOIN agent_sessions s ON s.id = e.session_id
       WHERE e.type IN ('message.sent','message.reply') AND e.employee_id IS NOT NULL AND e.body->>'text' ILIKE ALL($1::text[]) ORDER BY e.seq DESC LIMIT 30`,
      // What is typed is searched for as it is: % and _ are not wildcards.
      [words.map((w) => `%${w.replace(/[\\%_]/g, '\\$&')}%`)],
    );
    return rows.map((r) => ({ seq: Number(r.seq), at: r.at, employeeId: r.employee_id, sessionId: r.session_id, title: r.title ?? '', mine: r.type === 'message.sent' && r.who === 'ceo', snippet: snippetAround(r.text, words[0]!) }));
  }, { max: 120 });

  route('POST', '/api/rooms', 'manager', async (req) => people.addRoom(roomCreateSchema.parse(req.body)));
  route('PUT', '/api/rooms', 'manager', async (req) => people.savePlan(planSchema.parse(req.body)));
  route('PATCH', '/api/rooms/:id', 'manager', async (req) => people.editRoom(id(req), patchOf(roomSchema, req.body) as never));
  route('DELETE', '/api/rooms/:id', 'manager', async (req) => library.removeRoom(id(req)));
  route('POST', '/api/floors', 'manager', async (req) => people.addFloor(floorSchema.parse(req.body).name));
  route('PATCH', '/api/floors/:id', 'manager', async (req) => people.editFloor(id(req), floorSchema.parse(req.body).name));
  route('DELETE', '/api/floors/:id', 'manager', async (req) => people.removeFloor(id(req)));
  route('POST', '/api/departments', 'manager', async (req) => people.addDepartment(departmentSchema.parse(req.body)));
  route('PATCH', '/api/departments/:id', 'manager', async (req) => people.editDepartment(id(req), patchOf(departmentSchema, req.body)));
  route('DELETE', '/api/departments/:id', 'manager', async (req) => people.removeDepartment(id(req)));
  route('POST', '/api/projects', 'manager', async (req) => people.addProject(projectSchema.parse(req.body)));
  route('PATCH', '/api/projects/:id', 'manager', async (req) => people.editProject(id(req), patchOf(projectPatchSchema, req.body) as never));
  route('DELETE', '/api/projects/:id', 'manager', async (req) => people.removeProject(id(req)));

  /** Folders on this computer, for choosing where a project lives. */
  route('GET', '/api/folders', 'manager', async (req) => {
    const at = path.resolve(z.object({ path: z.string().max(1000).default('') }).parse(req.query).path || os.homedir());
    const entries = await fs.readdir(at, { withFileTypes: true }).catch((e: NodeJS.ErrnoException) => {
      throw new AppError(e.code === 'ENOENT' ? 404 : 403, e.code === 'ENOENT' ? 'That folder does not exist.' : 'That folder cannot be opened.');
    });
    const folders = entries.filter((e) => e.isDirectory() && !e.name.startsWith('.') && e.name !== 'node_modules').map((e) => e.name).sort((a, b) => a.localeCompare(b)).slice(0, 500);
    const parent = path.dirname(at);
    return { path: at, parent: parent === at ? null : parent, separator: path.sep, folders, isRepo: entries.some((e) => e.name === '.git') };
  });

  /* ---------- employees and their sessions ---------- */

  route('POST', '/api/employees', 'manager', async (req) => people.hire(employeeCreateSchema.parse(req.body)));
  route('PATCH', '/api/employees/:id', 'manager', async (req) => people.edit(id(req), patchOf(employeePatchSchema, req.body) as never));
  route('DELETE', '/api/employees/:id', 'manager', async (req) => {
    const { stop } = z.object({ stop: z.stringbool().default(false) }).parse(req.query);
    return (await people.employee(id(req))).role === 'session' ? library.putAway(id(req), stop) : people.letGo(id(req), stop);
  });
  route('POST', '/api/suggest', 'manager', async (req): Promise<Suggestion> => {
    const b = suggestSchema.parse(req.body), rules = await people.suggest(b.description);
    if (!b.ai) return { name: rules.name, title: rules.title ?? '', by: null };
    return (await office.planner.suggest(b.description, b.provider)) ?? { name: rules.name, title: rules.title ?? 'Assistant', by: null };
  }, { max: 40 });
  /** Agents that are described in files, as Claude Code reads them. */
  route('GET', '/api/agent-files', 'manager', async (req): Promise<AgentFile[]> => {
    const { projectId } = z.object({ projectId: z.uuid().optional() }).parse(req.query);
    const dir = projectId ? ((await store.projects.get(projectId))?.workspacePath ?? null) : null;
    return (await Promise.all(office.registry.all().map((p) => p.agentFiles?.(dir) ?? []))).flat();
  });
  route('GET', '/api/former', 'viewer', async () => people.former());
  route('POST', '/api/former/:id/return', 'manager', async (req) => people.bringBack(id(req)));
  route('POST', '/api/employees/:id/session', 'manager', async (req) => {
    const b = sessionStartSchema.parse(req.body);
    if (b.mode === 'launch') return sessions.launch(id(req));
    if (b.mode === 'open') return sessions.switchTo(id(req), b.sessionId);
    const found = library.find((await people.employee(id(req))).provider, b.providerSessionId);
    const s = await sessions.attach(id(req), found, b.mode);
    // Whoever stood for this session until now has no more reason to be here.
    void library.scan(false).catch(() => undefined);
    return s;
  });
  /** Another AI goes on with this conversation. Returns who answers from now on. */
  route('POST', '/api/employees/:id/switch', 'manager', async (req) => office.handover.switch(id(req), switchSchema.parse(req.body), ceo(req.user)));
  route('GET', '/api/employees/:id/sessions', 'viewer', async (req) => sessions.sessionsOf(id(req)));
  /** Files of their folder, for naming one with @ in a message. Only those who may send messages see them. */
  route('GET', '/api/employees/:id/files', 'manager', async (req) => {
    const { q } = z.object({ q: z.string().max(200).default('') }).parse(req.query);
    const e = await people.employee(id(req)), s = e.sessionId ? await store.sessions.get(e.sessionId) : null;
    // A connected session may work somewhere else than the folder of the office.
    const dir = s?.cwd ?? (await sessions.workspaceFor(e));
    const all = await walk(dir, { limit: 4000 });
    return matchPaths(all.map((f) => relativeTo(dir, f.path)), q, 12);
  });
  /** One conversation as a Markdown file. */
  route('GET', '/api/employees/:id/export', 'viewer', async (req, reply) => {
    const e = await people.employee(id(req));
    const { session } = z.object({ session: z.uuid().optional() }).parse(req.query);
    const wanted = session ?? e.sessionId, s = wanted ? await store.sessions.get(wanted) : null;
    if (!s || s.employeeId !== e.id) throw notFound('That conversation');
    const title = s.title || `Conversation with ${e.name}`;
    const text = transcriptOf(await eventsIn(office.db, [s.id]), { title, name: e.name, tool: office.registry.get(s.provider).label, model: s.model });
    reply.header('content-type', 'text/markdown; charset=utf-8');
    reply.header('content-disposition', disposition(`${title.replace(/[^\p{L}\p{N} _-]+/gu, ' ').trim().slice(0, 60) || 'conversation'}.md`, false));
    return reply.send(text);
  });
  route('POST', '/api/employees/:id/session-title', 'manager', async (req) => sessions.rename(id(req), z.object({ title: z.string().trim().min(1, 'Enter a title').max(120) }).parse(req.body).title));
  route('POST', '/api/employees/:id/past', 'viewer', async (req) => ({ imported: await sessions.loadPast(id(req)) }));
  route('POST', '/api/employees/:id/compact', 'manager', async (req) => sessions.compact(id(req)));
  route('POST', '/api/employees/:id/session/:action', 'manager', async (req) => {
    const { action } = z.object({ action: z.enum(['reconnect', 'disconnect', 'end']) }).parse(req.params);
    if (action === 'reconnect') {
      const s = await sessions.reconnect(id(req));
      tasks.pump(id(req));
      return s;
    }
    return action === 'disconnect' ? sessions.disconnect(id(req)) : sessions.terminate(id(req));
  });
  route('POST', '/api/employees/:id/messages', 'manager', async (req) => {
    const b = messageSchema.parse(req.body);
    const e = await people.employee(id(req));
    // A follow-up to interrupted or reviewed work continues that task.
    const open = b.mode === 'instruction' || b.mode === 'feedback' ? await tasks.openTaskOf(e.id) : null;
    if (open) await tasks.reopen(open);
    return sessions.message(e.id, b, ceo(req.user), open?.id ?? null);
  });
  route('POST', '/api/employees/:id/interrupt', 'manager', async (req) => sessions.interrupt(id(req)));
  route('POST', '/api/employees/:id/pause', 'manager', async (req) => sessions.pause(id(req)));
  route('POST', '/api/employees/:id/resume', 'manager', async (req) => {
    await sessions.resume(id(req));
    tasks.pump(id(req));
  });

  /* ---------- the sessions on this computer ---------- */

  route('GET', '/api/library', 'viewer', async (req) => (req.user.role === 'viewer' ? library.inside() : library.view()));
  route('POST', '/api/library/scan', 'manager', async () => {
    await library.scan(true);
    return library.view();
  });
  route('POST', '/api/library/desk', 'manager', async (req) => {
    const s = foundSessionSchema.parse(req.body);
    return library.giveDesk(s.provider, s.id);
  });
  route('POST', '/api/library/folder', 'manager', async (req) => {
    const b = z.object({ path: z.string().min(1).max(1000), visible: z.boolean() }).parse(req.body);
    await library.showFolder(b.path, b.visible);
  });
  route('POST', '/api/sessions', 'manager', async (req) => library.begin(sessionCreateSchema.parse(req.body), ceo(req.user)));

  route('POST', '/api/attachments', 'manager', async (req) => {
    if (!Buffer.isBuffer(req.body)) throw badRequest('Send the file itself as the body of the request.');
    return office.attachments.save(z.object({ name: z.string().min(1).max(400) }).parse(req.query).name, req.body);
  }, { bodyLimit: MAX_ATTACHMENT });
  route('GET', '/api/attachments/:id', 'viewer', async (req, reply) => {
    const { file, stream } = await office.attachments.open(id(req));
    const image = file.mime.startsWith('image/') && file.mime !== 'image/svg+xml';
    reply.header('content-security-policy', "sandbox; default-src 'none'");
    reply.header('content-disposition', disposition(file.name, image));
    reply.header('content-length', file.size);
    return reply.type(image ? file.mime : 'application/octet-stream').send(stream);
  });

  /* ---------- work ---------- */

  route('POST', '/api/tasks', 'manager', async (req) => tasks.create(taskCreateSchema.parse(req.body)));
  route('PATCH', '/api/tasks/:id', 'manager', async (req) => tasks.edit(id(req), taskPatchSchema.parse(req.body)));
  route('DELETE', '/api/tasks/:id', 'manager', async (req) => tasks.remove(id(req)));
  route('POST', '/api/tasks/:id/action', 'manager', async (req) => {
    const b = taskActionSchema.parse(req.body);
    switch (b.action) {
      case 'cancel':
        return tasks.cancel(id(req));
      case 'approve':
        return tasks.approve(id(req));
      case 'request_changes':
        return tasks.requestChanges(id(req), b.note ?? '');
      case 'prioritise':
        return tasks.prioritise(id(req));
      default:
        return tasks.retry(id(req));
    }
  });
  route('POST', '/api/approvals/:id', 'manager', async (req) => sessions.decide(id(req), approvalDecisionSchema.parse(req.body)));
  route('POST', '/api/meetings', 'manager', async (req) => office.meetings.start(meetingSchema.parse(req.body)));
  route('POST', '/api/meetings/:id/end', 'manager', async (req) => office.meetings.end(id(req)));
  route('POST', '/api/meetings/:id/best', 'manager', async (req) => office.meetings.choose(id(req), bestSchema.parse(req.body).employeeId));
  route('GET', '/api/scores', 'viewer', async () => office.meetings.scores());
  route('POST', '/api/notifications/read', 'viewer', async (req) => office.notifications.read(z.object({ ids: z.union([z.literal('all'), z.array(z.uuid()).max(500)]) }).parse(req.body).ids));
  route('POST', '/api/command/interpret', 'manager', async (req) => office.planner.interpret(commandSchema.parse(req.body).text), { max: 60 });
  route('POST', '/api/command/execute', 'manager', async (req) => office.planner.execute(actionsSchema.parse(req.body).actions as CommandAction[]));

  /* ---------- deliverables ---------- */

  route('GET', '/api/artifacts/:id/versions', 'viewer', async (req) => office.artifacts.versions(id(req)));
  route('GET', '/api/artifacts/:id/content', 'viewer', async (req, reply) => {
    const q = z.object({ version: z.coerce.number().int().min(1).optional(), download: z.string().optional() }).parse(req.query);
    const f = await office.artifacts.open(id(req), q.version);
    // Files come from agents, so the browser must never run them as part of this site.
    reply.header('content-security-policy', "sandbox; default-src 'none'; img-src data:; media-src 'self'; style-src 'unsafe-inline'");
    reply.header('content-disposition', disposition(baseName(f.artifact.path), q.download === undefined));
    reply.header('content-length', f.size);
    const mime = f.artifact.kind === 'web' ? 'text/plain' : f.artifact.mime;
    return reply.type(mime.startsWith('text/') ? `${mime}; charset=utf-8` : mime).send(f.stream);
  });
  route('POST', '/api/artifacts/:id/review', 'manager', async (req) => {
    const b = reviewSchema.parse(req.body);
    if (b.status === 'changes_requested' && !b.note?.trim()) throw badRequest('Say what should change.');
    const a = await office.artifacts.review(id(req), b.status, b.note?.trim() || null);
    const said = b.note ? ` They said: ${b.note}` : '';
    if (b.status === 'changes_requested') {
      const open = await tasks.openTaskOf(a.employeeId);
      if (open) await tasks.reopen(open);
      await sessions.message(a.employeeId, { text: `I reviewed "${a.title}" (${a.path}) and want changes: ${b.note}`, mode: 'feedback', interrupt: false, voice: false }, ceo(req.user), open?.id ?? null);
    } else if (b.status !== 'unreviewed') sessions.note(a.employeeId, `[Office note: the CEO ${b.status} "${a.title}".${said}]`);
    return a;
  });

  /** A web page made by an agent runs on a signed address in a sandbox, without cookies and without network access. */
  const sign = (artifactId: string, until: number): string => createHmac('sha256', config.secret).update(`preview|${artifactId}|${until}`).digest('base64url');
  route('POST', '/api/artifacts/:id/preview', 'viewer', async (req) => {
    const a = await store.artifacts.get(id(req));
    if (!a) throw notFound('That deliverable');
    const until = Date.now() + PREVIEW_MS;
    return { url: `/preview/${a.id}/${until}/${sign(a.id, until)}/${encodeURIComponent(baseName(a.path))}` };
  });
  http.get('/preview/:id/:until/:sig/*', async (req, reply) => {
    const p = z.object({ id: z.uuid(), until: z.coerce.number(), sig: z.string().max(100), '*': z.string().max(500) }).parse(req.params);
    const want = Buffer.from(sign(p.id, p.until)), got = Buffer.from(p.sig);
    if (p.until < Date.now() || want.length !== got.length || !timingSafeEqual(want, got)) throw new AppError(403, 'This preview has expired. Open it again.');
    const main = await store.artifacts.get(p.id);
    if (!main) throw notFound('That deliverable');
    // Only files this employee produced in the same folder can be loaded next to the page.
    const wanted = path.posix.normalize(path.posix.join(path.posix.dirname(main.path), p['*']));
    const [file] = await store.artifacts.where('WHERE employee_id = $1 AND path = $2 AND root = (SELECT root FROM artifacts WHERE id = $3)', [main.employeeId, wanted, main.id]);
    if (!file) throw notFound('That file');
    const f = await office.artifacts.open(file.id);
    const self = `${relayed(req) ? String(req.headers['x-agentverse-proto']) : req.protocol}://${req.headers.host}/preview/${p.id}/`;
    reply.header('content-security-policy', `sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' ${self}; style-src 'unsafe-inline' ${self}; img-src data: blob: ${self}; font-src data: ${self}; media-src data: blob: ${self}; frame-ancestors 'self'`);
    reply.header('cross-origin-resource-policy', 'cross-origin');
    reply.header('access-control-allow-origin', '*');
    reply.header('x-frame-options', 'SAMEORIGIN');
    const ext = path.extname(wanted).toLowerCase();
    const mime = ext === '.css' ? 'text/css' : /^\.m?js$/.test(ext) ? 'text/javascript' : classify(wanted).mime;
    return reply.type(mime.startsWith('text/') ? `${mime}; charset=utf-8` : mime).send(f.stream);
  });

  /* ---------- providers ---------- */

  route('POST', '/api/providers/:pid/check', 'manager', async (req) => office.registry.check(pid(req)));
  route('PUT', '/api/providers/:pid', 'owner', async (req) => office.registry.configure(pid(req), providerConfigSchema.parse(req.body)));
  route('GET', '/api/providers/:pid/models', 'viewer', async (req) => office.registry.models(pid(req)));
  route('GET', '/api/providers/:pid/sessions', 'manager', async (req) => library.of(pid(req)));
  route('POST', '/api/providers/:pid/prepare', 'owner', async (req) => office.registry.prepare(pid(req), z.object({ kind: z.enum(['install', 'signIn']) }).parse(req.body).kind));

  /* ---------- voice ---------- */

  route('GET', '/api/voice', 'viewer', async () => voice.options());
  route('POST', '/api/voice/speak', 'viewer', async (req, reply) => {
    const b = speakSchema.parse(req.body);
    const abort = new AbortController();
    reply.raw.on('close', () => abort.abort());
    let started = false;
    await voice.speak(b.text, b.voice, (pcm) => {
      if (!started) {
        started = true;
        reply.hijack();
        reply.raw.writeHead(200, { 'content-type': 'audio/pcm', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
      }
      reply.raw.write(pcm);
    }, abort.signal);
    if (started) reply.raw.end();
    else if (!abort.signal.aborted) throw new AppError(502, 'The voice service sent no sound.');
    return undefined;
  }, { max: 60 });
  route('POST', '/api/voice/transcribe', 'manager', async (req) => {
    const part = await req.file();
    if (!part) throw badRequest('There is no recording in this request.');
    return { text: await voice.transcribe(await part.toBuffer(), part.mimetype) };
  }, { max: 60 });

  if (config.webDir) await http.register(serveStatic, { root: config.webDir, wildcard: false, setHeaders: (reply, file) => void reply.header('cache-control', /[\\/]assets[\\/]/.test(file) ? 'public, max-age=31536000, immutable' : 'no-cache') });

  await http.ready();
  const parseCookies = (req: IncomingMessage): string | undefined => http.parseCookie(req.headers.cookie ?? '')[COOKIE];
  const hub = new Hub(http.server, office, { allowed: (req) => hostOk(req.headers.host) && !!req.headers.origin && originOk(req.headers.origin, req.headers.host), token: parseCookies, snapshot });
  library.watched = () => hub.size > 0 || !!relay;
  http.addHook('onClose', async () => hub.close());
  return { http, hub, lead };
}

const pid = (req: FastifyRequest): string => z.object({ pid: z.string().regex(/^[a-z0-9-]{1,60}$/) }).parse(req.params).pid;

/** Like schema.partial(), but fields that were not sent stay unset instead of getting their default. */
function patchOf<S extends z.ZodObject>(schema: S, body: unknown): Partial<z.output<S>> {
  const sent = new Set(Object.keys((body ?? {}) as object));
  const parsed = schema.partial().parse(body) as Record<string, unknown>;
  return Object.fromEntries(Object.entries(parsed).filter(([k]) => sent.has(k))) as Partial<z.output<S>>;
}

const uid = z.uuid();
const short = z.string().min(1).max(60);
const ref = z.string().min(1).max(40);
const actionsSchema = z.object({
  actions: z
    .array(
      z.discriminatedUnion('kind', [
        z.object({ kind: z.literal('create_project'), ref, name: short, description: z.string().max(4000) }),
        z.object({ kind: z.literal('create_department'), name: short }),
        z.object({ kind: z.literal('create_room'), name: short, roomKind: roomSchema.shape.kind }),
        z.object({ kind: z.literal('hire'), name: z.string().max(60), title: z.string().max(80), provider: z.string().max(60).nullable(), instructions: z.string().max(4000) }),
        z.object({ kind: z.literal('assign_task'), ref, employeeId: uid, projectRef: ref.nullable(), title: z.string().min(1).max(200), details: z.string().max(20_000), priority: taskCreateSchema.shape.priority.unwrap(), after: z.array(ref).max(30) }),
        z.object({ kind: z.literal('move_to_project'), employeeId: uid, projectRef: ref }),
        z.object({ kind: z.literal('message'), employeeId: uid, text: z.string().max(20_000), mode: z.enum(['instruction', 'question', 'report']) }),
        z.object({ kind: z.literal('control'), employeeId: uid, action: z.enum(['interrupt', 'pause', 'resume']) }),
        z.object({ kind: z.literal('meeting'), employeeIds: z.array(uid).min(2).max(8), topic: z.string().min(1).max(500) }),
        z.object({ kind: z.literal('show'), target: z.enum(['employee', 'room', 'dashboard']), id: uid.nullable() }),
      ]),
    )
    .min(1)
    .max(60),
});

