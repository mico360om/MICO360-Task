import { forwardRef } from 'react';
import type { WeatherDay } from '../../../api/weather';
import { WeatherIcon } from '../../weather/WeatherIcon';
import { conditionWords, degrees } from '../../../lib/weather';
import { dayLabel, dayName } from '../../../lib/weather-details';
import { t } from '../../../lib/i18n';
import { u } from './door-kit';
import { DOOR_COLOURS as C } from './parts';

/**
 * Weather week (owner, 18 Dec 2026): the week on a door screen, under the weather line — each day's name ("Today",
 * then Wed, Thu…), its icon and high / low, read from a distance (no rain chance, no today's extras). °C.
 *
 * Simple (owner, 18 Dec 2026, "Today only, bigger"): all 7 days on one row, or none — never a part of the week. The
 * strip takes no width of its own (`width: 0; min-width: 100%`), so it never pushes the room name aside; DoorWeather
 * draws it unseen first, checks every day is on the first row (allDaysFit), and otherwise shows today only, bigger.
 * The door fit check (owner rule, 4 Dec 2026: a door screen never scrolls, nothing is cut) checks every cell.
 */
export const DOOR_WEEK = 7;

/** The whole week fits: 7 days, all on the first row (the same top as the first). */
export function allDaysFit(tops: number[]): boolean {
  return tops.length >= DOOR_WEEK && tops.every((top) => Math.abs(top - tops[0]!) < 1);
}

const range = (d: WeatherDay): string => `${d.high === null ? '–' : degrees(d.high, 'C')} / ${d.low === null ? '–' : degrees(d.low, 'C')}`;

export const DoorWeatherDays = forwardRef<
  HTMLDivElement,
  { days: WeatherDay[]; tone: 'light' | 'dark' | 'colour'; size: number; align: 'start' | 'end' | 'center'; measuring: boolean }
>(function DoorWeatherDays({ days, tone, size, align, measuring }, ref) {
  const muted = tone === 'light' ? C.ink2 : 'rgba(255,255,255,0.85)';
  const strong = tone === 'light' ? C.ink : '#FFFFFF';
  const label = `${t('7-day forecast', undefined, 'weather')}: ${days.map((d, i) => `${i === 0 ? dayLabel(d.date, 0) : dayName(d.date)}${d.code === null ? '' : `, ${conditionWords(d.code)}`}, ${range(d)}`).join('; ')}`;
  return (
    <div
      ref={ref}
      data-door-weather-days=""
      role={measuring ? undefined : 'img'}
      aria-label={measuring ? undefined : label}
      aria-hidden={measuring ? true : undefined}
      className={`flex flex-wrap max-[37.49em]:hidden ${align === 'end' ? 'justify-end' : align === 'center' ? 'justify-center' : 'justify-start'}`}
      style={{ width: 0, minWidth: '100%', visibility: measuring ? 'hidden' : undefined, fontSize: u(size * 0.8), lineHeight: 1.15, columnGap: u(size * 0.9), marginTop: u(size * 0.25), color: muted }}
    >
      {days.map((d, i) => (
        <div key={d.date} data-door-day={d.date} data-fit-item={measuring ? undefined : ''} aria-hidden="true" className="flex flex-none flex-col items-center" style={{ gap: u(size * 0.06) }}>
          <span className="whitespace-nowrap font-semibold" data-door-day-name>
            {dayLabel(d.date, i)}
          </span>
          {d.code === null ? (
            <span style={{ height: u(size * 1.35) }} />
          ) : (
            <WeatherIcon code={d.code} isDay size={u(size * 1.35)} colour={tone !== 'colour'} style={tone === 'light' ? undefined : { color: '#FFFFFF' }} />
          )}
          <span className="whitespace-nowrap tabular-nums" dir="ltr" style={{ unicodeBidi: 'isolate' }}>
            <span className="font-bold" style={{ color: strong }} data-door-day-high>
              {d.high === null ? '–' : degrees(d.high, 'C')}
            </span>{' '}
            <span data-door-day-low>{d.low === null ? '–' : degrees(d.low, 'C')}</span>
          </span>
        </div>
      ))}
    </div>
  );
});
