import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { WeatherIcon } from '../../weather/WeatherIcon';
import { conditionWords, degrees, highLowShort } from '../../../lib/weather';
import { t } from '../../../lib/i18n';
import { daysOf, forCityToday } from '../../../lib/weather-details';
import { u } from './door-kit';
import { DOOR_WEEK, DoorWeatherDays, allDaysFit } from './DoorWeatherDays';
import { DOOR_COLOURS as C } from './parts';
import type { DoorController } from './useDoorController';

/**
 * Weather (owner, 16 Dec 2026): the weather on a door screen by its clock (each template places it). °C: a door screen
 * has no person to choose °F for. Nothing when the site or the room's design has it off, no city is set, or there is
 * no reading. A line that ends in "…" rather than grow, so the screen still fits; a phone-sized screen (under 600 px
 * wide) leaves out the words, and so does `short` (a template's own narrow layout).
 *
 * Weather week + Simple (owner, 18 Dec 2026, "Today only, bigger"): where the whole week fits on one row, the line
 * (icon, temperature, words, high / low) and the 7 days under it (DoorWeatherDays.tsx). Anywhere else — fewer than 7
 * days or no room for all 7 — today only, a little bigger: icon, temperature and words on one line, "H 28° · L 22°" on
 * its own line under it, aligned like the clock. Never a part of the week. Where there is no height for another row —
 * a template says so (`week={false}`) or a phone-sized screen (under 600 px wide) — today on the one compact line.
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
  /** Weather week: the 7 days under the line, where they fit (a template says false where its screen has no height to spare). */
  week?: boolean;
  className?: string;
}) {
  // Review fix (18 Dec 2026): a door keeps its last reading — drawn for the city's actual today by the door's clock.
  const w = ctl.weather ? forCityToday(ctl.weather, ctl.now.getTime()) : null;
  const all = w ? daysOf(w) : [];
  const narrow = useNarrowScreen();
  const compact = !week || narrow;
  const days = !compact && all.length >= DOOR_WEEK ? all.slice(0, DOOR_WEEK) : [];
  const [fit, strip] = useWeekFits(days.length ? `${size}|${days.map((d) => `${d.date}:${d.code}:${d.high}:${d.low}`).join('|')}` : '');
  if (!w) return null;

  const words = conditionWords(w.code);
  const range = highLowShort(w.high, w.low, 'C');
  const muted = tone === 'light' ? C.ink2 : 'rgba(255,255,255,0.85)';
  const strong = tone === 'light' ? C.ink : '#FFFFFF';
  const justify = align === 'end' ? 'justify-end' : align === 'center' ? 'justify-center' : 'justify-start';
  const label = [t('Weather in {place}: {temperature}, {condition}', { place: w.place, temperature: degrees(w.temperature, 'C'), condition: words }, 'weather'), range ? t('High {high} · Low {low}', { high: degrees(w.high!, 'C'), low: degrees(w.low!, 'C') }, 'weather') : null]
    .filter(Boolean)
    .join('. ');
  const icon = (s: number) => <WeatherIcon code={w.code} isDay={w.isDay} size={u(s * 1.45)} colour={tone !== 'colour'} style={tone === 'light' ? undefined : { color: '#FFFFFF' }} />;
  const temperature = (
    <span className="flex-none font-bold tabular-nums" dir="ltr" style={{ color: strong }}>
      {degrees(w.temperature, 'C')}
    </span>
  );
  const wordsSpan = short ? null : (
    <span className="min-w-0 truncate max-[37.49em]:hidden" data-door-weather-words>
      {words}
    </span>
  );
  const lineClass = `flex min-w-0 max-w-full items-center overflow-hidden whitespace-nowrap ${justify}`;

  // The one line: with the week under it (and while that is measured, unseen), or alone where there is no height.
  const line = (extra: string) => (
    <p role="img" aria-label={label} data-door-weather="" className={`${lineClass} ${extra}`} style={{ fontSize: u(size), lineHeight: 1.3, gap: u(size * 0.45), color: muted, textOverflow: 'ellipsis' }}>
      {icon(size)}
      {temperature}
      {wordsSpan}
      {range ? (
        <span className="flex-none tabular-nums" dir="ltr" data-door-weather-range-short>
          {range}
        </span>
      ) : null}
    </p>
  );
  if (compact) return line(className);
  if (days.length && fit !== false) {
    return (
      <div className={`min-w-0 max-w-full ${className}`} data-door-weather-block="">
        {line('')}
        <DoorWeatherDays ref={strip} days={days} tone={tone} size={size} align={align} measuring={fit === null} />
      </div>
    );
  }

  // Today only, a little bigger.
  const big = size * 1.15;
  return (
    <div role="img" aria-label={label} data-door-weather="" data-door-weather-today="" className={`min-w-0 max-w-full ${className}`} style={{ color: muted }}>
      <p className={lineClass} style={{ fontSize: u(big), lineHeight: 1.25, gap: u(big * 0.4), textOverflow: 'ellipsis' }}>
        {icon(big)}
        {temperature}
        {wordsSpan}
      </p>
      {w.high !== null || w.low !== null ? (
        <p className={`flex whitespace-nowrap tabular-nums ${justify}`} data-door-weather-range="" style={{ fontSize: u(size), lineHeight: 1.25 }}>
          {/* Each temperature kept left to right (else Arabic shows "°28"). */}
          {t('H {high} · L {low}', { high: ltr(w.high === null ? '–' : degrees(w.high, 'C')), low: ltr(w.low === null ? '–' : degrees(w.low, 'C')) }, 'weather')}
        </p>
      ) : null}
    </div>
  );
}

/** Left to right inside any language's text (Unicode isolate), so "28°" never turns into "°28" in Arabic. */
const ltr = (s: string) => `\u2066${s}\u2069`;

/** A phone-sized screen (under 600 px wide): no height for another row. */
const NARROW = '(max-width: 37.49em)';
function useNarrowScreen(): boolean {
  const query = () => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(NARROW).matches;
  const [narrow, setNarrow] = useState(query);
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia(NARROW);
    const on = () => setNarrow(mq.matches);
    on();
    mq.addEventListener?.('change', on);
    return () => mq.removeEventListener?.('change', on);
  }, []);
  return narrow;
}

/**
 * Whether the 7 days fit on one row: null while measuring (the strip drawn unseen in the line's layout), then true /
 * false. Measured again when the days or size change, the window changes size (another screen, portrait) or the
 * screen's fonts arrive. The window, not the block: the block's own width changes with what it shows.
 */
function useWeekFits(signature: string): [boolean | null, RefObject<HTMLDivElement>] {
  const [fit, setFit] = useState<boolean | null>(null);
  const strip = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    setFit(null);
  }, [signature]);
  useLayoutEffect(() => {
    if (!signature || fit !== null) return;
    const el = strip.current;
    if (!el) return;
    const hidden = typeof getComputedStyle === 'function' && getComputedStyle(el).display === 'none';
    setFit(!hidden && allDaysFit([...el.children].map((c) => (c as HTMLElement).offsetTop)));
  });
  useEffect(() => {
    if (!signature) return;
    let live = true;
    const again = () => {
      if (live) setFit(null);
    };
    window.addEventListener('resize', again);
    const fonts = (document as Document & { fonts?: FontFaceSet }).fonts;
    void fonts?.ready?.then(again);
    return () => {
      live = false;
      window.removeEventListener('resize', again);
    };
  }, [signature]);
  return [signature ? fit : false, strip];
}
