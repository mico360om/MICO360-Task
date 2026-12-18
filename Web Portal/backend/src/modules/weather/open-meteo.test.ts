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
  utc_offset_seconds: 14400,
  current: { time: '2026-12-16T14:00', temperature_2m: 31.4, weather_code: 1, is_day: 1, apparent_temperature: 34.2, relative_humidity_2m: 58, wind_speed_10m: 12.4 },
  daily: {
    time: ['2026-12-16', '2026-12-17', '2026-12-18', '2026-12-19', '2026-12-20', '2026-12-21', '2026-12-22'],
    weather_code: [1, 2, 3, 61, 80, 0, 95],
    temperature_2m_max: [33.2, 32, 30.5, 27.1, 28, 31, 29.4],
    temperature_2m_min: [24.6, 24, 23.5, 21, 22.2, 23, 22],
    precipitation_probability_max: [10, 0, 20, 80, 65, 5, 90],
    uv_index_max: [8.35, 8, 7, 3, 4, 9, 5],
    sunrise: ['2026-12-16T06:50', '2026-12-17T06:51', '2026-12-18T06:51', '2026-12-19T06:52', '2026-12-20T06:52', '2026-12-21T06:53', '2026-12-22T06:53'],
    sunset: ['2026-12-16T17:21', '2026-12-17T17:22', '2026-12-18T17:22', '2026-12-19T17:23', '2026-12-20T17:23', '2026-12-21T17:24', '2026-12-22T17:24'],
  },
};
const NO_EXTRAS = { feelsLike: null, humidity: null, wind: null, rainChance: null, uv: null, sunrise: null, sunset: null, days: [], utcOffsetSeconds: null };
const NO_DAY_EXTRAS = { uv: null, sunrise: null, sunset: null };

describe('Open-Meteo client', () => {
  it('asks the forecast with rounded coordinates only and reads now, the code and today’s high and low', async () => {
    const f = fakeFetch(() => ({ body: FORECAST }));
    const om = createOpenMeteo({ fetchFn: f.fetchFn, forecastUrl: 'http://stub.test', geocodingUrl: 'http://geo.test' });
    expect(await om.forecast(23.58891, 58.38291)).toEqual({
      temperature: 31.4,
      code: 1,
      isDay: true,
      high: 33.2,
      low: 24.6,
      feelsLike: 34.2,
      humidity: 58,
      wind: 12.4,
      rainChance: 10,
      uv: 8.35,
      sunrise: '06:50',
      sunset: '17:21',
      utcOffsetSeconds: 14400,
      days: [
        { date: '2026-12-16', code: 1, high: 33.2, low: 24.6, rainChance: 10, uv: 8.35, sunrise: '06:50', sunset: '17:21' },
        { date: '2026-12-17', code: 2, high: 32, low: 24, rainChance: 0, uv: 8, sunrise: '06:51', sunset: '17:22' },
        { date: '2026-12-18', code: 3, high: 30.5, low: 23.5, rainChance: 20, uv: 7, sunrise: '06:51', sunset: '17:22' },
        { date: '2026-12-19', code: 61, high: 27.1, low: 21, rainChance: 80, uv: 3, sunrise: '06:52', sunset: '17:23' },
        { date: '2026-12-20', code: 80, high: 28, low: 22.2, rainChance: 65, uv: 4, sunrise: '06:52', sunset: '17:23' },
        { date: '2026-12-21', code: 0, high: 31, low: 23, rainChance: 5, uv: 9, sunrise: '06:53', sunset: '17:24' },
        { date: '2026-12-22', code: 95, high: 29.4, low: 22, rainChance: 90, uv: 5, sunrise: '06:53', sunset: '17:24' },
      ],
    });
    expect(f.calls).toHaveLength(1);
    const u = f.calls[0]!.url;
    expect(u.origin + u.pathname).toBe('http://stub.test/v1/forecast');
    expect(u.searchParams.get('latitude')).toBe('23.59');
    expect(u.searchParams.get('longitude')).toBe('58.38');
    expect(u.searchParams.get('current')).toBe('temperature_2m,weather_code,is_day,apparent_temperature,relative_humidity_2m,wind_speed_10m');
    expect(u.searchParams.get('daily')).toBe('weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,uv_index_max,sunrise,sunset');
    expect(u.searchParams.get('forecast_days')).toBe('7');
    // Nothing else: no names, no user, no key.
    expect([...u.searchParams.keys()].sort()).toEqual(['current', 'daily', 'forecast_days', 'latitude', 'longitude', 'timezone']);
    expect(f.calls[0]!.init?.signal).toBeDefined();
  });

  it('a night reading, and a day without highs and lows', async () => {
    const f = fakeFetch(() => ({ body: { current: { temperature_2m: -2, weather_code: 71, is_day: 0 }, daily: {} } }));
    const om = createOpenMeteo({ fetchFn: f.fetchFn });
    expect(await om.forecast(51.5, -0.12)).toEqual({ temperature: -2, code: 71, isDay: false, high: null, low: null, ...NO_EXTRAS });
  });

  it('the old answer (no extras, one day): the extras are null, never an error', async () => {
    const f = fakeFetch(() => ({ body: { current: { temperature_2m: 20, weather_code: 0, is_day: 1 }, daily: { time: ['2026-12-16'], temperature_2m_max: [24], temperature_2m_min: [15] } } }));
    const r = await createOpenMeteo({ fetchFn: f.fetchFn }).forecast(1, 1);
    expect(r).toEqual({ temperature: 20, code: 0, isDay: true, high: 24, low: 15, ...NO_EXTRAS, days: [{ date: '2026-12-16', code: null, high: 24, low: 15, rainChance: null, ...NO_DAY_EXTRAS }] });
  });

  it('short and holey arrays: bad dates dropped, nulls kept, at most 7 days; odd values made sane', async () => {
    const f = fakeFetch(() => ({
      body: {
        current: { temperature_2m: 20, weather_code: 0, is_day: 1, apparent_temperature: 'warm', relative_humidity_2m: 104.6, wind_speed_10m: -3 },
        daily: {
          time: ['2026-12-16', 'tomorrow', '2026-12-18', null, '2026-12-20', '2026-12-21', '2026-12-22', '2026-12-23', '2026-12-24'],
          weather_code: [2.4, 3],
          temperature_2m_max: [24, 25, null],
          temperature_2m_min: [15],
          precipitation_probability_max: [-5, 50, 33.6],
          uv_index_max: [-1],
          sunrise: ['nonsense'],
          sunset: ['2026-12-16T25:99'],
        },
      },
    }));
    const r = await createOpenMeteo({ fetchFn: f.fetchFn }).forecast(1, 1);
    expect(r.feelsLike).toBeNull();
    expect(r.humidity).toBe(100);
    expect(r.wind).toBe(0);
    expect(r.rainChance).toBe(0);
    expect(r.uv).toBe(0);
    expect(r.sunrise).toBeNull();
    expect(r.sunset).toBeNull();
    expect(r.utcOffsetSeconds).toBeNull();
    expect(r.days).toEqual([
      { date: '2026-12-16', code: 2, high: 24, low: 15, rainChance: 0, uv: 0, sunrise: null, sunset: null },
      { date: '2026-12-18', code: null, high: null, low: null, rainChance: 34, ...NO_DAY_EXTRAS },
      { date: '2026-12-20', code: null, high: null, low: null, rainChance: null, ...NO_DAY_EXTRAS },
      { date: '2026-12-21', code: null, high: null, low: null, rainChance: null, ...NO_DAY_EXTRAS },
      { date: '2026-12-22', code: null, high: null, low: null, rainChance: null, ...NO_DAY_EXTRAS },
      { date: '2026-12-23', code: null, high: null, low: null, rainChance: null, ...NO_DAY_EXTRAS },
      { date: '2026-12-24', code: null, high: null, low: null, rainChance: null, ...NO_DAY_EXTRAS },
    ]);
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
