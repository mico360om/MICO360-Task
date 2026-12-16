import { currentLang, t } from './i18n';
import { formatNumber } from './i18n/core';

/**
 * Weather (owner, 16 Dec 2026): what a reading looks like on the website — the WMO weather code (Open-Meteo's) as words
 * and an icon, and the temperature in the person's unit (the server always sends °C). Every word goes through t() with
 * the 'weather' context ("Clear" the sky is not "Clear" the filter).
 */
export type TemperatureUnit = 'C' | 'F';

/** The icon drawn for a code (components/weather/WeatherIcon.tsx); day and night differ for clear and partly cloudy. */
export type WeatherIconKind = 'clear' | 'partly' | 'cloudy' | 'fog' | 'drizzle' | 'rain' | 'freezing' | 'snow' | 'showers' | 'thunder';

export function iconKindOf(code: number): WeatherIconKind {
  if (code === 0) return 'clear';
  if (code === 1 || code === 2) return 'partly';
  if (code === 3) return 'cloudy';
  if (code === 45 || code === 48) return 'fog';
  if (code >= 51 && code <= 55) return 'drizzle';
  if (code === 56 || code === 57 || code === 66 || code === 67) return 'freezing';
  if (code >= 61 && code <= 65) return 'rain';
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return 'snow';
  if (code >= 80 && code <= 82) return 'showers';
  if (code >= 95 && code <= 99) return 'thunder';
  return 'cloudy';
}

/** The code in words, in the language in force ("Partly cloudy", "غائم جزئيًا"). */
export function conditionWords(code: number): string {
  switch (code) {
    case 0:
      return t('Clear', undefined, 'weather');
    case 1:
      return t('Mainly clear', undefined, 'weather');
    case 2:
      return t('Partly cloudy', undefined, 'weather');
    case 3:
      return t('Overcast', undefined, 'weather');
    case 45:
      return t('Fog', undefined, 'weather');
    case 48:
      return t('Freezing fog', undefined, 'weather');
    case 51:
      return t('Light drizzle', undefined, 'weather');
    case 53:
      return t('Drizzle', undefined, 'weather');
    case 55:
      return t('Heavy drizzle', undefined, 'weather');
    case 56:
    case 57:
      return t('Freezing drizzle', undefined, 'weather');
    case 61:
      return t('Light rain', undefined, 'weather');
    case 63:
      return t('Rain', undefined, 'weather');
    case 65:
      return t('Heavy rain', undefined, 'weather');
    case 66:
    case 67:
      return t('Freezing rain', undefined, 'weather');
    case 71:
      return t('Light snow', undefined, 'weather');
    case 73:
      return t('Snow', undefined, 'weather');
    case 75:
      return t('Heavy snow', undefined, 'weather');
    case 77:
      return t('Snow grains', undefined, 'weather');
    case 80:
      return t('Light showers', undefined, 'weather');
    case 81:
      return t('Showers', undefined, 'weather');
    case 82:
      return t('Heavy showers', undefined, 'weather');
    case 85:
    case 86:
      return t('Snow showers', undefined, 'weather');
    case 95:
      return t('Thunderstorm', undefined, 'weather');
    case 96:
    case 99:
      return t('Thunderstorm with hail', undefined, 'weather');
    default:
      return t('Cloudy', undefined, 'weather');
  }
}

/** A °C reading in the unit, rounded to a whole degree (no "-0"). */
export function inUnit(celsius: number, unit: TemperatureUnit): number {
  const v = Math.round(unit === 'F' ? (celsius * 9) / 5 + 32 : celsius);
  return v === 0 ? 0 : v;
}

/** "31°" (the top bar and the door's big number). */
export function degrees(celsius: number, unit: TemperatureUnit): string {
  return `${formatNumber(inUnit(celsius, unit), currentLang())}°`;
}

/** "31°C" / "88°F" (the details). */
export function degreesWithUnit(celsius: number, unit: TemperatureUnit): string {
  return `${degrees(celsius, unit)}${unit}`;
}

/** "H 33° · L 24°" in words: "High 33° · Low 24°" (null when the day has no high or low). */
export function highLow(high: number | null, low: number | null, unit: TemperatureUnit): string | null {
  if (high === null || low === null) return null;
  return t('High {high} · Low {low}', { high: degrees(high, unit), low: degrees(low, unit) }, 'weather');
}

/** The short form for small screens: "33° / 24°". */
export function highLowShort(high: number | null, low: number | null, unit: TemperatureUnit): string | null {
  if (high === null || low === null) return null;
  return `${degrees(high, unit)} / ${degrees(low, unit)}`;
}
