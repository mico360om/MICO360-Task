import { useId, type ReactNode } from 'react';
import type { WeatherNow } from '../../api/weather';
import { t } from '../../lib/i18n';
import { conditionWords, degrees, type TemperatureUnit } from '../../lib/weather';
import { clockTime, dayLabel, dayName, daysOf, percentWords, uvWords, windWords } from '../../lib/weather-details';
import { WeatherIcon } from './WeatherIcon';
import { WeatherStatIcon, type WeatherStat } from './WeatherStatIcon';

/**
 * Weather week (owner, 18 Dec 2026): the weather popover's added parts — "Feels like" (under the sky), today's details
 * (rain chance · wind · humidity, then sunrise · sunset · UV) and the 7 days ("Today", then Sat, Sun…: icon, rain
 * chance, high / low; only with 2 days or more). Each detail Open-Meteo didn't give is left out; a reading from before has none of them and the
 * popover is as it was. °F people: °F and mph; others °C and km/h.
 */
export function FeelsLike({ w, unit }: { w: WeatherNow; unit: TemperatureUnit }) {
  if (typeof w.feelsLike !== 'number') return null;
  return (
    <p className="mt-0.5 text-xs text-ink-2" data-weather-feels>
      {t('Feels like {temperature}', { temperature: degrees(w.feelsLike, unit) }, 'weather')}
    </p>
  );
}

function Stat({ stat, label, value }: { stat: WeatherStat; label: string; value: ReactNode }) {
  return (
    <div className="min-w-0" data-weather-stat={stat}>
      <dt className="flex items-start gap-1 text-xs leading-tight text-ink-3">
        <WeatherStatIcon stat={stat} />
        {/* A long label (Arabic "UV index") wraps rather than being cut. */}
        <span className="min-w-0 [overflow-wrap:anywhere]">{label}</span>
      </dt>
      <dd className="mt-0.5 text-sm font-semibold tabular-nums text-ink" dir="auto">
        {value}
      </dd>
    </div>
  );
}

export function TodayDetails({ w, unit }: { w: WeatherNow; unit: TemperatureUnit }) {
  const sunrise = clockTime(w.sunrise);
  const sunset = clockTime(w.sunset);
  const stats: ReactNode[] = [];
  if (typeof w.rainChance === 'number') stats.push(<Stat key="rain" stat="rain" label={t('Rain chance', undefined, 'weather')} value={percentWords(w.rainChance)} />);
  if (typeof w.wind === 'number') stats.push(<Stat key="wind" stat="wind" label={t('Wind', undefined, 'weather')} value={windWords(w.wind, unit)} />);
  if (typeof w.humidity === 'number') stats.push(<Stat key="humidity" stat="humidity" label={t('Humidity', undefined, 'weather')} value={percentWords(w.humidity)} />);
  if (sunrise) stats.push(<Stat key="sunrise" stat="sunrise" label={t('Sunrise', undefined, 'weather')} value={sunrise} />);
  if (sunset) stats.push(<Stat key="sunset" stat="sunset" label={t('Sunset', undefined, 'weather')} value={sunset} />);
  if (typeof w.uv === 'number') stats.push(<Stat key="uv" stat="uv" label={t('UV index', undefined, 'weather')} value={uvWords(w.uv)} />);
  if (!stats.length) return null;
  return <dl className="mt-3 grid grid-cols-3 gap-x-2 gap-y-2.5 border-t border-line pt-3">{stats}</dl>;
}

const dayRange = (high: number | null, low: number | null, unit: TemperatureUnit): string | null => {
  if (high === null && low === null) return null;
  return [high === null ? '–' : degrees(high, unit), low === null ? '–' : degrees(low, unit)].join(' / ');
};

export function WeekDays({ w, unit }: { w: WeatherNow; unit: TemperatureUnit }) {
  const id = useId();
  const days = daysOf(w);
  // Today alone (an answer with one day) says nothing the high and low above don't.
  if (days.length < 2) return null;
  return (
    <div className="mt-3 border-t border-line pt-3">
      <p id={id} className="text-xs font-semibold text-ink-2">
        {t('7-day forecast', undefined, 'weather')}
      </p>
      <ul aria-labelledby={id} className="mt-1">
        {days.map((d, i) => {
          const range = dayRange(d.high, d.low, unit);
          return (
            <li key={d.date} data-weather-day={d.date} className="flex min-h-8 items-center gap-2 text-sm">
              <span className="w-14 flex-none truncate font-medium text-ink" title={dayName(d.date)} data-weather-day-name>
                {dayLabel(d.date, i)}
              </span>
              {d.code === null ? (
                <span className="w-5 flex-none" aria-hidden="true" />
              ) : (
                <>
                  <WeatherIcon code={d.code} isDay size={20} colour />
                  <span className="sr-only">{conditionWords(d.code)}</span>
                </>
              )}
              <span className="flex w-12 flex-none items-center gap-0.5 text-xs tabular-nums text-ink-3">
                {d.rainChance === null ? null : (
                  <span className="inline-flex items-center gap-0.5" data-weather-day-rain>
                    <WeatherStatIcon stat="rain" size={11} />
                    <span className="sr-only">{t('Rain chance', undefined, 'weather')}</span>
                    {percentWords(d.rainChance)}
                  </span>
                )}
              </span>
              <span className="ms-auto flex-none tabular-nums text-ink" dir="ltr" style={{ unicodeBidi: 'isolate' }}>
                {range}
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
