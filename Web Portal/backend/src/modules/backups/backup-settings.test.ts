import { describe, it, expect } from 'vitest';
import { backupSettingsInput, backupSettingsSchema, createBackupSettingsStore, defaultBackupSettings, readBackupSettings, spaceEstimate } from './backup-settings';

const memory = (start?: unknown) => {
  let value = start;
  return { read: async () => value, write: async (v: unknown) => void (value = v), peek: () => value };
};

describe('backup settings', () => {
  it('with nothing saved everything is as before: every day at 02:00, 7 + 4 + 3 kept, success quiet', async () => {
    expect(await createBackupSettingsStore(memory()).read()).toEqual({
      automatic: true,
      frequency: 'daily',
      hour: 2,
      weekDay: 0,
      keepDaily: 7,
      keepWeekly: 4,
      keepManual: 3,
      driveCopy: true,
      notifySuccess: false,
      monthDay: 1,
      keepHourly: 24,
      keepMonthly: 0,
    });
  });

  it('BACKUP_NIGHTLY=false is the starting value of "automatic" until an administrator saves a choice', async () => {
    const kv = memory();
    const store = createBackupSettingsStore(kv, false);
    expect((await store.read()).automatic).toBe(false);
    await store.write({ ...defaultBackupSettings(false), automatic: true });
    expect((await store.read()).automatic).toBe(true);
  });

  it('saves what was sent and reads it back', async () => {
    const kv = memory();
    const store = createBackupSettingsStore(kv);
    const chosen = { automatic: true, frequency: 'weekly' as const, hour: 23, weekDay: 5, keepDaily: 60, keepWeekly: 0, keepManual: 20, driveCopy: false, notifySuccess: true, monthDay: 28, keepHourly: 48, keepMonthly: 24 };
    expect(await store.write(chosen)).toEqual(chosen);
    expect(await store.read()).toEqual(chosen);
  });

  it.each([
    ['an hour past 23', { hour: 24 }],
    ['an hour below 0', { hour: -1 }],
    ['half an hour', { hour: 2.5 }],
    ['an unknown frequency', { frequency: 'fortnightly' }],
    ['a week day past 6', { weekDay: 7 }],
    ['no daily copies', { keepDaily: 0 }],
    ['61 daily copies', { keepDaily: 61 }],
    ['53 weekly copies', { keepWeekly: 53 }],
    ['fewer than 0 weekly copies', { keepWeekly: -1 }],
    ['no manual copies', { keepManual: 0 }],
    ['21 manual copies', { keepManual: 21 }],
    ['day 29 of the month (February may not have it)', { monthDay: 29 }],
    ['day 0 of the month', { monthDay: 0 }],
    ['no hourly copies', { keepHourly: 0 }],
    ['49 hourly copies', { keepHourly: 49 }],
    ['25 monthly copies', { keepMonthly: 25 }],
    ['fewer than 0 monthly copies', { keepMonthly: -1 }],
    ['a number as text', { keepDaily: '7' }],
    ['a switch as text', { automatic: 'yes' }],
    ['an extra field', { restoreNightly: true }],
  ])('refuses %s', (_name, change) => {
    expect(backupSettingsSchema.safeParse({ ...defaultBackupSettings(), ...change }).success).toBe(false);
  });

  it('refuses a missing field (the page always sends them all)', () => {
    const rest: Partial<ReturnType<typeof defaultBackupSettings>> = defaultBackupSettings();
    delete rest.hour;
    expect(backupSettingsSchema.safeParse(rest).success).toBe(false);
  });

  it('a stored value with a field that is no longer valid keeps the good fields and defaults the bad one', () => {
    expect(readBackupSettings({ frequency: '6h', hour: 99, keepDaily: 10, junk: 1 })).toEqual({ ...defaultBackupSettings(), frequency: '6h', keepDaily: 10 });
    expect(readBackupSettings('nonsense')).toEqual(defaultBackupSettings());
    expect(readBackupSettings([1, 2])).toEqual(defaultBackupSettings());
  });

  it('estimates the room the kept copies need from the newest copy', () => {
    expect(spaceEstimate(defaultBackupSettings(), 100)).toEqual({ copies: 14, bytes: 1400 });
    expect(spaceEstimate({ keepDaily: 1, keepWeekly: 0, keepManual: 1 }, 2_000_000_000)).toEqual({ copies: 2, bytes: 4_000_000_000 });
    expect(spaceEstimate(defaultBackupSettings(), null)).toEqual({ copies: 14, bytes: null });
    expect(spaceEstimate(defaultBackupSettings(), 0)).toEqual({ copies: 14, bytes: null });
  });
});

describe('hourly and monthly (25 Dec 2026)', () => {
  /** What the page sent before this version: none of the new fields. */
  const OLD_PAGE = { automatic: true, frequency: 'daily', hour: 3, weekDay: 0, keepDaily: 7, keepWeekly: 4, keepManual: 3, driveCopy: true, notifySuccess: false };

  it('a page still open from the version before may leave the new fields out; the old ones are still all needed', () => {
    expect(backupSettingsInput.parse(OLD_PAGE)).toEqual(OLD_PAGE); // left out, not filled in with a default
    expect(backupSettingsInput.safeParse({ ...OLD_PAGE, hour: undefined }).success).toBe(false);
    expect(backupSettingsInput.safeParse({ ...OLD_PAGE, keepMonthly: 25 }).success).toBe(false);
    expect(backupSettingsInput.safeParse({ ...OLD_PAGE, somethingElse: 1 }).success).toBe(false);
  });

  it('settings saved before this version read as they were, with the new fields at their starting values', () => {
    expect(readBackupSettings({ ...OLD_PAGE, frequency: 'weekly' })).toEqual({ ...OLD_PAGE, frequency: 'weekly', monthDay: 1, keepHourly: 24, keepMonthly: 0 });
  });

  it('hourly copies count for the space only while copies are made every hour; monthly ones always', () => {
    const s = defaultBackupSettings();
    expect(spaceEstimate({ ...s, keepHourly: 48 }, 10).copies).toBe(14);
    expect(spaceEstimate({ ...s, frequency: 'hourly' }, 10)).toEqual({ copies: 38, bytes: 380 });
    expect(spaceEstimate({ ...s, frequency: 'monthly', keepMonthly: 12 }, 10)).toEqual({ copies: 26, bytes: 260 });
  });
});
