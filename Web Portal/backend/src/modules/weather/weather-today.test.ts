import { describe, it, expect } from 'vitest';
import { cityToday, servedForToday } from './weather-today';
import { createWeatherCache } from './weather-cache';
import type { Reading, WeatherDay } from './open-meteo';

// Weather week review (18 Dec 2026): a reading is served for the city's ACTUAL today. Just after midnight in the city a
// reading taken before it (up to 15 minutes fresh, or up to 3 hours when Open-Meteo is down and the last good one is
// served) would otherwise call yesterday "Today" and show yesterday's sunrise, sunset and UV. Days before the city's
// date are dropped; today's high / low, rain chance, UV, sunrise and sunset come from the city's today.

const day = (date: string, i: number): WeatherDay => ({ date, code: i, high: 30 + i, low: 20 + i, rainChance: 10 * i, uv: i, sunrise: `06:5${i}`, sunset: `17:2${i}` });
const DATES = ['2026-12-18', '2026-12-19', '2026-12-20', '2026-12-21', '2026-12-22', '2026-12-23', '2026-12-24'];
// Muscat: UTC+4. Taken at 23:55 city time on 18 Dec (19:55 UTC).
const reading = (over: Partial<Reading> = {}): Reading => ({
  temperature: 25,
  code: 0,
  isDay: false,
  high: 30,
  low: 20,
  feelsLike: 26,
  humidity: 50,
  wind: 10,
  rainChance: 0,
  uv: 0,
  sunrise: '06:50',
  sunset: '17:20',
  days: DATES.map(day),
  utcOffsetSeconds: 4 * 3600,
  ...over,
});

describe('the city’s today', () => {
  it('the city’s date from its offset (east and west of UTC)', () => {
    expect(cityToday(Date.parse('2026-12-18T19:55:00Z'), 4 * 3600)).toBe('2026-12-18');
    expect(cityToday(Date.parse('2026-12-18T20:05:00Z'), 4 * 3600)).toBe('2026-12-19');
    expect(cityToday(Date.parse('2026-12-19T03:00:00Z'), -5 * 3600)).toBe('2026-12-18');
  });

  it('taken 23:55 city time, served at 00:05: yesterday is gone, today’s details are the new day’s', () => {
    const r = servedForToday(reading(), Date.parse('2026-12-18T20:05:00Z'));
    expect(r.days.map((d) => d.date)).toEqual(DATES.slice(1));
    expect(r.high).toBe(31);
    expect(r.low).toBe(21);
    expect(r.rainChance).toBe(10);
    expect(r.uv).toBe(1);
    expect(r.sunrise).toBe('06:51');
    expect(r.sunset).toBe('17:21');
    // "Now" stays what it was when read.
    expect(r.temperature).toBe(25);
    expect(r.feelsLike).toBe(26);
  });

  it('still the same day in the city: unchanged', () => {
    const r = reading();
    expect(servedForToday(r, Date.parse('2026-12-18T19:58:00Z'))).toEqual(r);
  });

  it('a reading without the offset (kept from before): served as it was, never an error', () => {
    const r = reading({ utcOffsetSeconds: null });
    expect(servedForToday(r, Date.parse('2026-12-25T20:05:00Z'))).toEqual(r);
    const old = { temperature: 25, code: 0, isDay: true, high: 30, low: 20 } as unknown as Reading;
    expect(() => servedForToday(old, Date.now())).not.toThrow();
  });

  it('no day left for the city’s today: no list, no today’s details — quietly', () => {
    const r = servedForToday(reading(), Date.parse('2026-12-30T08:00:00Z'));
    expect(r.days).toEqual([]);
    expect([r.high, r.low, r.rainChance, r.uv, r.sunrise, r.sunset]).toEqual([null, null, null, null, null, null]);
    expect(r.temperature).toBe(25);
  });
});

describe('the cache serves for the city’s today', () => {
  it('a fresh reading (taken 23:55, asked again at 00:05 inside the 15 minutes)', async () => {
    let now = Date.parse('2026-12-18T19:55:00Z');
    let calls = 0;
    const cache = createWeatherCache({ source: { forecast: async () => (calls++, reading()) }, now: () => now });
    expect((await cache.get(23.58, 58.41))?.days[0]?.date).toBe('2026-12-18');
    now = Date.parse('2026-12-18T20:05:00Z');
    const r = await cache.get(23.58, 58.41);
    expect(calls).toBe(1);
    expect(r?.days[0]?.date).toBe('2026-12-19');
    expect(r?.sunrise).toBe('06:51');
  });

  it('a stale reading (3 hours old, Open-Meteo down) across the city’s midnight', async () => {
    let now = Date.parse('2026-12-18T18:30:00Z'); // 22:30 in the city
    let down = false;
    const cache = createWeatherCache({
      source: {
        forecast: async () => {
          if (down) throw new Error('down');
          return reading();
        },
      },
      now: () => now,
    });
    await cache.get(23.58, 58.41);
    down = true;
    now = Date.parse('2026-12-18T21:29:00Z'); // 01:29 the next day in the city
    const r = await cache.get(23.58, 58.41);
    expect(r?.stale).toBe(true);
    expect(r?.days[0]?.date).toBe('2026-12-19');
    expect(r?.high).toBe(31);
    expect(r?.uv).toBe(1);
  });
});
