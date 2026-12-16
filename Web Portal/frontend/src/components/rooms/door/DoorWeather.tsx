import { WeatherIcon } from '../../weather/WeatherIcon';
import { conditionWords, degrees, highLowShort } from '../../../lib/weather';
import { t } from '../../../lib/i18n';
import { u } from './door-kit';
import { DOOR_COLOURS as C } from './parts';
import type { DoorController } from './useDoorController';

/**
 * Weather (owner, 16 Dec 2026): the weather on a door screen — the icon, the temperature, the weather in words and
 * today's high and low, on one line under the date (each template places it by its clock). °C: a door screen has no
 * person to choose °F for. Nothing when the site or the room's design has it off, no city is set, or there is no
 * reading. One line that ends in "…" rather than grow, so the screen still fits; a phone-sized screen (under 600 px
 * wide) leaves out the words, and so does `short` (a template's own narrow layout).
 */
export function DoorWeather({
  ctl,
  tone = 'light',
  size = 1.8,
  align = 'end',
  short = false,
  className = '',
}: {
  ctl: Pick<DoorController, 'weather'>;
  /** light: dark words on a light ground; dark / colour: white words on a dark or coloured ground. */
  tone?: 'light' | 'dark' | 'colour';
  /** The words' size in screen units (the date's size beside it). */
  size?: number;
  align?: 'start' | 'end' | 'center';
  short?: boolean;
  className?: string;
}) {
  const w = ctl.weather;
  if (!w) return null;
  const words = conditionWords(w.code);
  const range = highLowShort(w.high, w.low, 'C');
  const muted = tone === 'light' ? C.ink2 : 'rgba(255,255,255,0.85)';
  const label = [t('Weather in {place}: {temperature}, {condition}', { place: w.place, temperature: degrees(w.temperature, 'C'), condition: words }, 'weather'), range ? t('High {high} · Low {low}', { high: degrees(w.high!, 'C'), low: degrees(w.low!, 'C') }, 'weather') : null]
    .filter(Boolean)
    .join('. ');
  return (
    <p
      role="img"
      aria-label={label}
      data-door-weather=""
      className={`flex min-w-0 max-w-full items-center overflow-hidden whitespace-nowrap ${align === 'end' ? 'justify-end' : align === 'center' ? 'justify-center' : 'justify-start'} ${className}`}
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
}
