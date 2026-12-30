import { memo } from 'react';
import { crestFor, randomAppearance, type Appearance, type Head } from '@agentverse/shared';
import { useOffice } from '../state/office.ts';
import { Crest, CrestArt } from './crest.tsx';

const shade = (hex: string, k: number): string => {
  const n = parseInt(hex.slice(1), 16);
  const f = (c: number) => Math.round(k < 0 ? c * (1 + k) : c + (255 - c) * k);
  return `rgb(${f(n >> 16)} ${f((n >> 8) & 255)} ${f(n & 255)})`;
};

/* The heads of the leads, in the same proportions as in the office. They fill the middle of a 48 by 48 picture. */
const eyes = (fill: string, y = 21, gap = 4.6) => <g fill={fill}><rect x={24 - gap - 1.4} y={y - 2.2} width="2.8" height="4.6" rx="1.4" /><rect x={24 + gap - 1.4} y={y - 2.2} width="2.8" height="4.6" rx="1.4" /></g>;
const wideEyes = (y = 20.5, gap = 5) => [-gap, gap].map((d) => <g key={d}><ellipse cx={24 + d} cy={y} rx="2.7" ry="3.2" fill="#fdfcf8" /><circle cx={24 + d * 0.97} cy={y + 0.2} r="1.45" fill="#141823" /></g>);
const grin = (stroke: string, y = 26.5) => <path d={`M20.800 ${y}c1.700 1.800 4.700 1.800 6.400 0`} stroke={stroke} strokeWidth="1.500" strokeLinecap="round" fill="none" />;

function ThingHead({ head, color }: { head: Exclude<Head, 'person'>; color: string }) {
  switch (head) {
    case 'screen':
      return (
        <>
          <rect x="20" y="31" width="8" height="5" fill="#2a3040" />
          <rect x="9" y="8.500" width="30" height="24" rx="4.500" fill={shade(color, 0.72)} />
          <rect x="11.800" y="11" width="24.400" height="17.500" rx="2.800" fill="#18203a" />
          {eyes('#a9efff', 18.6)}
          {grin('#a9efff', 23.2)}
          <circle cx="35.200" cy="30.400" r=".9" fill="#ffd23f" />
        </>
      );
    case 'book':
      return (
        <>
          <path d="M14.500 5.500h20.500a1.500 1.500 0 0 1 1.500 1.500v26.500H14.500z" fill="#f3ead4" />
          <path d="M13.500 6.800h20a1.800 1.800 0 0 1 1.800 1.800v24.200a1.800 1.800 0 0 1-1.800 1.800h-20c-2.200 0-3.500-1-3.500-2.800V9.600c0-1.800 1.300-2.800 3.500-2.800z" fill={color} />
          <path d="M10.200 11.500h3.300M10.200 29h3.300" stroke="#d6a24a" strokeWidth="1.300" />
          <path d="M28 5.500h3.400v7.400l-1.700-1.400-1.700 1.400z" fill="#ffd23f" />
          {wideEyes(19.5)}
          <g fill="none" stroke="#d6a24a" strokeWidth="1"><circle cx="19" cy="19.500" r="3.900" /><circle cx="29" cy="19.500" r="3.900" /><path d="M22.900 19c.7-.6 1.500-.6 2.200 0" /></g>
          {grin('#1b1f2b', 26)}
        </>
      );
    case 'bulb':
      return (
        <>
          <path d="M19 31.500h10v5.200a1.500 1.500 0 0 1-1.500 1.500h-7a1.500 1.500 0 0 1-1.500-1.500z" fill="#a9b2bf" />
          <path d="M19 33.500h10M19 35.800h10" stroke="#7d8795" strokeWidth=".9" />
          <path d="M24 8c-6.800 0-11.600 4.800-11.600 11.200 0 4.200 2 6.900 4.200 9 1.300 1.200 2.300 2.200 2.500 3.800h9.800c.2-1.600 1.200-2.600 2.500-3.800 2.200-2.100 4.200-4.800 4.200-9C35.600 12.800 30.800 8 24 8z" fill="#ffe39a" />
          <path d="M24 2.500v2.700M13.200 6l1.700 2.100M34.800 6l-1.700 2.100M8.200 13l2.400 1M39.800 13l-2.400 1" stroke={color} strokeWidth="1.700" strokeLinecap="round" />
          {eyes('#4a3512', 19.5, 4.2)}
          {grin('#4a3512', 24.6)}
        </>
      );
    case 'radio':
      return (
        <>
          <path d="M34.500 10l4.500-7" stroke="#8d97a6" strokeWidth="1.200" strokeLinecap="round" /><circle cx="39.300" cy="2.700" r="1.300" fill="#ff6a55" />
          <path d="M15 10.500V8.800A1.800 1.800 0 0 1 16.800 7h12.400A1.800 1.800 0 0 1 31 8.800v1.700" stroke="#2a3040" strokeWidth="1.500" fill="none" />
          <rect x="20" y="31" width="8" height="5" fill="#2a3040" />
          <rect x="7.500" y="10" width="33" height="22.500" rx="4" fill={color} />
          <rect x="9.800" y="12.200" width="28.400" height="18" rx="1.800" fill="#f4ecdb" />
          <rect x="13" y="13.600" width="22" height="1.700" rx=".8" fill="#2a2f3b" /><rect x="27.200" y="13.200" width="1.100" height="2.500" fill="#ff6a55" />
          <g fill="#d6a24a"><circle cx="18.600" cy="21" r="4.100" /><circle cx="29.400" cy="21" r="4.100" /></g>
          {wideEyes(21, 5.4)}
          {grin('#2b2118', 26.8)}
        </>
      );
    case 'crate':
      return (
        <>
          <path d="M28.500 9.500c.6-2 .4-3.600-.3-5" stroke="#4f9a5a" strokeWidth="1.300" fill="none" /><ellipse cx="25.900" cy="4.400" rx="2.600" ry="1.300" transform="rotate(22 25.900 4.400)" fill="#6bb06a" /><ellipse cx="30.600" cy="3.700" rx="2.600" ry="1.300" transform="rotate(-24 30.600 3.700)" fill="#6bb06a" />
          <rect x="10" y="9" width="28" height="25" rx="1.800" fill={shade(color, 0.42)} />
          <path d="M10 15.200h28M10 21.500h28M10 27.800h28" stroke={shade(color, -0.05)} strokeWidth=".8" />
          <path d="M10 10.800A1.800 1.800 0 0 1 11.800 9h2.500v25h-2.500a1.800 1.800 0 0 1-1.800-1.800zM33.700 9h2.500a1.800 1.800 0 0 1 1.800 1.800v21.400a1.800 1.800 0 0 1-1.800 1.800h-2.500z" fill={shade(color, 0.12)} />
          {wideEyes(20)}
          {grin('#33220f', 26.4)}
        </>
      );
    case 'globe':
      return (
        <>
          <path d="M17 36.500h14" stroke="#a9772f" strokeWidth="2.200" strokeLinecap="round" />
          <path d="M24 32v4" stroke="#a9772f" strokeWidth="1.800" />
          <path d="M34.500 8.500A15 15 0 0 1 24 33.500" stroke="#d6a24a" strokeWidth="1.500" fill="none" />
          <circle cx="24" cy="19.500" r="13" fill={shade(color, 0.55)} />
          <path d="M14 13c3-2 6-1 6.500 1.500S17 17 17.500 19.500 14 23 12 21.500c-1.500-3-.5-6.500 2-8.500zM29 24c2-1.500 5-.5 5 1s-2.500 5-4.500 5-3-4-.5-6zM27 7.500c3 .5 6 3 7 5.500-2 1-4 0-5.500-1s-3-2.5-1.500-4.500z" fill={shade(color, 0.05)} />
          {wideEyes(19)}
          {grin('#10261c', 25)}
        </>
      );
    case 'lens':
      return (
        <>
          <rect x="20" y="31" width="8" height="5" fill="#2a3040" />
          <rect x="18" y="14" width="12" height="7" rx="1.500" fill={shade(color, -0.25)} />
          {[15, 33].map((x) => (
            <g key={x}>
              <circle cx={x} cy="19" r="10.500" fill={color} />
              <circle cx={x} cy="19" r="7.600" fill="#18203a" />
              <path d={`M${x - 5.5} 16a6.500 6.500 0 0 1 4-3.500`} stroke="#ffffff" strokeOpacity=".5" strokeWidth="1.200" fill="none" strokeLinecap="round" />
            </g>
          ))}
          {eyes('#c9ffd8', 19.5, 9)}
          <rect x="15.500" y="28.500" width="17" height="6" rx="3" fill={shade(color, 0.6)} />
          {grin('#10261c', 30)}
        </>
      );
    case 'visor':
      return (
        <>
          <rect x="20" y="31" width="8" height="5" fill="#2a3040" />
          <path d="M9.500 22C9.500 11.500 16 6 24 6s14.500 5.500 14.500 16v5c0 3-2 5.500-5 5.500h-19c-3 0-5-2.500-5-5.500z" fill={shade(color, 0.7)} />
          <path d="M12 17.500c3-3 21-3 24 0 1 2.500 0 8.500-3.500 9.500-3 .8-5.500-1-8.500-1s-5.500 1.800-8.500 1C12 26 11 20 12 17.500z" fill="#141b2e" />
          <path d="M14.500 18.500c2-1.300 5-1.800 8-1.900" stroke="#ffffff" strokeOpacity=".45" strokeWidth="1.300" fill="none" strokeLinecap="round" />
          <rect x="6.500" y="17" width="4" height="9" rx="2" fill={color} />
          <rect x="37.500" y="17" width="4" height="9" rx="2" fill={color} />
          {eyes('#8fe3ff', 21.5)}
          {grin('#f2f4f7', 27.500)}
        </>
      );
    case 'braces':
      return (
        <>
          <rect x="20" y="31" width="8" height="5" fill="#2a3040" />
          <rect x="13" y="9" width="22" height="23" rx="3" fill="#1c2233" />
          <g fill="none" stroke={color} strokeWidth="2.600" strokeLinecap="round" strokeLinejoin="round">
            <path d="M11 6.500c-3 0-4 1.500-4 4v6c0 2.500-1.500 4-3.500 4 2 0 3.500 1.500 3.500 4v6c0 2.500 1 4 4 4" />
            <path d="M37 6.500c3 0 4 1.500 4 4v6c0 2.500 1.500 4 3.500 4-2 0-3.500 1.500-3.500 4v6c0 2.500-1 4-4 4" />
          </g>
          {eyes('#ffd9ad', 18.5)}
          {grin('#ffd9ad', 24.500)}
        </>
      );
    case 'plug':
      return (
        <>
          <path d="M24 33c0 5-8 3-9 8" stroke="#2a3040" strokeWidth="2.400" fill="none" strokeLinecap="round" />
          <rect x="16" y="3" width="3.600" height="10" rx="1" fill="#c3cad4" />
          <rect x="28.400" y="3" width="3.600" height="10" rx="1" fill="#c3cad4" />
          <rect x="11" y="10" width="26" height="24" rx="10" fill={color} />
          <rect x="14" y="13" width="20" height="18" rx="7.500" fill="#f4ecdb" />
          {wideEyes(20)}
          {grin('#33220f', 25.500)}
        </>
      );
  }
}

/** Who stands for a tool at the front desk: the figure with the thing for a head, wearing its crest. */
export function LeadPortrait({ id, size = 44, className = '' }: { id: string; size?: number; className?: string }) {
  const lead = useOffice((s) => s.providers[id]?.lead);
  if (!lead) return null;
  return <Portrait look={{ ...randomAppearance(id), head: lead.head, outfitColor: crestFor(id).color }} tool={id} size={size} className={className} />;
}

/** The crest of a tool, named after the tool itself. */
export function ToolIcon({ id, size = 18, className = '' }: { id: string; size?: number; className?: string }) {
  const label = useOffice((s) => s.providers[id]?.label);
  return label ? <Crest tool={id} size={size} label={label} className={className} /> : null;
}

/** The crest sits in the lower right corner of a badge photo. */
const corner = (tool: string | undefined) => tool && <g transform="translate(29 29) scale(0.75)"><CrestArt tool={tool} /></g>;

/** The same person as in the office, as a badge photo. */
export const Portrait = memo(function Portrait({ look: a, size = 40, className = '', tool }: { look: Appearance; size?: number; className?: string; /** Which tool they run on, shown as a crest. */ tool?: string | undefined }) {
  const hair = a.hairColor, dark = shade(hair, -0.25), skin = a.skin, low = shade(skin, -0.13);
  const long = a.hair === 'long' || a.hair === 'bob';
  if (a.head && a.head !== 'person') return (
    <svg viewBox="0 0 48 48" width={size} height={size} className={`shrink-0 rounded-md ${className}`} aria-hidden>
      <rect width="48" height="48" fill={shade(a.outfitColor, 0.86)} />
      <path d="M6 48c1-8 8-10.500 18-10.500S41 40 42 48z" fill={a.outfitColor} />
      <path d="M18.500 38l5.500 7 5.500-7z" fill="#f2f4f7" />
      <ThingHead head={a.head} color={a.outfitColor} />
      {corner(tool)}
    </svg>
  );
  return (
    <svg viewBox="0 0 48 48" width={size} height={size} className={`shrink-0 rounded-md ${className}`} aria-hidden>
      <rect width="48" height="48" fill={shade(a.outfitColor, 0.72)} />
      {long && <path d={a.hair === 'long' ? 'M11 20c0-9 6-13 13-13s13 4 13 13v19H11z' : 'M11.500 20c0-9 5.500-13 12.500-13s12.500 4 12.500 13v11h-25z'} fill={dark} />}
      {a.hair === 'ponytail' && <path d="M33 12c6 1 7 9 4 15-1-5-3-9-6-11z" fill={dark} />}
      {a.hair === 'bun' && <circle cx="24" cy="7" r="4.500" fill={dark} />}
      {a.hair === 'afro' && <circle cx="24" cy="18" r="14.500" fill={hair} />}
      <path d="M6 48c1-9 8-12 18-12s17 3 18 12z" fill={a.outfitColor} />
      {(a.outfit === 'suit' || a.outfit === 'blazer') && <path d="M18.500 36l5.500 8 5.500-8z" fill={a.outfit === 'suit' ? '#f2f4f7' : a.accentColor} />}
      {a.outfit === 'suit' && <path d="M23 37.500h2l1 6.500h-4z" fill={a.accentColor} />}
      {a.outfit === 'hoodie' && <path d="M15 37c3 4 15 4 18 0l1.500 2.500c-4 5-17 5-21 0z" fill={shade(a.outfitColor, -0.2)} />}
      {a.outfit === 'sweater' && <path d="M10 43h28" stroke={a.accentColor} strokeWidth="2.500" />}
      <path d="M20 30h8v6.500c0 2.500-8 2.500-8 0z" fill={low} />
      {a.hair !== 'hijab' && (
        <>
          <circle cx="14.800" cy="22" r="2.300" fill={low} />
          <circle cx="33.200" cy="22" r="2.300" fill={low} />
        </>
      )}
      <path d="M15 20c0-7 4-10.500 9-10.500S33 13 33 20c0 8-4.500 13-9 13s-9-5-9-13z" fill={skin} />
      {(a.facialHair === 'beard' || a.facialHair === 'stubble') && <path d="M15.200 22c.8 8.500 4.800 12 8.800 12s8-3.500 8.800-12c-1.500 4-3.500 4.500-5 4-2.300-.7-5.300-.7-7.600 0-1.500.5-3.500 0-5-4z" fill={hair} opacity={a.facialHair === 'beard' ? 1 : 0.35} />}
      {(a.facialHair === 'moustache' || a.facialHair === 'beard') && <path d="M20 26.700c1.500-1.200 6.500-1.200 8 0-1.500 1-6.500 1-8 0z" fill={dark} />}
      {a.hair === 'short' && <path d="M14.500 20c-1-9 4-12.500 9.500-12.500S35 10 33.500 20c-1-4.500-2.500-6-4.500-6.500-4 1-9 .5-11-.5-2 1-3 3.500-3.500 7z" fill={hair} />}
      {a.hair === 'side-part' && <path d="M14.500 20c-1.500-9 4-13 10-13 6.500 0 10.500 4 9 13-.8-4-2-6.500-4-7.500-3 1.800-8.500 1.800-11.500.5-1.700 1.500-3 4-3.500 7z" fill={hair} />}
      {a.hair === 'buzz' && <path d="M15 19c-.5-7 3.500-10.500 9-10.500S33.500 12 33 19c-1-4-3-6-9-6s-8 2-9 6z" fill={hair} opacity=".85" />}
      {a.hair === 'curly' && [[16, 15, 3.400], [18.500, 10.800, 3.700], [23.500, 9, 3.900], [28.600, 10.300, 3.700], [32, 14.500, 3.400], [21, 12.500, 3], [26.500, 12.500, 3]].map(([x, y, r], i) => <circle key={i} cx={x} cy={y} r={r} fill={i % 2 ? hair : dark} />)}
      {a.hair === 'afro' && <path d="M15.300 19c1-5 4-7 8.700-7s7.700 2 8.700 7c1-7-3-11-8.700-11s-9.700 4-8.700 11z" fill={hair} />}
      {(a.hair === 'bob' || a.hair === 'long') && <path d="M14 22c-1.500-10 4-14.500 10-14.500S35.500 12 34 22c-1-4-2.500-6.500-4.500-8-4 2-9 1.500-11.500 0-2 1.500-3 4-4 8z" fill={hair} />}
      {(a.hair === 'ponytail' || a.hair === 'bun') && <path d="M14.800 19c-.8-8 4-11.500 9.200-11.500s10 3.500 9.200 11.500c-1.200-4.500-4-7-9.200-7s-8 2.500-9.200 7z" fill={hair} />}
      {a.hair === 'hijab' && <path fillRule="evenodd" d="M11.500 21C11.500 11 17 6 24 6s12.500 5 12.500 15c0 6 1.500 11 3 15-6 6-25 6-31 0 1.500-4 3-9 3-15zm12.500-9.500c-5 0-7.800 3.500-7.800 9 0 6.500 3.800 11 7.800 11s7.800-4.500 7.800-11c0-5.500-2.800-9-7.800-9z" fill={hair} />}
      <g fill="#1b2030">
        <ellipse cx="20" cy="21.500" rx="1.350" ry="1.700" />
        <ellipse cx="28" cy="21.500" rx="1.350" ry="1.700" />
      </g>
      <path d="M17.800 18.200c1-.8 2.800-.9 4-.4M26.200 17.800c1.200-.5 3-.4 4 .4" stroke={a.hair === 'hijab' || a.hair === 'bald' ? '#3a2a20' : dark} strokeWidth="1.200" strokeLinecap="round" fill="none" />
      <path d="M21.300 28.300c1.500 1.300 3.900 1.300 5.400 0" stroke={shade(skin, -0.5)} strokeWidth="1.200" strokeLinecap="round" fill="none" />
      {a.glasses !== 'none' && (
        <g fill="none" stroke="#20242e" strokeWidth="1.100">
          {a.glasses === 'round' ? (
            <>
              <circle cx="20" cy="21.500" r="3.300" />
              <circle cx="28" cy="21.500" r="3.300" />
            </>
          ) : (
            <>
              <rect x="16.700" y="19" width="6.400" height="5" rx=".8" />
              <rect x="24.900" y="19" width="6.400" height="5" rx=".8" />
            </>
          )}
          <path d="M23.200 21h1.700" />
        </g>
      )}
      {a.headphones && (
        <g>
          <path d="M14 21C13 9 19 5.500 24 5.500S35 9 34 21" fill="none" stroke="#2a2f3b" strokeWidth="1.800" />
          <rect x="11.800" y="18.500" width="4" height="7" rx="1.800" fill="#2a2f3b" />
          <rect x="32.200" y="18.500" width="4" height="7" rx="1.800" fill="#2a2f3b" />
        </g>
      )}
      {corner(tool)}
    </svg>
  );
});
