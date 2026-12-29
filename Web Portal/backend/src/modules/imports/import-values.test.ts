import { describe, it, expect } from 'vitest';
import { parseDay, parsePriority, splitList, splitChecklist, splitName, sameText } from './import-values';

describe('import values (3 Dec 2026)', () => {
  it('reads dates in the usual ways (day first), and Excel date numbers', () => {
    expect(parseDay('2026-12-31')).toEqual({ ok: true, day: '2026-12-31' });
    expect(parseDay('31/12/2026')).toEqual({ ok: true, day: '2026-12-31' });
    expect(parseDay('1-2-2027')).toEqual({ ok: true, day: '2027-02-01' });
    expect(parseDay('31.12.2026')).toEqual({ ok: true, day: '2026-12-31' });
    expect(parseDay('31 Dec 2026')).toEqual({ ok: true, day: '2026-12-31' });
    expect(parseDay('31 December 2026')).toEqual({ ok: true, day: '2026-12-31' });
    expect(parseDay('Dec 31, 2026')).toEqual({ ok: true, day: '2026-12-31' });
    expect(parseDay('46387')).toEqual({ ok: true, day: '2026-12-31' });
    expect(parseDay('46387.5')).toEqual({ ok: true, day: '2026-12-31' });
    expect(parseDay('2026-12-31T10:00:00Z')).toEqual({ ok: true, day: '2026-12-31' });
    expect(parseDay('')).toEqual({ ok: true, day: null });
  });

  it('refuses what isn’t a real date, in words', () => {
    expect(parseDay('31/02/2026')).toEqual({ ok: false, problem: '“31/02/2026” isn’t a real date.' });
    expect(parseDay('next week')).toEqual({ ok: false, problem: '“next week” isn’t a date. Use a date such as 2026-12-31 or 31/12/2026.' });
    expect(parseDay('12')).toEqual({ ok: false, problem: '“12” isn’t a date. Use a date such as 2026-12-31 or 31/12/2026.' });
    expect(parseDay('1850-01-01').ok).toBe(false);
  });

  it('reads priorities (Medium is Normal), empty is Normal', () => {
    expect(parsePriority('')).toBe('NORMAL');
    expect(parsePriority('high')).toBe('HIGH');
    expect(parsePriority(' URGENT ')).toBe('URGENT');
    expect(parsePriority('Medium')).toBe('NORMAL');
    expect(parsePriority('low')).toBe('LOW');
    expect(parsePriority('Critical')).toBe('URGENT');
    expect(parsePriority('soon')).toBeNull();
  });

  it('splits lists on commas and semicolons, checklists on lines and semicolons', () => {
    expect(splitList(' a, b;c ,, ')).toEqual(['a', 'b', 'c']);
    expect(splitList('')).toEqual([]);
    expect(splitChecklist('Walk the fence\nPhotograph damage; Order repairs\n\n')).toEqual(['Walk the fence', 'Photograph damage', 'Order repairs']);
    expect(splitChecklist('one, with a comma')).toEqual(['one, with a comma']);
  });

  it('splits a full name into first and last', () => {
    expect(splitName('Amal Haddad')).toEqual({ firstName: 'Amal', lastName: 'Haddad' });
    expect(splitName('  Amal  bint  Haddad ')).toEqual({ firstName: 'Amal', lastName: 'bint Haddad' });
    expect(splitName('Amal')).toEqual({ firstName: 'Amal', lastName: '' });
  });

  it('compares text without case or extra spaces', () => {
    expect(sameText('  Pour  the Slab', 'pour the slab')).toBe(true);
    expect(sameText('Pour slab', 'Pour slabs')).toBe(false);
  });
});

describe('estimated hours (30 Dec 2026)', () => {
  it('a number of hours, or words about what is wrong', async () => {
    const { parseHours } = await import('./import-values');
    expect(['', ' 4 ', '7.5', '0'].map((s) => parseHours(s))).toEqual([{ ok: true, hours: null }, { ok: true, hours: 4 }, { ok: true, hours: 7.5 }, { ok: true, hours: 0 }]);
    for (const bad of ['some', '-1', '100001', '1e3x', '=1+1']) expect(parseHours(bad).ok, bad).toBe(false);
  });
});
