import type { Usage } from './model.ts';

/**
 * List prices in USD per million tokens, used only to ESTIMATE cost for agents
 * AgentVerse drives itself. Claude Code reports its own estimate, which wins.
 * Sources, read 2026-12-28:
 *   https://platform.claude.com/docs/en/about-claude/pricing
 *   https://developers.openai.com/api/docs/pricing
 * Gemini prices, read 2027-01-01: https://ai.google.dev/gemini-api/docs/pricing and the model
 * announcements. The introductory rates of gemini-4-argon ended on 30 November, and those of
 * gemini-3.8-flash on 31 December 2026, so the list prices that follow them are used.
 * Read 2027-01-01 as well: https://docs.grok.com (Grok), https://api-docs.deepseek.com (DeepSeek, at the
 * full rate that applies in busy hours; the quiet hours cost half) and https://docs.mistral.ai (Mistral).
 * Gemini counts no cache writes of its own, so that price is the input price.
 * OpenAI cache-write prices for gpt-6.3-astra and gpt-6.1-terra are not on the page
 * copy we read; they use the 1.25x-of-input ratio its sibling models list.
 * Unknown models are never guessed: their cost shows as "not known".
 */
export interface Price {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  /** Above this many prompt tokens, the `long` prices apply. */
  longFrom?: number;
  long?: { input: number; output: number; cacheRead: number; cacheWrite: number };
}

export const PRICES: Record<string, Price> = {
  'claude-fable-5-2': { input: 8, output: 40, cacheWrite: 10, cacheRead: 0.2 },
  'claude-opus-5-6': { input: 4, output: 20, cacheWrite: 5, cacheRead: 0.2 },
  'claude-sonnet-5-6': { input: 2, output: 10, cacheWrite: 2.5, cacheRead: 0.1 },
  'claude-haiku-5-5': { input: 0.1, output: 0.5, cacheWrite: 0.125, cacheRead: 0.01, longFrom: 100_000, long: { input: 0.5, output: 2.5, cacheWrite: 0.625, cacheRead: 0.05 } },
  'claude-fable-5-1': { input: 10, output: 50, cacheWrite: 12.5, cacheRead: 0.25 },
  'claude-fable-5': { input: 10, output: 50, cacheWrite: 12.5, cacheRead: 1 },
  'claude-opus-5-5': { input: 4, output: 20, cacheWrite: 5, cacheRead: 0.2 },
  'claude-opus-5': { input: 5, output: 25, cacheWrite: 6.25, cacheRead: 0.5 },
  'claude-opus-4-8': { input: 5, output: 25, cacheWrite: 6.25, cacheRead: 0.5 },
  'claude-opus-4-7': { input: 5, output: 25, cacheWrite: 6.25, cacheRead: 0.5 },
  'claude-opus-4-6': { input: 5, output: 25, cacheWrite: 6.25, cacheRead: 0.5 },
  'claude-opus-4-5': { input: 5, output: 25, cacheWrite: 6.25, cacheRead: 0.5 },
  'claude-sonnet-5-5': { input: 2, output: 10, cacheWrite: 2.5, cacheRead: 0.1 },
  'claude-sonnet-5': { input: 2, output: 10, cacheWrite: 2.5, cacheRead: 0.2 },
  'claude-sonnet-4-6': { input: 3, output: 15, cacheWrite: 3.75, cacheRead: 0.3 },
  'claude-sonnet-4-5': { input: 3, output: 15, cacheWrite: 3.75, cacheRead: 0.3 },
  'claude-haiku-4-5': { input: 1, output: 5, cacheWrite: 1.25, cacheRead: 0.1 },
  'gpt-6.3-astra': { input: 8, output: 40, cacheRead: 0.4, cacheWrite: 10, longFrom: 272_000, long: { input: 16, output: 60, cacheRead: 0.8, cacheWrite: 20 } },
  'gpt-6.2-sol': { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5, longFrom: 272_000, long: { input: 4, output: 15, cacheRead: 0.2, cacheWrite: 5 } },
  'gpt-6.1-terra': { input: 1, output: 5, cacheRead: 0.05, cacheWrite: 1.25, longFrom: 272_000, long: { input: 2, output: 7.5, cacheRead: 0.1, cacheWrite: 2.5 } },
  'gpt-6-luna': { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125, longFrom: 272_000, long: { input: 0.2, output: 0.75, cacheRead: 0.02, cacheWrite: 0.25 } },
  'gemini-helium': { input: 1.5, output: 7.5, cacheRead: 0.075, cacheWrite: 1.5 },
  'gemini-4-carbon': { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 4 },
  'gemini-4-neon': { input: 3, output: 15, cacheRead: 0.15, cacheWrite: 3 },
  'gemini-4-hydrogen': { input: 1.5, output: 7.5, cacheRead: 0.075, cacheWrite: 1.5 },
  'gemini-4-argon': { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 4 },
  'gemini-3.8-flash': { input: 1.5, output: 7.5, cacheRead: 0.15, cacheWrite: 1.5 },
  'gemini-3.6-flash': { input: 1.5, output: 7.5, cacheRead: 0.15, cacheWrite: 1.5 },
  'gemini-3.5-flash': { input: 1.5, output: 9, cacheRead: 0.15, cacheWrite: 1.5 },
  'gemini-3.5-flash-lite': { input: 0.3, output: 2.5, cacheRead: 0.03, cacheWrite: 0.3 },
  'gemini-3.1-flash-lite': { input: 0.25, output: 1.5, cacheRead: 0.025, cacheWrite: 0.25 },
  'gemini-3.1-pro-preview': { input: 2, output: 12, cacheRead: 0.2, cacheWrite: 2, longFrom: 200_000, long: { input: 4, output: 18, cacheRead: 0.4, cacheWrite: 4 } },
  'gemini-3-flash-preview': { input: 0.5, output: 3, cacheRead: 0.05, cacheWrite: 0.5 },
  'gemini-2.5-pro': { input: 1.25, output: 10, cacheRead: 0.125, cacheWrite: 1.25, longFrom: 200_000, long: { input: 2.5, output: 15, cacheRead: 0.25, cacheWrite: 2.5 } },
  'gemini-2.5-flash': { input: 0.3, output: 2.5, cacheRead: 0.03, cacheWrite: 0.3 },
  'gemini-2.5-flash-lite': { input: 0.1, output: 0.4, cacheRead: 0.01, cacheWrite: 0.1 },
  'grok-4.7': { input: 2, output: 6, cacheRead: 0.5, cacheWrite: 2, longFrom: 200_000, long: { input: 4, output: 12, cacheRead: 1, cacheWrite: 4 } },
  'deepseek-flash': { input: 0.3, output: 1.2, cacheRead: 0.006, cacheWrite: 0.3 },
  'deepseek-v4-pro': { input: 1.32, output: 3.96, cacheRead: 0.044, cacheWrite: 1.32 },
  'mistral-large-4-0': { input: 0.7, output: 2.1, cacheRead: 0.07, cacheWrite: 0.7 },
  'mistral-5-flash': { input: 0.21, output: 0.6, cacheRead: 0.025, cacheWrite: 0.21 },
  'mistral-5-nano': { input: 0.105, output: 0.3, cacheRead: 0.0125, cacheWrite: 0.105 },
};

/** Finds a price by exact id, then by the id with a trailing date or "latest" removed. */
export function priceFor(model: string): Price | null {
  return PRICES[model] ?? PRICES[model.replace(/-(\d{8}|\d{4}-\d{2}-\d{2}|latest)$/, '')] ?? null;
}

/** Returns null when the model has no known price. */
export function estimateCost(model: string, u: Usage): number | null {
  const p = priceFor(model);
  if (!p) return null;
  const prompt = u.inputTokens + u.cacheReadTokens + u.cacheWriteTokens;
  const r = p.longFrom && p.long && prompt > p.longFrom ? p.long : p;
  return (u.inputTokens * r.input + u.outputTokens * r.output + u.cacheReadTokens * r.cacheRead + u.cacheWriteTokens * r.cacheWrite) / 1_000_000;
}
