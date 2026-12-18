import type { Reading } from './open-meteo';

/**
 * Weather week review (18 Dec 2026): a reading is served for the city's ACTUAL today. A reading taken before the
 * city's midnight (up to 15 minutes fresh in the cache, up to 3 hours when Open-Meteo is down) would otherwise call
 * yesterday "Today" and show yesterday's high / low, rain chance, UV, sunrise and sunset.
 *
 * The city's date comes from the offset Open-Meteo gave with the reading (utc_offset_seconds). Days before it are
 * dropped; today's details come from the city's today; no day for today → no days and no today's details (quietly).
 * "Now" (temperature, sky, feels like, humidity, wind) stays what it was when read. A reading without the offset (kept
 * from before) is served as it was. The website does the same when it draws (lib/weather-details.ts: door screens keep
 * their last reading).
 */
export function cityToday(nowMs: number, utcOffsetSeconds: number): string {
  return new Date(nowMs + utcOffsetSeconds * 1000).toISOString().slice(0, 10);
}

export function servedForToday(r: Reading, nowMs: number): Reading {
  if (typeof r.utcOffsetSeconds !== 'number' || !Array.isArray(r.days)) return r;
  const today = cityToday(nowMs, r.utcOffsetSeconds);
  const first = r.days[0];
  if (!first || first.date === today) return r;
  const days = r.days.filter((d) => d.date >= today);
  const t = days[0]?.date === today ? days[0] : null;
  return {
    ...r,
    days: t ? days : [],
    high: t?.high ?? null,
    low: t?.low ?? null,
    rainChance: t?.rainChance ?? null,
    uv: t?.uv ?? null,
    sunrise: t?.sunrise ?? null,
    sunset: t?.sunset ?? null,
  };
}
