import type { WeatherDay, WeatherNow } from '../api/weather';
import { currentLang, t } from './i18n';
import { formatDate, formatNumber } from './i18n/core';
import type { TemperatureUnit } from './weather';

/**
 * Weather week (owner, 18 Dec 2026): today's details and the 7 days, said on the website. Only the weather popover
 * (its own lazy chunk) and the door screens (their own page) use this file — never the main script.
 * - wind: km/h for people on °C, mph for people on °F (my call, in the design);
 * - UV in words: Low 0–2, Moderate 3–5, High 6–7, Very high 8–10, Extreme 11+ (the WHO bands);
 * - sunrise / sunset: the city's own clock time as Open-Meteo gave it ("06:50"), never moved to another time zone;
 * - day names in the language; the first day is "Today" (the place's today).
 */
export type UvLevel = 'low' | 'moderate' | 'high' | 'veryHigh' | 'extreme';

const KMH_TO_MPH = 0.621371;

/** "12 km/h" / "8 mph". */
export function windWords(kmh: number, unit: TemperatureUnit): string {
  const n = Math.round(unit === 'F' ? kmh * KMH_TO_MPH : kmh);
  return unit === 'F' ? t('{n} mph', { n }, 'weather') : t('{n} km/h', { n }, 'weather');
}

export function uvLevel(uv: number): UvLevel {
  const n = Math.round(uv);
  if (n <= 2) return 'low';
  if (n <= 5) return 'moderate';
  if (n <= 7) return 'high';
  if (n <= 10) return 'veryHigh';
  return 'extreme';
}

/** "Very high (8)". */
export function uvWords(uv: number): string {
  const level = {
    low: t('Low', undefined, 'uv'),
    moderate: t('Moderate', undefined, 'uv'),
    high: t('High', undefined, 'uv'),
    veryHigh: t('Very high', undefined, 'uv'),
    extreme: t('Extreme', undefined, 'uv'),
  }[uvLevel(uv)];
  return t('{level} ({uv})', { level, uv: Math.round(uv) }, 'uv');
}

/** "10%" (the language's own sign). */
export function percentWords(n: number): string {
  return formatNumber(Math.round(n) / 100, currentLang(), { style: 'percent', maximumFractionDigits: 0 });
}

/** "06:50" (the city's clock) in the language's clock style; null when it isn't a time. */
export function clockTime(hhmm: string | null | undefined): string | null {
  const m = typeof hhmm === 'string' ? /^([01]\d|2[0-3]):([0-5]\d)$/.exec(hhmm) : null;
  if (!m) return null;
  // A wall time: drawn in UTC so no time zone moves it.
  return formatDate(Date.UTC(2000, 0, 1, Number(m[1]), Number(m[2])), currentLang(), { hour: 'numeric', minute: '2-digit', timeZone: 'UTC' });
}

const dateOf = (date: string): number | null => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  return m ? Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12) : null;
};

/** "Monday" (the place's date, the same weekday in every time zone). */
export function dayName(date: string): string {
  const at = dateOf(date);
  return at === null ? date : formatDate(at, currentLang(), { weekday: 'long', timeZone: 'UTC' });
}

/** "Today" for the first day, then "Sat", "Sun"… */
export function dayLabel(date: string, index: number): string {
  if (index === 0) return t('Today', undefined, 'weather');
  const at = dateOf(date);
  return at === null ? date : formatDate(at, currentLang(), { weekday: 'short', timeZone: 'UTC' });
}

/**
 * Review fix (18 Dec 2026): the reading as it stands on the city's ACTUAL today. A door screen keeps its last reading
 * (and the server may serve one up to 3 hours old), so just after the city's midnight its first day is yesterday: that
 * day is dropped, and today's high / low, rain chance, UV, sunrise and sunset are the city's today's. No day left for
 * today → no days and no today's details. Without the city's offset (a reading from before) it is drawn as it was.
 * The same rule as the server's (modules/weather/weather-today.ts).
 */
export function forCityToday<T extends Pick<WeatherNow, 'high' | 'low' | 'rainChance' | 'uv' | 'sunrise' | 'sunset' | 'days' | 'utcOffsetSeconds'>>(w: T, nowMs: number): T {
  const days = Array.isArray(w.days) ? w.days : null;
  if (typeof w.utcOffsetSeconds !== 'number' || !days?.length) return w;
  const today = new Date(nowMs + w.utcOffsetSeconds * 1000).toISOString().slice(0, 10);
  if (days[0]!.date === today) return w;
  const left = days.filter((d) => d.date >= today);
  const t = left[0]?.date === today ? left[0] : null;
  return { ...w, days: t ? left : [], high: t?.high ?? null, low: t?.low ?? null, rainChance: t?.rainChance ?? null, uv: t?.uv ?? null, sunrise: t?.sunrise ?? null, sunset: t?.sunset ?? null };
}

/** The reading's days (none for a reading from before the 7-day forecast). */
export function daysOf(w: Pick<WeatherNow, 'days'>): WeatherDay[] {
  return Array.isArray(w.days) ? w.days : [];
}
