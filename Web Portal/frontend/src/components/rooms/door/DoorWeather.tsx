import { WeatherIcon } from '../../weather/WeatherIcon';
import { conditionWords, degrees, highLowShort } from '../../../lib/weather';
import { t } from '../../../lib/i18n';
import { daysOf, forCityToday } from '../../../lib/weather-details';
import { u } from './door-kit';
import { DoorWeatherDays } from './DoorWeatherDays';
import { DOOR_COLOURS as C } from './parts';
import type { DoorController } from './useDoorController';

/**
 * Weather (owner, 16 Dec 2026): the weather on a door screen — the icon, the temperature, the weather in words and
 * today's high and low, on one line under the date (each template places it by its clock). °C: a door screen has no
 * person to choose °F for. Nothing when the site or the room's design has it off, no city is set, or there is no
 * reading. One line that ends in "…" rather than grow, so the screen still fits; a phone-sized screen (under 600 px
 * wide) leaves out the words, and so does `short` (a template's own narrow layout).
 * Weather week (owner, 18 Dec 2026): under the line, the coming days (DoorWeatherDays.tsx) — as many as fit its width.
 */
export function DoorWeather({
  ctl,
  tone = 'light',
  size = 1.8,
  align = 'end',
  short = false,
  week = true,
  className = '',
}: {
  ctl: Pick<DoorController, 'weather' | 'now'>;
  /** light: dark words on a light ground; dark / colour: white words on a dark or coloured ground. */
  tone?: 'light' | 'dark' | 'colour';
  /** The words' size in screen units (the date's size beside it). */
  size?: number;
  align?: 'start' | 'end' | 'center';
  short?: boolean;
  /** Weather week: the coming days under the line (a template leaves them out where its screen has no height to spare). */
  week?: boolean;
  className?: string;
}) {
  // Review fix (18 Dec 2026): a door keeps its last reading — drawn for the city's actual today by the door's clock.
  const w = ctl.weather ? forCityToday(ctl.weather, ctl.now.getTime()) : null;
  if (!w) return null;
  const words = conditionWords(w.code);
  const range = highLowShort(w.high, w.low, 'C');
  const muted = tone === 'light' ? C.ink2 : 'rgba(255,255,255,0.85)';
  const label = [t('Weather in {place}: {temperature}, {condition}', { place: w.place, temperature: degrees(w.temperature, 'C'), condition: words }, 'weather'), range ? t('High {high} · Low {low}', { high: degrees(w.high!, 'C'), low: degrees(w.low!, 'C') }, 'weather') : null]
    .filter(Boolean)
    .join('. ');
  const days = week ? daysOf(w) : [];
  const line = (
    <p
      role="img"
      aria-label={label}
      data-door-weather=""
      className={`flex min-w-0 max-w-full items-center overflow-hidden whitespace-nowrap ${align === 'end' ? 'justify-end' : align === 'center' ? 'justify-center' : 'justify-start'} ${days.length ? '' : className}`}
      style={{ fontSize: u(size), lineHeight: 1.3, gap: u(size * 0.45), color: muted, textOverflow: 'ellipsis' }}
    >
      <WeatherIcon code={w.code} isDay={w.isDay} size={u(size * 1.45)} colour={tone !== 'colour'} style={tone === 'light' ? undefined : { color: '#FFFFFF' }} />
      <span className="flex-none font-bold tabular-nums" dir="ltr" style={{ color: tone === 'light' ? C.ink : '#FFFFFF' }}>
        {degrees(w.temperature, 'C')}
      </span>
      {short ? null : (
        <span className="min-w-0 truncate max-[37.49em]:hidden" data-door-weather-words>
          {words}
        </span>
      )}
      {range ? (
        <span className="flex-none tabular-nums" dir="ltr" data-door-weather-range>
          {range}
        </span>
      ) : null}
    </p>
  );
  if (!days.length) return line;
  return (
    <div className={`min-w-0 max-w-full ${className}`} data-door-weather-block="">
      {line}
      <DoorWeatherDays days={days} tone={tone} size={size} align={align} />
    </div>
  );
}
