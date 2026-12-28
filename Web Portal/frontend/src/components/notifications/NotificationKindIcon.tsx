import type { ReactNode } from 'react';
import { DUE_SOON_CLASS, OVERDUE_CLASS } from '../../lib/colour-classes';
import { msg, t } from '../../lib/i18n';

/** Each notification type's icon and its name (said to screen readers before the title). */
interface KindLook {
  /** For tests and styling hooks (data-kind-icon). */
  id: string;
  name: string;
  /** The icon's tint, on a soft disc of the same colour. */
  tone: string;
  paths: ReactNode;
}

const SPARKLE = <><path d="M12 3l1.8 4.9L19 9.7l-5.2 1.8L12 16.4l-1.8-4.9L5 9.7l5.2-1.8z" /><path d="M19 15l.7 1.8 1.8.7-1.8.7L19 20l-.7-1.8-1.8-.7 1.8-.7z" /></>;
/** A clock with an arrow going back round it (the Backups menu item's own picture). */
const BACKUP_PATHS = <><path d="M3 12a9 9 0 1 0 3-6.7" /><path d="M3 4v4h4" /><path d="M12 8v4l3 2" /></>;

const CAKE = <><path d="M20 21v-8a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8" /><path d="M4 16s.5-1 2-1 2.5 2 4 2 2.5-2 4-2 2.5 2 4 2 2-1 2-1" /><path d="M2 21h20M7 8v3M12 8v3M17 8v3" /><path d="M7 4h.01M12 4h.01M17 4h.01" /></>;

// Monthly reports (20 Dec 2026): a report sheet; with a clock (due, waiting), a mark (overdue), a tick (approved) or an arrow back (returned, reopened).
const SHEET = <><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><path d="M14 2v6h6" /></>;
const report = (extra: ReactNode) => <>{SHEET}{extra}</>;

const LOOKS: Record<string, KindLook> = {
  MENTION: { id: 'mention', name: msg('Mention'), tone: 'text-brand bg-brand/10', paths: <><circle cx="12" cy="12" r="4" /><path d="M16 8v5a3 3 0 0 0 6 0v-1a10 10 0 1 0-4 8" /></> },
  CHAT_MENTION: { id: 'mention', name: msg('Mention in chat'), tone: 'text-brand bg-brand/10', paths: <><circle cx="12" cy="12" r="4" /><path d="M16 8v5a3 3 0 0 0 6 0v-1a10 10 0 1 0-4 8" /></> },
  TASK_ASSIGNED: { id: 'assigned', name: msg('Assigned to you'), tone: 'text-info bg-info-soft', paths: <><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><path d="M19 8v6M22 11h-6" /></> },
  TASK_DUE_SOON: { id: 'due', name: msg('Due soon'), tone: DUE_SOON_CLASS.chip, paths: <><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></> },
  TASK_OVERDUE: { id: 'overdue', name: msg('Overdue'), tone: OVERDUE_CLASS.chip, paths: <><path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z" /><path d="M12 9v4M12 17h.01" /></> },
  TASK_ESCALATION: { id: 'overdue', name: msg('Escalation'), tone: OVERDUE_CLASS.chip, paths: <><path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z" /><path d="M12 9v4M12 17h.01" /></> },
  // Notification & Scheduling: escalation step 2 (to admins), an approval waiting too long, a task with no activity.
  TASK_ESCALATION_ADMIN: { id: 'overdue', name: msg('Escalation to admins'), tone: OVERDUE_CLASS.chip, paths: <><path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z" /><path d="M12 9v4M12 17h.01" /></> },
  // Project KPIs: the monthly reminder to enter a project's own KPI values.
  KPI_VALUES_DUE: { id: 'kpi-values', name: msg('KPI values to enter'), tone: 'text-brand bg-brand/10', paths: <><path d="M4 17a8 8 0 1 1 16 0" /><path d="M12 17l4-5" /></> },
  TASK_INACTIVE: { id: 'inactive', name: msg('No activity'), tone: DUE_SOON_CLASS.chip, paths: <><circle cx="12" cy="12" r="9" /><path d="M9 9h.01M15 9h.01M8.5 15h7" /></> },
  // Send reminder (20 Dec 2026): someone on the task reminded you of it.
  TASK_REMINDER_MANUAL: { id: 'reminder', name: msg('Reminder from a teammate'), tone: DUE_SOON_CLASS.chip, paths: <path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9M13.7 21a2 2 0 0 1-3.4 0" /> },
  TASK_COMMENT: { id: 'comment', name: msg('Comment'), tone: 'text-info bg-info-soft', paths: <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" /> },
  TASK_APPROVAL: { id: 'approval', name: msg('Approval'), tone: 'text-success bg-success-soft', paths: <><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" /><path d="m9 12 2 2 4-4" /></> },
  TASK_APPROVAL_WAITING: { id: 'approval', name: msg('Approval waiting'), tone: 'text-success bg-success-soft', paths: <><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" /><path d="M12 8v4l2 1" /></> },
  // 1.23: a client accepted a task or sent it back in the Client portal (with the approvals).
  TASK_CLIENT_SIGN_OFF: { id: 'client-sign-off', name: msg('Client sign-off'), tone: 'text-success bg-success-soft', paths: <><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><path d="m16 11 2 2 4-4" /></> },
  MEETING_REMINDER: { id: 'meeting', name: msg('Meeting'), tone: 'text-brand bg-brand/10', paths: <><rect x="3" y="4" width="18" height="18" rx="2" /><path d="M16 2v4M8 2v4M3 10h18" /></> },
  MEETING_ROOM: { id: 'meeting', name: msg('Meeting room'), tone: 'text-brand bg-brand/10', paths: <><rect x="3" y="4" width="18" height="18" rx="2" /><path d="M16 2v4M8 2v4M3 10h18" /></> },
  // Task dependencies (18 Dec 2026): its last earlier task is finished — it can start.
  TASK_READY: { id: 'ready', name: msg('Ready to start'), tone: 'text-success bg-success-soft', paths: <><circle cx="12" cy="12" r="9" /><path d="m10 8 6 4-6 4z" /></> },
  TASK_STATUS: { id: 'status', name: msg('Status change'), tone: 'text-ink-2 bg-ground', paths: <><path d="M5 12h14" /><path d="m13 6 6 6-6 6" /></> },
  // Automatic rules (15 Dec 2026): a notice an administrator's rule sent.
  TASK_RULE: { id: 'rule', name: msg('Automatic rule'), tone: 'text-brand bg-brand/10', paths: <path d="M13 2 4 14h7l-1 8 9-12h-7l1-8z" /> },
  CHAT_MESSAGE: { id: 'message', name: msg('Message'), tone: 'text-info bg-info-soft', paths: <><path d="M14 9a2 2 0 0 1-2 2H6l-3 3V4a2 2 0 0 1 2-2h7a2 2 0 0 1 2 2z" /><path d="M18 9h1a2 2 0 0 1 2 2v10l-3-3h-6a2 2 0 0 1-2-2v-1" /></> },
  PROJECT_ADDED: { id: 'project', name: msg('Added to a project'), tone: 'text-success bg-success-soft', paths: <><path d="M4 20h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.7-.9l-.8-1.2A2 2 0 0 0 7.9 3H4a2 2 0 0 0-2 2v13c0 1.1.9 2 2 2z" /><path d="M12 10v6M9 13h6" /></> },
  TASK_DIGEST: { id: 'digest', name: msg('Daily digest'), tone: 'text-ink-2 bg-ground', paths: <><path d="M8 6h13M8 12h13M8 18h13" /><path d="M3 6h.01M3 12h.01M3 18h.01" /></> },
  // 1.22 (§10): AI work finished in the background — the minutes' AI draft, a MICO AI answer.
  AI_DRAFT_READY: { id: 'ai', name: msg('AI draft ready'), tone: 'text-brand bg-brand/10', paths: SPARKLE },
  AI_DRAFT_FAILED: { id: 'ai-failed', name: msg('AI draft failed'), tone: 'text-danger bg-danger-soft', paths: SPARKLE },
  MICO_AI_ANSWER: { id: 'ai', name: msg('MICO AI answer'), tone: 'text-brand bg-brand/10', paths: SPARKLE },
  // 23 Dec 2026: the hosting space is 80% or 90% full (administrators).
  STORAGE_SPACE: { id: 'storage-space', name: msg('Hosting space'), tone: 'text-warning bg-warning-soft', paths: <><ellipse cx="12" cy="6" rx="7" ry="3" /><path d="M5 6v12c0 1.7 3.1 3 7 3s7-1.3 7-3V6" /><path d="M5 12c0 1.7 3.1 3 7 3s7-1.3 7-3" /></> },
  // Backup and recovery (23 Dec 2026): a backup failed (or was made); a restore started, finished or failed.
  BACKUP: { id: 'backup', name: msg('Backups'), tone: 'text-warning bg-warning-soft', paths: BACKUP_PATHS },
  BACKUP_RESTORE: { id: 'backup-restore', name: msg('Restore'), tone: 'text-danger bg-danger-soft', paths: BACKUP_PATHS },
  // 12 Dec 2026: the SMS gateway phone went offline (or is back online).
  SMS_PHONE: { id: 'sms-phone', name: msg('SMS phone'), tone: 'text-warning bg-warning-soft', paths: <><rect x="6" y="2" width="12" height="20" rx="2" /><path d="M11 18h2" /></> },
  // 12 Dec 2026: a Super Urgent SMS didn't reach the person (to the task's managers).
  SMS_NOT_DELIVERED: { id: 'sms-not-delivered', name: msg('SMS not delivered'), tone: 'text-danger bg-danger-soft', paths: <><rect x="6" y="2" width="12" height="20" rx="2" /><path d="m10 9 4 4M14 9l-4 4" /></> },
  MICO_AI_FAILED: { id: 'ai-failed', name: msg('MICO AI couldn’t answer'), tone: 'text-danger bg-danger-soft', paths: SPARKLE },
  // Training Center: a course given to you, due soon, overdue (or an escalation about someone's), a certificate
  // expiring, and a question (or its answer).
  // Learning goals and reminders (26 Dec 2026).
  LEARNING_REMINDER: { id: 'learning-reminder', name: msg('Learning reminder'), tone: 'text-info bg-info-soft', paths: <><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20V3H6.5A2.5 2.5 0 0 0 4 5.5z" /><path d="m11 7 4 3-4 3z" /></> },
  LEARNING_WELL_DONE: { id: 'learning-well-done', name: msg('Learning: well done'), tone: 'text-success bg-success-soft', paths: <><circle cx="12" cy="12" r="9" /><path d="m8 12 3 3 5-6" /></> },
  TRAINING_ASSIGNED: { id: 'training-assigned', name: msg('Training assigned'), tone: 'text-info bg-info-soft', paths: <><path d="M22 10 12 5 2 10l10 5 10-5z" /><path d="M6 12v5c3 2 9 2 12 0v-5" /></> },
  TRAINING_DUE_SOON: { id: 'training-due', name: msg('Training due soon'), tone: DUE_SOON_CLASS.chip, paths: <><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20V3H6.5A2.5 2.5 0 0 0 4 5.5z" /><path d="M12 7v4l2 1.5" /></> },
  TRAINING_OVERDUE: { id: 'training-overdue', name: msg('Training overdue'), tone: OVERDUE_CLASS.chip, paths: <><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20V3H6.5A2.5 2.5 0 0 0 4 5.5z" /><path d="M12 7v4M12 14h.01" /></> },
  // Learning Hub tracking (28 Dec 2026): a reminder somebody sent by hand.
  TRAINING_REMINDER: { id: 'training-reminder', name: msg('Course reminder'), tone: 'text-brand bg-brand/10', paths: <><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20V3H6.5A2.5 2.5 0 0 0 4 5.5z" /><path d="M12 6a2.5 2.5 0 0 0-2.5 2.5V11L8.5 12.5h7L14.5 11V8.5A2.5 2.5 0 0 0 12 6z" /></> },
  TRAINING_EXPIRING: { id: 'training-expiring', name: msg('Certificate expiring'), tone: DUE_SOON_CLASS.chip, paths: <><circle cx="12" cy="9" r="6" /><path d="M9 14.5 8 22l4-2 4 2-1-7.5" /><path d="M12 6.5V9l1.5 1" /></> },
  TRAINING_QUESTION: { id: 'training-question', name: msg('Training question'), tone: 'text-brand bg-brand/10', paths: <><circle cx="12" cy="12" r="9" /><path d="M9.1 9a3 3 0 0 1 5.8 1c0 2-3 3-3 3M12 17h.01" /></> },
  // Birthdays (20 Dec 2026): a cake — your own greeting, and the daily list (with or without your team).
  BIRTHDAY_GREETING: { id: 'birthday', name: msg('Happy birthday'), tone: 'text-brand bg-brand/10', paths: CAKE },
  BIRTHDAYS: { id: 'birthdays', name: msg('Birthdays today'), tone: 'text-info bg-info-soft', paths: CAKE },
  BIRTHDAY_ASK: { id: 'birthdays', name: msg('Add your birthday'), tone: 'text-brand bg-brand/10', paths: CAKE },
  BIRTHDAYS_TEAM: { id: 'birthdays', name: msg('Birthdays today'), tone: 'text-info bg-info-soft', paths: CAKE },
  // Complete your profile (21 Dec 2026).
  PROFILE_REMINDER: { id: 'profile', name: msg('Complete your profile'), tone: 'text-warning bg-warning-soft', paths: <><circle cx="12" cy="8" r="3.5" /><path d="M5 20a7 7 0 0 1 10-6.3M18 14v6M15 17h6" /></> },
  MONTHLY_REPORT_OPEN: { id: 'monthly-report', name: msg('Monthly report open'), tone: 'text-info bg-info-soft', paths: report(<path d="M8 13h8M8 17h5" />) },
  MONTHLY_REPORT_DUE: { id: 'monthly-report-due', name: msg('Monthly report due'), tone: DUE_SOON_CLASS.chip, paths: report(<path d="M12 12v3l2 1" />) },
  MONTHLY_REPORT_OVERDUE: { id: 'monthly-report-overdue', name: msg('Monthly report overdue'), tone: OVERDUE_CLASS.chip, paths: report(<path d="M12 11v4M12 18h.01" />) },
  MONTHLY_REPORT_SUBMITTED: { id: 'monthly-report-submitted', name: msg('Monthly report submitted'), tone: 'text-brand bg-brand/10', paths: report(<path d="M12 18v-6M9 15l3-3 3 3" />) },
  MONTHLY_REPORT_REVIEW_WAITING: { id: 'monthly-report-waiting', name: msg('Monthly report waiting for review'), tone: DUE_SOON_CLASS.chip, paths: report(<><circle cx="12" cy="15" r="3" /><path d="M12 14v1.2l.8.6" /></>) },
  MONTHLY_REPORT_RETURNED: { id: 'monthly-report-returned', name: msg('Monthly report returned'), tone: 'text-warning bg-warning-soft', paths: report(<path d="M15 17h-4a2 2 0 0 1 0-4h4M11 11l-2 2 2 2" />) },
  MONTHLY_REPORT_APPROVED: { id: 'monthly-report-approved', name: msg('Monthly report approved'), tone: 'text-success bg-success-soft', paths: report(<path d="m9 15 2 2 4-4" />) },
  MONTHLY_REPORT_REOPENED: { id: 'monthly-report-reopened', name: msg('Monthly report reopened'), tone: 'text-warning bg-warning-soft', paths: report(<path d="M9 15a3 3 0 1 0 1-2.2M9 12v1.5h1.5" />) },
  MANAGEMENT_REPORT_READY: { id: 'management-report', name: msg('Management report ready'), tone: 'text-brand bg-brand/10', paths: <><path d="M3 3v18h18" /><path d="M7 15l4-4 3 3 5-6" /></> },
  MANAGEMENT_REPORT_APPROVED: { id: 'management-report-approved', name: msg('Management report approved'), tone: 'text-success bg-success-soft', paths: <><path d="M3 3v18h18" /><path d="M7 15l4-4 3 3 5-6" /></> },
  MANAGEMENT_REPORT_APPROVAL: { id: 'management-report-approval', name: msg('Management report waiting for approval'), tone: 'text-warning bg-warning-soft', paths: <><path d="M3 3v18h18" /><path d="M7 15l4-4 3 3 5-6" /></> },
};
const OTHER: KindLook = { id: 'other', name: msg('Notification'), tone: 'text-ink-2 bg-ground', paths: <><path d="M18 8.5a6 6 0 1 0-12 0c0 6.5-2.5 7.5-2.5 7.5h17S18 15 18 8.5" /><path d="M10.3 20a2 2 0 0 0 3.4 0" /></> };

export function notificationKindLook(type: string): Pick<KindLook, 'id' | 'name'> {
  const look = LOOKS[type] ?? OTHER;
  return { id: look.id, name: t(look.name) };
}

/** A notification's kind as a small round icon. Decorative: its name is said with the title. */
export function NotificationKindIcon({ type }: { type: string }) {
  const look = LOOKS[type] ?? OTHER;
  return (
    // 28px in compact rows (1.23.0, lib/density), as the faces in rows shrink.
    <span data-kind-icon={look.id} aria-hidden="true" className={`grid h-8 w-8 flex-none place-items-center rounded-full compact:h-7 compact:w-7 ${look.tone}`}>
      <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
        {look.paths}
      </svg>
    </span>
  );
}
