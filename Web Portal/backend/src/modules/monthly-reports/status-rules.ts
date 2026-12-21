/**
 * Monthly reports (design §5): the statuses a report moves through, who may move it, and the reminder schedule.
 * Pure — nothing here reads a database or the clock.
 */
import { daysBetween, shiftDay, workingDaysBetween, type WorkCalendar } from '../../lib/working-days';
import { approvalOpensOn } from './cycle-rules';
import { MONTHLY_REPORT_DUE, MONTHLY_REPORT_OPEN, MONTHLY_REPORT_OVERDUE, MONTHLY_REPORT_REVIEW_WAITING } from './report-words';

export const REPORT_STATUSES = ['PENDING', 'DRAFT', 'SUBMITTED', 'UNDER_REVIEW', 'RETURNED', 'APPROVED'] as const;
export type ReportStatus = (typeof REPORT_STATUSES)[number];

export const ACTIONS = ['save', 'submit', 'recall', 'startReview', 'comment', 'return', 'approve', 'reopen'] as const;
export type Action = (typeof ACTIONS)[number];

/** Statuses in which the submitters still owe the report. */
export const OWED: readonly ReportStatus[] = ['PENDING', 'DRAFT', 'RETURNED'];
const WAITING: readonly ReportStatus[] = ['SUBMITTED', 'UNDER_REVIEW'];

/** Overdue = still owed by the submitters and today is past the due day. */
export function isOverdue(status: ReportStatus, dueOn: string, today: string): boolean {
  return OWED.includes(status) && today > dueOn;
}

/**
 * The Overdue flag a list or page shows. A reopened report (reopenCount > 0) is back with its writers long after its
 * due day by an administrator's choice: it is never flagged overdue (final-review ruling).
 */
export function showsOverdue(r: { status: ReportStatus; dueOn: string; reopenCount: number }, today: string): boolean {
  return r.reopenCount === 0 && isOverdue(r.status, r.dueOn, today);
}

const MOVES: Record<Action, Partial<Record<ReportStatus, ReportStatus>>> = {
  save: { PENDING: 'DRAFT', DRAFT: 'DRAFT', RETURNED: 'RETURNED' },
  submit: { PENDING: 'SUBMITTED', DRAFT: 'SUBMITTED', RETURNED: 'SUBMITTED' },
  recall: { SUBMITTED: 'DRAFT' },
  startReview: { SUBMITTED: 'UNDER_REVIEW' },
  // A comment never changes the status here; a reviewer's comment on SUBMITTED moves it — see commentMovesToReview.
  comment: { PENDING: 'PENDING', DRAFT: 'DRAFT', SUBMITTED: 'SUBMITTED', UNDER_REVIEW: 'UNDER_REVIEW', RETURNED: 'RETURNED', APPROVED: 'APPROVED' },
  return: { SUBMITTED: 'RETURNED', UNDER_REVIEW: 'RETURNED' },
  approve: { SUBMITTED: 'APPROVED', UNDER_REVIEW: 'APPROVED' },
  reopen: { APPROVED: 'RETURNED' },
};

/** The status an action leads to, or null when the action is not legal in this status. */
export function nextStatus(status: ReportStatus, action: Action): ReportStatus | null {
  return MOVES[action][status] ?? null;
}

export interface Who {
  admin: boolean;
  submitter: boolean;
  reviewer: boolean;
  /** This person submitted the submission now under review. */
  isOwnSubmission: boolean;
}

/** Whether this person may take the action at all (the status check is `nextStatus`). */
export function allowed(action: Action, who: Who): boolean {
  switch (action) {
    case 'save':
    case 'submit':
    case 'recall':
      return who.admin || who.submitter;
    case 'startReview':
    case 'return':
      return who.admin || who.reviewer;
    case 'approve':
      // Separation of duties (coordinator ruling): nobody approves a submission they made, administrators included.
      return !who.isOwnSubmission && (who.admin || who.reviewer);
    case 'comment':
      return who.admin || who.reviewer || who.submitter;
    case 'reopen':
      return who.admin;
  }
}

/** Only a reviewer's (or admin's) comment on a SUBMITTED report moves it to UNDER_REVIEW; a submitter's reply does not. */
export function commentMovesToReview(status: ReportStatus, who: Pick<Who, 'admin' | 'reviewer'>): boolean {
  return status === 'SUBMITTED' && (who.admin || who.reviewer);
}

/** Approval opens on day 2 of the next month: {ok:false, opensOn} before that. */
export function approvalGate(month: string, today: string): { ok: true } | { ok: false; opensOn: string } {
  const opensOn = approvalOpensOn(month);
  return today >= opensOn ? { ok: true } : { ok: false, opensOn };
}

export type ReminderType = typeof MONTHLY_REPORT_OPEN | typeof MONTHLY_REPORT_DUE | typeof MONTHLY_REPORT_OVERDUE | typeof MONTHLY_REPORT_REVIEW_WAITING;

export interface ReminderReport {
  id: string;
  openedOn: string;
  dueOn: string;
  openedLate: boolean;
  /** How many times an administrator reopened it: a reopened report gets no overdue or weekly notices. */
  reopenCount?: number;
  status: ReportStatus;
  /** The day (or ISO instant, whose first ten characters are the day) the current submission was sent, in the company's zone. */
  submittedAt: string | Date | null;
  submissionNo: number;
}
export interface Reminder {
  key: string;
  userId: string;
  type: ReminderType;
}

export const REMINDER_PREFIX = 'np:mr:';
export const REVIEW_WAIT_WORKING_DAYS = 3;

const dayOf = (v: string | Date): string => (typeof v === 'string' ? v : v.toISOString()).slice(0, 10);

/**
 * The reminders that belong to `today` (callers claim each key in reminder_logs, so a key is sent once).
 * Nothing before the company's working hours (`hourOk`). A report opened late gets only the open notice, the due-day one and
 * (once submitted) the review-wait one; a reopened report gets no overdue or weekly notices.
 */
export function reminderKeys(
  r: ReminderReport,
  today: string,
  cal: WorkCalendar,
  people: { submitters: string[]; reviewers: string[] },
  hourOk: boolean,
): Reminder[] {
  if (!hourOk) return [];
  const out: Reminder[] = [];
  const add = (stem: string, users: string[], type: ReminderType, extra = ''): void => {
    for (const u of users) out.push({ key: `${REMINDER_PREFIX}${stem}:${r.id}:${extra}${u}`, userId: u, type });
  };
  const owed = OWED.includes(r.status);

  if (owed) {
    if (today === r.openedOn) add('open', people.submitters, MONTHLY_REPORT_OPEN);
    if (today === r.dueOn) add('due0', people.submitters, MONTHLY_REPORT_DUE);
    if (!r.openedLate) {
      if (today === shiftDay(r.dueOn, -3)) add('due3', people.submitters, MONTHLY_REPORT_DUE);
      if (today === shiftDay(r.dueOn, -1)) add('due1', people.submitters, MONTHLY_REPORT_DUE);
      const late = (r.reopenCount ?? 0) > 0 ? 0 : daysBetween(r.dueOn, today);
      if (late === 1) add('over', [...people.submitters, ...people.reviewers.filter((u) => !people.submitters.includes(u))], MONTHLY_REPORT_OVERDUE);
      else if (late > 1 && (late - 1) % 7 === 0) {
        add(`overw${(late - 1) / 7}`, [...people.submitters, ...people.reviewers.filter((u) => !people.submitters.includes(u))], MONTHLY_REPORT_OVERDUE);
      }
    }
  } else if (WAITING.includes(r.status) && r.submittedAt) {
    // Design §7 silences only overdue and weekly notices for a late cycle: its reviewers are still reminded.
    if (workingDaysBetween(dayOf(r.submittedAt), today, cal) > REVIEW_WAIT_WORKING_DAYS) {
      add('wait', people.reviewers, MONTHLY_REPORT_REVIEW_WAITING, `${r.submissionNo}:`);
    }
  }
  return out;
}
