import { describe, expect, it } from 'vitest';
import { fallbackTitleIn, findResultIn, fitIn } from './room-ai-lang';
import type { FindResult } from './room-ai';

// Arabic version, stage E (Dec 2026): Find a room's "what fits" words in the reader's language.

describe('Room AI words in the reader’s language', () => {
  it('what fits, in Arabic; English as it is', () => {
    expect(fitIn('10 seats for 8', 'ar')).toBe('10 مقعدًا لـ 8 أشخاص');
    expect(fitIn('Video call', 'ar')).toBe('مكالمة فيديو');
    expect(fitIn('Your usual building', 'ar')).toBe('المبنى الذي تحجز فيه عادةً');
    expect(fitIn('Something new', 'ar')).toBe('Something new');
    expect(fitIn('10 seats for 8', 'en')).toBe('10 seats for 8');
  });

  it('a found room list', () => {
    const r = { criteria: {}, source: 'simple', note: null, aiAvailable: false, matches: [{ roomId: 'r1', startAt: '', endAt: '', score: 1, fits: ['12 seats for 6', 'Screen'], missing: ['Projector'], room: {} }] } as unknown as FindResult;
    expect(findResultIn(r, 'en')).toBe(r);
    const ar = findResultIn(r, 'ar');
    expect(ar.matches[0]).toMatchObject({ fits: ['12 مقعدًا لـ 6 أشخاص', 'شاشة'], missing: ['جهاز عرض'] });
    expect(r.matches[0]!.fits).toEqual(['12 seats for 6', 'Screen']);
  });

  it('only the fallback titles change, never a person’s own title', () => {
    expect(fallbackTitleIn('Room booking', 'ar')).toBe('حجز قاعة');
    expect(fallbackTitleIn('A repeating meeting', 'ar')).toBe('اجتماع متكرر');
    expect(fallbackTitleIn('Weekly sync', 'ar')).toBe('Weekly sync');
    expect(fallbackTitleIn('Room booking', 'en')).toBe('Room booking');
  });
});
