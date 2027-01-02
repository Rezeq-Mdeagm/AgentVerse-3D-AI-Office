import { useEffect, useMemo, useRef, useState } from 'react';
import { WAYS, formatDuration, formatTokens, formatUsd, type UsageBucket, type UsageReport } from '@agentverse/shared';
import { api } from '../../net/api.ts';
import { useOffice } from '../../state/office.ts';
import { attempt, openEmployee, openSettings } from '../../state/ui.ts';
import { Button, Choice, Empty, cx } from '../kit.tsx';
import { Note, Section } from '../parts.tsx';
import { ToolIcon } from '../portrait.tsx';

type Measure = 'cost' | 'tokens';
const tokensOf = (b: UsageBucket): number => b.usage.inputTokens + b.usage.outputTokens + b.usage.cacheReadTokens + b.usage.cacheWriteTokens;
const valueOf = (b: UsageBucket, m: Measure): number => (m === 'cost' ? b.costUsd : tokensOf(b));
const show = (v: number, m: Measure): string => (m === 'cost' ? formatUsd(v) : formatTokens(v));

/** Where tokens and money went. Costs are estimates from list prices, and say so. */
export default function UsagePage() {
  const [days, setDays] = useState<'7' | '30' | '90'>('30'), [m, setM] = useState<Measure>('cost'), [r, setR] = useState<UsageReport | null>(null), [busy, setBusy] = useState(true);
  const budget = useOffice((s) => s.settings.monthlyBudgetUsd), turns = useOffice((s) => s.events.findLast((e) => e.type === 'turn.ended')?.seq);
  useEffect(() => {
    setBusy(true);
    const t = setTimeout(() => void attempt(() => api.usage(+days)).then((x) => (x && setR(x), setBusy(false))), r ? 400 : 0);
    return () => clearTimeout(t);
  }, [days, turns]);
  // The names that people know, also for an AI that is not connected any more.
  const byAi = useMemo(() => r?.byProvider.map((b) => ({ ...b, label: WAYS[b.key]?.name ?? b.label })) ?? [], [r]);
  const byDay = useMemo(() => (r ? fill(r.byDay, r.sinceDays) : []), [r]);
  if (!r) return <p className="text-ink2">Adding up…</p>;
  const none = !r.total.turns, t = r.tasks;
  // Work that a plan covers has no price. Tokens say more then.
  const noPrice = !none && r.total.costUsd === 0;
  const measure: Measure = noPrice ? 'tokens' : m;
  return (
    <div className={cx('grid max-w-[76rem] gap-7 transition-opacity', busy && 'opacity-60')}>
      <div className="flex flex-wrap items-center gap-3">
        <Choice label="Time" value={days} options={[{ id: '7', label: 'Last 7 days' }, { id: '30', label: 'Last 30 days' }, { id: '90', label: 'Last 90 days' }]} onChange={setDays} />
        {!none && !noPrice && <Choice label="Measure" value={m} options={[{ id: 'cost', label: 'Estimated cost' }, { id: 'tokens', label: 'Tokens' }]} onChange={setM} />}
      </div>
      {none ? <Empty title="No usage in this time">Tokens and costs are counted for every turn of every agent.</Empty> : (
        <>
          <dl className="flex flex-wrap gap-x-10 gap-y-3">
            {([['Estimated cost', noPrice ? 'Not priced' : `${formatUsd(r.total.costUsd)}${r.total.costIncomplete ? ' and more' : ''}`], ['Tokens read', formatTokens(r.total.usage.inputTokens + r.total.usage.cacheReadTokens + r.total.usage.cacheWriteTokens)], ['Tokens written', formatTokens(r.total.usage.outputTokens)], ['Turns', String(r.total.turns)], ['Tasks', `${t.done} done, ${t.failed} failed`], ['Time per task', t.averageMs === null ? 'No finished task' : formatDuration(t.averageMs)]] as const).map(([k, v]) => <div key={k}><dt className="text-[14.5px] text-ink2">{k}</dt><dd className="font-head text-[23px] font-semibold leading-7">{v}</dd></div>)}
          </dl>
          {r.total.costIncomplete && <Note icon="ask">Some turns used a model without a known price, so the real cost is higher than this estimate. The bill of your provider is what counts.</Note>}
          <Section title={measure === 'cost' ? 'Estimated cost per day' : 'Tokens per day'}><Columns items={byDay} m={measure} limit={measure === 'cost' && budget ? budget / 30 : null} /></Section>
          <div className="grid items-start gap-8 lg:grid-cols-2">
            <Section title="By employee"><Bars items={r.byEmployee} m={measure} onPick={(id) => useOffice.getState().employees[id] && openEmployee(id, 'work')} /></Section>
            <Section title="By AI"><Bars items={byAi} m={measure} crests /></Section>
          </div>
          {t.longest.length > 0 && <Section title="Longest tasks"><ul className="grid max-w-[44rem]">{t.longest.map((x) => <li key={x.taskId} className="flex justify-between gap-4 border-b border-rule py-1.5 last:border-0"><span className="min-w-0 truncate">{x.title}</span><span className="shrink-0 tabular-nums text-ink2">{formatDuration(x.ms)}</span></li>)}</ul></Section>}
          <details className="max-w-[60rem]">
            <summary className="cursor-pointer font-head text-[16px] font-medium">All numbers as a table</summary>
            <div className="mt-3 overflow-x-auto"><Numbers groups={[['Employee', r.byEmployee], ['AI', byAi], ['Day', r.byDay]]} /></div>
          </details>
        </>
      )}
      <p className="text-[14.5px] text-ink2">{budget ? `Your monthly budget is ${formatUsd(budget)}. ` : 'There is no monthly budget. '}<button type="button" className="text-pen underline" onClick={() => openSettings('company')}>Change the budget</button></p>
    </div>
  );
}

/** Days without work count too, otherwise a quiet week would look busy. */
function fill(items: UsageBucket[], days: number): UsageBucket[] {
  const known = new Map(items.map((i) => [i.key, i])), out: UsageBucket[] = [];
  for (let i = days - 1; i >= 0; i--) {
    const key = new Date(Date.now() - i * 86_400_000).toISOString().slice(0, 10);
    out.push(known.get(key) ?? { key, label: key, usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 }, costUsd: 0, costIncomplete: false, turns: 0 });
  }
  return out;
}

function steps(max: number): number[] {
  if (max <= 0) return [0, 1];
  const raw = max / 3, p = 10 ** Math.floor(Math.log10(raw)), s = [1, 2, 2.5, 5, 10].find((k) => k * p >= raw)! * p;
  const out = [0];
  while (out[out.length - 1]! < max) out.push(out[out.length - 1]! + s);
  return out;
}
const dayText = (k: string): string => new Date(`${k}T12:00:00`).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });

function Columns({ items, m, limit }: { items: UsageBucket[]; m: Measure; limit: number | null }) {
  const box = useRef<HTMLDivElement>(null), [w, setW] = useState(800), [at, setAt] = useState<number | null>(null);
  useEffect(() => {
    const o = new ResizeObserver(([e]) => setW(e!.contentRect.width));
    if (box.current) o.observe(box.current);
    return () => o.disconnect();
  }, []);
  const H = 190, left = 58, bottom = 26, top = 12;
  const max = Math.max(...items.map((i) => valueOf(i, m)), limit ?? 0), ticks = steps(max), peak = ticks[ticks.length - 1]!;
  const y = (v: number) => top + (H - top) * (1 - v / peak), slot = (w - left) / items.length, bar = Math.min(24, Math.max(2, slot - 2));
  const every = Math.ceil(items.length / Math.max(2, Math.floor((w - left) / 86)));
  const hit = at !== null ? items[at] : null;
  return (
    <div ref={box} className="relative">
      <svg width={w} height={H + bottom} role="img" aria-label={`${m === 'cost' ? 'Estimated cost' : 'Tokens'} per day, highest ${show(max, m)}`} onPointerLeave={() => setAt(null)}>
        {ticks.map((t) => <g key={t}><line x1={left} x2={w} y1={y(t)} y2={y(t)} stroke="var(--c-rule)" /><text x={left - 8} y={y(t) + 4} textAnchor="end" fontSize="13" fill="var(--c-ink2)" style={{ fontVariantNumeric: 'tabular-nums' }}>{show(t, m)}</text></g>)}
        {items.map((d, i) => {
          const v = valueOf(d, m), h = (H - top) * (v / peak), x = left + i * slot + (slot - bar) / 2, r = Math.min(4, bar / 2, h);
          return (
            <g key={d.key} tabIndex={v ? 0 : -1} role="img" aria-label={`${dayText(d.key)}: ${show(v, m)}`} onPointerEnter={() => setAt(i)} onFocus={() => setAt(i)} onBlur={() => setAt(null)} className="outline-none">
              <rect x={left + i * slot} y={top} width={slot} height={H - top} fill="transparent" />
              {v > 0 && <path d={`M${x} ${H}V${H - h + r}q0 ${-r} ${r} ${-r}H${x + bar - r}q${r} 0 ${r} ${r}V${H}z`} fill="var(--c-chart)" opacity={at === null || at === i ? 1 : 0.55} />}
            </g>
          );
        })}
        {limit !== null && <g><line x1={left} x2={w} y1={y(limit)} y2={y(limit)} stroke="var(--c-ink2)" strokeWidth="1.5" strokeDasharray="6 4" /><text x={w} y={y(limit) - 5} textAnchor="end" fontSize="13" fill="var(--c-ink2)">Budget per day {show(limit, m)}</text></g>}
        {items.map((d, i) => i % every === 0 && <text key={d.key} x={left + i * slot + slot / 2} y={H + 18} textAnchor={i === 0 ? 'start' : 'middle'} fontSize="13" fill="var(--c-ink2)">{new Date(`${d.key}T12:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}</text>)}
      </svg>
      {hit && <Tip x={Math.min(w - 90, Math.max(100, left + at! * slot + slot / 2))} y={Math.max(0, y(valueOf(hit, m)) - 10)} title={dayText(hit.key)} b={hit} />}
    </div>
  );
}

function Tip({ x, y, title, b }: { x: number; y: number; title: string; b: UsageBucket }) {
  return (
    <div role="status" className="pointer-events-none absolute z-10 grid -translate-x-1/2 -translate-y-full gap-0.5 whitespace-nowrap rounded-md bg-[#1d2740] px-3 py-2 text-[14px] text-[#c9d3e6] shadow-win" style={{ left: x, top: y }}>
      <span>{title}</span>
      <span><b className="font-head text-[16px] font-semibold text-white">{formatUsd(b.costUsd)}{b.costIncomplete ? ' and more' : ''}</b> estimated</span>
      <span><b className="font-semibold text-white">{formatTokens(tokensOf(b))}</b> tokens in {b.turns} {b.turns === 1 ? 'turn' : 'turns'}</span>
    </div>
  );
}

function Bars({ items, m, onPick, crests }: { items: UsageBucket[]; m: Measure; onPick?: (key: string) => void; crests?: boolean }) {
  const [all, setAll] = useState(false), [at, setAt] = useState<string | null>(null);
  const ranked = useMemo(() => [...items].sort((a, b) => valueOf(b, m) - valueOf(a, m)), [items, m]);
  const max = valueOf(ranked[0]!, m) || 1, shown = all ? ranked : ranked.slice(0, 8);
  return (
    <div className="grid gap-1">
      {shown.map((b) => {
        const v = valueOf(b, m);
        return (
          <div key={b.key} tabIndex={0} aria-label={`${b.label}: ${show(v, m)}`} onPointerEnter={() => setAt(b.key)} onPointerLeave={() => setAt(null)} onFocus={() => setAt(b.key)} onBlur={() => setAt(null)} className="relative grid grid-cols-[minmax(5.5rem,9rem)_1fr] items-center gap-3 rounded py-1 outline-offset-1">
            {onPick ? <button type="button" className="truncate text-left hover:underline" onClick={() => onPick(b.key)}>{b.label}</button> : <span className="flex min-w-0 items-center gap-1.5">{crests && <ToolIcon id={b.key} />}<span className="truncate">{b.label}</span></span>}
            <span className="flex items-center gap-2">
              <span className="h-4 rounded-r-[4px]" style={{ width: `max(2px, calc((100% - 5rem) * ${v / max}))`, background: 'var(--c-chart)', opacity: at === null || at === b.key ? 1 : 0.55 }} />
              <span className="shrink-0 text-[14.5px] tabular-nums">{show(v, m)}{m === 'cost' && b.costIncomplete ? '+' : ''}</span>
            </span>
            {at === b.key && <Tip x={200} y={-2} title={b.label} b={b} />}
          </div>
        );
      })}
      {ranked.length > 8 && <Button small look="quiet" className="justify-self-start" onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show all ${ranked.length}`}</Button>}
    </div>
  );
}

function Numbers({ groups }: { groups: [string, UsageBucket[]][] }) {
  return (
    <table className="w-full text-[14.5px]">
      <thead><tr className="text-left text-ink2">{['', 'Estimated cost', 'Read', 'Read from cache', 'Written to cache', 'Written', 'Turns'].map((h, i) => <th key={i} className={cx('border-b border-rule px-2 py-1 font-medium', i > 0 && 'text-right')}>{h}</th>)}</tr></thead>
      {groups.map(([name, items]) => (
        <tbody key={name}>
          <tr><th colSpan={7} className="px-2 pb-1 pt-3 text-left font-head font-semibold">{name}</th></tr>
          {items.map((b) => <tr key={b.key} className="tabular-nums"><td className="px-2 py-0.5">{b.label}</td>{[`${formatUsd(b.costUsd)}${b.costIncomplete ? '+' : ''}`, ...[b.usage.inputTokens, b.usage.cacheReadTokens, b.usage.cacheWriteTokens, b.usage.outputTokens].map((n) => n.toLocaleString()), String(b.turns)].map((v, i) => <td key={i} className="px-2 py-0.5 text-right">{v}</td>)}</tr>)}
        </tbody>
      ))}
    </table>
  );
}
