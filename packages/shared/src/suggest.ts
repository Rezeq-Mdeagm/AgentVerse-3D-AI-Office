/* Names and job titles for people you hire with nothing but a description. */

const words = (s: string): string[] => s.split(/\s+/);
const HERS = words(`Aisha Alma Amara Anika Anna Aria Asha Ayla Bianca Camille Carla Carmen Celia Chiara Clara Cora Dalia Dina Dora Edda Elena Elif Elin Esme Esra Eva Farah Fiona Flora Frida Gaia Gita Greta Hana Hanna Hedda Ida Ilse Ines Ingrid Iris Isla
Jada Jana Katya Kira Lara Layla Lea Lena Leyla Lila Lina Livia Lola Lucia Luna Maja Mara Maren Mariam Marta Matilda Maya Mei Mila Mina Mira Nadia Naomi Nila Nina Nora Odette Olga Orla Paula Pia Priya Rania Rhea Rita Rosa Ruth Salma Sana
Selma Shira Sofia Tara Tilda Uma Vera Wanda Willa Yara Yasmin Zara Zoe`);
const HIS = words(`Adam Amir Anton Arthur Basil Bruno Cedric Cyrus Dario Diego Eli Elias Emil Enzo Ezra Faris Felix Hassan Hugo Ibrahim Idris Ilan Ivan Ivo Jasper Joel Jonas Josef Kaan Karim Kenji Khalil Leif Leo Leon Liam Luca Malik Marco Mateo Milo
Moritz Nadim Nico Noah Oliver Omar Oscar Otis Otto Paco Rafael Rami Ravi Ruben Samir Silas Simon Sven Tariq Theo Timur Tomas Viktor Vito Yusuf Zeno`);
const NAMES = [...HERS, ...HIS, ...words('Arda Bela Cleo Dana Ira Juna Kai Lior Meron Noa Nour Quinn Remy Tamar Yael Yuki')].sort();

/** Which looks people expect behind a name. Null for names that go with any look, and for names we do not know. */
export function looksOf(name: string): 'hers' | 'his' | null {
  const first = name.trim().split(/\s+/)[0]!;
  return HERS.includes(first) ? 'hers' : HIS.includes(first) ? 'his' : null;
}

/** A first name nobody here has yet. The same seed gives the same name while it is free. */
export function suggestName(taken: Iterable<string>, seed: number): string {
  const used = new Set([...taken].map((n) => n.toLowerCase().split(' ')[0]));
  for (let i = 0; i < NAMES.length; i++) {
    const n = NAMES[(seed + i * 7919) % NAMES.length]!;
    if (!used.has(n.toLowerCase())) return n;
  }
  return `${NAMES[seed % NAMES.length]} ${used.size + 1}`;
}

/** What someone is called in a description such as "a tester named Omar". */
export function nameIn(description: string): string | null {
  return /\b(?:called|named|name is|name's|name:)\s+["“']?(\p{Lu}[\p{L}'’-]{1,30})/u.exec(description)?.[1] ?? null;
}

const SMALL = new Set(['and', 'or', 'of', 'for', 'the', 'a', 'an', 'in', 'on', 'to', 'with']);
const titleCase = (s: string): string => s.trim().split(/\s+/).map((w, i) => (i && SMALL.has(w.toLowerCase()) ? w.toLowerCase() : /[A-Z]/.test(w.slice(1)) || /^(ui|ux|qa|api|ios|sql|css|html|ai|ml|seo|pr|it)$/i.test(w) ? (w.toLowerCase() === 'ios' ? 'iOS' : /[A-Z]/.test(w.slice(1)) ? w : w.toUpperCase()) : w.charAt(0).toUpperCase() + w.slice(1))).join(' ');

/** "code-reviewer" is "Code Reviewer". */
export const titleOfAgent = (name: string): string => titleCase(name.replace(/[-_]+/g, ' '));

const JOBS: [RegExp, string][] = [
  [/\b(review(s|ing|er)?|pull requests?|code quality|second pair of eyes)\b/gi, 'Code Reviewer'],
  [/\b(test(s|ing|er)?|qa|edge cases?|regressions?|bug reports?|playwright|vitest|pytest)\b/gi, 'QA Engineer'],
  [/\b(security|vulnerabilit\w+|audit(s|ing)?|secrets?|permissions?)\b/gi, 'Security Engineer'],
  [/\b(front-?end|ui|user interfaces?|react|vue|svelte|css|components?|landing page|web ?site|web pages?)\b/gi, 'Frontend Developer'],
  [/\b(back-?end|apis?|endpoints?|servers?|databases?|sql|postgres|migrations?|queues?)\b/gi, 'Backend Developer'],
  [/\b(ios|android|mobile|swift|kotlin|flutter|react native|app store)\b/gi, 'Mobile Developer'],
  [/\b(games?|unity|unreal|godot|levels?|gameplay)\b/gi, 'Game Developer'],
  [/\b(deploy\w*|ci|cd|pipelines?|docker|kubernetes|terraform|infrastructure|release[sd]?|monitoring)\b/gi, 'DevOps Engineer'],
  [/\b(machine learning|models?|train(ing)?|datasets?|embeddings?|prompts?)\b/gi, 'Machine Learning Engineer'],
  [/\b(data|analytics|charts?|spreadsheets?|csv|excel|statistics|numbers|reports?)\b/gi, 'Data Analyst'],
  [/\b(document(s|ation)?|docs|readme|guides?|tutorials?|changelog)\b/gi, 'Technical Writer'],
  [/\b(translat\w+|localis\w+|localiz\w+)\b/gi, 'Translator'],
  [/\b(design\w*|mockups?|layouts?|colou?rs?|figma|wireframes?|ux)\b/gi, 'Designer'],
  [/\b(marketing|campaigns?|social media|newsletters?|posts?|seo|ads?|slogans?)\b/gi, 'Marketing Writer'],
  [/\b(customers?|support|tickets?|complaints?|help ?desk)\b/gi, 'Support Agent'],
  [/\b(research\w*|compare[sd]?|sources?|find out|look up|investigate\w*|competitors?)\b/gi, 'Researcher'],
  [/\b(plan(s|ning|ner)?|roadmap|priorit\w+|coordinat\w+|organi[sz]e\w*|break (it )?down)\b/gi, 'Project Manager'],
  [/\b(refactor\w*|clean(s|ing)? up|simplif\w+|legacy|technical debt)\b/gi, 'Refactoring Specialist'],
  [/\b(slow|performance|speed|faster|profil\w+|optimi[sz]\w+|memory leaks?)\b/gi, 'Performance Engineer'],
  [/\b(automat\w+|scripts?|cron|scrap\w+|bots?)\b/gi, 'Automation Engineer'],
  [/\b(fix(es|ing)?|bugs?|debug\w*|errors?|crash\w*)\b/gi, 'Bug Fixer'],
  [/\b(writ(e|es|ing|er)|edit(s|ing|or)?|proofread\w*|articles?|blogs?|stories|story)\b/gi, 'Writer'],
  [/\b(code|develop\w*|build(s|ing)?|program\w*|implement\w*|features?)\b/gi, 'Software Developer'],
];

const WORD = String.raw`[\p{L}\d+#/-]+(?:\.[\p{L}\d]+)*`;
/** "You are a careful code reviewer who ...": what stands between the article and the rest of the sentence. */
const SAID = new RegExp(String.raw`\b(?:you are|you're|act as|work as|works as|be|hire|i need|i want|we need|looking for)\s+(?:an?|the|our|my)\s+(${WORD}(?:\s+${WORD}){0,4}?)(?=\s*(?:[.,;:!\n]|$)|\s+(?:who|that|which|for|with|in|on|at|to|named|called|and|of)\b)`, 'iu');

/** A job title read from a description. Null when nothing in it says what the job is. */
export function suggestTitle(description: string): string | null {
  const phrase = SAID.exec(description)?.[1];
  if (phrase && phrase.length > 2 && phrase.length <= 48 && !/^(person|someone|somebody|agent|employee|assistant|expert|helper|one)$/i.test(phrase)) return titleCase(phrase);
  let best: string | null = null, most = 0;
  for (const [re, title] of JOBS) {
    const n = new Set((description.match(re) ?? []).map((m) => m.toLowerCase())).size;
    if (n > most) {
      most = n;
      best = title;
    }
  }
  return best;
}

/** The first words of a request, short enough for a name tag. */
export function headline(text: string, max = 60): string {
  const line = text.replace(/```[\s\S]*?```/g, ' ').split('\n').map((l) => l.replace(/^[#>*\-\s]+/, '').trim()).find(Boolean) ?? '';
  const first = /^.{12,}?[.!?؟](?=\s|$)/u.exec(line)?.[0].replace(/[.]$/, '') ?? line;
  if (first.length <= max) return first;
  const cut = first.slice(0, max), at = cut.lastIndexOf(' ');
  return `${(at > max * 0.5 ? cut.slice(0, at) : cut).replace(/[,;:]$/, '')}…`;
}
