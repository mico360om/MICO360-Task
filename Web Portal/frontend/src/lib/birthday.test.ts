import { describe, expect, it } from 'vitest';
import { birthdayProblem, birthdayProblemSoFar, savableBirthday } from './birthday';

const d = (day: number | null, month: number | null, year = '') => ({ day, month, year });
const NONE = { year: null };
const can = (draft: ReturnType<typeof d>, saved: { year: number | null } = NONE) => savableBirthday(draft, saved, 2026);

describe('savableBirthday: a date that saves by itself is never held back by its year', () => {
  it('waits for both the day and the month', () => {
    expect(can(d(null, null))).toBeNull();
    expect(can(d(14, null))).toBeNull();
    expect(can(d(null, 3, '1990'))).toBeNull();
    expect(can(d(14, 3))).toEqual({ day: 14, month: 3, year: null });
  });
  it('a year half typed, too old or in the future: the date goes, with the year saved before', () => {
    for (const year of ['1', '19', '199', '1899', '2027', '9999']) {
      expect(can(d(14, 3, year)), year).toEqual({ day: 14, month: 3, year: null });
      expect(can(d(14, 3, year), { year: 1990 }), year).toEqual({ day: 14, month: 3, year: 1990 });
    }
    expect(can(d(14, 3, '1990'))).toEqual({ day: 14, month: 3, year: 1990 });
    expect(can(d(14, 3, ' 2026 '))).toEqual({ day: 14, month: 3, year: 2026 });
  });
  it('an emptied year is taken away', () => {
    expect(can(d(14, 3, ''), { year: 1990 })).toEqual({ day: 14, month: 3, year: null });
  });
  it('29 February: kept without a year, with a leap year, and even when the typed year has none', () => {
    expect(can(d(29, 2))).toEqual({ day: 29, month: 2, year: null });
    expect(can(d(29, 2, '1992'))).toEqual({ day: 29, month: 2, year: 1992 });
    expect(can(d(29, 2, '1991'))).toEqual({ day: 29, month: 2, year: null });
    expect(can(d(29, 2, '1900'))).toEqual({ day: 29, month: 2, year: null });
    // Their saved year has no 29 February: nothing is thrown away, they choose.
    expect(can(d(29, 2, '1990'), { year: 1990 })).toBeNull();
    // … but a year they are changing never holds the date back.
    expect(can(d(29, 2, '1991'), { year: 1990 })).toEqual({ day: 29, month: 2, year: null });
  });
  it('a day the month doesn’t have is never sent', () => {
    expect(can(d(31, 4))).toBeNull();
    expect(can(d(30, 2, '1992'))).toBeNull();
  });
});

describe('birthdayProblem', () => {
  it('says what is wrong, and nothing about an empty form', () => {
    expect(birthdayProblem(null, null, null, 2026)).toBeNull();
    expect(birthdayProblem(3, null, null, 2026)).toBe('Choose a day.');
    expect(birthdayProblem(null, 14, null, 2026)).toBe('Choose a month.');
    expect(birthdayProblem(4, 31, null, 2026)).toBe('April has only 30 days.');
    expect(birthdayProblem(3, 14, 99, 2026)).toBe('Enter a year between 1900 and 2026, or leave it empty.');
    expect(birthdayProblem(2, 29, 1991, 2026)).toBe('29 February 1991 isn’t a real date.');
    expect(birthdayProblem(2, 29, 2000, 2026)).toBeNull();
  });
  it('while typing: only once the whole year is there', () => {
    expect(birthdayProblemSoFar(d(14, 3, '19'), 2026)).toBeNull();
    expect(birthdayProblemSoFar(d(null, 3, '1850'), 2026)).toBeNull();
    expect(birthdayProblemSoFar(d(14, 3, '1850'), 2026)).toMatch(/between 1900 and 2026/);
    expect(birthdayProblemSoFar(d(29, 2, '1991'), 2026)).toMatch(/isn’t a real date/);
    expect(birthdayProblemSoFar(d(29, 2, '1992'), 2026)).toBeNull();
  });
});
