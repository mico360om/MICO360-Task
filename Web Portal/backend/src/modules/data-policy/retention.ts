import type { Prisma, PrismaClient } from '@prisma/client';

/**
 * Data policy (docs/DATA-POLICY.md, owner 12 Dec 2026): how long the logs and notifications are kept. Once a
 * day (server.ts, on one instance) what is older goes, in batches so the shared hosting is never hammered:
 *  - audit log entries older than 1 year;
 *  - email log entries older than 90 days;
 *  - notifications read and older than 90 days; unread ones older than 180 days.
 * SMS records, task, meeting and chat data and everything else the policy doesn't name are left alone.
 */
export const DATA_KEEPING = {
  auditLogDays: 365,
  emailLogDays: 90,
  readNotificationDays: 90,
  unreadNotificationDays: 180,
  /** Birthdays: who was told, by name (after that only how many). */
  birthdayNoticeDays: 365,
} as const;

/** At most this many rows are deleted in one statement. */
export const DATA_KEEPING_BATCH = 5000;
const DAY_MS = 24 * 60 * 60 * 1000;

export interface DataPolicyPruneResult {
  auditLogs: number;
  emailLogs: number;
  notifications: number;
  birthdayNotices: number;
}

/** Deletes rows matching `where` in batches of `batch` ids (oldest first) until none are left. */
async function inBatches(
  find: (take: number) => Promise<{ id: string }[]>,
  remove: (ids: string[]) => Promise<{ count: number }>,
  batch: number,
): Promise<number> {
  let gone = 0;
  for (;;) {
    const rows = await find(batch);
    if (rows.length === 0) break;
    gone += (await remove(rows.map((r) => r.id))).count;
    if (rows.length < batch) break;
  }
  return gone;
}

export async function pruneByDataPolicy(prisma: PrismaClient, now: Date = new Date(), batch: number = DATA_KEEPING_BATCH): Promise<DataPolicyPruneResult> {
  const before = (days: number) => new Date(now.getTime() - days * DAY_MS);

  const auditWhere: Prisma.AuditLogWhereInput = { createdAt: { lt: before(DATA_KEEPING.auditLogDays) } };
  const auditLogs = await inBatches(
    (take) => prisma.auditLog.findMany({ where: auditWhere, select: { id: true }, orderBy: { createdAt: 'asc' }, take }),
    (ids) => prisma.auditLog.deleteMany({ where: { id: { in: ids }, ...auditWhere } }),
    batch,
  );

  // An email still waiting to be tried again stays until it is sent or fails (email-retry).
  const emailWhere: Prisma.EmailLogWhereInput = { createdAt: { lt: before(DATA_KEEPING.emailLogDays) }, status: { not: 'QUEUED' } };
  const emailLogs = await inBatches(
    (take) => prisma.emailLog.findMany({ where: emailWhere, select: { id: true }, orderBy: { createdAt: 'asc' }, take }),
    (ids) => prisma.emailLog.deleteMany({ where: { id: { in: ids }, ...emailWhere } }),
    batch,
  );

  const noticeWhere: Prisma.NotificationWhereInput = {
    OR: [
      { readAt: { not: null }, createdAt: { lt: before(DATA_KEEPING.readNotificationDays) } },
      { createdAt: { lt: before(DATA_KEEPING.unreadNotificationDays) } },
    ],
  };
  const notifications = await inBatches(
    (take) => prisma.notification.findMany({ where: noticeWhere, select: { id: true }, orderBy: { createdAt: 'asc' }, take }),
    (ids) => prisma.notification.deleteMany({ where: { id: { in: ids }, ...noticeWhere } }),
    batch,
  );

  // Birthdays (21 Dec 2026): the recipients' names go after 12 months; birthday_greetings keeps the number.
  const birthdayWhere: Prisma.BirthdayNoticeWhereInput = { sentAt: { lt: before(DATA_KEEPING.birthdayNoticeDays) } };
  const birthdayNotices = await inBatches(
    (take) => prisma.birthdayNotice.findMany({ where: birthdayWhere, select: { id: true }, orderBy: { sentAt: 'asc' }, take }),
    (ids) => prisma.birthdayNotice.deleteMany({ where: { id: { in: ids }, ...birthdayWhere } }),
    batch,
  );

  return { auditLogs, emailLogs, notifications, birthdayNotices };
}
