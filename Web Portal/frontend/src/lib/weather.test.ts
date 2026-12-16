import { describe, it, expect, afterEach } from 'vitest';
import { act } from '@testing-library/react';
import { setLanguage } from './i18n';
import { conditionWords, degrees, degreesWithUnit, highLow, highLowShort, iconKindOf, inUnit } from './weather';

// Weather (owner, 16 Dec 2026): WMO codes in words (English and Arabic) and icons; °C from the server, °F on request.
afterEach(async () => {
  await act(() => setLanguage('en'));
});

describe('weather words and icons', () => {
  it('names every Open-Meteo code', () => {
    expect([0, 1, 2, 3, 45, 61, 63, 65, 71, 80, 95, 96].map(conditionWords)).toEqual([
      'Clear', 'Mainly clear', 'Partly cloudy', 'Overcast', 'Fog', 'Light rain', 'Rain', 'Heavy rain', 'Light snow', 'Light showers', 'Thunderstorm', 'Thunderstorm with hail',
    ]);
    expect(conditionWords(1234)).toBe('Cloudy');
  });

  it('draws a fitting icon', () => {
    expect([0, 2, 3, 48, 53, 56, 63, 75, 81, 99, 7].map(iconKindOf)).toEqual(['clear', 'partly', 'cloudy', 'fog', 'drizzle', 'freezing', 'rain', 'snow', 'showers', 'thunder', 'cloudy']);
  });

  it('every condition has Arabic, distinct from the “Clear” of a filter', async () => {
    await act(() => setLanguage('ar'));
    for (const code of [0, 1, 2, 3, 45, 48, 51, 53, 55, 56, 61, 63, 65, 66, 71, 73, 75, 77, 80, 81, 82, 85, 95, 96, 1234]) {
      expect(conditionWords(code), String(code)).not.toMatch(/[A-Za-z]/);
    }
    expect(conditionWords(0)).toBe('صافٍ');
  });
});

describe('temperatures', () => {
  it('°C as sent, °F converted; whole degrees, never -0', () => {
    expect(inUnit(31.4, 'C')).toBe(31);
    expect(inUnit(31.4, 'F')).toBe(89);
    expect(inUnit(-0.3, 'C')).toBe(0);
    expect(Object.is(inUnit(-0.3, 'C'), -0)).toBe(false);
    expect(inUnit(-40, 'F')).toBe(-40);
  });

  it('says them short and with the unit, and today’s high and low', () => {
    expect(degrees(31.4, 'C')).toBe('31°');
    expect(degreesWithUnit(31.4, 'F')).toBe('89°F');
    expect(highLow(33.2, 24.6, 'C')).toBe('High 33° · Low 25°');
    expect(highLowShort(33.2, 24.6, 'F')).toBe('92° / 76°');
    expect(highLow(null, 24, 'C')).toBeNull();
  });
});
