import type { Quality } from '../../state/prefs.ts';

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

// Temporary, on the recording branch only: a lighter picture for machines without a graphics card.
if ((globalThis as { avFast?: boolean }).avFast) QUALITY.high = { ...QUALITY.high, ao: false, bloom: false };
