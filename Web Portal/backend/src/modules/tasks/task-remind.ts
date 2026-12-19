import { z } from 'zod';
import { idString } from './validation';

/**
 * Send reminder (owner, approved 20 Dec 2026): anyone on a task chases its assignees from the task, by email and/or
 * SMS, straight away. Pure rules here — who may send, what the request may hold, the words — the service
 * (task-remind-service.ts) does the sending and the routes (task-remind-routes.ts) answer.
 *
 * Owner's decisions: anyone on the task sends (its creator, assignees, watchers, whoever runs its project — project
 * managers and company Managers — and administrators); no limit on how often (the SMS limits that exist still apply);
 * a manual reminder goes straight away, even when the person switched email or SMS off or is in quiet hours.
 * My calls (design): clients can't send; only the task's current assignees, never the sender; a plain-text note of up
 * to 300 characters; Email and/or SMS (one at least); a double click (same sender, task and channels within 10
 * seconds) answers 409; archived projects or tasks and the Recycle Bin refuse it.
 */

export const REMINDER_SENT = 'REMINDER_SENT';
/** The bell notice each recipient gets ("Reminder from Sara: ACME-12 Pour the slab"). */
export const TASK_REMINDER_MANUAL = 'TASK_REMINDER_MANUAL';
export const REMIND_NOTE_MAX = 300;
/** The same sender, task and channels again within this: a double click (409). */
export const DOUBLE_CLICK_MS = 10_000;
/** More people than a task ever has: one request names at most this many. */
export const REMIND_MAX_PEOPLE = 100;
export const REMIND_CODES = { justSent: 'REMINDER_JUST_SENT', notOnTask: 'NOT_ON_TASK' } as const;

export type RemindChannel = 'email' | 'sms';
export const REMIND_CHANNELS: readonly RemindChannel[] = ['email', 'sms'];

/** The note as plain text: control characters gone (a new line is kept), spaces trimmed. */
export function cleanNote(note: string | null | undefined): string | null {
  if (typeof note !== 'string') return null;
  const text = note
    .replace(/\r\n?/g, '\n')
    // C0 and C1 controls (not the line break): a space.
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0009\u000B-\u001F\u007F-\u009F]/g, ' ')
    // Format characters — direction marks, embeddings, overrides and isolates (which could make the note read
    // differently from what it says), zero-width spaces, the soft hyphen, BOM — go. Kept: ZWNJ/ZWJ (Persian words,
    // joined emoji) and the tag characters of flag emoji.
    .replace(/(?!\u200C|\u200D|[\u{E0020}-\u{E007F}])\p{Cf}/gu, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return text === '' ? null : text;
}

export const remindSchema = z
  .object({
    channels: z.array(z.enum(['email', 'sms'])).min(1, 'Choose Email, SMS or both.').max(4),
    userIds: z.array(idString).min(1, 'Choose who to remind.').max(REMIND_MAX_PEOPLE),
    note: z.string().max(2000).nullable().optional(),
  })
  .strict()
  .transform((b, ctx) => {
    const note = cleanNote(b.note);
    if (note && [...note].length > REMIND_NOTE_MAX) ctx.addIssue({ code: 'custom', path: ['note'], message: 'A note is at most 300 characters.' });
    return { channels: [...new Set(b.channels)].sort() as RemindChannel[], userIds: [...new Set(b.userIds)], note };
  });
export type RemindBody = z.output<typeof remindSchema>;

export interface RemindTaskPeople {
  createdById: string;
  assigneeIds: readonly string[];
  watcherIds: readonly string[];
}

/**
 * Is the viewer "on the task"? Its creator, an assignee, a watcher, whoever runs its project (its owner, manager or a
 * MANAGER member, and company Managers of its companies — `runsProject`) or an administrator. Clients never.
 */
export function onTheTask(p: { viewerId: string; roles: readonly string[]; task: RemindTaskPeople; runsProject: boolean; client: boolean }): boolean {
  if (p.client) return false;
  if (p.roles.includes('ADMIN') || p.runsProject) return true;
  return p.task.createdById === p.viewerId || p.task.assigneeIds.includes(p.viewerId) || p.task.watcherIds.includes(p.viewerId);
}

/** Every word the server answers or records with (English: the catalog has the Arabic). */
export const REMIND_WORDS = {
  notOnTask: 'Only people on this task can send a reminder.',
  clients: 'Client accounts can’t send reminders.',
  notAssignee: 'Choose people assigned to this task.',
  self: 'You can’t send a reminder to yourself.',
  noOne: 'No one else is assigned to this task.',
  emailOff: 'Email isn’t set up on this site.',
  smsOff: 'SMS isn’t switched on for this site.',
  justSent: 'This reminder was just sent. Wait a few seconds before sending it again.',
  deleted: 'This task is in the Recycle Bin.',
  /** Per person, per channel. */
  noEmail: 'No email address',
  noPhone: 'No mobile number',
  inactive: 'Account not active',
  blockedEmail: 'Email address blocked (it bounced before)',
  emailFailed: 'Email failed',
  emailQueued: 'Email failed — will retry',
  smsRetry: 'SMS failed — will retry',
  smsFailed: 'SMS failed',
  smsLimit: 'SMS limit reached (one SMS per task per person per hour)',
  countryBlocked: 'Number not in allowed countries',
} as const;

/**
 * The bell notice: "Reminder from Sara Ali: ACME-12 Pour the slab" — "Due 22 Dec 2026. Note: Please send the photos."
 * One catalog sentence per shape (locales/ar/g-remind.json), so an Arabic reader gets it whole.
 */
export function remindNotice(p: { senderName: string; task: { key: string; title: string }; dueWords: string | null; note: string | null }): { title: string; body: string | null } {
  const note = p.note ? p.note.replace(/\s+/g, ' ') : null;
  const body = p.dueWords && note ? `Due ${p.dueWords}. Note: ${note}` : p.dueWords ? `Due ${p.dueWords}.` : note ? `Note: ${note}` : null;
  return { title: `Reminder from ${p.senderName}: ${p.task.key} ${p.task.title}`, body };
}

/** What happened to one person on one channel. */
export type EmailOutcome = 'sent' | 'queued' | 'noEmail' | 'blocked' | 'failed' | 'inactive';
export type SmsOutcome = 'sent' | 'retrying' | 'noPhone' | 'country' | 'limit' | 'failed' | 'inactive';

export interface RemindResult {
  userId: string;
  name: string;
  /** Left out when Email wasn't chosen. */
  email?: { status: EmailOutcome; text: string };
  sms?: { status: SmsOutcome; text: string };
}

const EMAIL_TEXT: Record<EmailOutcome, string> = {
  sent: 'Sent',
  queued: REMIND_WORDS.emailQueued,
  noEmail: REMIND_WORDS.noEmail,
  blocked: REMIND_WORDS.blockedEmail,
  failed: REMIND_WORDS.emailFailed,
  inactive: REMIND_WORDS.inactive,
};
const SMS_TEXT: Record<SmsOutcome, string> = {
  sent: 'Sent',
  retrying: REMIND_WORDS.smsRetry,
  noPhone: REMIND_WORDS.noPhone,
  country: REMIND_WORDS.countryBlocked,
  limit: REMIND_WORDS.smsLimit,
  failed: REMIND_WORDS.smsFailed,
  inactive: REMIND_WORDS.inactive,
};
export const emailOutcome = (status: EmailOutcome) => ({ status, text: EMAIL_TEXT[status] });
export const smsOutcome = (status: SmsOutcome) => ({ status, text: SMS_TEXT[status] });

/** Went (or will, by the retry): the recipient counts as reminded on that channel. */
export const reached = (r: RemindResult): boolean => r.email?.status === 'sent' || r.email?.status === 'queued' || r.sms?.status === 'sent' || r.sms?.status === 'retrying';

/**
 * The activity line's details: the channels chosen, the people reminded (names as they were) and the note. The
 * timeline says "sent a reminder by SMS and email to Omar, Hana".
 */
export function reminderActivityMeta(input: { channels: readonly RemindChannel[]; results: readonly RemindResult[]; note: string | null }): Record<string, unknown> {
  return {
    channels: [...input.channels],
    recipients: input.results.map((r) => r.name),
    recipientIds: input.results.map((r) => r.userId),
    reached: input.results.filter(reached).length,
    ...(input.note ? { note: input.note } : {}),
  };
}

/**
 * A double click: the same sender, task and channels within DOUBLE_CLICK_MS. Kept in memory and claimed before any
 * await, so two requests at the same moment can't both pass (the service also looks at the activity for one sent
 * through another server or before a restart).
 */
export function createDoubleClickGuard(now: () => number = () => Date.now()) {
  const last = new Map<string, number>();
  const keyOf = (senderId: string, taskId: string, channels: readonly RemindChannel[]) => `${senderId}|${taskId}|${[...channels].sort().join('+')}`;
  return {
    /** True: claimed (go ahead); false: the same reminder went within 10 seconds. */
    claim(senderId: string, taskId: string, channels: readonly RemindChannel[]): boolean {
      const t = now();
      for (const [k, at] of last) if (t - at >= DOUBLE_CLICK_MS) last.delete(k);
      const key = keyOf(senderId, taskId, channels);
      const at = last.get(key);
      if (at !== undefined && t - at < DOUBLE_CLICK_MS) return false;
      last.set(key, t);
      return true;
    },
    /** The claim of a request that was refused before anything was sent (a mistake should be fixable at once). */
    release(senderId: string, taskId: string, channels: readonly RemindChannel[]): void {
      last.delete(keyOf(senderId, taskId, channels));
    },
  };
}

/** The same channels (any order). */
export const sameChannels = (a: unknown, b: readonly RemindChannel[]): boolean =>
  Array.isArray(a) && a.length === b.length && [...a].map(String).sort().join('+') === [...b].sort().join('+');
