import { describe, it, expect, afterEach, vi } from 'vitest';
import { act, render } from '@testing-library/react';
import { DoorScreen } from '../DoorScreen';
import type { DoorStatus } from '../../../api/rooms';
import type { WeatherNow } from '../../../api/weather';
import { DOOR_TEMPLATES } from './door-templates';
import { setLanguage } from '../../../lib/i18n';
import { allDaysFit } from './DoorWeatherDays';
import { DoorWeather } from './DoorWeather';

// Weather (owner, 16 Dec 2026): every door design shows the weather by its clock — icon, temperature (°C), the
// weather in words and today's high and low — and nothing at all when there is no reading (off, no city, failed).
const NOW = new Date('2027-01-12T06:10:00.000Z');
const status: DoorStatus = {
  room: { id: 'r1', name: 'Meeting Room 01', label: 'Meeting Room 01 · Muscat HQ', colour: null, timeZone: 'Asia/Muscat', capacity: 12, seatingStyle: 'BOARDROOM', floor: '2', equipment: [], coverUrl: null, floorPlanUrl: null },
  door: { bookNow: true, checkIn: true, endEarly: true, extend: true, identify: 'ANYONE', checkInGrace: 10 },
  now: NOW.toISOString(),
  state: 'FREE',
  current: null,
  next: null,
  today: [],
  bookNow: [15, 30],
  bookNowUntil: null,
  checkInId: null,
  extend: [],
};
const weather: WeatherNow = { place: 'Muscat, Oman', temperature: 30.6, code: 61, isDay: true, high: 33.4, low: 24.2, observedAt: NOW.toISOString(), stale: false };

// Weather week (owner, 18 Dec 2026): a strip of the coming days under the line (2027-01-12 is a Tuesday).
const DAYS = ['2027-01-12', '2027-01-13', '2027-01-14', '2027-01-15', '2027-01-16', '2027-01-17', '2027-01-18'].map((date, i) => ({ date, code: [61, 2, 3, 0, 80, 95, 1][i]!, high: 33.4 - i, low: 24.2 - i, rainChance: 40 }));
const week: WeatherNow = { ...weather, feelsLike: 35, humidity: 60, wind: 14, rainChance: 40, uv: 9, sunrise: '06:50', sunset: '17:21', days: DAYS };

afterEach(async () => {
  await act(() => setLanguage('en'));
});

describe.each(DOOR_TEMPLATES)('the %s design', (template) => {
  it('shows the weather by the clock (landscape), and nothing without a reading', () => {
    const { container, rerender } = render(<DoorScreen status={status} online template={template} orientation="landscape" fixedNow={NOW} weather={weather} />);
    const w = container.querySelector('[data-door-weather]') as HTMLElement;
    expect(w).not.toBeNull();
    expect(w.textContent).toContain('31°');
    expect(w.textContent).toContain('Light rain');
    // Simple (owner, 18 Dec 2026): no 7 days to show → today only, bigger — high / low on a line of its own.
    expect(w.hasAttribute('data-door-weather-today')).toBe(true);
    expect(w.querySelector('[data-door-weather-range]')?.textContent?.replace(/[\u2066-\u2069]/g, '')).toBe('H 33° · L 24°');
    expect(w.getAttribute('aria-label')).toBe('Weather in Muscat, Oman: 31°, Light rain. High 33° · Low 24°');
    expect(w.querySelector('svg[data-weather-icon="rain"]')).not.toBeNull();
    rerender(<DoorScreen status={status} online template={template} orientation="landscape" fixedNow={NOW} weather={null} />);
    expect(container.querySelector('[data-door-weather]')).toBeNull();
  });
});

describe.each(DOOR_TEMPLATES)('the %s design: the coming days', (template) => {
  it.each(['landscape', 'portrait'] as const)('%s: day name, icon, high / low — no extras', (orientation) => {
    const { container } = render(<DoorScreen status={status} online template={template} orientation={orientation} fixedNow={NOW} weather={week} />);
    const strip = container.querySelector('[data-door-weather-days]') as HTMLElement;
    expect(strip).not.toBeNull();
    const cells = [...strip.querySelectorAll('[data-door-day]')];
    expect(cells).toHaveLength(7);
    expect(cells.map((c) => c.querySelector('[data-door-day-name]')?.textContent)).toEqual(['Today', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun', 'Mon']);
    expect(cells[1]!.querySelector('[data-door-day-high]')?.textContent).toBe('32°');
    expect(cells[1]!.querySelector('[data-door-day-low]')?.textContent).toBe('23°');
    expect(cells[1]!.querySelector('svg[data-weather-icon="partly"]')).not.toBeNull();
    // With the week, the line keeps today's high / low beside it.
    expect(container.querySelector('[data-door-weather]')?.textContent).toContain('33° / 24°');
    expect(container.querySelector('[data-door-weather-today]')).toBeNull();
    // Read from a distance: no rain chance, no today's extras on a door.
    expect(strip.textContent).not.toContain('%');
    expect(container.textContent).not.toContain('Feels like');
    expect(container.textContent).not.toContain('km/h');
  });
});

describe('the coming days on a door', () => {
  it('no days (a reading from before): today only, no strip', () => {
    const { container } = render(<DoorScreen status={status} online template="classic" orientation="landscape" fixedNow={NOW} weather={weather} />);
    expect(container.querySelector('[data-door-weather-today]')).not.toBeNull();
    expect(container.querySelector('[data-door-weather-days]')).toBeNull();
  });

  it('no height to spare (a template says so, or a phone-sized screen): today on one compact line, no extra row', () => {
    const { container } = render(<DoorWeather ctl={{ weather: week, now: NOW }} week={false} />);
    expect(container.querySelector('[data-door-weather-today]')).toBeNull();
    expect(container.querySelector('[data-door-day]')).toBeNull();
    expect(container.querySelector('[data-door-weather]')?.textContent).toContain('33° / 24°');
    vi.stubGlobal('matchMedia', (q: string) => ({ matches: q.includes('37.49em'), media: q, onchange: null, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {}, dispatchEvent: () => false }) as MediaQueryList);
    try {
      const phone = render(<DoorWeather ctl={{ weather: week, now: NOW }} />);
      expect(phone.container.querySelector('[data-door-weather-today]')).toBeNull();
      expect(phone.container.querySelector('[data-door-day]')).toBeNull();
      expect(phone.container.querySelector('[data-door-weather]')?.textContent).toContain('33° / 24°');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('a template turning the week off and on again (its screen measured) draws without error', () => {
    const { container, rerender } = render(<DoorWeather ctl={{ weather: week, now: NOW }} />);
    rerender(<DoorWeather ctl={{ weather: week, now: NOW }} week={false} />);
    expect(container.querySelector('[data-door-day]')).toBeNull();
    rerender(<DoorWeather ctl={{ weather: week, now: NOW }} />);
    expect(container.querySelectorAll('[data-door-day]')).toHaveLength(7);
  });

  it('all 7 days on one row, or none (never a part of the week)', () => {
    expect(allDaysFit([10, 10, 10, 10, 10, 10, 10])).toBe(true);
    expect(allDaysFit([10, 10, 10, 10, 10, 10, 60])).toBe(false);
    expect(allDaysFit([10, 10, 10, 10, 60, 60, 60])).toBe(false);
    expect(allDaysFit([10, 10, 10, 10, 10, 10])).toBe(false);
    expect(allDaysFit([])).toBe(false);
  });

  it.each(DOOR_TEMPLATES)('%s: when the 7 days do not fit on one row — today only, bigger (no part of the week)', (template) => {
    // Only 4 days on the first row.
    const top = vi.spyOn(HTMLElement.prototype, 'offsetTop', 'get').mockImplementation(function (this: HTMLElement) {
      const i = this.parentElement ? [...this.parentElement.children].indexOf(this) : 0;
      return this.hasAttribute('data-door-day') && i >= 4 ? 60 : 10;
    });
    try {
      const { container } = render(<DoorScreen status={status} online template={template} orientation="landscape" fixedNow={NOW} weather={week} />);
      expect(container.querySelector('[data-door-day]')).toBeNull();
      expect(container.querySelector('[data-door-weather-days]')).toBeNull();
      const w = container.querySelector('[data-door-weather-today]') as HTMLElement;
      expect(w.querySelector('svg[data-weather-icon="rain"]')).not.toBeNull();
      expect(w.textContent).toContain('31°');
      expect(w.querySelector('[data-door-weather-range]')?.textContent?.replace(/[\u2066-\u2069]/g, '')).toBe('H 33° · L 24°');
      expect(w.getAttribute('aria-label')).toBe('Weather in Muscat, Oman: 31°, Light rain. High 33° · Low 24°');
    } finally {
      top.mockRestore();
    }
  });

  it('drawn for the city’s actual today: a reading from before the city’s midnight drops yesterday', () => {
    // NOW is 10:10 on 12 Jan in Muscat (UTC+4); the reading's first day is the 11th.
    const days = ['2027-01-11', ...DAYS.map((d) => d.date).slice(0, 6)].map((date, i) => ({ date, code: 2, high: 40 - i, low: 30 - i, rainChance: 10, uv: 5, sunrise: '06:50', sunset: '17:30' }));
    const held: WeatherNow = { ...week, high: 40, low: 30, days, utcOffsetSeconds: 14400, observedAt: '2027-01-11T19:55:00.000Z' };
    const { container } = render(<DoorScreen status={status} online template="classic" orientation="landscape" fixedNow={NOW} weather={held} />);
    // Yesterday dropped leaves 6 days: not the whole week, so today only — with the 12th's high / low.
    expect(container.querySelector('[data-door-day]')).toBeNull();
    expect(container.querySelector('[data-door-weather-range]')?.textContent?.replace(/[\u2066-\u2069]/g, '')).toBe('H 39° · L 29°');
  });

  it('Arabic day names', async () => {
    await act(() => setLanguage('ar'));
    const { container } = render(<DoorScreen status={status} online template="classic" orientation="landscape" fixedNow={NOW} weather={week} />);
    const names = [...container.querySelectorAll('[data-door-day-name]')].map((n) => n.textContent);
    expect(names[0]).toBe('اليوم');
    expect(names[1]).toBe('الأربعاء');
  });
});

describe('in the door’s language', () => {
  it('Arabic words', async () => {
    await act(() => setLanguage('ar'));
    const { container } = render(<DoorScreen status={status} online template="classic" orientation="landscape" fixedNow={NOW} weather={weather} />);
    expect(container.querySelector('[data-door-weather]')?.textContent).toContain('مطر خفيف');
    expect(container.querySelector('[data-door-weather-range]')?.textContent?.replace(/[\u2066-\u2069]/g, '')).toBe('العظمى 33° · الصغرى 24°');
    // Each temperature kept left to right inside the Arabic (else it reads °33).
    expect(container.querySelector('[data-door-weather-range]')?.textContent).toContain('\u206633°\u2069');
  });
});
