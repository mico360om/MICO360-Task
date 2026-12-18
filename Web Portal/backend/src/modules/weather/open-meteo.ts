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

/** Weather week (owner, 18 Dec 2026): one day of the 7-day forecast (the place's own day). */
export interface WeatherDay {
  /** YYYY-MM-DD, the place's calendar day (the first is the place's today). */
  date: string;
  code: number | null;
  high: number | null;
  low: number | null;
  /** The day's highest chance of rain, 0–100 %. */
  rainChance: number | null;
  /**
   * Review fix (18 Dec 2026): the day's UV, sunrise and sunset too, so a reading served after the city's midnight takes
   * today's from the right day (weather-today.ts).
   */
  uv: number | null;
  sunrise: string | null;
  sunset: string | null;
}

/**
 * One reading: now and today's high and low, in °C (the clients convert for °F). code: the WMO weather code.
 * Weather week (18 Dec 2026): also today's details and the 7 days. Each is null when Open-Meteo didn't send it (or sent
 * nonsense) — the clients then just don't show it, never an error.
 */
export interface Reading {
  temperature: number;
  code: number;
  isDay: boolean;
  high: number | null;
  low: number | null;
  /** "Feels like", °C. */
  feelsLike: number | null;
  /** Relative humidity, 0–100 %. */
  humidity: number | null;
  /** Wind speed at 10 m, km/h. */
  wind: number | null;
  /** Today's highest chance of rain, 0–100 %. */
  rainChance: number | null;
  /** Today's highest UV index. */
  uv: number | null;
  /** Today's sunrise and sunset, the city's own clock ("06:50"), not converted to any other time zone. */
  sunrise: string | null;
  sunset: string | null;
  /** Today and the next 6 days (fewer when Open-Meteo sends fewer). */
  days: WeatherDay[];
  /** The city's offset from UTC when read (Open-Meteo's utc_offset_seconds): which date is the city's today. */
  utcOffsetSeconds: number | null;
}

export const FORECAST_DAYS = 7;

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
const clamp = (v: number | null, lo: number, hi: number): number | null => (v === null ? null : Math.min(hi, Math.max(lo, v)));
const percent = (v: unknown): number | null => {
  const n = clamp(num(v), 0, 100);
  return n === null ? null : Math.round(n);
};
/** "2026-12-16T06:50" (Open-Meteo, the place's own time) → "06:50"; anything else → null. */
const clockOf = (v: unknown): string | null => {
  const m = typeof v === 'string' ? /T([01]\d|2[0-3]):([0-5]\d)/.exec(v) : null;
  return m ? `${m[1]}:${m[2]}` : null;
};
/** A sane UTC offset in whole seconds (−14 h … +14 h), else null. */
const offsetOf = (v: unknown): number | null => {
  const n = num(v);
  return n !== null && Math.abs(n) <= 14 * 3600 ? Math.round(n) : null;
};
const DATE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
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
      url.searchParams.set('current', 'temperature_2m,weather_code,is_day,apparent_temperature,relative_humidity_2m,wind_speed_10m');
      url.searchParams.set('daily', 'weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,uv_index_max,sunrise,sunset');
      // Today, the days and sunrise / sunset are the place's own (its time zone).
      url.searchParams.set('timezone', 'auto');
      url.searchParams.set('forecast_days', String(FORECAST_DAYS));
      const body = (await getJson(url)) as { current?: Record<string, unknown>; daily?: Record<string, unknown> } | null;
      const cur = body?.current ?? {};
      const temperature = num(cur.temperature_2m);
      const code = num(cur.weather_code);
      if (temperature === null || code === null) throw new Error('Open-Meteo sent no current weather');
      const col = (k: string): unknown[] => (Array.isArray(body?.daily?.[k]) ? (body!.daily![k] as unknown[]) : []);
      const first = (k: string) => num(col(k)[0]);
      const at = (k: string, i: number) => num(col(k)[i]);
      const days: WeatherDay[] = [];
      col('time').forEach((d, i) => {
        if (typeof d !== 'string' || !DATE.test(d) || days.length >= FORECAST_DAYS) return;
        const c = at('weather_code', i);
        days.push({ date: d, code: c === null ? null : Math.round(c), high: at('temperature_2m_max', i), low: at('temperature_2m_min', i), rainChance: percent(col('precipitation_probability_max')[i]), uv: clamp(at('uv_index_max', i), 0, 30), sunrise: clockOf(col('sunrise')[i]), sunset: clockOf(col('sunset')[i]) });
      });
      const wind = clamp(num(cur.wind_speed_10m), 0, 500);
      const uv = clamp(first('uv_index_max'), 0, 30);
      return {
        temperature,
        code: Math.round(code),
        isDay: cur.is_day !== 0,
        high: first('temperature_2m_max'),
        low: first('temperature_2m_min'),
        feelsLike: num(cur.apparent_temperature),
        humidity: percent(cur.relative_humidity_2m),
        wind,
        rainChance: percent(col('precipitation_probability_max')[0]),
        uv,
        sunrise: clockOf(col('sunrise')[0]),
        sunset: clockOf(col('sunset')[0]),
        days,
        utcOffsetSeconds: offsetOf((body as { utc_offset_seconds?: unknown } | null)?.utc_offset_seconds),
      };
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
