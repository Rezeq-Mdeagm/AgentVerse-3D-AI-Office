import type { Employee } from '@agentverse/shared';
import { list, useOffice } from '../../state/office.ts';
import { usePrefs, type Prefs } from '../../state/prefs.ts';

/* The weather outside says how the work goes: sun when all is well, clouds when somebody waits for you,
 * rain when something went wrong, and a rainbow once that is mended. */

export type Sky = 'clear' | 'cloudy' | 'rain' | 'snow';

export function moodFor(p: Prefs['daylight']): 'day' | 'evening' | 'night' {
  if (p !== 'clock') return p;
  const h = new Date().getHours() + new Date().getMinutes() / 60;
  return h >= 7.5 && h < 17 ? 'day' : (h >= 6 && h < 7.5) || (h >= 17 && h < 19.5) ? 'evening' : 'night';
}

/** Trouble that nobody has touched for this long does not make it rain any more. */
const OLD = 90 * 60_000;
export function skyFor(people: Pick<Employee, 'status' | 'statusSince'>[], now = Date.now()): Sky {
  const fresh = people.filter((p) => now - Date.parse(p.statusSince) < OLD);
  if (fresh.some((p) => p.status === 'error' || p.status === 'blocked')) return 'rain';
  return fresh.some((p) => p.status === 'waiting_approval' || p.status === 'waiting_input') ? 'cloudy' : 'clear';
}

/** How much there is of each right now, 0..1. It changes slowly, as weather does. */
export const weather = { cloud: 0.12, rain: 0, snow: 0, bow: 0 };
let wanted: Sky | null = null, next = 0, bowUntil = 0;

export function updateWeather(dt: number, time: number): void {
  if (time >= next || time < next - 2) {
    next = time + 1;
    const pref = usePrefs.getState().weather, sky = pref === 'work' ? skyFor(list(useOffice.getState().employees)) : pref;
    if (pref !== 'work') bowUntil = 0;
    else if (wanted === 'rain' && sky === 'clear') bowUntil = time + 150;
    else if (sky === 'rain') bowUntil = 0;
    if (wanted === null) {
      // It was like this before you came.
      weather.cloud = CLOUD[sky];
      weather.rain = sky === 'rain' ? 1 : 0;
      weather.snow = sky === 'snow' ? 1 : 0;
    }
    wanted = sky;
  }
  const to = (v: number, goal: number, seconds: number) => v + (goal - v) * (1 - Math.exp(-dt / seconds)), sky = wanted ?? 'clear';
  weather.cloud = to(weather.cloud, CLOUD[sky], 3.5);
  // First the clouds, then the rain.
  weather.rain = to(weather.rain, sky === 'rain' && weather.cloud > 0.6 ? 1 : 0, 3);
  weather.snow = to(weather.snow, sky === 'snow' && weather.cloud > 0.5 ? 1 : 0, 3);
  weather.bow = to(weather.bow, time < bowUntil && weather.rain < 0.3 ? 1 : 0, 5);
}
const CLOUD: Record<Sky, number> = { clear: 0.12, cloudy: 0.72, rain: 1, snow: 0.85 };
