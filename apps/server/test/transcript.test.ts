import type { AgentEvent, EventBody } from '@agentverse/shared';
import { describe, expect, it } from 'vitest';
import { transcriptOf } from '../src/sessions/transcript.ts';

let seq = 0;
const at = (body: EventBody): AgentEvent => ({ seq: ++seq, at: '2026-12-30T12:05:30.000Z', employeeId: 'e', sessionId: 's', taskId: null, past: false, ...body });

describe('a conversation saved as a file', () => {
  it('keeps what was said and lists what was done in between', () => {
    const text = transcriptOf(
      [
        at({ type: 'message.sent', text: 'Add a footer', from: { kind: 'ceo', name: 'Sam' }, mode: 'instruction', delivery: 'now' }),
        at({ type: 'tool.started', callId: '1', name: 'write_file', category: 'write', summary: 'Write footer.tsx', input: {} }),
        at({ type: 'file.changed', path: 'footer.tsx', op: 'create', diff: '', added: 4, removed: 0 }),
        at({ type: 'reasoning.summary', text: 'private thoughts' }),
        at({ type: 'message.reply', messageId: 'm', text: 'The footer is in.' }),
        at({ type: 'turn.ended', outcome: 'interrupted', usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 }, costUsd: null, durationMs: 5 }),
      ],
      { title: 'Footer\nwork', name: 'Alex', tool: 'Gemini API', model: 'gemini-3.8-flash' },
    );
    expect(text).toBe(
      [
        '# Footer work',
        '',
        'Alex, on Gemini API (gemini-3.8-flash)',
        '',
        '## Sam, 2026-12-30 12:05 UTC',
        '',
        'Add a footer',
        '',
        '- Write footer.tsx',
        '- Created `footer.tsx` (+4 −0)',
        '',
        '## Alex, 2026-12-30 12:05 UTC',
        '',
        'The footer is in.',
        '',
        '> Interrupted.',
        '',
      ].join('\n'),
    );
  });
});
