import { describe, expect, it } from 'vitest';
import { moodFor, skyFor } from '../src/game/engine/weather.ts';
import { drawnQuality, worthATry } from '../src/game/scene/quality.ts';

const now = Date.parse('2026-06-01T12:00:00Z'), ago = (minutes: number): string => new Date(now - minutes * 60_000).toISOString();

describe('the weather outside', () => {
  it('shows how the work goes', () => {
    const calm = [{ status: 'idle' as const, statusSince: ago(3) }, { status: 'working' as const, statusSince: ago(200) }];
    expect(skyFor([], now)).toBe('clear');
    expect(skyFor(calm, now)).toBe('clear');
    expect(skyFor([...calm, { status: 'waiting_approval', statusSince: ago(5) }], now)).toBe('cloudy');
    expect(skyFor([...calm, { status: 'waiting_input', statusSince: ago(1) }, { status: 'error', statusSince: ago(1) }], now)).toBe('rain');
  });
  it('does not rain for days because of something old', () => {
    expect(skyFor([{ status: 'blocked', statusSince: ago(89) }], now)).toBe('rain');
    expect(skyFor([{ status: 'blocked', statusSince: ago(91) }], now)).toBe('clear');
  });
  it('has the light of the clock only when you want that', () => {
    expect(moodFor('night')).toBe('night');
    expect(['day', 'evening', 'night']).toContain(moodFor('clock'));
  });
});

describe('the quality of the picture', () => {
  it('goes down for a slow computer, but never above what you chose', () => {
    expect(drawnQuality({ quality: 'high', adaptive: true, eased: 'low' })).toBe('low');
    expect(drawnQuality({ quality: 'low', adaptive: true, eased: 'medium' })).toBe('low');
    expect(drawnQuality({ quality: 'high', adaptive: false, eased: 'low' })).toBe('high');
    expect(drawnQuality({ quality: 'ultra', adaptive: true, eased: null })).toBe('ultra');
  });
  it('tries a level again after ten minutes, and after a second failure only days later', () => {
    const min = 60_000;
    expect(worthATry('high', { heavy: {} }, now)).toBe(true);
    expect(worthATry('high', { heavy: { high: { times: 1, at: now - 5 * min } } }, now)).toBe(false);
    expect(worthATry('high', { heavy: { high: { times: 1, at: now - 11 * min } } }, now)).toBe(true);
    expect(worthATry('high', { heavy: { high: { times: 2, at: now - 11 * min } } }, now)).toBe(false);
    expect(worthATry('high', { heavy: { high: { times: 2, at: now - 4 * 24 * 60 * min } } }, now)).toBe(true);
  });
});
