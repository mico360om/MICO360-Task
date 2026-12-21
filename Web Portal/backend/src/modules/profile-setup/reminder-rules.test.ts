import { describe, expect, it } from 'vitest';
import { DEFAULT_POLICY } from '../notify-policy/policy';
import type { DeliveryContext, PersonDeliveryPrefs } from '../notify-policy/delivery';
import { mayRemindNow, reminderDue } from './reminder-rules';

const base = { missing: ['phone'] as const, startedDay: '2026-12-20', lastDay: null, askedDay: null };
const due = (today: string, o: Record<string, unknown> = {}) => reminderDue({ ...base, missing: [...base.missing], ...o }, today);

describe('reminderDue', () => {
  it('first after 3 days, never on the day of the update or the two after it', () => {
    expect(['2026-12-20', '2026-12-21', '2026-12-22'].map((d) => due(d))).toEqual([false, false, false]);
    expect(due('2026-12-23')).toBe(true);
    expect(due('2026-12-30')).toBe(true);
  });
  it('then every 7 days', () => {
    expect(due('2026-12-29', { lastDay: '2026-12-23' })).toBe(false);
    expect(due('2026-12-30', { lastDay: '2026-12-23' })).toBe(true);
  });
  it('never once the profile is complete', () => {
    expect(due('2027-03-01', { missing: [] })).toBe(false);
  });
  it('a birthday an administrator asked for in the last 7 days is not asked for again when it is all that is missing', () => {
    expect(due('2026-12-28', { missing: ['birthday'], askedDay: '2026-12-22' })).toBe(false);
    expect(due('2026-12-29', { missing: ['birthday'], askedDay: '2026-12-22' })).toBe(true);
    expect(due('2026-12-28', { missing: ['photo', 'birthday'], askedDay: '2026-12-22' })).toBe(true);
  });
});

describe('mayRemindNow: the start of a working day, company time', () => {
  // Sun–Thu, 08:00–17:00 in Muscat (UTC+4); 24 Dec is a holiday.
  const ctx = (now: string): DeliveryContext => ({
    now: new Date(now),
    policy: DEFAULT_POLICY,
    calendar: { workingDays: [0, 1, 2, 3, 4], holidays: [{ day: '2026-12-24', name: 'Contoso Day' }] },
    hours: { start: '08:00', end: '17:00' },
    companyZone: 'Asia/Muscat',
    personZone: 'Asia/Muscat',
  });
  const prefs = (o: Partial<PersonDeliveryPrefs> = {}): PersonDeliveryPrefs => ({ muted: [], ...o });
  const ok = (now: string, p = prefs()) => mayRemindNow(ctx(now), p);

  it('from the start of the working day until its end', () => {
    expect(ok('2026-12-23T03:59:00Z')).toBe(false); // 07:59
    expect(ok('2026-12-23T04:00:00Z')).toBe(true); // 08:00
    expect(ok('2026-12-23T12:59:00Z')).toBe(true); // 16:59
    expect(ok('2026-12-23T13:00:00Z')).toBe(false); // 17:00
  });
  it('not on days off or holidays', () => {
    expect(ok('2026-12-25T05:00:00Z')).toBe(false); // Friday
    expect(ok('2026-12-26T05:00:00Z')).toBe(false); // Saturday
    expect(ok('2026-12-24T05:00:00Z')).toBe(false); // holiday
  });
  it('not in the person’s own quiet hours, in their own time zone', () => {
    const quiet = prefs({ quietHours: { mode: 'custom', start: '18:00', end: '10:00', daysOff: true } });
    expect(ok('2026-12-23T05:00:00Z', quiet)).toBe(false); // 09:00
    expect(ok('2026-12-23T06:00:00Z', quiet)).toBe(true); // 10:00
    // Quiet hours off: still only in the company's working time.
    const off = prefs({ quietHours: { mode: 'off', start: '', end: '', daysOff: false } });
    expect(ok('2026-12-23T18:00:00Z', off)).toBe(false);
    expect(ok('2026-12-25T05:00:00Z', off)).toBe(false);
  });
  it('waits while the person has paused their notices, and never when they turned Profile reminders off', () => {
    expect(ok('2026-12-23T05:00:00Z', prefs({ pauseUntil: '2026-12-28T00:00:00Z' }))).toBe(false);
    expect(ok('2026-12-28T05:00:00Z', prefs({ pauseUntil: '2026-12-28T00:00:00Z' }))).toBe(true);
    expect(ok('2026-12-23T05:00:00Z', prefs({ channels: { profileReminders: { bell: false } } }))).toBe(false);
  });
});
