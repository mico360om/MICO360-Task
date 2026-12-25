import { describe, it, expect } from 'vitest';
import { currentSlot, failuresToTell, nextRunAt, nightlyDue, scheduleDue, slotHours, MAX_NIGHTLY_ATTEMPTS, NIGHTLY_HOUR, RETRY_AFTER_MS, type BackupSchedule, type NightlyAttempt } from './nightly-schedule';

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

// 25 Dec 2026: every hour, and once a month.
describe('every hour', () => {
  const D = '2026-10-30';
  const s: BackupSchedule = { frequency: 'hourly', hour: 2, weekDay: 0 };
  const run = (status: NightlyAttempt['status'], from: Date, to: Date | null = from): NightlyAttempt => ({ status, startedAt: from, finishedAt: to });
  const on = (now: Date, today: NightlyAttempt[] = [], more: { running?: boolean; lastGood?: NightlyAttempt; underway?: { startedAt: Date; endedAt: Date }; timeZone?: string } = {}) =>
    scheduleDue({ now, timeZone: more.timeZone ?? TZ, schedule: s, today, running: more.running ?? false, lastGood: more.lastGood, underway: more.underway });

  it('one copy each hour, from minute 0, whatever start hour is saved', () => {
    expect(slotHours(s)).toHaveLength(24);
    for (const h of ['00:00', '01:05', '12:59', '23:00']) expect(on(muscat(D, h))).toBe(true);
    expect(on(muscat(D, '12:59'), [run('OK', muscat(D, '12:00'))])).toBe(false);
    expect(on(muscat(D, '13:00'), [run('OK', muscat(D, '12:00'))])).toBe(true);
  });

  it('a failed run is not tried again within its hour: the next hour is the next try, also after three failures', () => {
    const failures = ['09:01', '10:01', '11:01', '12:01'].map((h) => run('FAILED', muscat(D, h)));
    expect(on(muscat(D, '12:59'), failures)).toBe(false);
    expect(on(muscat(D, '13:00'), failures)).toBe(true);
  });

  it('a run that comes while another backup is running is skipped, not made late', () => {
    expect(on(muscat(D, '13:01'), [], { running: true })).toBe(false);
    // Yesterday’s 23:50 run ended at 00:20: the 00:00 run is skipped, the 01:00 run is made.
    const late = run('OK', muscat('2026-10-29', '23:50'), muscat(D, '00:20'));
    expect(on(muscat(D, '00:30'), [], { lastGood: late })).toBe(false);
    expect(on(muscat(D, '01:00'), [], { lastGood: late })).toBe(true);
    // The same for one made by hand, or one still being sent to Google Drive when the hour began.
    const byHand = { startedAt: muscat(D, '12:55'), endedAt: muscat(D, '13:08') };
    expect(on(muscat(D, '13:10'), [], { underway: byHand })).toBe(false);
    expect(on(muscat(D, '14:00'), [], { underway: byHand })).toBe(true);
    // One that began and ended within the hour before changes nothing.
    expect(on(muscat(D, '13:00'), [], { underway: { startedAt: muscat(D, '12:10'), endedAt: muscat(D, '12:20') } })).toBe(true);
  });

  it('when the clocks go back, the hour that comes twice gets a copy each time', () => {
    const first = new Date('2026-11-01T05:05:00Z'); // 01:05 in New York, summer time
    const second = new Date('2026-11-01T06:05:00Z'); // 01:05 again, winter time
    expect(on(second, [run('OK', first)], { timeZone: 'America/New_York' })).toBe(true);
  });

  it('half-hour time zones: the hour is the company’s', () => {
    const now = new Date('2026-10-30T10:29:00Z'); // 15:59 in Kolkata
    const made = run('OK', new Date('2026-10-30T09:31:00Z')); // 15:01
    expect(on(now, [made], { timeZone: 'Asia/Kolkata' })).toBe(false);
    expect(on(new Date('2026-10-30T10:30:00Z'), [made], { timeZone: 'Asia/Kolkata' })).toBe(true);
    expect(nextRunAt(now, 'Asia/Kolkata', s)?.toISOString()).toBe('2026-10-30T10:30:00.000Z');
  });

  it('the next run is the next full hour, also over midnight and the end of a year', () => {
    expect(nextRunAt(muscat(D, '12:00'), TZ, s)).toEqual(muscat(D, '13:00'));
    expect(nextRunAt(muscat('2026-12-31', '23:10'), TZ, s)).toEqual(muscat('2027-01-01', '00:00'));
  });
});

describe('once a month', () => {
  const on15: BackupSchedule = { frequency: 'monthly', hour: 2, weekDay: 0, monthDay: 15 };
  const good = (day: string, hhmm = '02:00'): NightlyAttempt => ({ status: 'OK', startedAt: muscat(day, hhmm), finishedAt: muscat(day, hhmm) });
  const on = (s: BackupSchedule, now: Date, lastGood: NightlyAttempt | null, today: NightlyAttempt[] = [], timeZone = TZ) => scheduleDue({ now, timeZone, schedule: s, today, running: false, lastGood });

  it('on the chosen day from the chosen hour, once', () => {
    const september = good('2026-09-15');
    expect(on(on15, muscat('2026-10-14', '23:59'), september)).toBe(false);
    expect(on(on15, muscat('2026-10-15', '01:59'), september)).toBe(false);
    expect(on(on15, muscat('2026-10-15', '02:00'), september)).toBe(true);
    expect(on(on15, muscat('2026-10-15', '03:00'), good('2026-10-15'), [good('2026-10-15')])).toBe(false);
    expect(on(on15, muscat('2026-11-14', '12:00'), good('2026-10-15'))).toBe(false);
    expect(on(on15, muscat('2026-11-15', '02:00'), good('2026-10-15'))).toBe(true);
  });

  it('the server was off on the day: the copy is made when it is back, also in the next month', () => {
    expect(on(on15, muscat('2026-10-19', '00:10'), good('2026-09-15'))).toBe(true);
    expect(on({ ...on15, monthDay: 28 }, muscat('2027-01-03', '09:00'), good('2026-11-28'))).toBe(true);
    expect(on({ ...on15, monthDay: 28 }, muscat('2027-01-03', '09:00'), good('2026-12-29'))).toBe(false);
    // On the day itself but before the hour, a copy from the day before belongs to the run before.
    expect(on(on15, muscat('2026-10-15', '02:00'), good('2026-10-14', '23:00'))).toBe(true);
  });

  it('a copy made earlier under another choice counts for the month', () => {
    // Changed from once a day to once a month on 20 October: the last copy is from that morning.
    expect(on(on15, muscat('2026-10-20', '12:00'), good('2026-10-20'))).toBe(false);
  });

  it('three tries a day, an hour apart, and again the next day until one works', () => {
    const f = (day: string, h: string): NightlyAttempt => ({ status: 'FAILED', startedAt: muscat(day, h), finishedAt: muscat(day, h) });
    const last = good('2026-09-28');
    const s = { ...on15, monthDay: 28, hour: 21 };
    expect(on(s, muscat('2026-10-28', '21:30'), last, [f('2026-10-28', '21:00')])).toBe(false);
    expect(on(s, muscat('2026-10-28', '22:00'), last, [f('2026-10-28', '21:00')])).toBe(true);
    const three = [f('2026-10-28', '21:00'), f('2026-10-28', '22:00'), f('2026-10-28', '23:00')];
    expect(on(s, muscat('2026-10-28', '23:59'), last, three)).toBe(false);
    expect(on(s, muscat('2026-10-29', '00:05'), last, [])).toBe(true);
  });

  it('the day is the company’s, not the server’s', () => {
    const now = new Date('2026-10-14T22:30:00Z'); // 02:30 on the 15th in Muscat, 18:30 on the 14th in New York
    expect(on(on15, now, good('2026-09-16'))).toBe(true);
    expect(on(on15, now, good('2026-09-16'), [], 'America/New_York')).toBe(false);
  });

  it('says when the next run starts, more than a week ahead, over month and year ends', () => {
    const next = (s: BackupSchedule, now: Date, tz = TZ) => nextRunAt(now, tz, s)?.toISOString();
    expect(next(on15, muscat('2026-10-15', '01:00'))).toBe(muscat('2026-10-15', '02:00').toISOString());
    expect(next(on15, muscat('2026-10-15', '02:00'))).toBe(muscat('2026-11-15', '02:00').toISOString());
    expect(next({ ...on15, monthDay: 1, hour: 0 }, muscat('2026-12-01', '00:00'))).toBe(muscat('2027-01-01', '00:00').toISOString());
    expect(next({ ...on15, monthDay: 1, hour: 0 }, muscat('2026-10-31', '23:50'))).toBe(muscat('2026-11-01', '00:00').toISOString());
    expect(next({ ...on15, monthDay: 28, hour: 23 }, muscat('2027-01-28', '23:00'))).toBe(muscat('2027-02-28', '23:00').toISOString());
    // The clocks go forward on 8 March 2026 in New York: 02:00 doesn’t exist, the run starts at 03:00.
    expect(next({ ...on15, monthDay: 8 }, new Date('2026-02-20T12:00:00Z'), 'America/New_York')).toBe('2026-03-08T07:00:00.000Z');
    // No month day saved (it can’t happen from the page): the 1st.
    expect(next({ frequency: 'monthly', hour: 2, weekDay: 0 }, muscat('2026-10-15', '02:00'))).toBe(muscat('2026-11-01', '02:00').toISOString());
  });

  it('each next run is due when it comes: every day of two years, in four time zones', () => {
    for (const timeZone of [TZ, 'Asia/Kolkata', 'America/New_York', 'Pacific/Auckland']) {
      for (const monthDay of [1, 28]) {
        const s: BackupSchedule = { frequency: 'monthly', hour: 23, weekDay: 0, monthDay };
        let at = new Date('2026-01-10T12:00:00Z');
        for (let i = 0; i < 24; i += 1) {
          const next = nextRunAt(at, timeZone, s)!;
          const last: NightlyAttempt = { status: 'OK', startedAt: at, finishedAt: at };
          expect(next.getTime() - at.getTime()).toBeLessThanOrEqual(31.1 * 24 * 60 * 60 * 1000);
          expect(scheduleDue({ now: new Date(next.getTime() - 60_000), timeZone, schedule: s, today: [], running: false, lastGood: last })).toBe(false);
          expect(scheduleDue({ now: next, timeZone, schedule: s, today: [], running: false, lastGood: last })).toBe(true);
          at = next;
        }
      }
    }
  });
});

describe('telling about failures when each run has one try (hourly, monthly)', () => {
  type Row = Parameters<typeof failuresToTell>[0][number];
  const row = (status: Row['status'], day: string, hhmm: string, trigger: Row['trigger'] = 'NIGHTLY'): Row => ({ status, trigger, startedAt: muscat(day, hhmm) });
  const failures = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => row('FAILED', '2026-10-30', `${String(to - i).padStart(2, '0')}:00`));

  it('at the third failure in a row, then once each new day while it lasts', () => {
    expect(failuresToTell(failures(9, 10), TZ)).toBe(false);
    expect(failuresToTell(failures(9, 11), TZ)).toBe(true);
    expect(failuresToTell(failures(9, 12), TZ)).toBe(false);
    expect(failuresToTell([row('FAILED', '2026-10-31', '00:00'), ...failures(9, 23)], TZ)).toBe(true);
    expect(failuresToTell([row('FAILED', '2026-10-31', '01:00'), row('FAILED', '2026-10-31', '00:00'), ...failures(9, 23)], TZ)).toBe(false);
  });

  it('any good copy starts the count again; copies made by hand that failed are told on their own', () => {
    expect(failuresToTell([...failures(10, 11), row('OK', '2026-10-30', '09:30', 'MANUAL'), ...failures(6, 9)], TZ)).toBe(false);
    expect(failuresToTell([row('FAILED', '2026-10-30', '11:00'), row('FAILED', '2026-10-30', '10:30', 'MANUAL'), row('FAILED', '2026-10-30', '10:00')], TZ)).toBe(false);
  });
});
