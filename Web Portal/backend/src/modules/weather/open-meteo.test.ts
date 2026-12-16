import { describe, it, expect } from 'vitest';
import { createOpenMeteo, roundCoord } from './open-meteo';

// Weather (owner, 16 Dec 2026): Open-Meteo, called by the server only. The forecast is asked with the place's
// coordinates alone (rounded to 2 places, ~1 km); the city search sends only what the administrator typed. Never the
// real service in tests: a fake fetch answers.

type Call = { url: URL; init?: RequestInit };
function fakeFetch(answer: (url: URL) => { status?: number; body?: unknown } | Promise<never>) {
  const calls: Call[] = [];
  const fetchFn = (async (input: string | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    calls.push({ url, init });
    const a = await answer(url);
    return new Response(JSON.stringify(a.body ?? {}), { status: a.status ?? 200, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
  return { fetchFn, calls };
}

const FORECAST = {
  current: { time: '2026-12-16T14:00', temperature_2m: 31.4, weather_code: 1, is_day: 1 },
  daily: { time: ['2026-12-16'], temperature_2m_max: [33.2], temperature_2m_min: [24.6] },
};

describe('Open-Meteo client', () => {
  it('asks the forecast with rounded coordinates only and reads now, the code and today’s high and low', async () => {
    const f = fakeFetch(() => ({ body: FORECAST }));
    const om = createOpenMeteo({ fetchFn: f.fetchFn, forecastUrl: 'http://stub.test', geocodingUrl: 'http://geo.test' });
    expect(await om.forecast(23.58891, 58.38291)).toEqual({ temperature: 31.4, code: 1, isDay: true, high: 33.2, low: 24.6 });
    expect(f.calls).toHaveLength(1);
    const u = f.calls[0]!.url;
    expect(u.origin + u.pathname).toBe('http://stub.test/v1/forecast');
    expect(u.searchParams.get('latitude')).toBe('23.59');
    expect(u.searchParams.get('longitude')).toBe('58.38');
    expect(u.searchParams.get('current')).toBe('temperature_2m,weather_code,is_day');
    expect(u.searchParams.get('daily')).toBe('temperature_2m_max,temperature_2m_min');
    expect(u.searchParams.get('forecast_days')).toBe('1');
    // Nothing else: no names, no user, no key.
    expect([...u.searchParams.keys()].sort()).toEqual(['current', 'daily', 'forecast_days', 'latitude', 'longitude', 'timezone']);
    expect(f.calls[0]!.init?.signal).toBeDefined();
  });

  it('a night reading, and a day without highs and lows', async () => {
    const f = fakeFetch(() => ({ body: { current: { temperature_2m: -2, weather_code: 71, is_day: 0 }, daily: {} } }));
    const om = createOpenMeteo({ fetchFn: f.fetchFn });
    expect(await om.forecast(51.5, -0.12)).toEqual({ temperature: -2, code: 71, isDay: false, high: null, low: null });
  });

  it('throws on an error status, a broken answer or a timeout', async () => {
    await expect(createOpenMeteo({ fetchFn: fakeFetch(() => ({ status: 500 })).fetchFn }).forecast(1, 1)).rejects.toThrow();
    await expect(createOpenMeteo({ fetchFn: fakeFetch(() => ({ body: { current: { temperature_2m: 'hot' } } })).fetchFn }).forecast(1, 1)).rejects.toThrow();
    const slow = (async (_: string | URL, init?: RequestInit) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
      })) as typeof fetch;
    await expect(createOpenMeteo({ fetchFn: slow, timeoutMs: 20 }).forecast(1, 1)).rejects.toThrow();
  });

  it('searches places by the typed name (the screen language), at most 8, with their coordinates', async () => {
    const f = fakeFetch(() => ({
      body: {
        results: [
          { id: 287286, name: 'Muscat', latitude: 23.58413, longitude: 58.40778, country: 'Oman', admin1: 'Muscat', country_code: 'OM' },
          { id: 2, name: 'Muscatine', latitude: 41.42447, longitude: -91.04321, country: 'United States', admin1: 'Iowa' },
          { id: 3, name: 'Broken', latitude: 'x' },
        ],
      },
    }));
    const om = createOpenMeteo({ fetchFn: f.fetchFn, geocodingUrl: 'http://geo.test/' });
    expect(await om.search('  Muscat ', 'ar')).toEqual([
      { name: 'Muscat', region: 'Muscat', country: 'Oman', latitude: 23.58413, longitude: 58.40778 },
      { name: 'Muscatine', region: 'Iowa', country: 'United States', latitude: 41.42447, longitude: -91.04321 },
    ]);
    const u = f.calls[0]!.url;
    expect(u.origin + u.pathname).toBe('http://geo.test/v1/search');
    expect(u.searchParams.get('name')).toBe('Muscat');
    expect(u.searchParams.get('language')).toBe('ar');
    expect(u.searchParams.get('count')).toBe('8');
  });

  it('no results is an empty list; too short a name is not sent', async () => {
    const f = fakeFetch(() => ({ body: {} }));
    const om = createOpenMeteo({ fetchFn: f.fetchFn });
    expect(await om.search('Atlantis', 'en')).toEqual([]);
    expect(await om.search(' a ', 'en')).toEqual([]);
    expect(f.calls).toHaveLength(1);
  });

  it('rounds coordinates to 2 places', () => {
    expect(roundCoord(23.58891)).toBe(23.59);
    expect(roundCoord(-0.125)).toBe(-0.13);
    expect(roundCoord(58.3)).toBe(58.3);
  });
});
