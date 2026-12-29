import { memo } from 'react';
import type { Appearance } from '@agentverse/shared';

const shade = (hex: string, k: number): string => {
  const n = parseInt(hex.slice(1), 16);
  const f = (c: number) => Math.round(k < 0 ? c * (1 + k) : c + (255 - c) * k);
  return `rgb(${f(n >> 16)} ${f((n >> 8) & 255)} ${f(n & 255)})`;
};

/** The same person as in the office, as a badge photo. */
export const Portrait = memo(function Portrait({ look: a, size = 40, className = '' }: { look: Appearance; size?: number; className?: string }) {
  const hair = a.hairColor, dark = shade(hair, -0.25), skin = a.skin, low = shade(skin, -0.13);
  const long = a.hair === 'long' || a.hair === 'bob';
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
    </svg>
  );
});
