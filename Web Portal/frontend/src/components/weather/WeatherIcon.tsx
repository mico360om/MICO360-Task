import type { CSSProperties, ReactNode } from 'react';
import { iconKindOf } from '../../lib/weather';

/**
 * Weather (owner, 16 Dec 2026): the weather as a drawing (SVG, never emoji) — clear (a sun, or a moon at night), partly
 * cloudy, cloudy, fog, drizzle, rain, freezing rain, snow, showers and thunder. Lines in the text colour, so it reads in
 * light and dark mode and on the door screens' coloured grounds; `colour` adds a warm sun and blue drops (the top bar
 * and light grounds). Decorative: the words beside it say the weather.
 */
const SUN = '#F59E0B';
const DROP = '#3B82F6';

const sun = (cx: number, cy: number, r: number, rays: boolean, colour: boolean): ReactNode => (
  <g>
    <circle cx={cx} cy={cy} r={r} fill={colour ? SUN : 'none'} stroke={colour ? SUN : 'currentColor'} />
    {rays
      ? [0, 45, 90, 135, 180, 225, 270, 315].map((a) => {
          const rad = (a * Math.PI) / 180;
          const x1 = cx + Math.cos(rad) * (r + 2);
          const y1 = cy + Math.sin(rad) * (r + 2);
          const x2 = cx + Math.cos(rad) * (r + 4);
          const y2 = cy + Math.sin(rad) * (r + 4);
          return <path key={a} d={`M${x1.toFixed(2)} ${y1.toFixed(2)}L${x2.toFixed(2)} ${y2.toFixed(2)}`} stroke={colour ? SUN : 'currentColor'} />;
        })
      : null}
  </g>
);
const moon = (colour: boolean, d = 'M19 14.5A7.5 7.5 0 0 1 9.5 5a7.5 7.5 0 1 0 9.5 9.5z'): ReactNode => <path d={d} fill={colour ? '#FCD34D' : 'none'} stroke={colour ? '#D97706' : 'currentColor'} />;
/** A cloud resting on y = 19, from x = 4 to 20. */
const CLOUD = 'M7 19h10a4 4 0 0 0 .5-7.97A6 6 0 0 0 6.1 12.2 3.5 3.5 0 0 0 7 19z';
/** A smaller, higher cloud (it leaves room for rain or snow below). */
const CLOUD_HIGH = 'M7 15h10a3.6 3.6 0 0 0 .4-7.17A5.4 5.4 0 0 0 6.5 8.9 3.1 3.1 0 0 0 7 15z';
const cloud = (d: string, fill = true): ReactNode => <path d={d} fill={fill ? 'var(--weather-cloud, transparent)' : 'none'} stroke="currentColor" />;
const drops = (colour: boolean, xs: number[], long = true): ReactNode =>
  xs.map((x) => <path key={x} d={long ? `M${x} 17.5l-1 3` : `M${x} 18v1.2`} stroke={colour ? DROP : 'currentColor'} />);
const flakes = (xs: number[]): ReactNode => xs.map((x) => <path key={x} d={`M${x} 17.5v3M${x - 1.3} 18.3l2.6 1.4M${x - 1.3} 19.7l2.6-1.4`} stroke="currentColor" strokeWidth={1.2} />);

function drawing(code: number, isDay: boolean, colour: boolean): ReactNode {
  switch (iconKindOf(code)) {
    case 'clear':
      return isDay ? sun(12, 12, 4.2, true, colour) : moon(colour);
    case 'partly':
      return (
        <>
          {isDay ? sun(9, 8.5, 3.2, true, colour) : moon(colour, 'M13 9.6A4.6 4.6 0 0 1 7.2 3.8a4.6 4.6 0 1 0 5.8 5.8z')}
          {cloud('M9 20h8.5a3.5 3.5 0 0 0 .4-6.98A5.2 5.2 0 0 0 8.2 14a3.1 3.1 0 0 0 .8 6z')}
        </>
      );
    case 'cloudy':
      return (
        <>
          <path d="M16.5 8.6A4.6 4.6 0 0 0 8 8.9" stroke="currentColor" opacity={0.55} />
          {cloud(CLOUD)}
        </>
      );
    case 'fog':
      return (
        <>
          {cloud('M7 13h10a3.4 3.4 0 0 0 .4-6.78A5.1 5.1 0 0 0 6.6 7.2 2.9 2.9 0 0 0 7 13z')}
          <path d="M4 16.5h16M6 19.5h12" stroke="currentColor" />
        </>
      );
    case 'drizzle':
      return (
        <>
          {cloud(CLOUD_HIGH)}
          {drops(colour, [8.5, 12, 15.5], false)}
        </>
      );
    case 'rain':
    case 'showers':
      return (
        <>
          {iconKindOf(code) === 'showers' && isDay ? sun(17.5, 5.5, 2.2, false, colour) : null}
          {cloud(CLOUD_HIGH)}
          {drops(colour, [9, 12.5, 16])}
        </>
      );
    case 'freezing':
      return (
        <>
          {cloud(CLOUD_HIGH)}
          {drops(colour, [9, 15])}
          {flakes([12])}
        </>
      );
    case 'snow':
      return (
        <>
          {cloud(CLOUD_HIGH)}
          {flakes([8.5, 15.5])}
        </>
      );
    case 'thunder':
      return (
        <>
          {cloud(CLOUD_HIGH)}
          <path d="M12.8 15.5l-2.3 3.6h3l-1.8 3.4" stroke={colour ? SUN : 'currentColor'} />
        </>
      );
  }
}

export function WeatherIcon({ code, isDay, size = 20, colour = false, className, style }: { code: number; isDay: boolean; size?: number | string; colour?: boolean; className?: string; style?: CSSProperties }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      strokeWidth={1.7}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      data-weather-icon={iconKindOf(code)}
      className={`flex-none ${className ?? ''}`}
      style={style}
    >
      {drawing(code, isDay, colour)}
    </svg>
  );
}
