import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { CRESTS, FAMILIES, FREE_CREST, HEADS, PROVIDER_IDS, VERSION, crestFor, familyOf, providerNamed } from '../src/index.ts';

/** How well white stands out on a colour. 4.5 is what small text needs. */
const contrast = (hex: string): number => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)) as [number, number, number];
  return 1.05 / (0.2126 * r + 0.7152 * g + 0.0722 * b + 0.05);
};

describe('the AIs', () => {
  it('belong to one family each, and every one has a crest of its own', () => {
    expect(new Set(PROVIDER_IDS).size).toBe(PROVIDER_IDS.length);
    expect(Object.keys(CRESTS).sort()).toEqual([...PROVIDER_IDS].sort());
    for (const id of PROVIDER_IDS) expect(familyOf(id)?.ids, id).toContain(id);
    expect(familyOf('nobody')).toBeNull();
  });

  it('share their sign within a family, and with nobody else', () => {
    const signs = FAMILIES.filter((f) => f.id !== 'other').map((f) => new Set(f.ids.map((id) => crestFor(id).sign)));
    for (const s of signs) expect(s.size).toBe(1);
    expect(new Set(signs.map((s) => [...s][0])).size).toBe(signs.length);
  });

  it('have crests that can be read and that stay inside their box', () => {
    for (const [id, c] of [...Object.entries(CRESTS), ['free', FREE_CREST], ['unknown', crestFor('unknown')]] as const) {
      expect(contrast(c.color), id).toBeGreaterThan(4.5);
      for (const [x, y] of [c.shape, ...c.fill, ...c.cut, ...c.mark].flat()) expect(Math.min(x, y, 24 - x, 24 - y), id).toBeGreaterThanOrEqual(0.9);
    }
  });

  it('are found by the names people use for them', () => {
    const none = () => false, all = () => true;
    for (const [said, id] of Object.entries({
      claude: 'claude-agent', 'Claude API': 'anthropic', 'claude code': 'claude-agent', ChatGPT: 'openai', codex: 'codex', 'the OpenAI API': 'openai', gemini: 'gemini', 'Gemini CLI': 'gemini-cli', antigravity: 'antigravity',
      copilot: 'copilot', grok: 'grok', 'Grok Build': 'grok-cli', DeepSeek: 'deepseek', mistral: 'mistral', 'a local model': 'ollama', llama: 'ollama', OpenRouter: 'openrouter', qwen: 'qwen', 'open code': 'opencode', goose: 'acp', groq: 'compatible',
    })) expect(providerNamed(said, none), said).toBe(id);
    // Of several connections, the one that suits most people comes first when it works.
    expect(providerNamed('ChatGPT', all)).toBe('codex');
    expect(providerNamed('with Google', all)).toBe('antigravity');
    for (const id of ['antigravity', 'gemini', 'gemini-cli']) expect(providerNamed('Gemini', (x) => x === id)).toBe(id);
    expect(providerNamed('grok', (x) => x === 'grok-cli')).toBe('grok-cli');
    for (const other of ['the designer', 'somebody who writes tests', '']) expect(providerNamed(other, all), other).toBeNull();
  });
});

it('knows its own version', () => {
  expect(JSON.parse(readFileSync(new URL('../../../package.json', import.meta.url), 'utf8')).version).toBe(VERSION);
  for (const p of ['../package.json', '../../../apps/server/package.json', '../../../apps/web/package.json']) expect(JSON.parse(readFileSync(new URL(p, import.meta.url), 'utf8')).version, p).toBe(VERSION);
});

it('has a head for every kind of thing', () => {
  expect(new Set(HEADS).size).toBe(HEADS.length);
});
