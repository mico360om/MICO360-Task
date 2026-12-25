import { z } from 'zod';

/**
 * Backup and recovery (23 Dec 2026): what an administrator can change on Admin → Backups. Kept in the settings
 * store (system_settings, key `backups.settings`), never in the hosting settings. With nothing saved, everything
 * is exactly as before this page existed: every day at 02:00, 7 daily + 4 weekly + 3 "Back up now" copies kept.
 */
export const BACKUP_FREQUENCIES = ['daily', '12h', '6h', 'weekly', 'hourly', 'monthly'] as const;
export type BackupFrequency = (typeof BACKUP_FREQUENCIES)[number];

export interface BackupSettings {
  /** Automatic backups on or off (BACKUP_NIGHTLY in the hosting settings is the starting value). */
  automatic: boolean;
  frequency: BackupFrequency;
  /** The hour it starts, company time (0–23). Every 12 or 6 hours: the other runs follow from this hour. Every hour: not used. */
  hour: number;
  /** Once a week: the day (0 Sunday … 6 Saturday). */
  weekDay: number;
  keepDaily: number;
  keepWeekly: number;
  keepManual: number;
  /** Send each new copy to Google Drive too (only does anything while Drive is connected). */
  driveCopy: boolean;
  /** Tell the administrators when a backup succeeds (a failure is always told). */
  notifySuccess: boolean;
  /** Once a month: the day (1–28, so every month has it). */
  monthDay: number;
  /** How many of the newest automatic copies are kept on top of the others — only while copies are made every hour. */
  keepHourly: number;
  /** The last copy of a month, for this many months before the daily and weekly ones (0: none). */
  keepMonthly: number;
}

export const BACKUP_SETTINGS_KEY = 'backups.settings';
export const KEEP_LIMITS = { keepDaily: [1, 60], keepWeekly: [0, 52], keepManual: [1, 20], keepHourly: [1, 48], keepMonthly: [0, 24] } as const;
/** Safety backups (made before a Restore) and the files a Restore moved aside are kept this many days. */
export const SAFETY_KEEP_DAYS = 7;

export function defaultBackupSettings(automatic = true): BackupSettings {
  return { automatic, frequency: 'daily', hour: 2, weekDay: 0, keepDaily: 7, keepWeekly: 4, keepManual: 3, driveCopy: true, notifySuccess: false, monthDay: 1, keepHourly: 24, keepMonthly: 0 };
}

const whole = (min: number, max: number) => z.number().int().min(min).max(max);

/** Every setting, checked (a wrong value is refused, never rounded into place). */
export const backupSettingsSchema = z
  .object({
    automatic: z.boolean(),
    frequency: z.enum(BACKUP_FREQUENCIES),
    hour: whole(0, 23),
    weekDay: whole(0, 6),
    keepDaily: whole(...KEEP_LIMITS.keepDaily),
    keepWeekly: whole(...KEEP_LIMITS.keepWeekly),
    keepManual: whole(...KEEP_LIMITS.keepManual),
    driveCopy: z.boolean(),
    notifySuccess: z.boolean(),
    monthDay: whole(1, 28),
    keepHourly: whole(...KEEP_LIMITS.keepHourly),
    keepMonthly: whole(...KEEP_LIMITS.keepMonthly),
  })
  .strict();

/**
 * What the page may send. The three fields of 25 Dec 2026 may be left out: a page still open from the version before
 * doesn't know them, and what is saved in them then stays (the route fills them in).
 */
export const backupSettingsInput = backupSettingsSchema.partial({ monthDay: true, keepHourly: true, keepMonthly: true });

/** A stored value read back: each field that is missing or no longer valid falls back to its default. */
export function readBackupSettings(stored: unknown, automaticDefault = true): BackupSettings {
  const base = defaultBackupSettings(automaticDefault);
  if (!stored || typeof stored !== 'object' || Array.isArray(stored)) return base;
  const out: Record<string, unknown> = { ...base };
  for (const [name, schema] of Object.entries(backupSettingsSchema.shape)) {
    const v = (stored as Record<string, unknown>)[name];
    if (schema.safeParse(v).success) out[name] = v;
  }
  return out as unknown as BackupSettings;
}

/** Is at least one automatic copy expected every day (so "no new copy" is worth a warning)? */
export const expectsDailyCopies = (frequency: BackupFrequency) => frequency !== 'weekly' && frequency !== 'monthly';

export interface BackupSettingsStore {
  read(): Promise<BackupSettings>;
  write(settings: BackupSettings): Promise<BackupSettings>;
}

export function createBackupSettingsStore(kv: { read(): Promise<unknown>; write(value: unknown): Promise<void> }, automaticDefault = true): BackupSettingsStore {
  return {
    read: async () => readBackupSettings(await kv.read(), automaticDefault),
    async write(settings) {
      const clean = backupSettingsSchema.parse(settings);
      await kv.write(clean);
      return clean;
    },
  };
}

/**
 * About how much room the chosen numbers of copies need, from the size of the newest copy: every kept copy
 * (daily + weekly + monthly + manual, and the hourly ones while copies are made every hour) at that size. Null when
 * there is no copy to measure from yet.
 */
export function spaceEstimate(
  settings: Pick<BackupSettings, 'keepDaily' | 'keepWeekly' | 'keepManual'> & Partial<Pick<BackupSettings, 'frequency' | 'keepHourly' | 'keepMonthly'>>,
  lastCopyBytes: number | null,
): { copies: number; bytes: number | null } {
  const copies = settings.keepDaily + settings.keepWeekly + settings.keepManual + (settings.keepMonthly ?? 0) + (settings.frequency === 'hourly' ? (settings.keepHourly ?? 0) : 0);
  return { copies, bytes: lastCopyBytes && lastCopyBytes > 0 ? copies * lastCopyBytes : null };
}
