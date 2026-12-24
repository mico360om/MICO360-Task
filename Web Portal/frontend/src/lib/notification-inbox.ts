/**
 * The Notifications page (1.22): its type chips, the tab and chips remembered per person in this
 * browser, day groups in the person's time zone, and the words of an empty list. Pure, so tested
 * on their own. The server owns which notification types each chip stands for
 * (backend notifications/notification-kinds.ts); a test checks the two name the same chips.
 */
import { dayKeyIn, dayText } from './i18n/day-words-l10n';
import { shiftDayKey, todayKey } from './due-date';
import { msg, t } from './i18n';

export type NotificationKind = 'mentions' | 'assigned' | 'due' | 'comments' | 'approvals' | 'meetings' | 'training' | 'birthdays' | 'monthlyReports';

export interface NotificationKindInfo {
  key: NotificationKind;
  /** The chip's words. */
  label: string;
  /** What an empty list of it is "no …" of. */
  noun: string;
  /** An empty list's title, whole (Arabic: its own word order): "No mentions", and on the Unread tab "No unread mentions". */
  none: string;
  noneUnread: string;
}

// English kept with msg(): the page shows each through t() (Arabic version).
export const NOTIFICATION_KINDS: readonly NotificationKindInfo[] = [
  { key: 'mentions', label: msg('Mentions'), noun: 'mentions', none: msg('No mentions'), noneUnread: msg('No unread mentions') },
  { key: 'assigned', label: msg('Assigned to me'), noun: 'assignments', none: msg('No assignments'), noneUnread: msg('No unread assignments') },
  { key: 'due', label: msg('Due & overdue'), noun: 'due or overdue reminders', none: msg('No due or overdue reminders'), noneUnread: msg('No unread due or overdue reminders') },
  { key: 'comments', label: msg('Comments'), noun: 'comments', none: msg('No comments'), noneUnread: msg('No unread comments') },
  { key: 'approvals', label: msg('Approvals'), noun: 'approvals', none: msg('No approvals'), noneUnread: msg('No unread approvals') },
  { key: 'meetings', label: msg('Meetings'), noun: 'meeting reminders', none: msg('No meeting reminders'), noneUnread: msg('No unread meeting reminders') },
  // Training Center: courses assigned, due and overdue, certificates expiring, questions and answers.
  { key: 'training', label: msg('Training'), noun: 'training notices', none: msg('No training notices'), noneUnread: msg('No unread training notices') },
  // Birthdays (20 Dec 2026): your own greeting and the daily "Birthdays today" list.
  { key: 'birthdays', label: msg('Birthdays'), noun: 'birthday notices', none: msg('No birthday notices'), noneUnread: msg('No unread birthday notices') },
  // Monthly reports (20 Dec 2026): a report opening, its reminders and review steps, and the management report.
  { key: 'monthlyReports', label: msg('Monthly reports'), noun: 'monthly report notices', none: msg('No monthly report notices'), noneUnread: msg('No unread monthly report notices') },
];
const KIND_KEYS = NOTIFICATION_KINDS.map((k) => k.key);
const isKind = (v: unknown): v is NotificationKind => typeof v === 'string' && (KIND_KEYS as string[]).includes(v);

export type InboxTab = 'all' | 'unread';
export interface InboxFilter {
  tab: InboxTab;
  /** The chips chosen, in chip order; none = every type. */
  kinds: NotificationKind[];
}
export const DEFAULT_INBOX_FILTER: InboxFilter = { tab: 'all', kinds: [] };
/** Its name in the per-person browser storage (lib/user-storage). */
export const INBOX_FILTER_PREF = 'notifications.filter';

/** The saved tab and chips; nothing saved (or something unreadable) = All, every type. A chip that is gone is dropped. */
export function parseInboxFilter(raw: string | null | undefined): InboxFilter {
  if (!raw) return { ...DEFAULT_INBOX_FILTER, kinds: [] };
  try {
    const v = JSON.parse(raw) as { tab?: unknown; kinds?: unknown };
    if (!v || typeof v !== 'object' || Array.isArray(v)) return { ...DEFAULT_INBOX_FILTER, kinds: [] };
    const tab: InboxTab = v.tab === 'unread' ? 'unread' : 'all';
    const kinds = Array.isArray(v.kinds) ? KIND_KEYS.filter((k) => (v.kinds as unknown[]).filter(isKind).includes(k)) : [];
    return { tab, kinds };
  } catch {
    return { ...DEFAULT_INBOX_FILTER, kinds: [] };
  }
}

export function serializeInboxFilter(f: InboxFilter): string {
  return JSON.stringify({ tab: f.tab, kinds: f.kinds });
}

/** A chip clicked: on if it was off, off if it was on; the chips keep their order. */
export function toggleKind(kinds: readonly NotificationKind[], key: NotificationKind): NotificationKind[] {
  const on = kinds.includes(key);
  return KIND_KEYS.filter((k) => (k === key ? !on : kinds.includes(k)));
}

/** The unread counts the server gives (GET /notifications/counts). */
export interface InboxCounts {
  unread: number;
  kinds: Record<NotificationKind, number>;
}

/** The number on the Unread tab: unread in the chips chosen (the chips' types never overlap), or every unread one. */
export function unreadInView(counts: InboxCounts | undefined, kinds: readonly NotificationKind[]): number | null {
  if (!counts) return null;
  return kinds.length === 0 ? counts.unread : kinds.reduce((sum, k) => sum + (counts.kinds[k] ?? 0), 0);
}

export interface DayGroup<T> {
  /** 'YYYY-MM-DD' in the person's time zone. */
  key: string;
  /** "Today", "Yesterday", "Mon 2 Nov" (with the year when it is another year's). */
  label: string;
  rows: T[];
}

/** Rows (newest first) by day, in `timeZone`, keeping their order. */
export function groupByDay<T extends { createdAt: string }>(rows: readonly T[], timeZone: string, now: Date = new Date()): DayGroup<T>[] {
  const today = todayKey(timeZone, now);
  const yesterday = shiftDayKey(today, -1);
  const groups: DayGroup<T>[] = [];
  for (const row of rows) {
    const at = new Date(row.createdAt);
    const key = Number.isNaN(at.getTime()) ? today : dayKeyIn(at, timeZone);
    let group = groups[groups.length - 1];
    if (!group || group.key !== key) {
      const label = key === today ? t('Today') : key === yesterday ? t('Yesterday') : dayText(key, { weekday: 'short', year: key.slice(0, 4) !== today.slice(0, 4) });
      group = { key, label, rows: [] };
      groups.push(group);
    }
    group.rows.push(row);
  }
  return groups;
}

/** The notices about an SMS phone going offline and coming back (backend modules/sms/sms-health). */
const PHONE_TYPE = 'SMS_PHONE';

export type InboxEntry<T> = { fold: false; row: T } | { fold: true; key: string; rows: T[] };

/**
 * Redesign (24 Dec 2026): a phone on a weak signal says "offline" and "back online" all day long and pushed the
 * notices about work off the screen. Two or more of them in a row, on one day, are one entry that opens to show
 * each; one alone stays a row, and any other notice between them starts a new run (the order never changes).
 */
export function foldPhoneNotices<T extends { id: string; type: string }>(rows: readonly T[]): InboxEntry<T>[] {
  const out: InboxEntry<T>[] = [];
  for (let i = 0; i < rows.length; ) {
    let end = i;
    while (end < rows.length && rows[end]!.type === PHONE_TYPE) end++;
    if (end - i >= 2) {
      out.push({ fold: true, key: rows[end - 1]!.id, rows: rows.slice(i, end) });
      i = end;
    } else {
      out.push({ fold: false, row: rows[i]! });
      i += 1;
    }
  }
  return out;
}

export interface EmptyInbox {
  title: string;
  description: string;
  /** What the empty state's button clears: the chips ("Show all types"), the Unread tab ("Show all notifications"), or nothing. */
  clear: 'kinds' | 'tab' | null;
}

/** What an empty list says, for the tab and chips chosen. */
export function emptyInbox({ tab, kinds }: InboxFilter): EmptyInbox {
  const unread = tab === 'unread';
  if (kinds.length === 0) {
    return unread
      ? { title: t('No unread notifications'), description: t('You’ve read them all.'), clear: 'tab' }
      : { title: t('You’re all caught up'), description: t('Mentions, assignments and task updates will appear here.'), clear: null };
  }
  const one = kinds.length === 1 ? NOTIFICATION_KINDS.find((k) => k.key === kinds[0])! : null;
  const title = one ? t(unread ? one.noneUnread : one.none) : unread ? t('No unread notifications of these types') : t('No notifications of these types');
  return {
    title,
    description: unread
      ? t('You’ve read every one of these.')
      : kinds.length === 1
        ? t('None of your notifications are of this type.')
        : t('None of your notifications are of these types.'),
    clear: 'kinds',
  };
}

/** Several at once go to the server at most 200 to a request. */
export function chunks<T>(list: readonly T[], size = 200): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

/** The newest time in a list (Mark all read reads up to it, so one that arrives meanwhile stays unread). */
export function newestCreatedAt(rows: readonly { createdAt: string }[]): string | undefined {
  let best: { t: number; iso: string } | undefined;
  for (const r of rows) {
    const t = Date.parse(r.createdAt);
    if (!Number.isNaN(t) && (!best || t > best.t)) best = { t, iso: r.createdAt };
  }
  return best?.iso;
}
