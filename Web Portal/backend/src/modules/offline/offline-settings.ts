import { DEFAULT_OFFLINE_SETTINGS, type OfflineSettings } from '../settings/settings-service';

/**
 * Offline app: how long an offline change's repeat key is kept follows the administrator's offline.maxDays
 * (lib/idempotency retentionFor: 0 = no limit keeps it 90 days). No settings (tests, an older server) = 7 days;
 * a read that throws is caught by the idempotency hook, which keeps 7 days and logs it.
 */
export function offlineMaxDaysOf(read: (() => Promise<OfflineSettings>) | undefined): () => Promise<number> {
  if (!read) return () => Promise.resolve(DEFAULT_OFFLINE_SETTINGS.maxDays);
  return async () => (await read()).maxDays;
}

/** Offline app: the settings as the public /config tells pages, the defaults when they can't be read. */
export async function offlineConfigOf(read: (() => Promise<OfflineSettings>) | undefined): Promise<OfflineSettings> {
  if (!read) return { ...DEFAULT_OFFLINE_SETTINGS };
  try {
    return await read();
  } catch {
    return { ...DEFAULT_OFFLINE_SETTINGS };
  }
}
