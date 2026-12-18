import { t } from '../../lib/i18n';
import { dateTimeTextL } from '../../lib/i18n/day-words-l10n';
import { zoneName } from '../../lib/time-zone-name';

/** Plain words for System Settings → Backups. */

export function sizeText(bytes: number): string {
  if (bytes < 1024) return t('{size} B', { size: bytes });
  const units = ['KB', 'MB', 'GB', 'TB'] as const;
  let v = bytes / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i += 1;
  }
  const size = v >= 10 ? Math.round(v) : Math.round(v * 10) / 10;
  const unit = units[i]!;
  return unit === 'KB' ? t('{size} KB', { size }) : unit === 'MB' ? t('{size} MB', { size }) : unit === 'GB' ? t('{size} GB', { size }) : t('{size} TB', { size });
}

/** "30 Oct 2026, 02:01" in the company time zone (day before month, 24 hours: lib/day-words). */
export function copyWhen(iso: string, timeZone: string): string {
  return dateTimeTextL(iso, timeZone);
}

export function scheduleText(nightly: { enabled: boolean; hour: number; timeZone: string }): string {
  if (!nightly.enabled) return t('Nightly copies are turned off on this server. You can still make one with Back up now.');
  const at = `${String(nightly.hour).padStart(2, '0')}:00`;
  return t('Every night at {at} ({zone} time) the server copies the whole database and every uploaded file. It keeps the last 7 nights, one copy a week for the 4 weeks before, and the 3 newest copies made with Back up now.', { at, zone: zoneName(nightly.timeZone) });
}

/** What to say when Google sends the administrator back (?drive=…). */
export function driveResultNote(result: string | null): { ok: boolean; text: string } | null {
  if (result === 'connected') return { ok: true, text: t('Google Drive is connected. Each new copy will also go there.') };
  if (result === 'denied') return { ok: false, text: t('Google Drive wasn’t connected: access wasn’t allowed on Google’s page.') };
  if (result === 'failed') return { ok: false, text: t('Google Drive couldn’t be connected. Please try again.') };
  return null;
}
