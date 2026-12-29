import { afterEach, describe, expect, it } from 'vitest';
import type { CommandAction, Employee, Project, Room } from '@agentverse/shared';
import { readCommand, resolvePlan, type OfficeView } from '../src/orchestration/planner.ts';
import { testOffice, type TestOffice } from './harness.ts';

const person = (name: string) => ({ id: `id-${name}`, name, title: 'x' }) as Employee;
const office: OfficeView = { employees: ['Alex', 'Sarah', 'Daniel', 'Mary Ann'].map(person), projects: [{ id: 'old', name: 'Website' } as Project], departments: [], rooms: [{ id: 'r1', name: 'Kitchen' } as Room] };
const read = (s: string) => readCommand(s, office);
const kinds = (a: CommandAction[]) => a.map((x) => x.kind);

describe('commands read by rules', () => {
  it('understands the example from the brief', () => {
    const p = read('Create a new project called E-commerce Website. Assign Alex to the backend, Sarah to the frontend, and Daniel to testing.');
    expect(p.problems).toEqual([]);
    expect(kinds(p.actions)).toEqual(['create_project', 'move_to_project', 'assign_task', 'move_to_project', 'assign_task', 'move_to_project', 'assign_task']);
    expect(p.actions[0]).toMatchObject({ name: 'E-commerce Website' });
    const tasks = p.actions.filter((a) => a.kind === 'assign_task');
    expect(tasks.map((t) => [t.employeeId, t.title])).toEqual([['id-Alex', 'Backend'], ['id-Sarah', 'Frontend'], ['id-Daniel', 'Testing']]);
    expect(tasks[2]!.after).toEqual([tasks[0]!.ref, tasks[1]!.ref]);
    expect(p.needsConfirmation).toBe(true);
  });
  it.each([
    ['Tell Alex to fix the login page', { kind: 'message', employeeId: 'id-Alex', text: 'Fix the login page', mode: 'instruction' }],
    ['Alex, how is the authentication going?', { kind: 'message', employeeId: 'id-Alex', mode: 'question' }],
    ['ask mary ann what she found', { kind: 'message', employeeId: 'id-Mary Ann', mode: 'question' }],
    ['Pause Sarah', { kind: 'control', employeeId: 'id-Sarah', action: 'pause' }],
    ['Stop Daniel.', { kind: 'control', employeeId: 'id-Daniel', action: 'interrupt' }],
    ['Call a meeting with Alex and Sarah about the launch', { kind: 'meeting', employeeIds: ['id-Alex', 'id-Sarah'], topic: 'The launch' }],
    ['Hire Omar as a data analyst using GPT', { kind: 'hire', name: 'Omar', title: 'Data analyst', provider: 'openai' }],
    ['Status report from Alex', { kind: 'message', employeeId: 'id-Alex', mode: 'report' }],
    ['Create a meeting room called Aquarium', { kind: 'create_room', name: 'Aquarium', roomKind: 'meeting' }],
    ['Assign Alex to Website', { kind: 'move_to_project', employeeId: 'id-Alex', projectRef: 'old' }],
    ['show me the kitchen', { kind: 'show', target: 'room', id: 'r1' }],
    ["Go to Daniel's desk", { kind: 'show', target: 'employee', id: 'id-Daniel' }],
  ])('%s', (text, want) => {
    const p = read(text);
    expect(p.problems).toEqual([]);
    expect(p.actions[0]).toMatchObject(want);
  });
  it('applies to everyone', () => {
    expect(read('Pause everyone').actions).toHaveLength(4);
  });
  it('says what it did not understand instead of guessing', () => {
    const p = read('Reticulate the splines');
    expect(p.actions).toEqual([]);
    expect(p.problems[0]).toContain('Reticulate the splines');
    expect(read('Assign Bob to testing').problems[0]).toContain('Bob');
  });
});

describe('plans made by an AI', () => {
  it('are checked against the real office', () => {
    const p = resolvePlan({ problems: [], actions: [{ kind: 'assign_task', ref: 't1', employee: 'Alex', task_title: 'Build', project: 'Website' }, { kind: 'assign_task', employee: 'Bob', task_title: 'Help' }, { kind: 'message', employee: 'sarah', text: 'Hi' }] }, 'x', office, 'Fake');
    expect(p.actions).toHaveLength(2);
    expect(p.actions[0]).toMatchObject({ projectRef: 'old', employeeId: 'id-Alex' });
    expect(p.problems).toEqual(['Nobody here is called Bob.']);
  });
});

describe('carrying out a plan', () => {
  let o: TestOffice;
  afterEach(() => o.close());
  it('creates the project and tasks, in order, and reports each step', async () => {
    o = await testOffice();
    await o.seed({ companyName: 'T', withDemoTeam: false });
    for (const [name, title] of [['Alex', 'Backend Developer'], ['Sarah', 'Frontend Developer'], ['Daniel', 'QA Engineer']] as const) await o.hire({ name, title });
    const plan = await o.planner.interpret('Create a new project called E-commerce Website. Assign Alex to the backend, Sarah to the frontend, and Daniel to testing.');
    expect(plan.source).toBe('rules');
    const results = await o.planner.execute(plan.actions);
    expect(results.every((r) => r.ok)).toBe(true);
    await o.until('all done', async () => (await o.store.tasks.where(`WHERE status = 'done'`)).length === 3, 40_000);
    const order = o.of('task.finished').map((e) => e.type === 'task.finished' && e.title);
    expect(order.at(-1)).toBe('Testing');
    expect(await o.until('milestone', async () => (await o.store.notifications.where(`WHERE kind = 'milestone'`))[0]?.title)).toContain('E-commerce Website');
  });
  it('stops steps whose project could not be made', async () => {
    o = await testOffice();
    await o.seed({ companyName: 'T', withDemoTeam: false });
    await o.hire({ name: 'Alex' });
    await o.people.addProject({ name: 'Shop', description: '', workspacePath: '' });
    const alex = (await o.people.byName('Alex'))!;
    const r = await o.planner.execute([{ kind: 'create_project', ref: 'p1', name: 'Shop', description: '' }, { kind: 'move_to_project', employeeId: alex.id, projectRef: 'p1' }]);
    expect(r.map((x) => x.ok)).toEqual([false, false]);
    expect(r[1]!.message).toContain('was not created');
  });
});
