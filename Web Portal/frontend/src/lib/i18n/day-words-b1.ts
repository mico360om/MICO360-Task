import * as base from '../day-words';
import { dueDayKey, type DateInput } from '../due-date';
import { currentLang, msg, t } from './index';

/**
 * Arabic version (Dec 2026, lane b1): lib/day-words in the language in force — the same names and arguments, so a
 * screen only changes its import. English is exactly lib/day-words (which stays English: the server keeps a byte copy
 * of it); in Arabic the month and weekday names are Arabic (no short forms: "Oct" and "October" are both أكتوبر), in
 * the same order (day, month, year). The coordinator may later fold this into lane d's lib/i18n/day-words-l10n.ts.
 */
export { dayKeyIn, clockText, type DayTextOptions } from '../day-words';

const MONTHS = [msg('January'), msg('February'), msg('March'), msg('April'), msg('May'), msg('June'), msg('July'), msg('August'), msg('September'), msg('October'), msg('November'), msg('December')];
const WEEKDAYS = [msg('Sunday'), msg('Monday'), msg('Tuesday'), msg('Wednesday'), msg('Thursday'), msg('Friday'), msg('Saturday')];

export function dayText(key: string, opts: base.DayTextOptions = {}): string {
  const en = base.dayText(key, opts);
  if (!en || currentLang() === 'en') return en;
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(key)!;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const year = opts.year ?? true;
  return [opts.weekday ? t(WEEKDAYS[new Date(Date.UTC(y, mo - 1, d)).getUTCDay()]!) : null, String(d), t(MONTHS[mo - 1]!), year ? m[1] : null]
    .filter(Boolean)
    .join(' ');
}

const toDate = (at: string | Date): Date | null => {
  if (at === '' || at === null || at === undefined) return null;
  const d = at instanceof Date ? at : new Date(at);
  return Number.isNaN(d.getTime()) ? null : d;
};

export function instantDayText(at: string | Date, timeZone?: string, opts?: base.DayTextOptions): string {
  const d = toDate(at);
  return d ? dayText(base.dayKeyIn(d, timeZone), opts) : '';
}

export function weekdayText(at: string | Date, timeZone?: string, length: 'short' | 'long' = 'short'): string {
  const d = toDate(at);
  return d ? dayText(base.dayKeyIn(d, timeZone), { weekday: length, year: false }).split(' ')[0]! : '';
}

export function dateTimeText(at: string | Date, timeZone?: string, opts?: base.DayTextOptions): string {
  const d = toDate(at);
  return d ? t('{day}, {time}', { day: instantDayText(d, timeZone, opts), time: base.clockText(d, timeZone) }) : '';
}

/** lib/due-display's formatDueDay, in the language in force. */
export function formatDueDay(due: DateInput, timeZone: string, opts: Intl.DateTimeFormatOptions = { month: 'short', day: 'numeric', year: 'numeric' }): string {
  const key = dueDayKey(due, timeZone);
  if (!key) return '';
  const weekday = opts.weekday === 'long' ? 'long' : opts.weekday ? 'short' : undefined;
  return dayText(key, { weekday, month: opts.month === 'long' ? 'long' : 'short', year: opts.year !== undefined });
}
