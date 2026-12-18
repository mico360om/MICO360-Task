import { describe, it, expect } from 'vitest';
import { createWeatherCache, type Reading } from './weather-cache';

// Weather (owner, 16 Dec 2026): one cache for everyone — people and door screens — per place (rounded coordinates),
// about 15 minutes. When Open-Meteo fails: the last good reading marked stale (for a while), else nothing; never an
// error. A failure is not asked again at once (a minute's pause), and calls for the same place at the same moment
// share one request.

const NO_EXTRAS = { feelsLike: null, humidity: null, wind: null, rainChance: null, uv: null, sunrise: null, sunset: null, days: [], utcOffsetSeconds: null };
const reading = (temperature: number): Reading => ({ temperature, code: 0, isDay: true, high: temperature + 2, low: temperature - 5, ...NO_EXTRAS });

function world() {
  let now = Date.parse('2026-12-16T10:00:00Z');
  const calls: Array<[number, number]> = [];
  let next: () => Promise<Reading> = async () => reading(30);
  const cache = createWeatherCache({
    source: { forecast: (lat, lon) => (calls.push([lat, lon]), next()) },
    now: () => now,
  });
  return {
    cache,
    calls,
    tick: (ms: number) => (now += ms),
    answer: (f: () => Promise<Reading>) => (next = f),
  };
}

describe('weather cache', () => {
  it('weather week (18 Dec 2026): a reading without the new fields (an older source) gets them as null — never an error', async () => {
    const w = world();
    w.answer(async () => ({ temperature: 30, code: 0, isDay: true, high: 32, low: 25 }) as unknown as Reading);
    expect(await w.cache.get(23.58, 58.41)).toEqual({ temperature: 30, code: 0, isDay: true, high: 32, low: 25, ...NO_EXTRAS, observedAt: '2026-12-16T10:00:00.000Z', stale: false });
  });

  it('weather week: the new fields and the days pass through', async () => {
    const w = world();
    const full: Reading = { ...reading(30), feelsLike: 33, humidity: 60, wind: 14, rainChance: 20, uv: 9, sunrise: '06:50', sunset: '17:21', days: [{ date: '2026-12-16', code: 1, high: 32, low: 25, rainChance: 20, uv: 9, sunrise: '06:50', sunset: '17:21' }], utcOffsetSeconds: 14400 };
    w.answer(async () => full);
    expect(await w.cache.get(23.58, 58.41)).toEqual({ ...full, observedAt: '2026-12-16T10:00:00.000Z', stale: false });
  });

  it('one request per place for 15 minutes, shared by everyone (nearby coordinates are the same place)', async () => {
    const w = world();
    const a = await w.cache.get(23.5841, 58.4078);
    expect(a).toEqual({ ...reading(30), observedAt: '2026-12-16T10:00:00.000Z', stale: false });
    expect(await w.cache.get(23.5849, 58.4052)).toEqual(a);
    w.tick(14 * 60_000);
    await w.cache.get(23.58, 58.41);
    expect(w.calls).toEqual([[23.58, 58.41]]);
    w.answer(async () => reading(29));
    w.tick(2 * 60_000);
    expect((await w.cache.get(23.58, 58.41))?.temperature).toBe(29);
    expect(w.calls).toHaveLength(2);
    // Another place: its own request.
    await w.cache.get(51.5, -0.12);
    expect(w.calls).toHaveLength(3);
  });

  it('calls at the same moment share one request', async () => {
    const w = world();
    let release!: (r: Reading) => void;
    w.answer(() => new Promise((r) => (release = r)));
    const both = Promise.all([w.cache.get(1, 1), w.cache.get(1, 1)]);
    release(reading(20));
    expect((await both).map((r) => r?.temperature)).toEqual([20, 20]);
    expect(w.calls).toHaveLength(1);
  });

  it('a failure serves the last good reading marked stale, and waits a minute before asking again', async () => {
    const w = world();
    await w.cache.get(1, 1);
    w.tick(16 * 60_000);
    w.answer(async () => {
      throw new Error('timeout');
    });
    expect(await w.cache.get(1, 1)).toEqual({ ...reading(30), observedAt: '2026-12-16T10:00:00.000Z', stale: true });
    w.tick(30_000);
    expect((await w.cache.get(1, 1))?.stale).toBe(true);
    expect(w.calls).toHaveLength(2); // not asked again within the minute
    w.tick(31_000);
    w.answer(async () => reading(25));
    expect(await w.cache.get(1, 1)).toMatchObject({ temperature: 25, stale: false });
  });

  it('a failure with nothing good (or nothing recent) is no weather at all — never an error', async () => {
    const w = world();
    w.answer(async () => {
      throw new Error('down');
    });
    expect(await w.cache.get(1, 1)).toBeNull();
    // A good reading older than 3 hours is not shown when the service fails.
    w.tick(61_000);
    w.answer(async () => reading(10));
    await w.cache.get(1, 1);
    w.tick(3 * 3600_000 + 1);
    w.answer(async () => {
      throw new Error('down');
    });
    expect(await w.cache.get(1, 1)).toBeNull();
  });

  it('keeps at most 500 places (the oldest go first)', async () => {
    const w = world();
    for (let i = 0; i < 501; i++) await w.cache.get(i / 10, 0);
    expect(w.cache.size()).toBe(500);
  });
});
