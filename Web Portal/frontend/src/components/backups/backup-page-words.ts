import type { BackupCopy, BackupFrequency, BackupSettingsValue, CopyFileNow, RestoreScope, RestoreState } from '../../api/backups';
import { msg, t } from '../../lib/i18n';
import { weekdayText } from '../../lib/i18n/day-words-l10n';

/** Plain words for Admin → Backups. */

export const KIND_LABEL: Record<BackupCopy['kind'], string> = { nightly: msg('Automatic'), weekly: msg('Weekly'), monthly: msg('Monthly'), hourly: msg('Hourly'), manual: msg('Back up now'), safety: msg('Safety backup') };

export const FREQUENCY_LABEL: Record<BackupFrequency, string> = {
  hourly: msg('Every hour'),
  daily: msg('Once a day'),
  '12h': msg('Every 12 hours'),
  '6h': msg('Every 6 hours'),
  weekly: msg('Once a week'),
  monthly: msg('Once a month'),
};
export const FREQUENCIES: BackupFrequency[] = ['hourly', '6h', '12h', 'daily', 'weekly', 'monthly'];

export const hourText = (hour: number): string => `${String(hour).padStart(2, '0')}:00`;

/** 4 Jan 2026 is a Sunday: day 0. */
export const weekDayName = (day: number): string => weekdayText(new Date(Date.UTC(2026, 0, 4 + day, 12)), 'UTC', 'long');

/** The hours of the day a copy starts at (the server's own rule: nightly-schedule.ts slotHours). */
export function startHours(settings: Pick<BackupSettingsValue, 'frequency' | 'hour'>): number[] {
  const step = settings.frequency === '12h' ? 12 : settings.frequency === '6h' ? 6 : 24;
  const hours: number[] = [];
  for (let h = settings.hour % step; h < 24; h += step) hours.push(h);
  return hours;
}

/** "Once a day at 02:00", "Every 6 hours: 02:00, 08:00, 14:00, 20:00", "Once a week, on Friday at 02:00". */
export function scheduleSummary(s: BackupSettingsValue): string {
  if (!s.automatic) return t('Automatic backups are off.');
  if (s.frequency === 'hourly') return t('Every hour, on the hour');
  if (s.frequency === 'monthly') return t('Once a month, on day {day} at {time}', { day: s.monthDay, time: hourText(s.hour) });
  if (s.frequency === 'weekly') return t('Once a week, on {day} at {time}', { day: weekDayName(s.weekDay), time: hourText(s.hour) });
  if (s.frequency === 'daily') return t('Once a day at {time}', { time: hourText(s.hour) });
  const times = startHours(s).map(hourText).join(', ');
  return s.frequency === '12h' ? t('Every 12 hours: {times}', { times }) : t('Every 6 hours: {times}', { times });
}

export const RESTORE_STATE_LABEL: Record<RestoreState, string> = {
  checking: msg('Checking the copy'),
  'safety-backup': msg('Making a safety backup'),
  paused: msg('Pausing the site'),
  restoring: msg('Restoring'),
  verifying: msg('Checking the restored data'),
  done: msg('Restored'),
  refused: msg('Not started'),
  'rolling-back': msg('Undoing the restore'),
  'rolled-back': msg('Failed and undone'),
  stuck: msg('Stuck'),
  failed: msg('Failed'),
};

/** What a restore puts back: the choices in the restore window, and the restore history. */
export const RESTORE_SCOPES: RestoreScope[] = ['everything', 'database', 'files'];
export const RESTORE_SCOPE_LABEL: Record<RestoreScope, string> = { everything: msg('Everything'), database: msg('Only the database'), files: msg('Only chosen files') };
export const RESTORE_SCOPE_HINT: Record<RestoreScope, string> = {
  everything: msg('The database and all uploaded files.'),
  database: msg('Uploaded files stay as they are.'),
  files: msg('Choose single files to put back. The site stays open.'),
};

export const fileNowLabel: Record<CopyFileNow, () => string> = { missing: () => t('Missing now', undefined, 'copy file'), different: () => t('Different now'), same: () => t('Same now'), blocked: () => t('Can’t be restored') };
export const fileNowTone = (now: CopyFileNow): 'warning' | 'info' | 'neutral' | 'danger' => (now === 'missing' ? 'warning' : now === 'different' ? 'info' : now === 'same' ? 'neutral' : 'danger');

/** The most files one restore may put back (the server's own limit). */
export const MAX_CHOSEN_FILES = 500;

export const restoreTone = (state: RestoreState): 'success' | 'warning' | 'danger' | 'info' =>
  state === 'done' ? 'success' : state === 'refused' ? 'warning' : state === 'rolled-back' || state === 'stuck' || state === 'failed' ? 'danger' : 'info';

/** The word an administrator types to confirm a restore (the server checks it too). */
export const RESTORE_WORD = 'RESTORE';
