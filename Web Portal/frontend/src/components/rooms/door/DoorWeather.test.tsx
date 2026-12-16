import { describe, it, expect, afterEach } from 'vitest';
import { act, render } from '@testing-library/react';
import { DoorScreen } from '../DoorScreen';
import type { DoorStatus } from '../../../api/rooms';
import type { WeatherNow } from '../../../api/weather';
import { DOOR_TEMPLATES } from './door-templates';
import { setLanguage } from '../../../lib/i18n';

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
    expect(w.textContent).toContain('33° / 24°');
    expect(w.getAttribute('aria-label')).toBe('Weather in Muscat, Oman: 31°, Light rain. High 33° · Low 24°');
    expect(w.querySelector('svg[data-weather-icon="rain"]')).not.toBeNull();
    rerender(<DoorScreen status={status} online template={template} orientation="landscape" fixedNow={NOW} weather={null} />);
    expect(container.querySelector('[data-door-weather]')).toBeNull();
  });
});

describe('in the door’s language', () => {
  it('Arabic words', async () => {
    await act(() => setLanguage('ar'));
    const { container } = render(<DoorScreen status={status} online template="classic" orientation="landscape" fixedNow={NOW} weather={weather} />);
    expect(container.querySelector('[data-door-weather]')?.textContent).toContain('مطر خفيف');
  });
});
