import { z } from 'zod';

/**
 * Backup and recovery (23 Dec 2026): what an administrator can change on Admin → Backups. Kept in the settings
 * store (system_settings, key `backups.settings`), never in the hosting settings. With nothing saved, everything
 * is exactly as before this page existed: every day at 02:00, 7 daily + 4 weekly + 3 "Back up now" copies kept.
 */
export const BACKUP_FREQUENCIES = ['daily', '12h', '6h', 'weekly'] as const;
export type BackupFrequency = (typeof BACKUP_FREQUENCIES)[number];

export interface BackupSettings {
  /** Automatic backups on or off (BACKUP_NIGHTLY in the hosting settings is the starting value). */
  automatic: boolean;
  frequency: BackupFrequency;
  /** The hour it starts, company time (0–23). Every 12 or 6 hours: the other runs follow from this hour. */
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
}

export const BACKUP_SETTINGS_KEY = 'backups.settings';
export const KEEP_LIMITS = { keepDaily: [1, 60], keepWeekly: [0, 52], keepManual: [1, 20] } as const;
/** Safety backups (made before a Restore) and the files a Restore moved aside are kept this many days. */
export const SAFETY_KEEP_DAYS = 7;

export function defaultBackupSettings(automatic = true): BackupSettings {
  return { automatic, frequency: 'daily', hour: 2, weekDay: 0, keepDaily: 7, keepWeekly: 4, keepManual: 3, driveCopy: true, notifySuccess: false };
}

const whole = (min: number, max: number) => z.number().int().min(min).max(max);

/** What the page may send: every field, checked (a wrong value is refused, never rounded into place). */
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
  })
  .strict();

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
 * (daily + weekly + manual) at that size. Null when there is no copy to measure from yet.
 */
export function spaceEstimate(settings: Pick<BackupSettings, 'keepDaily' | 'keepWeekly' | 'keepManual'>, lastCopyBytes: number | null): { copies: number; bytes: number | null } {
  const copies = settings.keepDaily + settings.keepWeekly + settings.keepManual;
  return { copies, bytes: lastCopyBytes && lastCopyBytes > 0 ? copies * lastCopyBytes : null };
}
