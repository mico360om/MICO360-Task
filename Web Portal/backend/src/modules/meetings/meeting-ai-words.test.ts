import { describe, expect, it } from 'vitest';
import { dayFromWords, matchPerson, nextWeekStart, nextWeekday, sameWords, splitTrailingDay } from './meeting-ai-words';

// 2026-12-15 is a Tuesday.
const TUE = '2026-12-15';

describe('dayFromWords', () => {
  it('reads today, tomorrow and weekdays from the meeting day', () => {
    expect(dayFromWords('today', TUE)).toBe(TUE);
    expect(dayFromWords('Tomorrow', TUE)).toBe('2026-12-16');
    expect(dayFromWords('Thursday', TUE)).toBe('2026-12-17');
    expect(dayFromWords('thu', TUE)).toBe('2026-12-17');
    // The same weekday is the next week's.
    expect(dayFromWords('Tuesday', TUE)).toBe('2026-12-22');
  });
  it('reads Arabic day words', () => {
    expect(dayFromWords('الخميس', TUE)).toBe('2026-12-17');
    expect(dayFromWords('غداً', TUE)).toBe('2026-12-16');
    expect(dayFromWords('اليوم', TUE)).toBe(TUE);
    expect(dayFromWords('الأسبوع القادم', TUE)).toBe('2026-12-20');
  });
  it('reads dates', () => {
    expect(dayFromWords('2026-12-20', TUE)).toBe('2026-12-20');
    expect(dayFromWords('20 Dec', TUE)).toBe('2026-12-20');
    expect(dayFromWords('Jan 4', TUE)).toBe('2027-01-04');
    expect(dayFromWords('3/1', TUE)).toBe('2027-01-03');
    expect(dayFromWords('2026-02-30', TUE)).toBeNull();
    expect(dayFromWords('the drawings', TUE)).toBeNull();
  });
  it('next week follows the company week start', () => {
    expect(nextWeekStart(TUE, 0)).toBe('2026-12-20');
    expect(nextWeekStart(TUE, 1)).toBe('2026-12-21');
    expect(nextWeekStart(TUE, 6)).toBe('2026-12-19');
    expect(nextWeekday(TUE, 2)).toBe('2026-12-22');
  });
});

describe('splitTrailingDay', () => {
  it('splits "by Thursday" off a sentence', () => {
    expect(splitTrailingDay('send the drawings by Thursday', TUE)).toEqual({ text: 'send the drawings', day: '2026-12-17' });
    expect(splitTrailingDay('send the drawings, 20 Dec.', TUE)).toEqual({ text: 'send the drawings', day: '2026-12-20' });
    expect(splitTrailingDay('إرسال المخططات قبل الخميس', TUE)).toEqual({ text: 'إرسال المخططات', day: '2026-12-17' });
    expect(splitTrailingDay('review the plan', TUE)).toEqual({ text: 'review the plan', day: null });
    expect(splitTrailingDay('book the crane for next week', TUE).text).toBe('book the crane');
  });
});

describe('matchPerson', () => {
  const people = [
    { id: 'u1', name: 'Omar Haddad', aliases: ['omar.h'] },
    { id: 'u2', name: 'Sara Khan' },
    { id: 'u3', name: 'Sara Lee' },
    { id: 'u4', name: 'أحمد سالم' },
  ];
  it('matches full, first, last names and aliases', () => {
    expect(matchPerson('Omar', people)?.id).toBe('u1');
    expect(matchPerson('@omar.h', people)?.id).toBe('u1');
    expect(matchPerson('Haddad', people)?.id).toBe('u1');
    expect(matchPerson('Sara Khan', people)?.id).toBe('u2');
    expect(matchPerson('Sara K', people)?.id).toBe('u2');
  });
  it('matches Arabic spelling variants', () => {
    expect(matchPerson('احمد', people)?.id).toBe('u4');
  });
  it('gives nobody when it is ambiguous or unknown', () => {
    expect(matchPerson('Sara', people)).toBeNull();
    expect(matchPerson('Layla', people)).toBeNull();
    expect(matchPerson('', people)).toBeNull();
  });
});

describe('sameWords', () => {
  it('ignores case and punctuation', () => {
    expect(sameWords('Send the drawings.', 'send the  drawings')).toBe(true);
    expect(sameWords('Send the drawings', 'Send drawings')).toBe(false);
  });
});
