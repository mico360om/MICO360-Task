import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useQuery } from '@tanstack/react-query';
import { apiClient } from '../../api/client';
import { preferencesApi, type DatePreferences } from '../../api/preferences';
import { WEATHER_KEY, weatherApi } from '../../api/weather';
import { useMyCompanies } from '../../hooks/useMyCompanies';
import { DATE_PREFS_KEY } from '../../lib/useDatePrefs';
import { conditionWords, degrees, highLow, type TemperatureUnit } from '../../lib/weather';
import { currentLang, t, useLanguage } from '../../lib/i18n';
import { formatDate } from '../../lib/i18n/core';
import { useAuthStore } from '../../stores/auth-store';
import { WeatherIcon } from './WeatherIcon';
import { FeelsLike, TodayDetails, WeekDays } from './WeatherDetails';
import { forCityToday } from '../../lib/weather-details';

/**
 * Weather (owner, 16 Dec 2026): the top bar's weather — an icon and the temperature ("☀ 31°", the icon drawn); a hover
 * or a tap shows the city, the weather in words and today's high and low. The city is the picked company's (else the
 * person's own company's), set by an administrator; the reading comes from the server (never the browser, never the
 * browser's location), read again every 15 minutes. Each person may hide it or choose °F (Settings → Look & language →
 * Weather). Nothing at all when it is off, no city is set, or the server has no reading — quietly.
 * Weather week (18 Dec 2026): the details also say "Feels like", today's rain chance, wind, humidity, sunrise, sunset and
 * UV, and the 7 days (WeatherDetails.tsx); the panel scrolls inside itself on a short window.
 * Its own chunk (LazyTopBarWeather.tsx): the first download stays small.
 */
export const WEATHER_REFRESH_MS = 15 * 60_000;
/** The details panel's width (w-80), in px. */
const PANEL_WIDTH = 320;

export function usePersonWeatherPrefs(): { shown: boolean; unit: TemperatureUnit; known: boolean } {
  const signedIn = useAuthStore((s) => s.isAuthenticated);
  const q = useQuery({ queryKey: DATE_PREFS_KEY, queryFn: () => preferencesApi(apiClient).get(), staleTime: 5 * 60_000, enabled: signedIn });
  const p = q.data as DatePreferences | undefined;
  return { shown: p?.weatherShown !== false, unit: p?.temperatureUnit === 'F' ? 'F' : 'C', known: !!p };
}

export function TopBarWeather() {
  useLanguage();
  const signedIn = useAuthStore((s) => s.isAuthenticated);
  const { shown, unit, known } = usePersonWeatherPrefs();
  const companies = useMyCompanies();
  const companyId = companies.effective?.id ?? null;
  // Speed pass (Dec 2026): asked once the company is known — before, it was asked without it, then again with it.
  const companiesKnown = companies.data !== undefined;
  const q = useQuery({
    queryKey: [...WEATHER_KEY, 'mine', companyId],
    queryFn: () => weatherApi(apiClient).mine(),
    enabled: signedIn && known && shown && companiesKnown,
    staleTime: 10 * 60_000,
    refetchInterval: WEATHER_REFRESH_MS,
    refetchOnWindowFocus: false,
    retry: false,
  });
  const [open, setOpen] = useState(false);
  const [place, setPlace] = useState<{ top: number; right?: number; left?: number } | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const hoverTimer = useRef<number | null>(null);
  const id = useId();

  const show = () => {
    const r = button.current?.getBoundingClientRect();
    const top = (r?.bottom ?? 0) + 6;
    // Weather week (18 Dec 2026): the panel is wider now (w-80) — kept wholly inside the window on a phone too.
    const room = Math.max(8, window.innerWidth - Math.min(PANEL_WIDTH, window.innerWidth - 16) - 8);
    setPlace(document.documentElement.dir === 'rtl' ? { top, left: Math.min(room, Math.max(8, r?.left ?? 0)) } : { top, right: Math.min(room, Math.max(8, window.innerWidth - (r?.right ?? window.innerWidth))) });
    setOpen(true);
  };
  const hide = () => setOpen(false);
  const later = (fn: () => void, ms: number) => {
    if (hoverTimer.current) window.clearTimeout(hoverTimer.current);
    hoverTimer.current = window.setTimeout(fn, ms);
  };
  // Phone fix (18 Dec 2026): a phone sends mouse-enter / mouse-leave with every tap. Those are not hovering: after a
  // touch they are ignored, so a tap on the button is a plain toggle (before, a tap inside the open panel and then on
  // the button closed it and the button's "hover" opened it again 150 ms later). A mouse still hovers as before.
  const touched = useRef(0);
  const touch = () => {
    touched.current = Date.now();
  };
  const hover = (fn: () => void, ms: number) => {
    if (Date.now() - touched.current < 1000) return;
    later(fn, ms);
  };
  const toggle = () => {
    if (hoverTimer.current) window.clearTimeout(hoverTimer.current);
    hoverTimer.current = null;
    if (open) hide();
    else show();
  };
  useEffect(() => () => void (hoverTimer.current && window.clearTimeout(hoverTimer.current)), []);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent | TouchEvent) => {
      const target = e.target as Node;
      if (!panel.current?.contains(target) && !button.current?.contains(target)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        button.current?.focus();
      }
    };
    // Scrolling the panel itself (it scrolls on a short phone screen) keeps it open; the page scrolling closes it.
    const onMove = (e: Event) => {
      if (e.target instanceof Node && panel.current?.contains(e.target)) return;
      setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('touchstart', onDown, { passive: true });
    document.addEventListener('keydown', onKey);
    window.addEventListener('scroll', onMove, true);
    window.addEventListener('resize', onMove);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('touchstart', onDown);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('scroll', onMove, true);
      window.removeEventListener('resize', onMove);
    };
  }, [open]);

  // Review fix (18 Dec 2026): for the city's actual today (a reading from before its midnight drops yesterday).
  const read = q.data?.enabled ? q.data.weather : null;
  const w = read ? forCityToday(read, Date.now()) : null;
  if (!shown || !w) return null;
  const now = degrees(w.temperature, unit);
  const words = conditionWords(w.code);
  const range = highLow(w.high, w.low, unit);
  const label = t('Weather in {place}: {temperature}, {condition}', { place: w.place, temperature: now, condition: words }, 'weather');
  const at = formatDate(w.observedAt, currentLang(), { hour: 'numeric', minute: '2-digit' });

  return (
    <>
      <button
        ref={button}
        type="button"
        data-topbar-weather
        aria-label={label}
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={toggle}
        onTouchStart={touch}
        onMouseEnter={() => hover(show, 150)}
        onMouseLeave={() => hover(hide, 250)}
        className="inline-flex h-9 flex-none items-center gap-1.5 rounded-lg border border-line px-2 text-sm font-semibold text-ink transition-colors hover:bg-ground aria-expanded:bg-ground touch-wide:h-11"
      >
        <WeatherIcon code={w.code} isDay={w.isDay} size={20} colour />
        <span dir="ltr" className="tabular-nums" data-weather-temp>
          {now}
        </span>
      </button>
      {open && place
        ? createPortal(
            <div
              ref={panel}
              id={id}
              role="region"
              aria-label={t('Weather')}
              onTouchStart={touch}
              onMouseEnter={() => hover(show, 0)}
              onMouseLeave={() => hover(hide, 250)}
              style={{ top: place.top, right: place.right, left: place.left, maxHeight: `calc(100dvh - ${place.top + 8}px)` }}
              className="fixed z-50 w-80 max-w-[calc(100vw-1rem)] overflow-y-auto overscroll-contain rounded-xl border border-line bg-surface p-3 text-ink shadow-lift animate-scale-in"
              data-weather-details
            >
              <p dir="auto" className="truncate text-sm font-semibold" title={w.place}>
                {w.place}
              </p>
              <div className="mt-2 flex items-center gap-3">
                <WeatherIcon code={w.code} isDay={w.isDay} size={40} colour />
                <div className="min-w-0">
                  <p className="font-display text-2xl font-bold leading-none tabular-nums" dir="ltr" style={{ unicodeBidi: 'isolate' }}>
                    {degrees(w.temperature, unit)}
                    <span className="ms-0.5 text-base font-semibold text-ink-2">{unit}</span>
                  </p>
                  <p className="mt-1 text-sm text-ink-2" data-weather-condition>
                    {words}
                  </p>
                  <FeelsLike w={w} unit={unit} />
                </div>
              </div>
              {range ? (
                <p className="mt-2 text-sm tabular-nums text-ink" data-weather-range>
                  {range}
                </p>
              ) : null}
              <TodayDetails w={w} unit={unit} />
              <WeekDays w={w} unit={unit} />
              <p className="mt-2 text-xs text-ink-3">{w.stale ? t('Last updated {time}', { time: at }, 'weather') : t('Updated {time}', { time: at }, 'weather')}</p>
            </div>,
            document.body,
          )
        : null}
    </>
  );
}

export default TopBarWeather;
