import { fakeAnthropic, type Fake, type Say } from '../apps/server/test/fakes.ts';

/* The model behind Claude Code in the browser tests and the pictures of the README. The program is
 * the real one: it writes the files, runs the commands and asks for permission. Only what the model
 * would think of is written down here. */

const LIMITER = `/** Allows \`limit\` calls per \`windowMs\` for each key. */
export class RateLimiter {
  #hits = new Map();

  constructor({ limit, windowMs, now = Date.now }) {
    this.limit = limit;
    this.windowMs = windowMs;
    this.now = now;
  }

  /** Returns true when the call is allowed. */
  take(key) {
    const t = this.now();
    const recent = (this.#hits.get(key) ?? []).filter((h) => t - h < this.windowMs);
    const allowed = recent.length <= this.limit;
    if (allowed) recent.push(t);
    this.#hits.set(key, recent);
    return allowed;
  }
}
`;
const LIMITER_TEST = `import test from 'node:test';
import assert from 'node:assert/strict';
import { RateLimiter } from './rate-limiter.mjs';

test('allows calls up to the limit and refuses the next one', () => {
  const limiter = new RateLimiter({ limit: 3, windowMs: 100, now: () => 1000 });
  assert.deepEqual([1, 2, 3, 4].map(() => limiter.take('a')), [true, true, true, false]);
});

test('keeps keys apart', () => {
  const limiter = new RateLimiter({ limit: 1, windowMs: 100, now: () => 1000 });
  limiter.take('a');
  assert.equal(limiter.take('b'), true);
});
`;
const PAGE = `<!doctype html>
<html lang="en">
<title>Harbour Coffee</title>
<style>
  body { margin: 0; font: 18px/1.6 Georgia, serif; background: #f6f3ea; color: #25313a; }
  header { padding: 12vh 8vw 8vh; background: #25313a; color: #f6f3ea; }
  h1 { font-size: clamp(2.4rem, 7vw, 5rem); margin: 0; line-height: 1.05; }
  main { padding: 6vh 8vw; max-width: 60ch; }
  button { font: inherit; padding: .7em 1.4em; border: 0; border-radius: .3em; background: #c8553d; color: #fff; }
</style>
<header><h1>Coffee by the water</h1><p>Open from six, when the boats come in.</p></header>
<main><p>We roast on Tuesdays and Fridays. The beans you drink today were green last week.</p><button onclick="this.textContent = 'See you soon'">Reserve a table</button></main>
</html>
`;

const plan = (done: number, steps: [string, string][]): Say['tools'] => [{ name: 'TodoWrite', input: { todos: steps.map(([content, activeForm], i) => ({ content, activeForm, status: i < done ? 'completed' : i === done ? 'in_progress' : 'pending' })) } }];

const CALL = /\b(?:[Aa]sk|[Ll]et|[Tt]ell) (\p{Lu}\p{L}+) (?:to )?(.+)/u;
type Part = (n: number, cwd: string, said: string) => Say | undefined;
const LIMITER_STEPS: [string, string][] = [['Write the rate limiter', 'Writing the rate limiter'], ['Cover it with tests', 'Writing the tests'], ['Make the tests pass', 'Making the tests pass']];
const send = (description: string, part: string): NonNullable<Say['tools']>[number] => ({ name: 'Agent', input: { description, prompt: `Your part: ${part}`, subagent_type: 'general-purpose', run_in_background: false } });
const PARTS: [RegExp, Part][] = [
  // What a subagent does. It has a conversation of its own.
  [/^Your part: /, (n) => [
    { tools: [{ name: 'Bash', input: { command: 'ls', description: 'See what is there' } }], holdMs: 2500 },
    { tools: [{ name: 'Bash', input: { command: 'git log --oneline -5 || true', description: 'Read the latest changes' } }], holdMs: 2500 },
    { text: 'Nothing unusual here.', holdMs: 2500 },
  ][n]],
  [/whole project/i, (n) => [
    { text: 'There are three things to look at. I send somebody for each of them.', tools: [send('Find missing tests', 'look for code without tests'), send('Read the docs', 'compare the docs with the code'), send('Look for old code', 'look for code that nobody uses')] },
    { text: 'All three are back. The tests cover the cart but not the checkout, the docs are up to date, and one old helper can go.' },
  ][n]],
  [CALL, (n, _cwd, said) => {
    const [, colleague, job] = CALL.exec(said)!, title = job!.split('\n')[0]!.replace(/[.!]$/, '').slice(0, 80);
    return [
      { text: `I give that to ${colleague}.`, tools: [{ name: 'mcp__office__delegate_task', input: { colleague, title: title.charAt(0).toUpperCase() + title.slice(1), instructions: `Please ${title}.`, wait: false } }] },
      { text: `${colleague} has it now. I tell you when it is finished.` },
    ][n];
  }],
  [/rate limiter/i, (n, cwd) => [
    { thinking: 'A sliding window per key is enough here. I start with the class, then the tests.', tools: plan(0, LIMITER_STEPS) },
    { text: 'I start with the class itself.', tools: [{ name: 'Write', input: { file_path: `${cwd}/rate-limiter.mjs`, content: LIMITER } }] },
    { tools: plan(1, LIMITER_STEPS) },
    { tools: [{ name: 'Write', input: { file_path: `${cwd}/rate-limiter.test.mjs`, content: LIMITER_TEST } }] },
    { text: 'Now the tests.', tools: [{ name: 'Bash', input: { command: 'node --test', description: 'Run the tests' } }] },
    { thinking: 'The fourth call came through. The comparison lets one too many in.', text: 'One call too many gets through: the limit is compared with the wrong operator.', tools: [{ name: 'Edit', input: { file_path: `${cwd}/rate-limiter.mjs`, old_string: 'recent.length <= this.limit', new_string: 'recent.length < this.limit' } }] },
    { tools: [{ name: 'Bash', input: { command: 'node --test', description: 'Run the tests again' } }] },
    { tools: [{ name: 'mcp__office__submit_deliverable', input: { path: 'rate-limiter.mjs', title: 'Rate limiter', summary: 'Allows a number of calls per key and time window.' } }] },
    { text: 'The rate limiter is ready. It allows a set number of calls per key within a time window. The tests found one mistake in the first version, which let one call too many through. I corrected it, and both tests pass now.' },
  ][n]],
  [/landing page|web page/i, (n, cwd) => [
    { text: 'I build it as one file, so it opens anywhere.', tools: [{ name: 'Write', input: { file_path: `${cwd}/index.html`, content: PAGE } }] },
    { tools: [{ name: 'mcp__office__submit_deliverable', input: { path: 'index.html', title: 'Landing page', summary: 'One page with the opening hours and a button.' } }] },
    { text: 'The page is ready for you to look at.' },
  ][n]],
  [/old logs?/i, (n) => [
    { text: 'There is one old log. I remove it once you allow it.', tools: [{ name: 'Bash', input: { command: 'rm -f old.log', description: 'Remove the old log' } }] },
    { text: 'The old log is gone.' },
  ][n]],
  [/colou?r/i, (n, _cwd, said) => [
    { tools: [{ name: 'AskUserQuestion', input: { questions: [{ question: 'Which colour should the button have?', header: 'Colour', multiSelect: false, options: [{ label: 'Blue', description: 'Like the rest of the page' }, { label: 'Green', description: 'Stands out more' }] }] } }] },
    { text: said ? 'Good, I use that.' : '' },
  ][n]],
  [/what is going on|which sessions/i, (n) => [
    { tools: [{ name: 'mcp__office__list_sessions', input: {} }] },
    { text: 'Three folders have sessions. The shop has seen the most work this week: the cart total is fixed, and the coupon field is half done.' },
  ][n]],
  [/rounding/i, (n) => [{ text: 'The total was rounded once per line and once more at the end. I round only at the end now, so three items at 0.333 come to 1.00.' }][n]],
  [/coupon/i, (n) => [{ text: 'The field is in the form and sends the code along. What is missing is the message for a code that has expired.' }][n]],
  [/slow/i, (n) => [{ text: 'The page loads all 48 pictures at once, in full size. Smaller pictures and loading them while scrolling would take it from 4.1 to about 1.3 seconds.' }][n]],
  [/wind/i, (n) => [{ text: 'The arrows are on the map. They turn with the forecast hour, and get longer the stronger the wind is.' }][n]],
  [/release/i, (n) => [{ text: 'The release build works. It needs the signing key in the environment, which I left out of the repository.' }][n]],
  [/login endpoint/i, (n) => [{ text: 'There are eleven tests now. They cover wrong passwords, locked accounts and expired sessions.' }][n]],
];

interface Block {
  type: string;
  text?: string;
}
const REMINDER = /^\s*<(system-reminder|command-|local-command)/;

/** The last thing somebody said, and how many steps came after it. */
export function whereWeAre(messages: { role: string; content: string | Block[] }[]): { said: string; n: number } {
  let said = '', n = 0;
  for (const m of messages) {
    if (m.role === 'assistant') {
      n++;
      continue;
    }
    if (m.role !== 'user') continue;
    const texts = typeof m.content === 'string' ? [m.content] : m.content.filter((b) => b.type === 'text').map((b) => b.text ?? '');
    const text = texts.filter((t) => !REMINDER.test(t)).join('\n').trim();
    if (!text) continue;
    said = text;
    n = 0;
  }
  return { said, n };
}

const texts = (v: unknown): string[] => (typeof v === 'string' ? [v] : v && typeof v === 'object' ? Object.values(v).flatMap(texts) : []);

export function answer(body: { tools?: unknown[]; system?: unknown; messages: { role: string; content: string | Block[] }[] }): Say {
  const { said, n } = whereWeAre(body.messages);
  const cwd = /working directory:\s*([^\n"<]+)/i.exec(texts([body.system, body.messages]).join('\n'))?.[1]?.trim().replaceAll('\\', '/') ?? '.';
  for (const [when, part] of PARTS) if (when.test(said)) return part(n, cwd, said) ?? { text: 'That is done.' };
  return { text: 'Got it. Tell me when you want me to start.' };
}

/** `paceMs` is how long every step takes, so there is something to see. */
export const standIn = (paceMs = 0): Promise<Fake> => fakeAnthropic((b) => {
  // Claude Code also makes small side requests, for example for titles. They have no tools.
  if (!b?.tools?.length) return { text: 'side answer' };
  return { ...(paceMs ? { holdMs: paceMs } : {}), ...answer(b) };
});
