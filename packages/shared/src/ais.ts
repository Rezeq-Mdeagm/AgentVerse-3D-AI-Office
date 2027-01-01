/* The AIs the office knows, as people think of them: "Claude" or "ChatGPT", whichever way it is
 * connected. One of them can have several connections, for example a program that runs with your
 * own account and the same models through an API key. */

export interface Family {
  id: string;
  /** The name people know it by. */
  name: string;
  maker: string;
  /** What it is good for, in one line. */
  line: string;
  /** Its connections, the one that suits most people first. */
  ids: string[];
  /** The words of somebody who means this AI. */
  words: RegExp;
}

/** In the order in which newcomers should see them. */
export const FAMILIES: Family[] = [
  { id: 'claude', name: 'Claude', maker: 'Anthropic', line: 'Claude Code with your Claude plan, or Claude models with an API key.', ids: ['claude-agent', 'anthropic'], words: /\bclaude|anthropic/i },
  { id: 'gpt', name: 'ChatGPT', maker: 'OpenAI', line: 'Codex with your ChatGPT plan, or GPT models with an API key.', ids: ['codex', 'openai'], words: /gpt\b|gpt-|openai|open ai|\bcodex/i },
  { id: 'gemini', name: 'Gemini', maker: 'Google', line: 'With your Google account, or with an API key. Google gives some use of it for free.', ids: ['antigravity', 'gemini', 'gemini-cli'], words: /gemini|google|antigravity/i },
  { id: 'copilot', name: 'Copilot', maker: 'GitHub', line: 'With the Copilot plan of your GitHub account. It offers models from several makers.', ids: ['copilot'], words: /copilot|github/i },
  { id: 'opencode', name: 'OpenCode', maker: 'open source', line: 'Comes with free models, so you can start without any account.', ids: ['opencode'], words: /open ?code/i },
  { id: 'grok', name: 'Grok', maker: 'xAI', line: 'With your Grok plan, or with an API key.', ids: ['grok-cli', 'grok'], words: /\bgrok|\bxai\b/i },
  { id: 'deepseek', name: 'DeepSeek', maker: 'DeepSeek', line: 'Capable models that cost little, with an API key.', ids: ['deepseek'], words: /deep ?seek/i },
  { id: 'mistral', name: 'Mistral', maker: 'Mistral', line: 'Models from Europe, with an API key.', ids: ['mistral'], words: /mistral|devstral/i },
  { id: 'ollama', name: 'Ollama', maker: 'your own computer', line: 'Open models that run on your own computer. Nothing leaves it.', ids: ['ollama'], words: /ollama|\blocal\b|llama/i },
  { id: 'openrouter', name: 'OpenRouter', maker: 'OpenRouter', line: 'Hundreds of models from almost every maker, with one key.', ids: ['openrouter'], words: /open ?router/i },
  { id: 'qwen', name: 'Qwen', maker: 'Alibaba', line: 'Qwen Code, with the models you connect to it.', ids: ['qwen'], words: /\bqwen/i },
  { id: 'other', name: 'Something else', maker: 'any maker', line: 'Any other agent program or model server.', ids: ['acp', 'compatible'], words: /\b(acp|goose|cline|kimi|compatible|lm studio|vllm|groq)\b/i },
];

/** Every connection, in the same order. */
export const PROVIDER_IDS: string[] = FAMILIES.flatMap((f) => f.ids);

/** What sets a connection apart from the others of its family. */
export interface Way {
  name: string;
  /** What you use it with, to be read after the name. */
  by: string;
  /** An account is a plan or a free sign-in. A key is paid by what you use. Local means: on your own computer. */
  kind: 'account' | 'key' | 'local';
}
export const WAYS: Record<string, Way> = {
  'claude-agent': { name: 'Claude Code', by: 'with your Claude plan', kind: 'account' },
  anthropic: { name: 'Claude API', by: 'with an API key', kind: 'key' },
  codex: { name: 'Codex', by: 'with your ChatGPT plan', kind: 'account' },
  openai: { name: 'OpenAI API', by: 'with an API key', kind: 'key' },
  antigravity: { name: 'Antigravity', by: 'with your Google account', kind: 'account' },
  gemini: { name: 'Gemini API', by: 'with an API key', kind: 'key' },
  'gemini-cli': { name: 'Gemini CLI', by: 'with an API key or a company licence', kind: 'account' },
  copilot: { name: 'GitHub Copilot', by: 'with your Copilot plan', kind: 'account' },
  opencode: { name: 'OpenCode', by: 'with the models it brings along', kind: 'account' },
  'grok-cli': { name: 'Grok Build', by: 'with your Grok plan', kind: 'account' },
  grok: { name: 'Grok API', by: 'with an API key', kind: 'key' },
  deepseek: { name: 'DeepSeek API', by: 'with an API key', kind: 'key' },
  mistral: { name: 'Mistral API', by: 'with an API key', kind: 'key' },
  ollama: { name: 'Ollama', by: 'on your own computer', kind: 'local' },
  openrouter: { name: 'OpenRouter', by: 'with one API key for all', kind: 'key' },
  qwen: { name: 'Qwen Code', by: 'with the models you connect to it', kind: 'account' },
  acp: { name: 'Another agent', by: 'with the command you set', kind: 'account' },
  compatible: { name: 'Another server', by: 'with its address', kind: 'local' },
};

/** What a connection is called in lists and on boards. */
export const wayName = (providerId: string): string => WAYS[providerId]?.name ?? providerId;

export const familyOf = (providerId: string): Family | null => FAMILIES.find((f) => f.ids.includes(providerId)) ?? null;

/** Names that mean one connection and no other. */
const EXACT: [RegExp, string][] = [
  [/claude api|anthropic/i, 'anthropic'],
  [/claude (code|agent)/i, 'claude-agent'],
  [/codex/i, 'codex'],
  [/(openai|open ai|gpt) api/i, 'openai'],
  [/gemini api/i, 'gemini'],
  [/gemini cli/i, 'gemini-cli'],
  [/antigravity/i, 'antigravity'],
  [/grok (build|cli|code)/i, 'grok-cli'],
  [/grok api|\bxai\b/i, 'grok'],
  [/\b(acp|goose|cline|kimi)\b/i, 'acp'],
  [/\b(compatible|lm studio|vllm|groq)\b/i, 'compatible'],
];
/** What is meant by the name of a family while none of its connections works yet. */
const OTHERWISE: Record<string, string> = { gpt: 'openai', gemini: 'gemini', grok: 'grok' };

/** Finds the connection somebody means when they say "with Gemini" or "using GPT". One that works comes before one that does not. */
export function providerNamed(text: string, ready: (id: string) => boolean = () => false): string | null {
  const id = text.trim().toLowerCase();
  // "Gemini" and "Grok" are also what the whole family is called, so there the connection has to work.
  if (PROVIDER_IDS.includes(id) && (ready(id) || !FAMILIES.some((f) => f.name.toLowerCase() === id))) return id;
  const exact = EXACT.find(([r]) => r.test(text))?.[1];
  if (exact) return exact;
  const f = FAMILIES.find((x) => x.words.test(text));
  return f ? (f.ids.find(ready) ?? OTHERWISE[f.id] ?? f.ids[0]!) : null;
}
