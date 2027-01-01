import type { Autonomy, ModelOption } from '@agentverse/shared';
import type { Params } from './rpc.ts';

/* What a program lets you choose in a session: its model, how hard it thinks, and how it asks for
 * permission. Newer programs describe all of it as a list of options, older ones as models and modes. */

interface Value {
  value: string;
  name: string;
  note?: string;
}
interface Choice {
  current: string | null;
  all: Value[];
  /** The message that changes it. */
  call(value: string): [method: string, params: Params];
}
type Kind = 'model' | 'effort' | 'mode';

const values = (list: Params[]): Value[] =>
  list.flatMap((o) => (Array.isArray(o.options) ? values(o.options as Params[]) : [{ value: String(o.value ?? ''), name: String(o.name ?? o.value ?? ''), ...(o.description ? { note: String(o.description) } : {}) }])).filter((v) => v.value);

const KIND: [Kind, RegExp][] = [['model', /^model$/], ['effort', /^(thought_level|reasoning_?effort|effort|thinking)$/], ['mode', /^mode$/]];

export class Options {
  private readonly of: Partial<Record<Kind, Choice>> = {};

  constructor(answer: Params | null | undefined) {
    const r = answer ?? {};
    const models = r.models as Params | undefined, modes = r.modes as Params | undefined;
    if (Array.isArray(models?.availableModels)) this.of.model = { current: (models.currentModelId as string | undefined) ?? null, all: (models.availableModels as Params[]).map((m) => ({ value: String(m.modelId), name: String(m.name ?? m.modelId), ...(m.description ? { note: String(m.description) } : {}) })), call: (modelId) => ['session/set_model', { modelId }] };
    else if (models?.currentModelId) this.of.model = { current: String(models.currentModelId), all: [], call: (modelId) => ['session/set_model', { modelId }] };
    if (Array.isArray(modes?.availableModes)) this.of.mode = { current: (modes.currentModeId as string | undefined) ?? null, all: (modes.availableModes as Params[]).map((m) => ({ value: String(m.id), name: String(m.name ?? m.id) })), call: (modeId) => ['session/set_mode', { modeId }] };
    this.read(r.configOptions);
  }

  /** The program sends the whole list again whenever something in it changes. */
  read(list: unknown): void {
    if (!Array.isArray(list)) return;
    for (const o of list as Params[]) {
      if (o.type !== 'select' || !Array.isArray(o.options)) continue;
      const kind = KIND.find(([, is]) => is.test(String(o.category ?? '')))?.[0] ?? KIND.find(([, is]) => is.test(String(o.id ?? '')))?.[0];
      if (kind) this.of[kind] = { current: (o.currentValue as string | undefined) ?? null, all: values(o.options as Params[]), call: (value) => ['session/set_config_option', { configId: o.id, value }] };
    }
  }

  get(kind: Kind): string | null {
    return this.of[kind]?.current ?? null;
  }
  has(kind: Kind, value: string): boolean {
    return !!this.of[kind]?.all.some((v) => v.value === value);
  }
  /** Whether there is anything to choose from. */
  offers(kind: Kind): boolean {
    return (this.of[kind]?.all.length ?? 0) > 1;
  }
  /** What to send for a change, or null when it is set that way already or cannot be. */
  change(kind: Kind, value: string | null): [method: string, params: Params] | null {
    const c = this.of[kind];
    return !c || value === null || c.current === value || !this.has(kind, value) ? null : c.call(value);
  }
  set(kind: Kind, value: string): void {
    const c = this.of[kind];
    if (c) c.current = value;
  }

  /** The way of working in which the program asks before it changes something, or only plans. */
  modeFor(a: Autonomy): string | null {
    const all = this.of.mode?.all ?? [];
    const is = (v: Value, r: RegExp) => r.test(v.value.split(/[#/]/).at(-1)!) || r.test(v.name);
    const pick = a === 'plan' ? all.find((v) => is(v, /^(plan|read.?only)/i)) : all.find((v) => is(v, /^(default|ask|manual)\b/i)) ?? all.find((v) => is(v, /^(agent|build|code|normal)$/i));
    return pick?.value ?? null;
  }

  models(): ModelOption[] {
    const efforts = this.of.effort?.all.map((v) => v.value) ?? [], usual = this.get('effort');
    return (this.of.model?.all ?? []).map((m) => ({ id: m.value, label: m.name, ...(m.note && m.note !== m.name ? { note: m.note } : {}), ...(efforts.length ? { efforts, ...(usual ? { defaultEffort: usual } : {}) } : {}) }));
  }
}
