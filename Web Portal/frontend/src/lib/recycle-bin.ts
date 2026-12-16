import { dayKeyIn, dayText } from './i18n/day-words-l10n';
import type { EraseResult, RestoreResult } from '../api/recycle-bin';
import { plural, t } from './i18n';
import { fmtList } from './i18n/format';

/**
 * Recycle Bin words (the bin page, a deleted task's banner, the delete question and its Undo). A deleted
 * task is kept 60 days; the server counts the days left in company days (0 on its last day).
 */

/** How many days a deleted task can be restored. */
export const BIN_DAYS = 60;

export type BinTone = 'neutral' | 'warning' | 'danger';

/** "12 days left": amber at 7 or less, red at 2 or less, "Erased tonight" on the last day. */
export function binCountdown(daysLeft: number): { text: string; tone: BinTone } {
  if (daysLeft <= 0) return { text: t('Erased tonight'), tone: 'danger' };
  const text = plural(daysLeft, { one: '{count} day left', other: '{count} days left' });
  return { text, tone: daysLeft <= 2 ? 'danger' : daysLeft <= 7 ? 'warning' : 'neutral' };
}

/** "3 Nov" (this year) or "3 Nov 2025": the company day of an instant. */
export function binDay(at: string, timeZone: string, today: string): string {
  const key = dayKeyIn(new Date(at), timeZone);
  return dayText(key, { year: key.slice(0, 4) !== today.slice(0, 4) });
}

/** "In the Recycle Bin — deleted by Ali on 3 Nov" (who: only when it was recorded). */
export function binBannerLead(bin: { deletedAt: string; deletedBy: { name: string } | null }, timeZone: string, today: string): string {
  const day = binDay(bin.deletedAt, timeZone, today);
  return bin.deletedBy
    ? t('In the Recycle Bin — deleted by {name} on {day}', { name: bin.deletedBy.name, day })
    : t('In the Recycle Bin — deleted on {day}', { day });
}

/** "In the Recycle Bin — deleted by Ali on 3 Nov · 53 days left". */
export function binBannerText(bin: { deletedAt: string; deletedBy: { name: string } | null; daysLeft: number }, timeZone: string, today: string): string {
  return `${binBannerLead(bin, timeZone, today)} · ${binCountdown(bin.daysLeft).text}`;
}

/** The notice after a restore went through: "Task RIG-12 restored", "3 tasks restored". */
export function restoredNotice(r: RestoreResult): { text: string; taskId: string | null; key: string | null } {
  if (r.restored.length === 1) return { text: t('Task {key} restored', { key: r.restored[0]!.key }), taskId: r.restored[0]!.id, key: r.restored[0]!.key };
  return { text: plural(r.restored.length, { one: '{count} tasks restored', other: '{count} tasks restored' }), taskId: null, key: null };
}

/** The question before a delete (English; `deleteAsk()` gives it in the language in force). */
export const DELETE_ASK = `Move to the Recycle Bin? You (or an admin) can restore it for ${BIN_DAYS} days.`;

/** The question before a delete, in the language in force. */
export function deleteAsk(): string {
  return t('Move to the Recycle Bin? You (or an admin) can restore it for {days} days.', { days: BIN_DAYS });
}

/** The question before deleting a copy of a repeating task (the series' size when known). */
export function seriesDeleteAsk(size: number | null): string {
  return size && size > 1
    ? plural(size, {
        one: 'This is a repeating task — move this copy or the entire series ({count} tasks) to the Recycle Bin? You (or an admin) can restore them for {days} days.',
        other: 'This is a repeating task — move this copy or the entire series ({count} tasks) to the Recycle Bin? You (or an admin) can restore them for {days} days.',
      }, { days: BIN_DAYS })
    : t('This is a repeating task — move this copy or the entire series to the Recycle Bin? You (or an admin) can restore them for {days} days.', { days: BIN_DAYS });
}

/** "OPS-4", "OPS-4 and OPS-5", "OPS-4, OPS-5 and OPS-6", or "4 tasks". */
function keysText(keys: string[]): string {
  if (keys.length > 3) return plural(keys.length, { one: '{count} task', other: '{count} tasks' });
  return keys.length < 2 ? (keys[0] ?? '') : fmtList(keys);
}

/** What a restore did, and why any weren't restored. */
export function restoreText(r: RestoreResult): string {
  const parts: string[] = [];
  if (r.restored.length) parts.push(r.restored.length === 1 ? t('Restored {key}.', { key: r.restored[0]!.key }) : plural(r.restored.length, { one: 'Restored {count} task.', other: 'Restored {count} tasks.' }));
  const archived = r.notRestored.filter((x) => x.reason === 'archived');
  const gone = r.notRestored.filter((x) => x.reason !== 'archived');
  if (archived.length === 1) parts.push(t('{what} wasn’t restored: its project is archived. Unarchive the project first.', { what: archived[0]!.key ?? t('One task') }));
  else if (archived.length > 1) parts.push(t('{what} weren’t restored: their projects are archived. Unarchive them first.', { what: keysText(archived.map((x) => x.key ?? '?')) }));
  if (gone.length === 1) parts.push(parts.length ? t('1 was no longer in the Recycle Bin.') : (gone[0]!.message || t('It isn’t in the Recycle Bin any more.')));
  else if (gone.length > 1) parts.push(plural(gone.length, { one: '{count} was no longer in the Recycle Bin.', other: '{count} were no longer in the Recycle Bin.' }));
  return parts.join(' ');
}

/** What a delete forever did. */
export function eraseText(r: EraseResult): string {
  const parts: string[] = [];
  if (r.erased.length) parts.push(r.erased.length === 1 ? t('Deleted {key} forever.', { key: r.erased[0]!.key }) : plural(r.erased.length, { one: 'Deleted {count} tasks forever.', other: 'Deleted {count} tasks forever.' }));
  if (r.notErased.length) parts.push(r.notErased.length === 1 ? t('1 was no longer in the Recycle Bin.') : plural(r.notErased.length, { one: '{count} was no longer in the Recycle Bin.', other: '{count} were no longer in the Recycle Bin.' }));
  return parts.join(' ');
}
