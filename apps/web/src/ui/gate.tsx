import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { ApiFailure, api, type Me } from '../net/api.ts';
import { live } from '../net/live.ts';
import { useOffice } from '../state/office.ts';
import { Button, Code, Field, Rich } from './kit.tsx';
import { Portrait } from './portrait.tsx';
import { Wordmark } from './wordmark.tsx';
import { crestFor, randomAppearance, type Appearance } from '@agentverse/shared';

const look = (n: string, more: Partial<Appearance> = {}): Appearance => ({ ...randomAppearance(`door-${n}`), ...more });
const lead = (tool: string, head: Appearance['head']) => ({ look: look(tool, { head, outfitColor: crestFor(tool).color }), tool });
const person = (name: string) => ({ look: look(name), tool: undefined });
const CREW = [person('Alex'), lead('claude-agent', 'sun'), person('Daniel'), lead('codex', 'bubble'), person('Mina'), lead('antigravity', 'star'), person('Theo')];

/** Lets people in: first run, sign-in, then the office. */
export function Gate({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<Me | null>(null);
  const [failed, setFailed] = useState(false);
  const ready = useOffice((s) => s.ready);

  const load = () => {
    setFailed(false);
    api.me().then((m) => {
      setMe(m);
      if (m.user) {
        useOffice.setState({ user: m.user });
        live.start();
      }
    }, () => setFailed(true));
  };
  useEffect(() => {
    load();
    const out = () => {
      live.stop();
      load();
    };
    window.addEventListener('agentverse:signed-out', out);
    return () => window.removeEventListener('agentverse:signed-out', out);
  }, []);

  if (failed) return (
    <Porch>
      <h1 className="text-[26px]">The office is closed</h1>
      <p className="text-ink2">The AgentVerse server does not answer. Start it with <Code text="npm start" /> in its folder, then try again.</p>
      <Button look="primary" onClick={load} className="justify-self-start">Try again</Button>
    </Porch>
  );
  if (!me) return <div className="grid h-full place-items-center bg-paper text-ink2" role="status">Opening the door…</div>;
  if (!me.user) return <Porch>{me.needsSetup ? <Setup code={me.needsSetupCode} done={load} /> : <SignIn company={me.companyName} done={load} />}</Porch>;
  if (!ready) return <div className="grid h-full place-items-center bg-paper text-ink2" role="status">Turning on the lights…</div>;
  return children;
}

function Porch({ children }: { children: ReactNode }) {
  return (
    <div className="h-full overflow-y-auto bg-paper">
      <div className="mx-auto grid min-h-full max-w-[440px] content-center gap-6 px-5 py-10">
        <Wordmark className="text-[30px]" />
        <div className="relative mt-10">
          <div className="pointer-events-none absolute inset-x-6 bottom-full flex items-end justify-between" aria-hidden>
            {CREW.map((c, i) => <Portrait key={i} look={c.look} tool={c.tool} size={i % 2 ? 40 : 46} className="rounded-b-none" />)}
          </div>
          <main className="relative grid gap-5 rounded-lg bg-sheet p-6 shadow-win">{children}</main>
        </div>
      </div>
    </div>
  );
}

function useForm(send: () => Promise<unknown>, done: () => void) {
  const [error, setError] = useState<ApiFailure | null>(null), [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await send();
      done();
    } catch (x) {
      setError(x as ApiFailure);
    }
    setBusy(false);
  };
  return { error, busy, submit };
}
const Problem = ({ e }: { e: ApiFailure | null }) => e && <p role="alert" className="rounded-md bg-stamp-soft px-3 py-2 text-stamp"><Rich text={e.message} />{e.hint && <span className="block text-ink2"><Rich text={e.hint} /></span>}</p>;

function SignIn({ company, done }: { company: string; done: () => void }) {
  const [name, setName] = useState(''), [password, setPassword] = useState('');
  const f = useForm(() => api.login(name, password), done);
  return (
    <form onSubmit={f.submit} className="grid gap-4">
      <h1 className="text-[26px]">Welcome back to {company}</h1>
      <Field label="User name">{(id) => <input id={id} className="field" autoComplete="username" autoFocus required value={name} onChange={(e) => setName(e.target.value)} />}</Field>
      <Field label="Password">{(id) => <input id={id} className="field" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />}</Field>
      <Problem e={f.error} />
      <Button look="primary" type="submit" disabled={f.busy}>{f.busy ? 'Signing in…' : 'Sign in'}</Button>
    </form>
  );
}

function Setup({ code, done }: { code: boolean; done: () => void }) {
  const [v, set] = useState({ displayName: '', companyName: '', username: '', password: '', setupCode: '' });
  const put = (k: keyof typeof v) => (e: { target: { value: string } }) => set((s) => ({ ...s, [k]: e.target.value }));
  const f = useForm(() => api.setup({ ...v, ...(code ? {} : { setupCode: undefined as never }) }), done);
  return (
    <form onSubmit={f.submit} className="grid gap-4">
      <div className="grid gap-1">
        <h1 className="text-[26px]">Open your office</h1>
        <p className="text-ink2">You are the CEO. Claude, ChatGPT, Gemini and the others work here as people you can walk up to and talk with. The sessions of Claude Code and Codex on this computer move in by themselves, one room for every folder. Your account stays on your own server.</p>
      </div>
      <Field label="Your name">{(id) => <input id={id} className="field" autoComplete="name" autoFocus required maxLength={60} value={v.displayName} onChange={put('displayName')} />}</Field>
      <Field label="Company name">{(id) => <input id={id} className="field" autoComplete="organization" required maxLength={60} value={v.companyName} onChange={put('companyName')} />}</Field>
      <Field label="User name" hint="For signing in. Letters, numbers, dots and dashes.">{(id) => <input id={id} className="field" autoComplete="username" autoCapitalize="none" required value={v.username} onChange={put('username')} />}</Field>
      <Field label="Password" hint="At least 10 characters.">{(id) => <input id={id} className="field" type="password" autoComplete="new-password" minLength={10} required value={v.password} onChange={put('password')} />}</Field>
      {code && <Field label="Setup code" hint="The server printed it when it started.">{(id) => <input id={id} className="field font-mono" autoComplete="off" required value={v.setupCode} onChange={put('setupCode')} />}</Field>}
      <Problem e={f.error} />
      <Button look="primary" type="submit" disabled={f.busy}>{f.busy ? 'Building the office…' : 'Open the office'}</Button>
    </form>
  );
}
