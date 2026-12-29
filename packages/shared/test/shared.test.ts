import { describe, expect, it } from 'vitest';
import { describeUse, isQuestion, sentences,
  STARTER_ROOMS, checkPlan, clip, deriveStatus, deskCapacity, deskSlots, doorOf, estimateCost, footprint, isTestCommand, overlaps, priceFor, seatOf, slugify, spawnPoint, suggestSpot, toolCategory,
  type Room, type StatusInputs,
} from '../src/index.ts';

const rooms: Room[] = STARTER_ROOMS.map(({ department: _d, ...r }, i) => ({ ...r, id: String(i), departmentId: null, projectId: null }));

describe('floor plan', () => {
  it('starts with a valid office', () => {
    expect(checkPlan(rooms)).toEqual([]);
  });
  it('gives every desk its own place inside the room', () => {
    for (const r of rooms) {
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
      const r = { ...rooms[2]!, w: 10, d: 10, doorSide, desks: 1 };
      const [desk] = deskSlots(r);
      const d = doorOf(r);
      const facing = Math.sin(desk!.yaw) * d.nx + Math.cos(desk!.yaw) * d.nz;
      expect(facing).toBeCloseTo(-1);
    }
  });
  it('finds overlaps, small rooms and blocked doors', () => {
    const over = [rooms[0]!, { ...rooms[1]!, x: 5 }];
    expect(checkPlan(over).map((p) => p.text)).toContain('Boardroom overlaps CEO office.');
    expect(checkPlan([{ ...rooms[0]!, w: 4 }])[0]).toMatchObject({ level: 'error' });
    const blocked = [...rooms, { ...rooms[1]!, id: 'x', name: 'Block', x: 10, z: 9, w: 8, d: 5 }];
    expect(checkPlan(blocked).some((p) => p.level === 'warning' && p.text.includes('door of Boardroom'))).toBe(true);
  });
  it('places new rooms without covering anything, many times', () => {
    const all = [...rooms];
    for (let i = 0; i < 12; i++) {
      const spot = suggestSpot(all, 8, 9);
      const next: Room = { ...rooms[2]!, id: `n${i}`, name: `New ${i}`, ...spot, w: 8, d: 9, desks: 2 };
      expect(all.some((r) => overlaps(r, next))).toBe(false);
      all.push(next);
    }
    expect(checkPlan(all).filter((p) => p.level === 'error')).toEqual([]);
    expect(checkPlan(all)).toEqual([]);
  });
  it('puts the CEO in the hall, not inside a wall', () => {
    const s = spawnPoint(rooms);
    const f = footprint(rooms);
    expect(rooms.some((r) => s.x > r.x && s.x < r.x + r.w && s.z > r.z && s.z < r.z + r.d)).toBe(false);
    expect(s.x).toBeGreaterThan(f.x);
    expect(s.x).toBeLessThan(f.x + f.w);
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
