import { z } from 'zod';

export const HAIR_STYLES = ['short', 'side-part', 'buzz', 'curly', 'afro', 'bob', 'long', 'ponytail', 'bun', 'hijab', 'bald'] as const;
export const OUTFITS = ['tee', 'shirt', 'hoodie', 'blazer', 'suit', 'sweater', 'dress'] as const;
export const GLASSES = ['none', 'round', 'square'] as const;
export const FACIAL_HAIR = ['none', 'stubble', 'moustache', 'beard'] as const;

export const SKIN_TONES = ['#f7d7c4', '#efc1a0', '#d9a077', '#b97a50', '#8a5636', '#5b3824'] as const;
export const HAIR_COLORS = ['#17130f', '#3b2417', '#6b4226', '#a8703a', '#d8ae63', '#b5482a', '#8d8f96', '#e6e4de', '#3d5a9e', '#8b4a8f'] as const;
export const CLOTH_COLORS = ['#2f5fc4', '#24324d', '#3f8f6b', '#c94f4a', '#e2a33b', '#7a5bb0', '#e9e6df', '#4a4f58', '#d77fa1', '#2f8f9d', '#8a6a4f', '#1e2026'] as const;

const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/);

export const appearanceSchema = z.object({
  skin: hex,
  hair: z.enum(HAIR_STYLES),
  hairColor: hex,
  outfit: z.enum(OUTFITS),
  outfitColor: hex,
  accentColor: hex,
  trousers: hex,
  glasses: z.enum(GLASSES),
  facialHair: z.enum(FACIAL_HAIR),
  headphones: z.boolean(),
  height: z.number().min(0.88).max(1.12),
  build: z.number().min(0.85).max(1.2),
});
export type Appearance = z.infer<typeof appearanceSchema>;

export const DEFAULT_APPEARANCE: Appearance = {
  skin: '#d9a077',
  hair: 'short',
  hairColor: '#3b2417',
  outfit: 'shirt',
  outfitColor: '#2f5fc4',
  accentColor: '#e9e6df',
  trousers: '#24324d',
  glasses: 'none',
  facialHair: 'none',
  headphones: false,
  height: 1,
  build: 1,
};

/** Small deterministic hash so the same name always gets the same look. */
export function hashString(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function randomAppearance(seed: string): Appearance {
  const r = seededRandom(hashString(seed));
  const pick = <T,>(a: readonly T[]): T => a[Math.floor(r() * a.length)] as T;
  const hair = pick(HAIR_STYLES.filter((h) => h !== 'bald' && h !== 'hijab'));
  return {
    skin: pick(SKIN_TONES),
    hair,
    hairColor: pick(HAIR_COLORS.slice(0, 7)),
    outfit: pick(OUTFITS.filter((o) => o !== 'suit' && o !== 'dress')),
    outfitColor: pick(CLOTH_COLORS),
    accentColor: pick(CLOTH_COLORS),
    trousers: pick(['#24324d', '#4a4f58', '#1e2026', '#8a6a4f', '#33507a']),
    glasses: r() < 0.3 ? pick(['round', 'square'] as const) : 'none',
    facialHair: ['short', 'side-part', 'buzz', 'curly', 'afro'].includes(hair) && r() < 0.35 ? pick(['stubble', 'moustache', 'beard'] as const) : 'none',
    headphones: r() < 0.25,
    height: 0.94 + r() * 0.12,
    build: 0.92 + r() * 0.18,
  };
}
