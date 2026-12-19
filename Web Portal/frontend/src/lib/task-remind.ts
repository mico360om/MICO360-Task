import type { RemindEmailStatus, RemindOptions, RemindResult, RemindSmsStatus } from '../api/tasks';
import { msg, t } from './i18n';

/**
 * Send reminder (owner, 20 Dec 2026): the rules the screens share — who sees "Send reminder", what each person in the
 * dialog can get, and the words of each person's result (always this screen's language, whatever the server wrote).
 * The server decides again on every request.
 */

/** Who is "on the task" (owner): its creator, assignees, watchers, whoever runs its project (incl. a company Manager), admins. Never a client. */
export function onTheTask(p: { myId: string | null | undefined; isClient: boolean; isAdmin: boolean; runsProject: boolean; createdById?: string | null; assigneeIds: readonly string[]; watcherIds: readonly string[] }): boolean {
  if (!p.myId || p.isClient) return false;
  return p.isAdmin || p.runsProject || p.createdById === p.myId || p.assigneeIds.includes(p.myId) || p.watcherIds.includes(p.myId);
}

/** Someone else is assigned (a reminder is never sent to oneself). */
export const othersAssigned = (assigneeIds: readonly string[], myId: string | null | undefined): boolean => assigneeIds.some((id) => id !== myId);

/**
 * A board card's ⋯ menu: the task panel's rule (on the task, not a client, not archived, someone else assigned). A
 * card doesn't carry its watchers: a watcher who is none of the others sends it from the task panel.
 */
export function cardMayRemind(
  who: { myId: string | null | undefined; isClient: boolean; isAdmin: boolean; runsProject: boolean },
  task: { createdById?: string | null; assignees?: readonly { id: string }[]; archivedAt?: string | null },
): boolean {
  const assigneeIds = (task.assignees ?? []).map((a) => a.id);
  if (task.archivedAt || !othersAssigned(assigneeIds, who.myId)) return false;
  return onTheTask({ ...who, createdById: task.createdById, assigneeIds, watcherIds: [] });
}

export const REMIND_TEXT = {
  noOne: msg('No one else is assigned to this task.'),
  noEmail: msg('No email address'),
  noPhone: msg('No mobile number'),
  country: msg('Number not in allowed countries'),
  inactive: msg('Account not active'),
} as const;

const EMAIL_WORDS: Record<RemindEmailStatus, string> = {
  sent: msg('Email sent'),
  queued: msg('Email failed — will retry'),
  noEmail: msg('No email address'),
  blocked: msg('Email address blocked (it bounced before)'),
  failed: msg('Email failed'),
  inactive: msg('Account not active'),
};
const SMS_WORDS: Record<RemindSmsStatus, string> = {
  sent: msg('SMS sent'),
  retrying: msg('SMS failed — will retry'),
  noPhone: msg('No mobile number'),
  country: msg('Number not in allowed countries'),
  limit: msg('SMS limit reached (one SMS per task per person per hour)'),
  failed: msg('SMS failed'),
  inactive: msg('Account not active'),
};

export type ResultTone = 'ok' | 'warn' | 'bad';
const toneOf = (s: string): ResultTone => (s === 'sent' ? 'ok' : s === 'queued' || s === 'retrying' ? 'warn' : 'bad');

/** One line per channel of a person's result, in this screen's language. */
export function resultLines(r: RemindResult): { channel: 'email' | 'sms'; text: string; tone: ResultTone }[] {
  const out: { channel: 'email' | 'sms'; text: string; tone: ResultTone }[] = [];
  if (r.email) out.push({ channel: 'email', text: t(EMAIL_WORDS[r.email.status] ?? r.email.text), tone: toneOf(r.email.status) });
  if (r.sms) out.push({ channel: 'sms', text: t(SMS_WORDS[r.sms.status] ?? r.sms.text), tone: toneOf(r.sms.status) });
  return out;
}

/** How many people got at least one message (sent, or queued for a retry). */
export const reachedCount = (results: readonly RemindResult[]): number =>
  results.filter((r) => [r.email?.status, r.sms?.status].some((s) => s === 'sent' || s === 'queued' || s === 'retrying')).length;

type Recipient = RemindOptions['recipients'][number];

/** Why a person can't get the reminder by the chosen channels (null: they can by at least one). */
export function recipientNote(p: Recipient, channels: { email: boolean; sms: boolean }): string | null {
  if (!p.active) return t(REMIND_TEXT.inactive);
  const notes: string[] = [];
  if (channels.email && !p.hasEmail) notes.push(t(REMIND_TEXT.noEmail));
  if (channels.sms && !p.hasPhone) notes.push(t(REMIND_TEXT.noPhone));
  else if (channels.sms && !p.phoneAllowed) notes.push(t(REMIND_TEXT.country));
  return notes.length ? notes.join(' · ') : null;
}

/** The channels ticked at first: every one that is available. */
export const firstChannels = (o: RemindOptions): { email: boolean; sms: boolean } => ({ email: o.channels.email.available, sms: o.channels.sms.available });

/** The note as it will be sent: trimmed, its length counted in characters (an emoji is one). */
export const noteLength = (note: string): number => [...note.trim()].length;
