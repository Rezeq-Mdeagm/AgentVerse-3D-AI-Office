/* The demo video's stand-ins for the models. The office, Claude Code, the files and the permission
 * requests are real; only what the models say is written down here. */
import { fakeAnthropic, fakeGemini, fakeOpenAi, type Fake, type Say } from '../../apps/server/test/fakes.ts';
import { answer, whereWeAre } from '../stand-in.ts';
import { PAGE } from './page.ts';

export const PROMPT = 'Build a launch page for a coffee shop.';
const BRIEF = 'Make the Harbor Beans page as index.html. Ask Maya about the look and Leo about the words.';

type Tool = NonNullable<Say['tools']>[number];
const office = (name: string, input: object): Tool => ({ name: `mcp__office__${name}`, input: input as Record<string, unknown> });
export interface Models {
  claude: Fake;
  openai: Fake;
  gemini: Fake;
  /** Tool names Claude Code offered, for the dry run. */
  offered: Set<string>;
  /** Lets the builder go on: first to talk to the team, later to write the page. */
  release(step: 'team' | 'words' | 'write'): void;
  close(): Promise<void>;
}

export async function demoModels(folder: string): Promise<Models> {
  const offered = new Set<string>();
  const open: Record<string, () => void> = {};
  const gates = { team: new Promise<void>((r) => (open.team = r)), words: new Promise<void>((r) => (open.words = r)), write: new Promise<void>((r) => (open.write = r)) };
  const lead: Say[] = [
    { text: "On it. I'm getting you a small team: Maya for the design, Leo for the words, and a builder.", tools: [office('hire_employee', { name: 'Maya', title: 'Designer', instructions: 'Designs the Harbor Beans pages: colours, type and layout. Answers in one or two sentences.', folder, tool: 'gemini' })], holdMs: 1200 },
    { tools: [office('hire_employee', { name: 'Leo', title: 'Copywriter', instructions: 'Writes the words for Harbor Beans. Short and warm. Answers in one or two sentences.', folder, tool: 'openai' })], holdMs: 1200 },
    { tools: [office('start_session', { folder, instructions: BRIEF })], holdMs: 1200 },
    { text: "Your team is in the coffee-shop room. I'll tell you if anything needs you." },
  ];
  const builder = (cwd: string): Say[] => [
    { before: gates.team, thinking: 'The look first, then the words, then the page.', text: 'Maya, I need a look for this.', tools: [office('ask_colleague', { colleague: 'Maya', question: 'What should the page look like?' })], holdMs: 800 },
    { before: gates.words, text: 'Leo, now the words.', tools: [office('ask_colleague', { colleague: 'Leo', question: 'Can you give me a headline?' })], holdMs: 800 },
    { before: gates.write, text: 'I have the look and the words. Now I build the page.', tools: [{ name: 'Write', input: { file_path: `${cwd}/index.html`, content: PAGE } }], holdMs: 600 },
    { tools: [office('submit_deliverable', { path: 'index.html', title: 'Harbor Beans launch page', summary: "Maya's colours, Leo's headline, the opening hours and a button." })], holdMs: 1200 },
    { text: 'The launch page is ready for you to review.' },
  ];

  const claude = await fakeAnthropic((b) => {
    // Claude Code also makes small side requests, for example for titles. They have no tools.
    if (!b?.tools?.length) return { text: 'side answer' };
    for (const t of b.tools as { name: string }[]) offered.add(t.name);
    const { said, n } = whereWeAre(b.messages);
    // How many answers came after the message that began the story. Claude Code adds lines of its own in between.
    const since = (text: string): number => {
      const messages = b.messages as { role: string; content: unknown }[];
      const at = messages.findIndex((m) => m.role === 'user' && JSON.stringify(m.content).includes(text));
      return at < 0 ? -1 : messages.slice(at + 1).filter((m) => m.role === 'assistant').length;
    };
    if (since(BRIEF) >= 0) return builder(folder)[since(BRIEF)] ?? { text: 'The page is ready.' };
    if (since(PROMPT) >= 0 && said.includes(PROMPT)) return lead[n] ?? { text: 'Your team has it.' };
    if (/how is it going|how's it going/i.test(said)) return { text: 'Going well. The page is nearly there.' };
    return { holdMs: 30, ...answer(b) };
  });

  // Maya, on Gemini.
  const gemini = await fakeGemini((b) => {
    const said = JSON.stringify(b?.contents?.at(-1) ?? '');
    if (/love the|thank/i.test(said)) return { text: 'Thank you! I had fun with that one.', holdMs: 500 };
    if (/four words|one line|too long/i.test(said)) return { text: 'Four words is perfect. It fits on one line over the blue.', holdMs: 600 };
    if (/look like|colours/i.test(said)) return { text: 'Deep sea blue, warm cream and one coral button. A harbour at sunrise.', holdMs: 900 };
    return { text: 'Sounds good to me.' };
  });

  // Leo, on OpenAI. He checks with Maya before he answers.
  const openai = await fakeOpenAi((b) => {
    const input = (b?.input ?? []) as { type?: string; role?: string }[];
    const last = input.at(-1);
    if (last?.type === 'function_call_output') return { text: '“Coffee by the water.” Under it: “Fresh roasted, open from six.”', holdMs: 11000 };
    const said = JSON.stringify(last ?? '');
    if (/headline/i.test(said)) return { tools: [{ name: 'ask_colleague', input: { colleague: 'Maya', question: 'Are four words short enough for your header?' } }], holdMs: 600 };
    if (/thank|great|love|nice/i.test(said)) return { text: 'Any time, boss!', holdMs: 500 };
    return { text: 'Happy to help.' };
  });

  return { claude, openai, gemini, offered, release: (step) => open[step]!(), close: async () => void (await Promise.all([claude.close(), openai.close(), gemini.close()])) };
}
