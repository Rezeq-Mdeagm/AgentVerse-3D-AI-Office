import { PEN, crestFor, type Point } from '@agentverse/shared';

const points = (list: Point[]): string => list.map(([x, y]) => `${x},${y}`).join(' ');

/** The crest of a tool, drawn inside a box of 24 by 24. Put it into any picture that uses those units. */
export function CrestArt({ tool, ring = true }: { tool: string; ring?: boolean }) {
  const c = crestFor(tool);
  return (
    <>
      <polygon points={points(c.shape)} fill={c.color} stroke={ring ? '#ffffff' : 'none'} strokeWidth="1.800" strokeLinejoin="round" paintOrder="stroke" />
      <g fill="#ffffff">{c.fill.map((area, i) => <polygon key={i} points={points(area)} />)}</g>
      <g fill={c.color}>{c.cut.map((area, i) => <polygon key={i} points={points(area)} />)}</g>
      <g fill="none" stroke="#ffffff" strokeWidth={PEN} strokeLinecap="round" strokeLinejoin="round">
        {c.mark.map((line, i) => <polyline key={i} points={points(line)} />)}
      </g>
    </>
  );
}

/** A crest on its own, with the name of the AI for those who cannot see it. */
export function Crest({ tool, size = 18, label, className = '' }: { tool: string; size?: number; label?: string; className?: string }) {
  const name = label ?? crestFor(tool).family;
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} className={`shrink-0 ${className}`} role="img" aria-label={name}>
      <title>{name}</title>
      <CrestArt tool={tool} />
    </svg>
  );
}
