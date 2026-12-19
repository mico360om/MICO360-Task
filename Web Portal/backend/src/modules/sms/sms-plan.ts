import { zonedDay, zonedInstant } from '../../lib/working-days';
import { quietEnd, quietSpecFor, type DeliveryContext, type PersonDeliveryPrefs } from '../notify-policy/delivery';
import type { SmsReminderSettings } from './sms-config';
import type { SmsKind, TaskSmsKind } from './sms-text';

/**
 * SMS alerts: what to send and when (pure; the sweep in sms-service.ts reads the database and calls these).
 *
 * - First message (owner): at once when a person is assigned to a Super Urgent task ("Assigned") or an assigned task
 *   becomes Super Urgent ("Became Super Urgent") — made only within an hour of it (old news is not sent when SMS is
 *   switched on later), never to the person who did it (the bell's rule).
 * - Before the due moment (owner defaults 24 h and 2 h; administrators edit them): only the latest time that came.
 * - Overdue: one a day at 09:00 company time from the day after the due day, at most 7 per task per person (per due date).
 * - A reminder whose time came before, or within an hour after, the episode began is not sent: the first message says it.
 * - Super Urgent the system made (superUrgentById null: stamped by the sweep — a repeat's next copy, a merge, a task
 *   that already was when SMS was switched on): the people on it then get no first message (no night texts, no old
 *   news, never the person who caused it); the reminder whose time came goes instead (quiet hours hold it). Someone a
 *   person assigns to it later still gets "Assigned".
 *
 * A task's due moment (my call): tasks have a due day only, so it is due at the end of its company's working day.
 */

export const FIRST_WINDOW_MS = 60 * 60 * 1000;
export const ONE_PER_MS = 60 * 60 * 1000;
/** A task created Super Urgent with its people: the assignment and the stamp are a moment apart. */
const SAME_MOMENT_MS = 5000;
export const RETRY_GAPS_MS = [60_000, 5 * 60_000, 30 * 60_000] as const;

export interface PlanAssignee {
  userId: string;
  assignedAt: Date;
  /** Who assigned them (null: not known). */
  assignedById: string | null;
}

export interface PlanTask {
  id: string;
  dueDay: string | null;
  /** The due moment (end of the working day on the due day); null without a due date. */
  deadline: Date | null;
  superUrgentAt: Date;
  superUrgentById: string | null;
  assignees: PlanAssignee[];
}

export interface PlannedSms {
  dedupeKey: string;
  taskId: string;
  userId: string;
  kind: TaskSmsKind;
  beforeMinutes: number | null;
  dueDay: string | null;
}

export interface PlanInput {
  now: Date;
  timeZone: string;
  settings: SmsReminderSettings;
  tasks: PlanTask[];
  /** The person can get SMS (switched on, valid number, active staff account). */
  eligible(userId: string): boolean;
  /** Overdue messages already made (not cancelled) for this task, person and due day. */
  overdueCount(taskId: string, userId: string, dueDay: string): number;
}

export function deadlineOf(dueDay: string, workdayEnd: string, timeZone: string): Date {
  return zonedInstant(dueDay, workdayEnd, timeZone);
}

export function planSms(input: PlanInput): PlannedSms[] {
  const { now, timeZone, settings } = input;
  const t0 = now.getTime();
  const today = zonedDay(now, timeZone);
  const out: PlannedSms[] = [];
  for (const task of input.tasks) {
    for (const a of task.assignees) {
      if (!input.eligible(a.userId)) continue;
      const start = Math.max(a.assignedAt.getTime(), task.superUrgentAt.getTime());
      const base = { taskId: task.id, userId: a.userId, dueDay: task.dueDay };
      // Made Super Urgent by the system, with this person on it already: reminders only.
      const systemMade = task.superUrgentById === null && a.assignedAt.getTime() <= task.superUrgentAt.getTime() + SAME_MOMENT_MS;

      // The first message.
      if (!systemMade && t0 - start <= FIRST_WINDOW_MS) {
        const kind = a.assignedAt.getTime() >= task.superUrgentAt.getTime() - SAME_MOMENT_MS ? 'ASSIGNED' : 'BECAME';
        const actor = kind === 'ASSIGNED' ? a.assignedById : task.superUrgentById;
        if (actor !== a.userId) out.push({ ...base, dedupeKey: `f:${task.id}:${a.userId}:${start}`, kind, beforeMinutes: null });
      }
      // A reminder's time must come at least an hour after the episode began.
      // (No first message — made by the system: the one whose time came.)
      const remindable = (slot: number) => slot <= t0 && (systemMade || slot >= start + FIRST_WINDOW_MS);

      // Before the due moment: the latest time that came.
      if (task.deadline && task.dueDay && t0 < task.deadline.getTime()) {
        const due = task.deadline.getTime();
        const came = settings.beforeMinutes.filter((m) => due - m * 60_000 <= t0).sort((x, y) => x - y)[0];
        if (came !== undefined && remindable(due - came * 60_000)) {
          out.push({ ...base, dedupeKey: `b:${task.id}:${a.userId}:${task.dueDay}:${came}`, kind: 'BEFORE', beforeMinutes: came });
        }
      }
      // Overdue: today's, from the day after the due day.
      if (task.dueDay && today > task.dueDay) {
        const slot = zonedInstant(today, settings.overdueAt, timeZone).getTime();
        if (remindable(slot) && input.overdueCount(task.id, a.userId, task.dueDay) < settings.overdueMax) {
          out.push({ ...base, dedupeKey: `o:${task.id}:${a.userId}:${task.dueDay}:${today}`, kind: 'OVERDUE', beforeMinutes: null });
        }
      }
    }
  }
  return out;
}

/** What is known now about a message's task and person (null: gone). */
export interface RowFacts {
  smsOn: boolean;
  user: { active: boolean; smsUrgent: boolean; phoneValid: boolean } | null;
  task: {
    deleted: boolean;
    merged: boolean;
    archived: boolean;
    projectArchived: boolean;
    done: boolean;
    superUrgent: boolean;
    dueDay: string | null;
    deadline: Date | null;
    assigneeIds: string[];
  } | null;
}

export const STOP_WORDS = {
  smsOff: 'SMS was switched off by an administrator.',
  account: 'The person’s account was deleted or disabled.',
  personOff: 'The person turned SMS off.',
  number: 'The person has no valid mobile number.',
  deleted: 'The task was deleted.',
  merged: 'The task was merged into another.',
  archived: 'The task was archived.',
  projectArchived: 'The project was archived.',
  done: 'The task was completed.',
  notSuper: 'The task is no longer Super Urgent.',
  unassigned: 'The person is no longer assigned.',
  dueChanged: 'The due date changed.',
  duePassed: 'The due time passed while it waited.',
  replaced: 'Replaced by a newer reminder.',
} as const;

/** Why a waiting message must not go any more (null: it may go). Test messages are never stopped. */
export function stopReason(row: { kind: SmsKind; userId: string | null; dueDay: string | null; beforeMinutes: number | null }, facts: RowFacts, now: Date): string | null {
  if (row.kind === 'TEST') return null;
  if (!facts.smsOn) return STOP_WORDS.smsOff;
  const u = facts.user;
  if (!u || !u.active) return STOP_WORDS.account;
  if (!u.smsUrgent) return STOP_WORDS.personOff;
  if (!u.phoneValid) return STOP_WORDS.number;
  const t = facts.task;
  if (!t || (t.deleted && !t.merged)) return STOP_WORDS.deleted;
  if (t.merged) return STOP_WORDS.merged;
  if (t.archived) return STOP_WORDS.archived;
  if (t.projectArchived) return STOP_WORDS.projectArchived;
  if (t.done) return STOP_WORDS.done;
  if (!t.superUrgent) return STOP_WORDS.notSuper;
  if (!row.userId || !t.assigneeIds.includes(row.userId)) return STOP_WORDS.unassigned;
  if ((row.kind === 'BEFORE' || row.kind === 'OVERDUE') && row.dueDay !== t.dueDay) return STOP_WORDS.dueChanged;
  if (row.kind === 'BEFORE' && t.deadline && now.getTime() >= t.deadline.getTime()) return STOP_WORDS.duePassed;
  return null;
}

/**
 * Owner: the first message goes at once even in quiet hours; reminders wait until the person's quiet hours end; Pause
 * holds both (my call: a held first message goes when the Pause ends, a held reminder after any quiet hours that follow).
 */
export function holdUntil(kind: SmsKind, prefs: PersonDeliveryPrefs, ctx: DeliveryContext): { until: Date; why: 'quiet' | 'paused' } | null {
  // Sign-in codes are never held (owner, 12 Dec 2026); nor a reminder someone sent by hand (owner, 20 Dec 2026).
  if (kind === 'TEST' || kind === 'SIGNIN' || kind === 'REMIND') return null;
  const now = ctx.now;
  // Owner's ruling (12 Dec 2026): a meeting inside quiet hours still sends its "starting soon" SMS, because the person
  // chose to attend. Pause still holds it (it is cancelled if the meeting starts meanwhile), like a first message.
  const first = kind === 'ASSIGNED' || kind === 'BECAME' || kind === 'MEETING';
  const spec = quietSpecFor(prefs, ctx);
  const pause = prefs.pauseUntil ? new Date(prefs.pauseUntil) : null;
  if (pause && !Number.isNaN(pause.getTime()) && pause.getTime() > now.getTime()) {
    if (first) return { until: pause, why: 'paused' };
    const after = quietEnd(pause, spec);
    return { until: after && after.getTime() > pause.getTime() ? after : pause, why: 'paused' };
  }
  if (first) return null;
  const end = quietEnd(now, spec);
  return end ? { until: end, why: 'quiet' } : null;
}

/** One SMS per task per person per hour: when this one may go (null: now). */
export function capWait(lastAcceptedAt: Date | null, now: Date): Date | null {
  if (!lastAcceptedAt) return null;
  const next = lastAcceptedAt.getTime() + ONE_PER_MS;
  return next > now.getTime() ? new Date(next) : null;
}

/** After the attempt numbered `attempts` failed: when to try again, or null (failed for good: 3 retries done). */
export function afterFailure(attempts: number, now: Date): Date | null {
  const gap = RETRY_GAPS_MS[attempts - 1];
  return gap === undefined ? null : new Date(now.getTime() + gap);
}
