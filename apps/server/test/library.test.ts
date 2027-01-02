import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { migrate, openDb } from '../src/db/db.ts';
import { createLog } from '../src/lib/log.ts';
import { folderOf } from '../src/orchestration/library.ts';
import { titleFrom } from '../src/providers/pictures.ts';
import type { StoredSession } from '../src/providers/types.ts';
import { sweep, testOffice, type TestOffice } from './harness.ts';

const me = { kind: 'ceo' as const, name: 'Me' };
const DAY = 86_400_000;

let o: TestOffice, root: string, n = 0;
beforeEach(async () => {
  o = await testOffice();
  // Outside the office's own data folder, like the projects of a real person.
  root = `${o.dir}-code`;
  await o.seed({ companyName: 'T' });
});
afterEach(async () => {
  await o.close();
  sweep(root);
});

/** Puts a stored session into a folder. `age` is in days. */
function session(folder: string, title: string, age: number, more: Partial<StoredSession> = {}): string {
  const cwd = path.join(root, folder), id = `s-${++n}`;
  mkdirSync(cwd, { recursive: true });
  o.script.stored.push({ id, title, cwd, gitBranch: null, lastModified: new Date(Date.now() - age * DAY - n).toISOString(), sizeBytes: 100, archived: false, ...more });
  return id;
}
const people = async () => (await o.people.employees()).filter((e) => e.role === 'session');
const titles = async () => (await people()).map((e) => e.title).sort();
const roomOf = async (name: string) => (await o.store.rooms.where('')).find((r) => r.name === name);

describe('sessions on this computer', () => {
  it('turn into people, one room per folder', async () => {
    session('shop', 'Fix the login', 0.1);
    session('shop', 'Add a cart', 1);
    session('blog', 'Write a post', 2);
    session('blog', 'Forgotten', 90);
    session('blog', 'Put aside', 1, { archived: true });
    session('blog', 'From a script', 1, { byProgram: true });
    const gone = session('deleted', 'Its folder is gone', 1.5);
    rmSync(path.join(root, 'deleted'), { recursive: true });
    await o.library.scan(true);

    expect(await titles()).toEqual(['Add a cart', 'Fix the login', 'Write a post']);
    const shop = (await roomOf('shop'))!;
    expect(shop).toMatchObject({ kind: 'project', desks: 2 });
    expect((await people()).filter((e) => e.roomId === shop.id).map((e) => e.title).sort()).toEqual(['Add a cart', 'Fix the login']);
    expect((await o.store.projects.get(shop.projectId!))!.workspacePath).toBe(path.join(root, 'shop'));
    expect(await roomOf('deleted')).toBeUndefined();

    // Everything is on the list, grouped by folder, whether it has a desk or not.
    const { folders } = await o.library.view();
    expect(folders.map((f) => [f.name, f.exists, f.sessions.length])).toEqual([['shop', true, 2], ['blog', true, 4], ['deleted', false, 1]]);
    expect(folders[0]!.sessions[0]).toMatchObject({ title: 'Fix the login', employeeId: expect.any(String) });
    expect(folders[2]!.sessions[0]).toMatchObject({ id: gone, employeeId: null });

    // Looking again changes nothing, and the same session keeps its face and name.
    const before = await people();
    await o.library.scan(true);
    expect(await people()).toEqual(before);
    expect(new Set(before.map((e) => e.name)).size).toBe(3);
  });

  it('make room for newer ones, but not when you worked with them', async () => {
    await o.saveSettings({ sessionsPerRoom: 2 });
    const old = session('shop', 'Old', 3);
    session('shop', 'Middle', 2);
    await o.library.scan(true);
    const oldOne = (await people()).find((e) => e.title === 'Old')!;
    await (await o.sessions.deliver(oldOne.id, { text: 'Hello again', mode: 'instruction', from: me })).result;
    expect(o.script.opened.at(-1)).toMatchObject({ resumeId: old, cwd: path.join(root, 'shop') });
    await o.sessions.disconnect(oldOne.id);
    session('shop', 'New', 1);
    session('shop', 'Newest', 0);
    await o.library.scan(true);
    expect(await titles()).toEqual(['New', 'Newest', 'Old']);
    // Everybody fits when more are allowed.
    await o.saveSettings({ sessionsPerRoom: 6 });
    await o.library.scan(true);
    expect(await titles()).toEqual(['Middle', 'New', 'Newest', 'Old']);
    expect((await o.now(oldOne.id)).name).toBe(oldOne.name);
  });

  it('can be put away and get their desk back, one by one or as a folder', async () => {
    const a = session('shop', 'A', 0);
    session('shop', 'B', 1);
    await o.library.scan(true);
    const ann = (await people()).find((e) => e.title === 'A')!;
    await o.library.putAway(ann.id, false);
    await o.library.scan(true);
    expect(await titles()).toEqual(['B']);
    // Guests only learn about what sits in the office.
    expect((await o.library.view()).folders[0]!.sessions.map((s) => s.title).sort()).toEqual(['A', 'B']);
    expect((await o.library.inside()).folders[0]!.sessions.map((s) => s.title)).toEqual(['B']);
    const back = await o.library.giveDesk('scripted', a);
    expect(back).toMatchObject({ title: 'A', name: ann.name, appearance: ann.appearance });

    const room = (await roomOf('shop'))!;
    await o.library.removeRoom(room.id);
    await o.library.scan(true);
    expect(await titles()).toEqual([]);
    expect(await roomOf('shop')).toBeUndefined();
    expect((await o.library.view()).folders[0]).toMatchObject({ name: 'shop', hidden: true });
    expect((await o.library.inside()).folders).toEqual([]);
    await o.library.showFolder(path.join(root, 'shop'), true);
    expect(await titles()).toEqual(['A', 'B']);
  });

  it('leave nothing behind when they are gone', async () => {
    session('shop', 'A', 0);
    await o.library.scan(true);
    expect(await roomOf('shop')).toBeDefined();
    o.script.stored = [];
    session('blog', 'B', 0);
    await o.library.scan(true);
    expect(await titles()).toEqual(['B']);
    expect(await roomOf('shop')).toBeUndefined();
    expect((await o.store.projects.where('')).map((p) => p.name)).toEqual(['blog']);
  });

  it('fill floor after floor', async () => {
    for (let i = 0; i < 12; i++) session(`folder-${i}`, `S${i}`, i / 10);
    await o.library.scan(true);
    const floors = await o.store.floors.where('ORDER BY level');
    expect(floors.map((f) => f.name)).toEqual(['Ground floor', 'Floor 1']);
    const rooms = (await o.store.rooms.where('')).filter((r) => r.kind === 'project');
    expect(rooms).toHaveLength(12);
    // The latest folders are the closest.
    expect(rooms.filter((r) => r.floorId === floors[0]!.id).map((r) => r.name).sort()).toEqual(['folder-0', 'folder-1', 'folder-2', 'folder-3']);
    await expect(o.people.removeFloor(floors[1]!.id)).rejects.toThrow(/still rooms/);
  });

  it('bring their history along once, with the times at which it happened', async () => {
    session('shop', 'A', 0);
    o.script.past = [{ type: 'prompt', text: 'What is this?', at: '2026-05-01T10:00:00.000Z' }, { type: 'text', text: 'A shop.', at: '2026-05-01T10:00:05.000Z' }];
    await o.library.scan(true);
    const [ann] = await people();
    expect(await o.sessions.loadPast(ann!.id)).toBe(2);
    expect(await o.sessions.loadPast(ann!.id)).toBe(0);
    const saved = await o.db.query('SELECT type, past, at FROM events WHERE employee_id = $1 ORDER BY seq', [ann!.id]);
    expect(saved).toEqual([{ type: 'message.sent', past: true, at: '2026-05-01T10:00:00.000Z' }, { type: 'message.reply', past: true, at: '2026-05-01T10:00:05.000Z' }]);
    // Meanwhile it went on in a terminal. Only what is new is added, before anything that happens here.
    o.script.past.push({ type: 'text', text: 'More.', at: '2026-05-02T10:00:00.000Z' });
    await (await o.sessions.deliver(ann!.id, { text: 'Go on', mode: 'instruction', from: me })).result;
    await o.live.settled();
    const all = await o.db.query<{ type: string; past: boolean }>(`SELECT type, past FROM events WHERE employee_id = $1 AND type LIKE 'message.%' ORDER BY seq`, [ann!.id]);
    expect(all.map((e) => e.past)).toEqual([true, true, true, false, false]);
  });

  it('are watched while another program has them open, and refuse to be taken by accident', async () => {
    const a = session('shop', 'A', 0);
    o.script.openIn.set(a, 'busy');
    await o.library.scan(true);
    const [ann] = await people();
    expect(o.sessions.isObserved(ann!.id)).toBe(true);
    await o.until('they are seen working', async () => (await o.now(ann!.id)).status === 'thinking');
    expect((await o.store.sessions.where(''))[0]).toMatchObject({ elsewhere: 'busy', origin: 'observed' });
    await expect(o.sessions.message(ann!.id, { text: 'Stop that', mode: 'instruction', interrupt: false, voice: false }, me, null)).rejects.toMatchObject({ code: 'elsewhere' });

    // Closed there: free again, and nobody has to do anything.
    o.script.openIn.clear();
    await o.library.scan(true);
    expect(o.sessions.isLive(ann!.id)).toBe(false);
    expect((await o.store.sessions.where(''))[0]).toMatchObject({ elsewhere: null, origin: 'attached' });

    // Open again, and this time you insist.
    o.script.openIn.set(a, 'idle');
    await o.library.scan(true);
    await o.sessions.message(ann!.id, { text: 'I go on here', mode: 'instruction', interrupt: false, voice: false, takeOver: true }, me, null);
    expect(o.script.opened.at(-1)).toMatchObject({ resumeId: a });
    await o.library.scan(true);
    expect(o.sessions.isObserved(ann!.id)).toBe(false);
  });

  it('start new in any folder, with a face of their own', async () => {
    mkdirSync(path.join(root, 'fresh'), { recursive: true });
    const e = await o.library.begin({ provider: 'scripted', projectId: null, path: path.join(root, 'fresh'), model: null, effort: 'high', autonomy: 'full', text: 'Say hello to the world. Then stop.', attachments: [] }, me);
    expect(e).toMatchObject({ role: 'session', title: 'Say hello to the world', effort: 'high' });
    expect(o.script.opened.at(-1)).toMatchObject({ resumeId: null, effort: 'high', cwd: path.join(root, 'fresh'), sessionTitle: null });
    expect((await roomOf('fresh'))!.id).toBe(e.roomId);
    await o.until('done', () => o.of('turn.ended', e.id).length);
    await o.sessions.disconnect(e.id);
    // The tool now lists it as made by a program. That is no reason to send them home.
    session('fresh', 'Say hello', 0, { id: (await o.store.sessions.where(''))[0]!.providerSessionId!, byProgram: true });
    await o.library.scan(true);
    expect((await people()).map((x) => x.id)).toEqual([e.id]);

    await expect(o.library.begin({ provider: 'openai', projectId: null, path: path.join(root, 'fresh'), model: null, effort: null, autonomy: 'ask', text: 'Hi', attachments: [] }, me)).rejects.toThrow(/No OpenAI API key/);
    expect(await people()).toHaveLength(1);
  });

  it('rest when nobody talks to them, and wake up with the next message', async () => {
    const id = session('shop', 'Fix the login', 0.1);
    await o.library.scan(true);
    const e = (await people())[0]!, hired = await o.hire({ name: 'Mona' });
    for (const who of [e.id, hired.id]) await (await o.sessions.deliver(who, { text: 'Hello', mode: 'instruction', from: me })).result;
    await o.sessions.rest(60_000);
    expect([o.sessions.isLive(e.id), o.sessions.isLive(hired.id)]).toEqual([true, true]);
    await o.sessions.rest(-1);
    // Whoever was hired waits for work. A session needs no program while it is quiet.
    expect([o.sessions.isLive(e.id), o.sessions.isLive(hired.id)]).toEqual([false, true]);
    expect(await o.now(e.id)).toMatchObject({ status: 'offline', statusDetail: '' });
    await o.live.settled();
    expect(o.of('session.disconnected', e.id)).toEqual([]);
    await (await o.sessions.deliver(e.id, { text: 'Are you there?', mode: 'instruction', from: me })).result;
    expect(o.script.opened.at(-1)).toMatchObject({ resumeId: id });
  });

  it('knows that a worktree belongs to its project', () => {
    expect(folderOf('/code/shop/.claude/worktrees/feature-x')).toBe('/code/shop');
    expect(folderOf('C:\\code\\shop\\.claude\\worktrees\\feature-x\\src')).toBe('C:\\code\\shop');
    expect(folderOf('/code/shop')).toBe('/code/shop');
  });
});

describe('titles of sessions', () => {
  it('say what a session is about, without what the office wrote around it', () => {
    expect(titleFrom('[Office note: The office was closed for a while.]\n\nFix the login')).toBe('Fix the login');
    expect(titleFrom('[Attached file:\n- plan.png (image/png, 3 KB), which you can see: /tmp/plan.png]')).toBe('Attached files');
    expect(titleFrom('You are in a meeting with Alex (Backend Developer), Lea (Code Reviewer).\nTopic: When do we ship?\n\nYou speak first.\n\nIt is your turn.')).toBe('Meeting: When do we ship?');
    // Codex gives the first message back as a single line.
    expect(titleFrom('You are in a meeting with Alex (Backend Developer). Topic: When do we ship? Said so far: Alex: Soon.')).toBe('Meeting: When do we ship?');
    expect(titleFrom('The CEO asks several colleagues the same question, to compare what each of you says. You do not see the answers of the others.\nQuestion: Tuesday or Friday?\n\nAnswer it yourself, as well as you can.')).toBe('Meeting: Tuesday or Friday?');
  });
});

describe('the leads at the front desk', () => {
  it('come with every tool that works, and stay as long as it does', async () => {
    await o.registry.check('scripted');
    const lead = (await o.people.addLead('scripted'))!;
    expect(lead).toMatchObject({ role: 'lead', name: 'Scripty', title: 'Scripted lead', desk: 0, appearance: { head: 'crate' } });
    expect((await o.store.rooms.get(lead.roomId!))!.kind).toBe('lobby');
    expect(await o.people.addLead('scripted')).toBeNull();
    await expect(o.people.letGo(lead.id, false)).rejects.toThrow(/answers for Scripted/);
    await expect(o.people.edit(lead.id, { provider: 'openai' } as never)).rejects.toThrow(/stands for Scripted/);
  });

  it('keep their names, whichever tool is ready first', async () => {
    expect((await o.people.addLead('anthropic'))!.name).toBe('Claude API');
    expect((await o.people.addLead('claude-agent'))!.name).toBe('Claude');
    // People you call by name still need names that differ.
    await expect(o.hire({ name: 'Claude', provider: 'scripted' })).rejects.toThrow(/already someone called Claude/);
    expect((await o.people.byName('claude'))!.provider).toBe('claude-agent');
  });

  it('can look around, call people, begin sessions and hire', async () => {
    session('shop', 'Fix the login', 0);
    await o.library.scan(true);
    await o.registry.check('scripted');
    const lead = (await o.people.addLead('scripted'))!;
    await o.sessions.launch(lead.id);
    const { tools, systemPrompt } = o.script.opened.at(-1)!;
    expect(systemPrompt).toContain('You are Scripty');
    const use = (name: string, args: object) => tools.find((t) => t.name === name)!.run(args as never);
    const [ann] = await people();
    await o.people.edit(ann!.id, { autonomy: 'full' } as never);
    expect((await use('list_colleagues', {})).text).toContain(`${ann!.name}: stands for the session "Fix the login" in shop`);
    expect((await use('list_sessions', {})).text).toMatch(/shop \(.+\), 1 session\n- "Fix the login"/);

    // Calling somebody needs no extra question, because you asked for it yourself.
    expect((await use('delegate_task', { colleague: ann!.name, title: 'Say hi', instructions: 'Please' })).ok).toBe(true);
    await o.until('the task is done', async () => (await use('check_task', { task: 'say hi' })).text.includes('is done'));

    const wait = async (title: RegExp) => o.until('a request', async () => (await o.store.approvals.where(`WHERE status = 'pending'`)).find((a) => title.test(a.title)));
    const hired = use('hire_employee', { instructions: 'You review every pull request of the shop.', folder: 'shop' });
    await o.sessions.decide((await wait(/^Hire someone for shop/)).id, { decision: 'approve' });
    expect((await hired).text).toMatch(/is hired as Code Reviewer/);
    const begun = use('start_session', { folder: 'shop', instructions: 'Say something nice' });
    await o.sessions.decide((await wait(/^Start a session in shop/)).id, { decision: 'deny', note: 'Not today' });
    expect(await begun).toEqual({ ok: false, text: 'The CEO did not allow this. They said: Not today' });
    expect((await o.store.rooms.where('')).filter((r) => r.kind === 'project')).toHaveLength(1);
  });
});

describe('hiring', () => {
  const hire = (responsibilities: string, more = {}) => o.hire({ name: '', title: '', responsibilities, ...more });
  it('finds a name and a title in the description', async () => {
    expect(await hire('You are a senior QA engineer called Omar. Test everything twice.')).toMatchObject({ name: 'Omar', title: 'Senior QA Engineer' });
    const a = await hire('Reviews pull requests and looks for mistakes.'), b = await hire('Reviews pull requests and looks for mistakes.');
    expect([a.title, b.title]).toEqual(['Code Reviewer', 'Code Reviewer']);
    expect(a.name).not.toBe(b.name);
  });
  it('gives people without a folder a studio, and people with one its room', async () => {
    const p = await o.people.addProject({ name: 'Shop', description: '', workspacePath: '' });
    const free = await hire('Writes documentation'), bound = await hire('Writes tests', { projectId: p.id });
    expect((await o.store.rooms.get(free.roomId!))!.name).toBe('Studio');
    expect((await o.store.rooms.get(bound.roomId!))!).toMatchObject({ name: 'Shop', projectId: p.id });
    const moved = await o.people.edit(free.id, { projectId: p.id } as never);
    expect(moved.roomId).toBe(bound.roomId);
  });
});

describe('files and effort', () => {
  it('go along with messages and tasks', async () => {
    const alex = await o.hire({ name: 'Alex' });
    const png = await o.attachments.save('shot/of:the*page.png', Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]));
    const txt = await o.attachments.save('notes.md', Buffer.from('# Notes'));
    expect(png).toMatchObject({ name: 'of_the_page.png', mime: 'image/png', size: 7 });
    await (await o.sessions.deliver(alex.id, { text: 'See this', mode: 'instruction', from: me, attachments: [png.id, txt.id] })).result;
    await o.live.settled();
    const sent = o.of('message.sent', alex.id)[0]!;
    expect(sent).toMatchObject({ text: 'See this', attachments: [{ id: png.id }, { id: txt.id }] });
    const [, given] = await o.attachments.files([png.id, txt.id]);
    expect(readFileSync(given!.path, 'utf8')).toBe('# Notes');
    expect(given!.path.startsWith(o.script.opened[0]!.filesDir)).toBe(true);
    const reply = o.of('message.reply', alex.id)[0]!;
    expect(reply.type === 'message.reply' && reply.text).toContain('See this');

    const t = await o.tasks.create({ title: 'Say it', employeeId: alex.id, effort: 'max', attachments: [txt.id] });
    expect(t).toMatchObject({ effort: 'max', attachments: [{ name: 'notes.md' }] });
    await o.until('done', async () => (await o.store.tasks.get(t.id))?.status === 'done');
    expect(o.script.efforts).toEqual(['max', null]);
    await expect(o.sessions.deliver(alex.id, { text: 'x', mode: 'instruction', from: me, attachments: [randomUUID()] })).rejects.toThrow(/no longer exists/);
  });
});

describe('an office of the first version', () => {
  it('keeps what is yours and loses the scripted people', async () => {
    const log = createLog('silent'), db = await openDb({ databaseUrl: null, dataDir: '' }, log, { memory: true, upTo: 1 });
    const id = () => randomUUID(), ids = { demo: id(), real: id(), sample: id(), shop: id(), game: id(), quiet: id(), kitchen: id(), dept: id() };
    const person = (i: string, name: string, provider: string, room: string, project: string) => db.query(`INSERT INTO employees (id, name, title, room_id, desk, project_id, appearance, desk_style, voice, provider, stats) VALUES ($1,$2,'x',$3,0,$4,'{}','{}','{}',$5,'{}')`, [i, name, room, project, provider]);
    const room = (i: string, name: string, kind: string) => db.query(`INSERT INTO rooms (id, name, kind, x, z, w, d, door_side, door_at, color, floor) VALUES ($1,$2,$3,0,0,8,9,'s',0.5,'#000000','oak')`, [i, name, kind]);
    const task = (title: string, employee: string, status: string, details = '') => db.query(`INSERT INTO tasks (id, title, details, employee_id, status, usage) VALUES ($1,$2,$3,$4,$5,'{}')`, [id(), title, details, employee, status]);
    await db.query(`INSERT INTO departments (id, name, color) VALUES ($1,'Research','#000000')`, [ids.dept]);
    for (const [i, name, text] of [[ids.sample, 'Sample project', 'A folder the demo team works in.'], [ids.shop, 'Shop', '']]) await db.query(`INSERT INTO projects (id, name, description, color, workspace_path) VALUES ($1,$2,$3,'#000000','/x')`, [i, name, text]);
    await room(ids.game, 'Game Development', 'team');
    await room(ids.quiet, 'Research', 'team');
    await room(ids.kitchen, 'Kitchen', 'kitchen');
    await person(ids.demo, 'Alex', 'demo', ids.game, ids.sample);
    await person(ids.real, 'Mina', 'claude-agent', ids.quiet, ids.shop);
    await task('Build a rate limiter', ids.demo, 'done', 'Sample task.');
    await task('My own idea', ids.demo, 'queued');
    await task('Real work', ids.real, 'done');
    await db.query(`INSERT INTO events (type, employee_id, demo, body) VALUES ('notice',$1,true,'{}'), ('notice',$2,false,'{}')`, [ids.demo, ids.real]);

    await migrate(db, log);
    const names = async (sql: string) => (await db.query<{ n: string }>(sql)).map((r) => r.n).sort();
    expect(await names('SELECT name AS n FROM employees')).toEqual(['Mina']);
    expect(await names(`SELECT title || ' ' || status AS n FROM tasks`)).toEqual(['My own idea backlog', 'Real work done']);
    expect(await names('SELECT name AS n FROM projects')).toEqual(['Shop']);
    expect(await names('SELECT name AS n FROM rooms')).toEqual(['Kitchen', 'Research']);
    expect(await names('SELECT name AS n FROM departments')).toEqual([]);
    expect(await db.query('SELECT past FROM events')).toEqual([{ past: false }]);
    expect(await db.query('SELECT DISTINCT f.level FROM rooms r JOIN floors f ON f.id = r.floor_id')).toEqual([{ level: 0 }]);
    await db.close();
  });
});
