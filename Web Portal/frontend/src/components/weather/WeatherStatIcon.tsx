/**
 * Weather week (owner, 18 Dec 2026): the small drawings beside today's details in the weather popover — rain chance
 * (a drop), wind, humidity, sunrise, sunset and UV (a sun). SVG in the text colour, never emoji; decorative (the label
 * beside each says what it is).
 */
export type WeatherStat = 'rain' | 'wind' | 'humidity' | 'sunrise' | 'sunset' | 'uv';

const PATHS: Record<WeatherStat, string> = {
  rain: 'M12 3.5c3 3.6 5 6.5 5 9.2a5 5 0 0 1-10 0c0-2.7 2-5.6 5-9.2z',
  wind: 'M3 9h11a3 3 0 1 0-3-3M3 15h15a3 3 0 1 1-3 3M3 12h8',
  humidity: 'M8 4.5c2 2.4 3.3 4.3 3.3 6.1a3.3 3.3 0 0 1-6.6 0c0-1.8 1.3-3.7 3.3-6.1zM16.5 10c1.8 2.1 3 3.8 3 5.4a3 3 0 0 1-6 0c0-1.6 1.2-3.3 3-5.4z',
  sunrise: 'M5 18a7 7 0 0 1 14 0M3 18h18M12 4v5M9 6.5l3-2.5 3 2.5M4.9 11.9l1.4 1M19.1 11.9l-1.4 1',
  sunset: 'M5 18a7 7 0 0 1 14 0M3 18h18M12 4v5M9 6.5l3 2.5 3-2.5M4.9 11.9l1.4 1M19.1 11.9l-1.4 1',
  uv: 'M12 8.5a3.5 3.5 0 1 1 0 7 3.5 3.5 0 0 1 0-7zM12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6l1.4 1.4M17 17l1.4 1.4M5.6 18.4 7 17M17 7l1.4-1.4',
};

export function WeatherStatIcon({ stat, size = 14 }: { stat: WeatherStat; size?: number }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false" className="flex-none">
      <path d={PATHS[stat]} />
    </svg>
  );
}
