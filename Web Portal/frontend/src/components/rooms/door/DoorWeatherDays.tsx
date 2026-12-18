import { useLayoutEffect, useRef, useState } from 'react';
import type { WeatherDay } from '../../../api/weather';
import { WeatherIcon } from '../../weather/WeatherIcon';
import { conditionWords, degrees } from '../../../lib/weather';
import { dayLabel, dayName } from '../../../lib/weather-details';
import { t } from '../../../lib/i18n';
import { u } from './door-kit';
import { DOOR_COLOURS as C } from './parts';

/**
 * Weather week (owner, 18 Dec 2026): the coming days on a door screen, under the weather line — each day's name
 * ("Today", then Wed, Thu…), its icon and high / low, read from a distance (no rain chance, no today's extras). °C.
 *
 * As many whole days as fit the width the line already has (up to 7), never fewer than 3 — else none: the strip takes
 * no width of its own (`width: 0; min-width: 100%`), so it never pushes the room name aside. How many fit: draw them
 * all (unseen), count those on the first row, then draw just those — again when the width changes or the fonts arrive.
 * The door fit check (owner rule, 4 Dec 2026: a door screen never scrolls, nothing is cut) checks every cell.
 */
export const MIN_DOOR_DAYS = 3;

/** How many days fit: those on the first row (the same top as the first), or 0 when fewer than 3 fit. */
export function daysThatFit(tops: number[]): number {
  let n = 0;
  while (n < tops.length && Math.abs(tops[n]! - tops[0]!) < 1) n++;
  return n >= MIN_DOOR_DAYS ? n : 0;
}

const range = (d: WeatherDay): string => `${d.high === null ? '–' : degrees(d.high, 'C')} / ${d.low === null ? '–' : degrees(d.low, 'C')}`;

export function DoorWeatherDays({ days, tone, size, align }: { days: WeatherDay[]; tone: 'light' | 'dark' | 'colour'; size: number; align: 'start' | 'end' | 'center' }) {
  const ref = useRef<HTMLDivElement>(null);
  // null: measuring (every day drawn, unseen).
  const [fit, setFit] = useState<number | null>(null);
  const width = useRef(-1);
  const signature = days.map((d) => `${d.date}:${d.code}:${d.high}:${d.low}`).join('|');

  useLayoutEffect(() => {
    setFit(null);
  }, [signature, size]);

  useLayoutEffect(() => {
    if (fit !== null) return;
    const el = ref.current;
    if (!el) return;
    width.current = el.clientWidth;
    setFit(daysThatFit([...el.children].map((c) => (c as HTMLElement).offsetTop)));
  });

  // Another width (another screen, portrait, the font scale), or the screen's fonts arrived: measure again.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    let live = true;
    const again = () => {
      if (live) setFit(null);
    };
    const ro =
      typeof ResizeObserver === 'undefined'
        ? null
        : new ResizeObserver(() => {
            if (Math.abs(el.clientWidth - width.current) > 0.5) again();
          });
    ro?.observe(el);
    const fonts = typeof document !== 'undefined' ? (document as Document & { fonts?: FontFaceSet }).fonts : undefined;
    void fonts?.ready?.then(again);
    return () => {
      live = false;
      ro?.disconnect();
    };
  }, []);

  const shown = fit === null ? days : days.slice(0, fit);
  const muted = tone === 'light' ? C.ink2 : 'rgba(255,255,255,0.85)';
  const strong = tone === 'light' ? C.ink : '#FFFFFF';
  const label = shown.length
    ? `${t('7-day forecast', undefined, 'weather')}: ${shown.map((d, i) => `${i === 0 ? dayLabel(d.date, 0) : dayName(d.date)}${d.code === null ? '' : `, ${conditionWords(d.code)}`}, ${range(d)}`).join('; ')}`
    : undefined;
  return (
    <div
      ref={ref}
      data-door-weather-days=""
      role={fit ? 'img' : undefined}
      aria-label={fit ? label : undefined}
      aria-hidden={fit ? undefined : true}
      className={`flex flex-wrap max-[37.49em]:hidden ${align === 'end' ? 'justify-end' : align === 'center' ? 'justify-center' : 'justify-start'}`}
      style={{ width: 0, minWidth: '100%', visibility: fit === null ? 'hidden' : undefined, fontSize: u(size * 0.8), lineHeight: 1.15, columnGap: u(size * 0.9), marginTop: fit ? u(size * 0.25) : 0, color: muted }}
    >
      {shown.map((d, i) => (
        <div key={d.date} data-door-day={d.date} data-fit-item="" aria-hidden="true" className="flex flex-none flex-col items-center" style={{ gap: u(size * 0.06) }}>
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
}
