/**
 * Weather (owner, 16 Dec 2026): Open-Meteo (open-meteo.com — free, no key), called by the server only, never the
 * browser. Two calls:
 * - the forecast for a place: its coordinates alone (rounded to 2 places, about 1 km) — no name, no person, no key;
 * - the city search an administrator types in (the geocoding API): only the typed text and the screen language.
 * Each has a short timeout; a failure throws (the cache decides what to show: weather-cache.ts).
 *
 * The addresses can be changed (WEATHER_FORECAST_URL / WEATHER_GEOCODING_URL) — the e2e test points both at a local
 * stub; unit tests pass a fake fetch.
 */
export const DEFAULT_FORECAST_URL = 'https://api.open-meteo.com';
export const DEFAULT_GEOCODING_URL = 'https://geocoding-api.open-meteo.com';
export const WEATHER_TIMEOUT_MS = 4000;

/** One reading: now and today's high and low, in °C (the clients convert for °F). code: the WMO weather code. */
export interface Reading {
  temperature: number;
  code: number;
  isDay: boolean;
  high: number | null;
  low: number | null;
}

/** A city the search found. region: the state or province (admin1), when it has one. */
export interface PlaceMatch {
  name: string;
  region: string | null;
  country: string | null;
  latitude: number;
  longitude: number;
}

export interface WeatherSource {
  forecast(latitude: number, longitude: number): Promise<Reading>;
}

export interface OpenMeteo extends WeatherSource {
  search(name: string, language: string): Promise<PlaceMatch[]>;
}

/** 2 decimal places (about 1 km): what is sent, and the cache's key (rounded away from zero at .5). */
export const roundCoord = (v: number): number => (Math.sign(v) * Math.round(Math.abs(v) * 100)) / 100;

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const text = (v: unknown, max = 80): string | null => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);

export function createOpenMeteo(opts: { fetchFn?: typeof fetch; forecastUrl?: string; geocodingUrl?: string; timeoutMs?: number } = {}): OpenMeteo {
  const fetchFn = opts.fetchFn ?? fetch;
  const forecastBase = (opts.forecastUrl || DEFAULT_FORECAST_URL).replace(/\/+$/, '');
  const geocodingBase = (opts.geocodingUrl || DEFAULT_GEOCODING_URL).replace(/\/+$/, '');
  const timeoutMs = opts.timeoutMs ?? WEATHER_TIMEOUT_MS;

  async function getJson(url: URL): Promise<unknown> {
    const res = await fetchFn(url, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) throw new Error(`Open-Meteo answered ${res.status}`);
    return res.json();
  }

  return {
    async forecast(latitude, longitude) {
      const url = new URL(`${forecastBase}/v1/forecast`);
      url.searchParams.set('latitude', String(roundCoord(latitude)));
      url.searchParams.set('longitude', String(roundCoord(longitude)));
      url.searchParams.set('current', 'temperature_2m,weather_code,is_day');
      url.searchParams.set('daily', 'temperature_2m_max,temperature_2m_min');
      // Today is the place's own day.
      url.searchParams.set('timezone', 'auto');
      url.searchParams.set('forecast_days', '1');
      const body = (await getJson(url)) as { current?: Record<string, unknown>; daily?: Record<string, unknown> } | null;
      const cur = body?.current ?? {};
      const temperature = num(cur.temperature_2m);
      const code = num(cur.weather_code);
      if (temperature === null || code === null) throw new Error('Open-Meteo sent no current weather');
      const first = (k: string) => (Array.isArray(body?.daily?.[k]) ? num((body!.daily![k] as unknown[])[0]) : null);
      return { temperature, code: Math.round(code), isDay: cur.is_day !== 0, high: first('temperature_2m_max'), low: first('temperature_2m_min') };
    },

    async search(name, language) {
      const q = name.trim().slice(0, 80);
      if (q.length < 2) return [];
      const url = new URL(`${geocodingBase}/v1/search`);
      url.searchParams.set('name', q);
      url.searchParams.set('count', '8');
      url.searchParams.set('language', language === 'ar' ? 'ar' : 'en');
      url.searchParams.set('format', 'json');
      const body = (await getJson(url)) as { results?: unknown } | null;
      const rows = Array.isArray(body?.results) ? (body!.results as Array<Record<string, unknown>>) : [];
      const out: PlaceMatch[] = [];
      for (const r of rows) {
        const lat = num(r.latitude);
        const lon = num(r.longitude);
        const n = text(r.name);
        if (lat === null || lon === null || !n || Math.abs(lat) > 90 || Math.abs(lon) > 180) continue;
        out.push({ name: n, region: text(r.admin1), country: text(r.country), latitude: lat, longitude: lon });
      }
      return out.slice(0, 8);
    },
  };
}
