import type { EmailStatus, Prisma, PrismaClient } from '@prisma/client';
import type { EmailRetryStore, QueuedEmail } from './email-retry';

/** Failed emails tried again (12 Dec 2026): the waiting rows of email_log, claimed one conditional update at a time. */
export function createPrismaEmailRetryStore(prisma: PrismaClient): EmailRetryStore {
  const toQueued = (r: { id: string; toAddress: string; template: string; subject: string; status: EmailStatus; attempts: number; nextAttemptAt: Date | null; payload: string | null }): QueuedEmail => ({
    id: r.id,
    toAddress: r.toAddress,
    template: r.template,
    subject: r.subject,
    status: r.status === 'QUEUED' || r.status === 'FAILED' ? r.status : 'SENT',
    attempts: r.attempts,
    nextAttemptAt: r.nextAttemptAt,
    payload: r.payload,
  });
  const unclaimed = (staleBefore: Date): Prisma.EmailLogWhereInput => ({ OR: [{ claimedAt: null }, { claimedAt: { lt: staleBefore } }] });
  return {
    async due(now, limit) {
      const rows = await prisma.emailLog.findMany({ where: { status: 'QUEUED', nextAttemptAt: { lte: now } }, orderBy: { nextAttemptAt: 'asc' }, take: limit });
      return rows.map(toQueued);
    },
    async claim(id, at, staleBefore) {
      // One conditional UPDATE: of two sweeps only one changes the row.
      const { count } = await prisma.emailLog.updateMany({ where: { id, status: 'QUEUED', ...unclaimed(staleBefore) }, data: { claimedAt: at } });
      return count > 0;
    },
    async claimForResend(id, at, staleBefore) {
      const { count } = await prisma.emailLog.updateMany({ where: { id, status: 'FAILED', payload: { not: null }, ...unclaimed(staleBefore) }, data: { claimedAt: at } });
      if (count === 0) return null;
      const r = await prisma.emailLog.findUnique({ where: { id } });
      return r ? toQueued(r) : null;
    },
    async settle(id, claimedAt, patch) {
      const { count } = await prisma.emailLog.updateMany({
        where: { id, claimedAt },
        data: {
          status: patch.status,
          attempts: patch.attempts,
          nextAttemptAt: patch.nextAttemptAt,
          error: patch.error,
          claimedAt: null,
          ...(patch.providerMessageId !== undefined ? { providerMessageId: patch.providerMessageId } : {}),
          ...(patch.payload === null ? { payload: null } : {}),
        },
      });
      return count > 0;
    },
  };
}

export interface EmailLogFilter {
  statuses?: EmailStatus[];
  templates?: string[];
  /** createdAt from (inclusive) … to (exclusive). */
  from?: Date;
  to?: Date;
  /** Part of the recipient's address. */
  q?: string;
}

export interface EmailLogRow {
  id: string;
  createdAt: Date;
  toAddress: string;
  subject: string;
  template: string;
  status: EmailStatus;
  attempts: number;
  nextAttemptAt: Date | null;
  error: string | null;
  /** A failed email with its copy kept: an administrator can Send again. */
  canResend: boolean;
}

/** System Settings → Email log (administrators): newest first, paged. */
export function createPrismaEmailLogReader(prisma: PrismaClient) {
  const whereOf = (f: EmailLogFilter): Prisma.EmailLogWhereInput => ({
    ...(f.statuses?.length ? { status: { in: f.statuses } } : {}),
    ...(f.templates?.length ? { template: { in: f.templates } } : {}),
    ...(f.from || f.to ? { createdAt: { ...(f.from ? { gte: f.from } : {}), ...(f.to ? { lt: f.to } : {}) } } : {}),
    ...(f.q?.trim() ? { toAddress: { contains: f.q.trim() } } : {}),
  });
  return {
    async list(filter: EmailLogFilter, page: { skip: number; take: number }): Promise<{ rows: EmailLogRow[]; total: number }> {
      const where = whereOf(filter);
      const [rows, total] = await Promise.all([
        prisma.emailLog.findMany({
          where,
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          skip: page.skip,
          take: page.take,
          // Never the stored copy itself: only whether there is one.
          select: { id: true, createdAt: true, toAddress: true, subject: true, template: true, status: true, attempts: true, nextAttemptAt: true, error: true, payload: false },
        }),
        prisma.emailLog.count({ where }),
      ]);
      const withCopy = new Set(
        (await prisma.emailLog.findMany({ where: { id: { in: rows.filter((r) => r.status === 'FAILED').map((r) => r.id) }, payload: { not: null } }, select: { id: true } })).map((r) => r.id),
      );
      return { rows: rows.map((r) => ({ ...r, canResend: withCopy.has(r.id) })), total };
    },
    /** The kinds of email in the log (the Type filter). */
    async templates(): Promise<string[]> {
      return (await prisma.emailLog.groupBy({ by: ['template'], orderBy: { template: 'asc' } })).map((g) => g.template);
    },
    async get(id: string): Promise<{ id: string; toAddress: string; template: string } | null> {
      return prisma.emailLog.findUnique({ where: { id }, select: { id: true, toAddress: true, template: true } });
    },
  };
}

export type EmailLogReader = ReturnType<typeof createPrismaEmailLogReader>;
