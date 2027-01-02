import type { Prefs, Quality } from '../../state/prefs.ts';

export interface QualitySettings {
  dpr: number;
  shadow: 0 | 1024 | 2048 | 4096;
  ao: boolean;
  bloom: boolean;
  /** How many desks may show live screens at the same time. */
  screens: number;
  /** Sharpness of those screens. */
  screenScale: number;
  /** Multiplies the distances at which detail is reduced. */
  detail: number;
  outside: number;
  antialias: boolean;
}

export const QUALITY: Record<Quality, QualitySettings> = {
  low: { dpr: 0.8, shadow: 0, ao: false, bloom: false, screens: 4, screenScale: 0.75, detail: 0.55, outside: 0.3, antialias: false },
  medium: { dpr: 1, shadow: 1024, ao: false, bloom: false, screens: 8, screenScale: 1, detail: 0.8, outside: 0.6, antialias: true },
  high: { dpr: 1.5, shadow: 2048, ao: true, bloom: true, screens: 12, screenScale: 1, detail: 1, outside: 1, antialias: true },
  ultra: { dpr: 2, shadow: 4096, ao: true, bloom: true, screens: 24, screenScale: 1.5, detail: 1.5, outside: 1, antialias: true },
};

export const LEVELS: Quality[] = ['low', 'medium', 'high', 'ultra'];
/** What is drawn: your choice, or less while this computer cannot keep up with it. */
export const drawnQuality = (p: Pick<Prefs, 'quality' | 'adaptive' | 'eased'>): Quality => (p.adaptive && p.eased && LEVELS.indexOf(p.eased) < LEVELS.indexOf(p.quality) ? p.eased : p.quality);
/** Whether a level that was too much before deserves another try: soon after the first time, as something else may have kept the computer busy. */
export function worthATry(q: Quality, p: Pick<Prefs, 'heavy'>, now = Date.now()): boolean {
  const h = p.heavy[q];
  return !h || now - h.at > (h.times > 1 ? 3 * 86_400_000 : 10 * 60_000);
}
