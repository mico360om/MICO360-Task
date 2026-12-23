import { describe, it, expect } from 'vitest';
import { currentSlot, nextRunAt, nightlyDue, scheduleDue, slotHours, MAX_NIGHTLY_ATTEMPTS, NIGHTLY_HOUR, RETRY_AFTER_MS, type BackupSchedule, type NightlyAttempt } from './nightly-schedule';

const TZ = 'Asia/Muscat';
const muscat = (day: string, hhmm: string) => new Date(`${day}T${hhmm}:00+04:00`);
const due = (now: Date, today: NightlyAttempt[] = [], running = false) => nightlyDue({ now, timeZone: TZ, today, running });
const failed = (hhmm: string, endHhmm = hhmm): NightlyAttempt => ({ status: 'FAILED', startedAt: muscat('2026-10-30', hhmm), finishedAt: muscat('2026-10-30', endHhmm) });

describe('when the nightly backup is due', () => {
  it('runs at 02:00 company time, not before', () => {
    expect(NIGHTLY_HOUR).toBe(2);
    expect(due(muscat('2026-10-30', '01:59'))).toBe(false);
    expect(due(muscat('2026-10-30', '02:00'))).toBe(true);
  });

  it('catches up later the same day when the server was off at 02:00', () => {
    expect(due(muscat('2026-10-30', '09:40'))).toBe(true);
  });

  it('once a day: not again after a good copy today', () => {
    expect(due(muscat('2026-10-30', '03:00'), [{ status: 'OK', startedAt: muscat('2026-10-30', '02:00'), finishedAt: muscat('2026-10-30', '02:01') }])).toBe(false);
  });

  it('not while a backup is being made', () => {
    expect(due(muscat('2026-10-30', '02:10'), [], true)).toBe(false);
    expect(due(muscat('2026-10-30', '02:10'), [{ status: 'RUNNING', startedAt: muscat('2026-10-30', '02:00'), finishedAt: null }])).toBe(false);
  });

  it('after a failure: tries again an hour later, three tries a day at most', () => {
    expect(RETRY_AFTER_MS).toBe(60 * 60 * 1000);
    expect(MAX_NIGHTLY_ATTEMPTS).toBe(3);
    expect(due(muscat('2026-10-30', '02:40'), [failed('02:00', '02:05')])).toBe(false);
    expect(due(muscat('2026-10-30', '03:05'), [failed('02:00', '02:05')])).toBe(true);
    expect(due(muscat('2026-10-30', '09:00'), [failed('02:00'), failed('03:10'), failed('04:20')])).toBe(false);
  });
});

// Backup and recovery (23 Dec 2026): how often, the hour and the day are chosen on Admin → Backups.
describe('the chosen schedule', () => {
  const D = '2026-10-30'; // a Friday
  const on = (schedule: BackupSchedule, now: Date, today: NightlyAttempt[] = [], running = false, timeZone = TZ) => scheduleDue({ now, timeZone, schedule, today, running });
  const ok = (hhmm: string, day = D): NightlyAttempt => ({ status: 'OK', startedAt: muscat(day, hhmm), finishedAt: muscat(day, hhmm) });

  it('the start hours of a day for each choice', () => {
    expect(slotHours({ frequency: 'daily', hour: 2 })).toEqual([2]);
    expect(slotHours({ frequency: 'weekly', hour: 23 })).toEqual([23]);
    expect(slotHours({ frequency: '12h', hour: 2 })).toEqual([2, 14]);
    expect(slotHours({ frequency: '12h', hour: 15 })).toEqual([3, 15]);
    expect(slotHours({ frequency: '6h', hour: 2 })).toEqual([2, 8, 14, 20]);
    expect(slotHours({ frequency: '6h', hour: 23 })).toEqual([5, 11, 17, 23]);
  });

  it('every day: at the chosen hour, once', () => {
    const s: BackupSchedule = { frequency: 'daily', hour: 22, weekDay: 0 };
    expect(on(s, muscat(D, '21:59'))).toBe(false);
    expect(on(s, muscat(D, '22:00'))).toBe(true);
    expect(on(s, muscat(D, '23:30'), [ok('22:00')])).toBe(false);
    // A copy made earlier today under an older choice does not count for tonight's run.
    expect(on(s, muscat(D, '22:00'), [ok('02:00')])).toBe(true);
  });

  it('every 12 hours: twice a day, each run with its own copy and its own three tries', () => {
    const s: BackupSchedule = { frequency: '12h', hour: 2, weekDay: 0 };
    expect(on(s, muscat(D, '01:00'))).toBe(false);
    expect(on(s, muscat(D, '02:00'))).toBe(true);
    expect(on(s, muscat(D, '13:59'), [ok('02:00')])).toBe(false);
    expect(on(s, muscat(D, '14:00'), [ok('02:00')])).toBe(true);
    expect(on(s, muscat(D, '15:00'), [ok('02:00'), ok('14:00')])).toBe(false);
    expect(on(s, muscat(D, '14:00'), [failed('02:00'), failed('03:10'), failed('04:20')])).toBe(true);
    expect(on(s, muscat(D, '17:00'), [failed('14:00'), failed('15:10'), failed('16:20')])).toBe(false);
  });

  it('every 6 hours: four times a day; a server that was off catches up within the run', () => {
    const s: BackupSchedule = { frequency: '6h', hour: 2, weekDay: 0 };
    for (const h of ['02:00', '08:00', '14:00', '20:00']) expect(on(s, muscat(D, h))).toBe(true);
    expect(on(s, muscat(D, '08:30'), [ok('02:00'), ok('08:00')])).toBe(false);
    expect(on(s, muscat(D, '13:10'), [ok('02:00')])).toBe(true); // the 08:00 run was missed
    expect(on(s, muscat(D, '09:00'), [ok('02:00'), failed('08:00', '08:30')])).toBe(false);
    expect(on(s, muscat(D, '09:30'), [ok('02:00'), failed('08:00', '08:30')])).toBe(true);
    expect(on(s, muscat(D, '20:05'), [], true)).toBe(false);
  });

  it('once a week: on the chosen day only', () => {
    const friday: BackupSchedule = { frequency: 'weekly', hour: 2, weekDay: 5 };
    expect(on(friday, muscat(D, '02:00'))).toBe(true);
    expect(on(friday, muscat(D, '01:00'))).toBe(false);
    expect(on(friday, muscat('2026-10-29', '10:00'))).toBe(false);
    expect(on(friday, muscat('2026-10-31', '10:00'))).toBe(false);
    expect(on(friday, muscat(D, '09:00'), [ok('02:00')])).toBe(false);
    expect(on({ ...friday, weekDay: 6 }, muscat('2026-10-31', '02:00'))).toBe(true);
  });

  it('the hour and the day are the company’s, not the server’s', () => {
    const s: BackupSchedule = { frequency: 'weekly', hour: 2, weekDay: 5 };
    // 22:30 UTC on Thursday is 02:30 on Friday in Muscat, 18:30 on Thursday in New York, 04:00 on Friday in Kolkata.
    const now = new Date('2026-10-29T22:30:00Z');
    expect(on(s, now, [], false, 'Asia/Muscat')).toBe(true);
    expect(on(s, now, [], false, 'America/New_York')).toBe(false);
    expect(on(s, now, [], false, 'Asia/Kolkata')).toBe(true);
    expect(on({ ...s, hour: 5 }, now, [], false, 'Asia/Kolkata')).toBe(false);
  });

  it('the run a try belongs to', () => {
    const s: BackupSchedule = { frequency: '12h', hour: 2, weekDay: 0 };
    const tries = [failed('02:00'), failed('14:00')];
    expect(currentSlot({ now: muscat(D, '15:00'), timeZone: TZ, schedule: s, today: tries })).toEqual({ hour: 14, tries: [tries[1]] });
    expect(currentSlot({ now: muscat(D, '01:00'), timeZone: TZ, schedule: s, today: [] })).toBeNull();
  });

  it('says when the next run starts', () => {
    const next = (s: BackupSchedule, now: Date, tz = TZ) => nextRunAt(now, tz, s)?.toISOString();
    expect(next({ frequency: 'daily', hour: 2, weekDay: 0 }, muscat(D, '01:10'))).toBe(muscat(D, '02:00').toISOString());
    expect(next({ frequency: 'daily', hour: 2, weekDay: 0 }, muscat(D, '02:00'))).toBe(muscat('2026-10-31', '02:00').toISOString());
    expect(next({ frequency: '6h', hour: 2, weekDay: 0 }, muscat(D, '09:00'))).toBe(muscat(D, '14:00').toISOString());
    expect(next({ frequency: '12h', hour: 2, weekDay: 0 }, muscat(D, '14:30'))).toBe(muscat('2026-10-31', '02:00').toISOString());
    expect(next({ frequency: 'weekly', hour: 3, weekDay: 0 }, muscat(D, '09:00'))).toBe(muscat('2026-11-01', '03:00').toISOString());
    // A half-hour time zone: 02:00 in Kolkata is 20:30 UTC the day before.
    expect(next({ frequency: 'daily', hour: 2, weekDay: 0 }, new Date('2026-10-30T12:00:00Z'), 'Asia/Kolkata')).toBe('2026-10-30T20:30:00.000Z');
  });
});
