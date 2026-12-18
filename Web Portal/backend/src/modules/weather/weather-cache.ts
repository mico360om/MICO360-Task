import { roundCoord, type Reading, type WeatherDay, type WeatherSource } from './open-meteo';
import { servedForToday } from './weather-today';

export type { Reading } from './open-meteo';

/**
 * Weather (owner, 16 Dec 2026): one cache for the whole server — everyone's top bar and every door screen share it —
 * per place (coordinates rounded to 2 places). A reading is kept 15 minutes; requests for the same place at the same
 * moment share one call. When Open-Meteo fails the last good reading is served marked stale (up to 3 hours old), else
 * nothing (null) — never an error; a failed place isn't asked again for a minute (a slow or down service doesn't hold
 * every page). At most 500 places are kept (the oldest go first).
 */
export interface CachedReading extends Reading {
  /** When the reading was taken from Open-Meteo (ISO). */
  observedAt: string;
  /** Open-Meteo failed just now: this is the last good reading. */
  stale: boolean;
}

export const WEATHER_TTL_MS = 15 * 60_000;
export const WEATHER_RETRY_MS = 60_000;
export const WEATHER_STALE_MAX_MS = 3 * 3600_000;
const MAX_PLACES = 500;

/**
 * Weather week (18 Dec 2026): every field of a reading, the newer ones null (and no days) when the source didn't have
 * them — an older reading, kept from before, still answers in the same shape.
 */
export function completeReading(r: Reading): Reading {
  const v = r as Partial<Reading>;
  return {
    ...r,
    feelsLike: v.feelsLike ?? null,
    humidity: v.humidity ?? null,
    wind: v.wind ?? null,
    rainChance: v.rainChance ?? null,
    uv: v.uv ?? null,
    sunrise: v.sunrise ?? null,
    sunset: v.sunset ?? null,
    days: Array.isArray(v.days) ? v.days.map((d: Partial<WeatherDay>) => ({ ...d, uv: d.uv ?? null, sunrise: d.sunrise ?? null, sunset: d.sunset ?? null }) as WeatherDay) : [],
    utcOffsetSeconds: typeof v.utcOffsetSeconds === 'number' ? v.utcOffsetSeconds : null,
  };
}

interface Entry {
  good: { reading: Reading; at: number } | null;
  failedAt: number | null;
  pending: Promise<CachedReading | null> | null;
}

export function createWeatherCache(deps: { source: WeatherSource; now?: () => number; ttlMs?: number }) {
  const now = deps.now ?? Date.now;
  const ttl = deps.ttlMs ?? WEATHER_TTL_MS;
  const entries = new Map<string, Entry>();

  // Served for the city's actual today (a reading taken before its midnight drops yesterday): weather-today.ts.
  const served = (r: Reading) => servedForToday(completeReading(r), now());
  const fresh = (e: Entry) => (e.good ? { ...served(e.good.reading), observedAt: new Date(e.good.at).toISOString(), stale: false } : null);
  const fallback = (e: Entry): CachedReading | null => (e.good && now() - e.good.at <= WEATHER_STALE_MAX_MS ? { ...served(e.good.reading), observedAt: new Date(e.good.at).toISOString(), stale: true } : null);

  function entryFor(key: string): Entry {
    let e = entries.get(key);
    if (e) {
      // Most recently used last (the oldest are dropped first).
      entries.delete(key);
      entries.set(key, e);
      return e;
    }
    e = { good: null, failedAt: null, pending: null };
    entries.set(key, e);
    while (entries.size > MAX_PLACES) entries.delete(entries.keys().next().value!);
    return e;
  }

  async function get(latitude: number, longitude: number): Promise<CachedReading | null> {
    const lat = roundCoord(latitude);
    const lon = roundCoord(longitude);
    const e = entryFor(`${lat},${lon}`);
    if (e.good && now() - e.good.at < ttl) return fresh(e);
    if (e.pending) return e.pending;
    if (e.failedAt !== null && now() - e.failedAt < WEATHER_RETRY_MS) return fallback(e);
    e.pending = (async () => {
      try {
        const reading = await deps.source.forecast(lat, lon);
        e.good = { reading, at: now() };
        e.failedAt = null;
        return fresh(e);
      } catch {
        e.failedAt = now();
        return fallback(e);
      } finally {
        e.pending = null;
      }
    })();
    return e.pending;
  }

  return { get, size: () => entries.size };
}

export type WeatherCache = ReturnType<typeof createWeatherCache>;
