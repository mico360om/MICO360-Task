import { describe, it, expect, afterEach } from 'vitest';
import { act } from '@testing-library/react';
import { setLanguage } from './i18n';
import { clockTime, dayLabel, dayName, daysOf, percentWords, uvLevel, uvWords, windWords } from './weather-details';

// Weather week (owner, 18 Dec 2026): today's details and the 7 days, said on the website — wind in km/h (°C people)
// or mph (°F people), UV in words, sunrise / sunset as the city's own clock time, day names in the language.
afterEach(async () => {
  await act(() => setLanguage('en'));
});

describe('weather details', () => {
  it('wind: km/h for °C, mph for °F (rounded)', () => {
    expect(windWords(12.4, 'C')).toBe('12 km/h');
    expect(windWords(12.4, 'F')).toBe('8 mph');
    expect(windWords(0, 'F')).toBe('0 mph');
  });

  it('UV in words: Low 0–2, Moderate 3–5, High 6–7, Very high 8–10, Extreme 11+ (rounded first)', () => {
    expect([0, 2.4, 2.6, 5, 6, 7.4, 7.6, 10.4, 10.6, 14].map(uvLevel)).toEqual(['low', 'low', 'moderate', 'moderate', 'high', 'high', 'veryHigh', 'veryHigh', 'extreme', 'extreme']);
    expect(uvWords(8.35)).toBe('Very high (8)');
    expect(uvWords(1)).toBe('Low (1)');
    expect(uvWords(11)).toBe('Extreme (11)');
  });

  it('a chance in per cent', () => {
    expect(percentWords(10)).toBe('10%');
    expect(percentWords(0)).toBe('0%');
  });

  it('sunrise / sunset: the city’s clock as written, never moved to another time zone', () => {
    expect(clockTime('06:50')).toBe('6:50');
    expect(clockTime('17:21')).toBe('17:21');
    expect(clockTime('nonsense')).toBeNull();
    expect(clockTime(null)).toBeNull();
    expect(clockTime(undefined)).toBeNull();
  });

  it('day names: "Today", then the short weekday of the place’s date', () => {
    expect(dayLabel('2026-12-18', 0)).toBe('Today');
    expect(dayLabel('2026-12-19', 1)).toBe('Sat');
    expect(dayLabel('2026-12-21', 3)).toBe('Mon');
    expect(dayName('2026-12-21')).toBe('Monday');
  });

  it('the days of a reading: none for an older reading', () => {
    expect(daysOf({})).toEqual([]);
    expect(daysOf({ days: null })).toEqual([]);
    const d = [{ date: '2026-12-18', code: 1, high: 30, low: 20, rainChance: 10 }];
    expect(daysOf({ days: d })).toEqual(d);
  });

  it('in Arabic', async () => {
    await act(() => setLanguage('ar'));
    expect(dayLabel('2026-12-18', 0)).toBe('اليوم');
    expect(dayLabel('2026-12-19', 1)).toBe('السبت');
    expect(windWords(12.4, 'C')).toBe('12 كم/س');
    expect(windWords(12.4, 'F')).toBe('8 ميل/س');
    expect(uvWords(8.35)).toBe('عالية جدًا (8)');
    expect(clockTime('06:50')).toMatch(/6:50/);
    expect(clockTime('06:50')).not.toMatch(/AM/);
  });
});
