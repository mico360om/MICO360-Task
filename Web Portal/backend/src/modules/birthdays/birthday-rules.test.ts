import { describe, expect, it } from 'vitest';
import { birthdayText, checkBirthday, companyDayAndHour, endOfDay, isBirthdayOn, markOf, parseBirthdayCell, upcomingWithin } from './birthday-rules';

const NOW = new Date('2026-12-20T10:00:00Z');

describe('checkBirthday', () => {
  it('takes a day and month, the year optional', () => {
    expect(checkBirthday({ month: 3, day: 15 }, NOW)).toEqual({ ok: true, value: { month: 3, day: 15, year: null } });
    expect(checkBirthday({ month: 3, day: 15, year: 1990 }, NOW)).toEqual({ ok: true, value: { month: 3, day: 15, year: 1990 } });
    expect(checkBirthday({ month: 2, day: 29 }, NOW)).toEqual({ ok: true, value: { month: 2, day: 29, year: null } });
    expect(checkBirthday({ month: 2, day: 29, year: 1992 }, NOW)).toMatchObject({ ok: true });
  });
  it('refuses days a month does not have, odd years and non-numbers', () => {
    for (const bad of [{ month: 4, day: 31 }, { month: 2, day: 30 }, { month: 13, day: 1 }, { month: 0, day: 1 }, { month: 1, day: 0 }, { month: 1.5, day: 2 }, { month: '3', day: 1 }, { month: 2, day: 29, year: 2023 }, { month: 1, day: 1, year: 1899 }, { month: 1, day: 1, year: 2027 }])
      expect(checkBirthday(bad, NOW), JSON.stringify(bad)).toMatchObject({ ok: false });
    expect((checkBirthday({ month: 4, day: 31 }, NOW) as { problem: string }).problem).toBe('April has only 30 days.');
    expect((checkBirthday({ month: 2, day: 29, year: 2023 }, NOW) as { problem: string }).problem).toBe('29 February 2023 isn’t a real date.');
  });
});

describe('parseBirthdayCell', () => {
  const ok = (cell: string) => parseBirthdayCell(cell, NOW);
  it('reads the usual ways of writing a birthday (day first)', () => {
    expect(ok('15/03')).toEqual({ ok: true, value: { month: 3, day: 15, year: null } });
    expect(ok('15-3')).toEqual({ ok: true, value: { month: 3, day: 15, year: null } });
    expect(ok('15 March')).toEqual({ ok: true, value: { month: 3, day: 15, year: null } });
    expect(ok('march 15')).toEqual({ ok: true, value: { month: 3, day: 15, year: null } });
    expect(ok('15 Mar 1990')).toEqual({ ok: true, value: { month: 3, day: 15, year: 1990 } });
    expect(ok('15/03/1990')).toEqual({ ok: true, value: { month: 3, day: 15, year: 1990 } });
    expect(ok('1990-03-15')).toEqual({ ok: true, value: { month: 3, day: 15, year: 1990 } });
    expect(ok('1990-03-15T00:00:00.000Z')).toEqual({ ok: true, value: { month: 3, day: 15, year: 1990 } });
    expect(ok('--03-15')).toEqual({ ok: true, value: { month: 3, day: 15, year: null } });
    // An Excel date number (15 March 1990).
    expect(ok('32947')).toEqual({ ok: true, value: { month: 3, day: 15, year: 1990 } });
    expect(ok('29 Feb')).toEqual({ ok: true, value: { month: 2, day: 29, year: null } });
  });
  it('says what is wrong', () => {
    for (const bad of ['31/04', '30 February', '29/02/2023', 'soon', '15/03/1899', '1/1/2030', '99'])
      expect(ok(bad), bad).toMatchObject({ ok: false });
    expect((ok('soon') as { problem: string }).problem).toBe('“soon” isn’t a birthday. Use a day and month such as 15 March or 15/03.');
  });
});

describe('the birthday’s day', () => {
  it('29 February is kept on 28 February in a year without one', () => {
    expect(isBirthdayOn({ month: 2, day: 29 }, '2027-02-28')).toBe(true);
    expect(isBirthdayOn({ month: 2, day: 29 }, '2028-02-28')).toBe(false);
    expect(isBirthdayOn({ month: 2, day: 29 }, '2028-02-29')).toBe(true);
    expect(isBirthdayOn({ month: 2, day: 28 }, '2027-02-28')).toBe(true);
    expect(isBirthdayOn({ month: 3, day: 15 }, '2027-03-15')).toBe(true);
    expect(isBirthdayOn({ month: 3, day: 15 }, '2027-03-16')).toBe(false);
  });
  it('the company’s day, year and hour', () => {
    expect(companyDayAndHour(new Date('2026-12-20T03:59:00Z'), 'Asia/Muscat')).toEqual({ day: '2026-12-20', year: 2026, hour: 7 });
    expect(companyDayAndHour(new Date('2026-12-20T04:00:00Z'), 'Asia/Muscat')).toEqual({ day: '2026-12-20', year: 2026, hour: 8 });
    expect(companyDayAndHour(new Date('2026-12-31T21:00:00Z'), 'Asia/Muscat')).toEqual({ day: '2027-01-01', year: 2027, hour: 1 });
  });
  it('a day ends at the company’s midnight', () => {
    expect(endOfDay('2026-12-20', 'Asia/Muscat').toISOString()).toBe('2026-12-20T20:00:00.000Z');
  });
  it('the next birthday within N days, across the year’s end', () => {
    expect(upcomingWithin({ month: 1, day: 3 }, '2026-12-28', 30)).toBe('2027-01-03');
    expect(upcomingWithin({ month: 12, day: 28 }, '2026-12-28', 30)).toBe('2026-12-28');
    expect(upcomingWithin({ month: 12, day: 27 }, '2026-12-28', 30)).toBeNull();
    expect(upcomingWithin({ month: 2, day: 29 }, '2027-02-20', 30)).toBe('2027-02-28');
  });
});

describe('close circle and words', () => {
  it('the first mark that applies', () => {
    expect(markOf({ reportsToRecipient: true, sameTeam: true, sameDepartment: true })).toBe('reportsToYou');
    expect(markOf({ reportsToRecipient: false, sameTeam: true, sameDepartment: true })).toBe('team');
    expect(markOf({ reportsToRecipient: false, sameTeam: false, sameDepartment: true })).toBe('department');
    expect(markOf({ reportsToRecipient: false, sameTeam: false, sameDepartment: false })).toBeNull();
  });
  it('a birthday in words', () => {
    expect(birthdayText({ month: 3, day: 15, year: 1990 }, 'en')).toBe('15 March');
    expect(birthdayText({ month: 3, day: 15, year: 1990 }, 'en', true)).toBe('15 March 1990');
    expect(birthdayText({ month: 3, day: 15, year: null }, 'ar')).toBe('15 مارس');
  });
});

describe('review fixes (20 Dec)', () => {
  it('an Excel date in the current year keeps no year; 29 Feb joins 28 Feb in other years', async () => {
    const { parseBirthdayCell, birthdaysOn } = await import('./birthday-rules');
    const now = new Date('2026-12-20T10:00:00Z');
    const r = parseBirthdayCell('2026-03-15', now);
    expect(r).toEqual({ ok: true, value: { month: 3, day: 15, year: null } });
    expect(parseBirthdayCell('15/03/1990', now)).toEqual({ ok: true, value: { month: 3, day: 15, year: 1990 } });
    expect(birthdaysOn('2027-02-28')).toEqual([{ month: 2, day: 28 }, { month: 2, day: 29 }]);
    expect(birthdaysOn('2028-02-28')).toEqual([{ month: 2, day: 28 }]);
  });
});

describe('the birthday messages read in Arabic (server catalog)', () => {
  it('each problem a person can see is translated, the month included', async () => {
    const { translateText } = await import('../../lib/server-i18n');
    const now = new Date('2026-12-20T10:00:00Z');
    const problems = [
      checkBirthday({ month: 4, day: 31 }, now),
      checkBirthday({ month: 2, day: 29, year: 2023 }, now),
      checkBirthday({ month: 3, day: 15, year: 1800 }, now),
      parseBirthdayCell('soon', now),
    ].map((r) => (r.ok ? '' : r.problem));
    const ar = problems.map((p) => translateText(p, 'ar'));
    ar.forEach((t, i) => expect(t, problems[i]).not.toBe(problems[i]));
    expect(ar[0]).toContain('أبريل');
  });
});
