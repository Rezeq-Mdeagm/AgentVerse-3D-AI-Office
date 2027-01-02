import { describe, expect, it } from 'vitest';
import { describeEvent, describeUse, inBubble, isQuestion, sentences,
  FLOOR_LENGTH, STARTER_ROOMS, checkPlan, clip, contains, deriveStatus, deskCapacity, deskSlots, doorOf, estimateCost, footprint, headline, isOpen, isTestCommand, lobbyFor, looksOf, nameIn, overlaps, priceFor, randomAppearance, seatOf, slugify, spawnPoint,
  spotOnFloor, suggestName, suggestSpot, suggestTitle, titleOfAgent, toolCategory,
  type Room, type StatusInputs,
} from '../src/index.ts';

const rooms: Room[] = STARTER_ROOMS.map((r, i) => ({ ...r, id: String(i), floorId: 'f', departmentId: null, projectId: null }));
const [, ceo, board] = rooms as [Room, Room, Room];
const team: Room = { ...board, id: 't', name: 'Team', kind: 'team', x: 30, w: 12, desks: 4 };

describe('floor plan', () => {
  it('starts with a valid office', () => {
    expect(checkPlan(rooms)).toEqual([]);
  });
  it('gives every desk its own place inside the room', () => {
    for (const r of [...rooms, team, { ...team, doorSide: 'e' as const, w: 9, d: 14 }]) {
      const full = { ...r, desks: deskCapacity(r) };
      const slots = deskSlots(full);
      expect(slots).toHaveLength(full.desks);
      slots.forEach((s, i) => {
        const seat = seatOf(s);
        for (const p of [s, seat]) {
          expect(p.x).toBeGreaterThan(r.x + 0.3);
          expect(p.x).toBeLessThan(r.x + r.w - 0.3);
          expect(p.z).toBeGreaterThan(r.z + 0.3);
          expect(p.z).toBeLessThan(r.z + r.d - 0.3);
        }
        slots.slice(i + 1).forEach((t) => expect(Math.hypot(s.x - t.x, s.z - t.z)).toBeGreaterThan(1.9));
      });
    }
  });
  it('keeps people with their backs to the door, whichever wall it is in', () => {
    for (const doorSide of ['n', 's', 'e', 'w'] as const) {
      const r = { ...team, w: 10, d: 10, doorSide, desks: 1 };
      const [desk] = deskSlots(r);
      const d = doorOf(r);
      const facing = Math.sin(desk!.yaw) * d.nx + Math.cos(desk!.yaw) * d.nz;
      expect(facing).toBeCloseTo(-1);
    }
  });
  it('finds overlaps, small rooms and blocked doors', () => {
    const over = [ceo, { ...board, x: 15 }];
    expect(checkPlan(over).map((p) => p.text)).toContain('Boardroom overlaps CEO office.');
    expect(checkPlan([{ ...ceo, w: 4 }])[0]).toMatchObject({ level: 'error' });
    const blocked = [...rooms, { ...board, id: 'x', name: 'Block', x: 22, z: 9, w: 8, d: 5 }];
    expect(checkPlan(blocked).some((p) => p.level === 'warning' && p.text.includes('door of Boardroom'))).toBe(true);
  });
  it('places new rooms without covering anything, many times', () => {
    const all = [...rooms];
    for (let i = 0; i < 12; i++) {
      const spot = suggestSpot(all, 8, 9);
      const next: Room = { ...team, id: `n${i}`, name: `New ${i}`, ...spot, w: 8, d: 9, desks: 2 };
      expect(all.some((r) => overlaps(r, next))).toBe(false);
      all.push(next);
    }
    expect(checkPlan(all).filter((p) => p.level === 'error')).toEqual([]);
    expect(checkPlan(all)).toEqual([]);
  });
  it('lets the CEO arrive in the lobby, or in the hall of a floor without one', () => {
    expect(contains(rooms[0]!, spawnPoint(rooms).x, spawnPoint(rooms).z)).toBe(true);
    const upstairs = rooms.slice(1), s = spawnPoint(upstairs), f = footprint(upstairs);
    expect(upstairs.some((r) => contains(r, s.x, s.z))).toBe(false);
    expect(s.x).toBeGreaterThan(f.x);
    expect(s.x).toBeLessThan(f.x + f.w);
  });
  it('fills a floor on both sides of the hall, and then says that it is full', () => {
    const all = [...rooms];
    for (let i = 0; i < 40; i++) {
      const spot = spotOnFloor(all, 10, 9);
      if (!spot) break;
      all.push({ ...team, id: `n${i}`, name: `New ${i}`, ...spot, w: 10, d: 9, desks: 6 });
    }
    expect(all.length - rooms.length).toBe(4);
    expect(new Set(all.slice(-4).map((r) => r.doorSide))).toEqual(new Set(['n', 's']));
    expect(footprint(all).w).toBeLessThanOrEqual(FLOOR_LENGTH);
    expect(checkPlan(all)).toEqual([]);
    // An empty floor starts at its corner, and fills in the same way.
    const upper: Room[] = [];
    for (let spot = spotOnFloor(upper, 10, 9); spot; spot = spotOnFloor(upper, 10, 9)) upper.push({ ...team, id: `u${upper.length}`, name: `Up ${upper.length}`, ...spot, w: 10, d: 9, desks: 6 });
    expect(upper.length).toBe(10);
    expect(checkPlan(upper)).toEqual([]);
  });
  it('finds a place for the lobby in an office that has none', () => {
    const old = rooms.filter((r) => !isOpen(r)), lobby: Room = { ...lobbyFor(old), id: 'l', floorId: 'f', departmentId: null, projectId: null };
    expect(checkPlan([...old, lobby])).toEqual([]);
    expect(lobby.x + lobby.w).toBe(footprint(old).x);
  });
});

describe('status', () => {
  const base: StatusInputs = { hasSession: true, turnActive: false, streamingText: false, openTools: [], pendingApproval: false, pendingQuestion: false, paused: false, inMeeting: false, blocked: false, lastOutcome: null, sinceLastTurn: null };
  it.each([
    [{ hasSession: false }, 'offline'],
    [{}, 'idle'],
    [{ turnActive: true }, 'thinking'],
    [{ turnActive: true, streamingText: true }, 'generating'],
    [{ turnActive: true, openTools: ['command'] }, 'executing'],
    [{ turnActive: true, openTools: ['read', 'write'] }, 'working'],
    [{ turnActive: true, pendingApproval: true, openTools: ['write'] }, 'waiting_approval'],
    [{ turnActive: true, pendingQuestion: true }, 'waiting_input'],
    [{ turnActive: true, paused: true }, 'paused'],
    [{ lastOutcome: 'success', sinceLastTurn: 1000 }, 'completed'],
    [{ lastOutcome: 'success', sinceLastTurn: 10 * 60_000 }, 'idle'],
    [{ lastOutcome: 'error', sinceLastTurn: 1000 }, 'error'],
    [{ blocked: true, lastOutcome: 'success', sinceLastTurn: 1 }, 'blocked'],
    [{ inMeeting: true }, 'meeting'],
  ] as [Partial<StatusInputs>, string][])('%o is %s', (over, want) => {
    expect(deriveStatus({ ...base, ...over })).toBe(want);
  });
});

describe('names and titles from a description', () => {
  it.each([
    ['You are a senior code reviewer. Look at every pull request.', 'Senior Code Reviewer'],
    ['You are an iOS developer who knows SwiftUI', 'iOS Developer'],
    ['I need a Node.js backend developer for the shop', 'Node.js Backend Developer'],
    ['Checks our pages for security holes and leaked secrets', 'Security Engineer'],
    ['Writes the README, the guides and the changelog', 'Technical Writer'],
    ['You are a person who answers customer tickets and complaints', 'Support Agent'],
    ['Somebody nice', null],
  ])('%s', (text, want) => expect(suggestTitle(text)).toBe(want));
  it('finds a name that is said, and otherwise one that nobody has', () => {
    expect(nameIn('A tester named Omar who never sleeps')).toBe('Omar');
    expect(nameIn('A tester named after nobody')).toBeNull();
    const a = suggestName([], 42), b = suggestName([a], 42);
    expect(suggestName([], 42)).toBe(a);
    expect(b).not.toBe(a);
    expect(suggestName([`${a} Smith`], 42)).not.toBe(a);
  });
  it('gives people a look that fits their name', () => {
    for (let i = 0; i < 60; i++) {
      expect(['bob', 'long', 'ponytail', 'bun']).not.toContain(randomAppearance(`a${i}`, 'Adam').hair);
      expect(randomAppearance(`a${i}`, 'Layla').facialHair).toBe('none');
    }
    expect(looksOf('Quinn')).toBeNull();
    expect(looksOf('Somebody Else')).toBeNull();
    expect(randomAppearance('x', 'Adam')).toEqual(randomAppearance('x', 'Adam'));
  });
  it('makes titles out of file names and requests', () => {
    expect(titleOfAgent('code-reviewer')).toBe('Code Reviewer');
    expect(headline('# Fix the login\nIt fails on phones.')).toBe('Fix the login');
    expect(headline('Please look at the shop. Then tell me what is wrong with it.')).toBe('Please look at the shop');
    expect(headline('x'.repeat(200)).length).toBeLessThanOrEqual(61);
  });
});

describe('small helpers', () => {
  it('recognises tools of every provider', () => {
    expect(['Write', 'edit_file'].map((n) => toolCategory(n))).toEqual(['write', 'write']);
    expect(toolCategory('Bash', { command: 'npm test' })).toBe('test');
    expect(toolCategory('run_command', { command: 'ls' })).toBe('command');
    expect(toolCategory('mcp__office__delegate_task')).toBe('team');
    expect(isTestCommand('npx vitest run')).toBe(true);
    expect(isTestCommand('cat latest.txt')).toBe(false);
  });
  it('estimates cost only for models it knows', () => {
    const u = { inputTokens: 1_000_000, outputTokens: 1_000_000, cacheReadTokens: 0, cacheWriteTokens: 0 };
    expect(estimateCost('gpt-6-luna', { ...u, inputTokens: 100_000 })).toBeCloseTo(0.51);
    expect(estimateCost('claude-haiku-5-5', u)).toBeCloseTo(3);
    expect(estimateCost('somebody-elses-model', u)).toBeNull();
    expect(priceFor('claude-haiku-4-5-20251001')).not.toBeNull();
  });
  it('knows a question when it hears one', () => {
    for (const q of ['Alex, how is the login going?', 'what is left', 'ما هي حالة المشروع؟', 'Is it done']) expect(isQuestion(q), q).toBe(true);
    for (const q of ['Please fix this issue and run the tests again.', 'Stop', 'Alex, write a report']) expect(isQuestion(q), q).toBe(false);
  });
  it('puts plain words into speech bubbles', () => {
    const answer = '## The plan\n\n1. **Turn it on** for 5% of [visitors](https://example.com).\n- Watch `error_rate`.\n\n```js\nexport const on = true;\n```\n\nThen go to everybody.';
    expect(inBubble(answer, false)).toBe('The plan 1. Turn it on for 5% of visitors. Watch error_rate. (code) Then go to everybody.');
    // Feeds and screens say it the same way.
    expect(describeEvent({ type: 'message.reply', messageId: 'm', text: '**Done.** It was:\n\n- one line\n- in `cart.mjs`' })).toBe('Done. It was: one line in cart.mjs');
    // While they are still talking, the newest words count, from the beginning of a word.
    expect(inBubble(answer, true, 30)).toBe('…(code) Then go to everybody.');
    expect(inBubble('Here it comes:\n```js\nexport const', true)).toBe('Here it comes: (code)');
    expect(inBubble('一'.repeat(40), true, 20)).toBe(`…${'一'.repeat(19)}`);
    expect(inBubble('word '.repeat(60), false, 20)).toHaveLength(20);
  });

  it('cuts text into sentences for reading aloud', () => {
    expect(sentences('Version 2.5 is out. "Is it good?" Yes! .')).toEqual(['Version 2.5 is out.', '"Is it good?"', 'Yes!']);
    expect(sentences('أنا أعمل الآن. هل تريد شيئا؟ نعم')).toEqual(['أنا أعمل الآن.', 'هل تريد شيئا؟', 'نعم']);
  });
  it('clips text without breaking emoji', () => {
    expect(clip('ab😀cd', 4)).toBe('ab…');
    expect(slugify('Café & Co.')).toBe('cafe-co');
    expect(slugify('متجر إلكتروني')).toBe('متجر-إلكتروني');
    expect(slugify('हिन्दी ऐप')).toBe('हिन्दी-ऐप');
    expect(slugify('Aux')).toBe('aux-folder');
    expect(slugify('!!!')).toBe('untitled');
  });

  it('says what a turn cost, and stays silent when no model was involved', () => {
    const turn = { type: 'turn.ended' as const, outcome: 'success' as const, usage: { inputTokens: 1200, outputTokens: 300, cacheReadTokens: 10_000, cacheWriteTokens: 0 }, costUsd: 0.0423, durationMs: 5000 };
    expect(describeUse({ ...turn, model: 'claude-opus-5-6', modelCalls: 3 })).toBe('3 calls to claude-opus-5-6: 11k tokens in, 300 out, about $0.04');
    expect(describeUse({ ...turn, model: null, modelCalls: 1, costUsd: null })).toBe('1 call to the model: 11k tokens in, 300 out');
    expect(describeUse(turn)).toBeNull();
  });
});
