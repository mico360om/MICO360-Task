import { Prisma, type PrismaClient, type SmsMessage } from '@prisma/client';
import { OPEN_STATUSES, type SmsLogFilter, type SmsRow, type SmsStore } from './sms-store';
import { ONE_SHOT_KINDS, TASK_SMS_KINDS, type SmsKind } from './sms-text';

const toRow = (m: SmsMessage): SmsRow => ({ ...m, kind: m.kind as SmsKind, status: m.status as SmsRow['status'], gateway: m.gateway ?? null, gatewayName: m.gatewayName ?? null, channel: (m.channel as SmsRow['channel']) ?? null, providerMessageId: m.providerMessageId ?? null });

const isUniqueViolation = (err: unknown) => err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002';

function whereOf(f: SmsLogFilter): Prisma.SmsMessageWhereInput {
  return {
    ...(f.statuses?.length ? { status: { in: [...f.statuses] } } : {}),
    ...(f.kinds?.length ? { kind: { in: [...f.kinds] } } : {}),
    ...(f.from || f.to ? { createdAt: { ...(f.from ? { gte: f.from } : {}), ...(f.to ? { lt: f.to } : {}) } } : {}),
    ...(f.userId ? { userId: f.userId } : {}),
    ...(f.taskIds ? { taskId: { in: f.taskIds } } : {}),
    ...(f.channel === 'WHATSAPP' ? { channel: 'WHATSAPP' } : f.channel === 'SMS' ? { OR: [{ channel: 'SMS' }, { channel: null }] } : {}),
  };
}

/** The outbox in sms_messages. */
export function createPrismaSmsStore(prisma: PrismaClient): SmsStore {
  const open = { status: { in: [...OPEN_STATUSES] } };
  /** Never the sweep's: test messages and sign-in codes. */
  const swept = { kind: { notIn: [...ONE_SHOT_KINDS] } };
  return {
    async existingKeys(keys) {
      if (keys.length === 0) return new Set();
      const rows = await prisma.smsMessage.findMany({ where: { dedupeKey: { in: keys } }, select: { dedupeKey: true } });
      return new Set(rows.map((r) => r.dedupeKey));
    },
    async insert(row) {
      try {
        return toRow(await prisma.smsMessage.create({ data: { ...row } }));
      } catch (err) {
        if (isUniqueViolation(err)) return null;
        throw err;
      }
    },
    async get(id) {
      const m = await prisma.smsMessage.findUnique({ where: { id } });
      return m ? toRow(m) : null;
    },
    async update(id, patch, onlyIf) {
      const { count } = await prisma.smsMessage.updateMany({ where: { id, ...(onlyIf ? { status: { in: [...onlyIf] } } : {}) }, data: patch });
      return count > 0;
    },
    async open() {
      return (await prisma.smsMessage.findMany({ where: { ...open, ...swept } })).map(toRow);
    },
    async due(now, limit) {
      return (await prisma.smsMessage.findMany({ where: { ...open, ...swept, nextAttemptAt: { lte: now } }, orderBy: { nextAttemptAt: 'asc' }, take: limit })).map(toRow);
    },
    async claim(id, at) {
      // One conditional UPDATE: of two sweeps only one changes the row.
      const { count } = await prisma.smsMessage.updateMany({ where: { id, ...open }, data: { status: 'SENDING', claimedAt: at } });
      return count > 0;
    },
    async staleClaims(before, limit) {
      return (await prisma.smsMessage.findMany({ where: { status: 'SENDING', ...swept, claimedAt: { lt: before } }, orderBy: { claimedAt: 'asc' }, take: limit })).map(toRow);
    },
    async settleClaim(id, claimedAt, patch) {
      const { count } = await prisma.smsMessage.updateMany({ where: { id, status: 'SENDING', claimedAt }, data: patch });
      return count > 0;
    },
    async otherSending(subject, userId, exceptId, since) {
      return (await prisma.smsMessage.count({ where: { OR: [{ taskId: subject }, { refId: subject }], userId, id: { not: exceptId }, status: 'SENDING', claimedAt: { gte: since } } })) > 0;
    },
    async expireTests(before, at, reason) {
      const { count } = await prisma.smsMessage.updateMany({ where: { kind: { in: [...ONE_SHOT_KINDS] }, status: { in: [...OPEN_STATUSES, 'SENDING'] }, createdAt: { lt: before } }, data: { status: 'CANCELLED', claimedAt: null, cancelledAt: at, reason } });
      return count;
    },
    async toCheck(now, limit) {
      return (await prisma.smsMessage.findMany({ where: { status: 'SENT', checkAfter: { lte: now } }, orderBy: { checkAfter: 'asc' }, take: limit })).map(toRow);
    },
    async lastAccepted(subject, userId) {
      const m = await prisma.smsMessage.findFirst({ where: { OR: [{ taskId: subject }, { refId: subject }], userId, acceptedAt: { not: null } }, orderBy: { acceptedAt: 'desc' }, select: { acceptedAt: true } });
      return m?.acceptedAt ?? null;
    },
    async kindCountSince(kind, userId, since) {
      return prisma.smsMessage.count({ where: { kind, userId, status: { notIn: ['CANCELLED', 'BLOCKED'] }, createdAt: { gte: since } } });
    },
    async overdueCounts(taskIds) {
      const out = new Map<string, number>();
      if (taskIds.length === 0) return out;
      const rows = await prisma.smsMessage.groupBy({ by: ['taskId', 'userId', 'dueDay'], where: { kind: 'OVERDUE', status: { notIn: ['CANCELLED', 'BLOCKED'] }, taskId: { in: taskIds } }, _count: { _all: true } });
      for (const r of rows) out.set(`${r.taskId}|${r.userId}|${r.dueDay}`, r._count._all);
      return out;
    },
    async cancelOtherReminders(taskId, userId, exceptId, reason, at) {
      const { count } = await prisma.smsMessage.updateMany({
        where: { taskId, userId, id: { not: exceptId }, ...open, kind: { in: ['BEFORE', 'OVERDUE'] } },
        data: { status: 'CANCELLED', reason, cancelledAt: at, heldUntil: null },
      });
      return count;
    },
    async notDeliveredDue(q, limit) {
      return (
        await prisma.smsMessage.findMany({
          where: {
            kind: { in: [...TASK_SMS_KINDS] },
            notDeliveredAt: null,
            OR: [{ status: 'FAILED', failedAt: { gte: q.failedSince } }, { status: 'SENT', acceptedAt: { gte: q.acceptedSince, lte: q.acceptedBefore }, OR: [{ channel: null }, { channel: 'SMS' }] }],
          },
          orderBy: { createdAt: 'asc' },
          take: limit,
        })
      ).map(toRow);
    },
    async markNotDelivered(id, at) {
      const { count } = await prisma.smsMessage.updateMany({ where: { id, notDeliveredAt: null }, data: { notDeliveredAt: at } });
      return count > 0;
    },
    async usageRows(from, to) {
      const range = { gte: from, lt: to };
      return (await prisma.smsMessage.findMany({ where: { OR: [{ acceptedAt: range }, { failedAt: range }, { createdAt: range }] } })).map(toRow);
    },
    async stuckCount(before) {
      return prisma.smsMessage.count({ where: { status: 'SENT', sentAt: null, acceptedAt: { lt: before }, gatewayState: { in: ['Pending', 'Processed'] } } });
    },
    async byProviderId(providerMessageId) {
      const m = await prisma.smsMessage.findFirst({ where: { providerMessageId } });
      return m ? toRow(m) : null;
    },
    async list(filter, page) {
      const where = whereOf(filter);
      const [rows, total] = await Promise.all([
        prisma.smsMessage.findMany({ where, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], skip: page.skip, take: page.take }),
        prisma.smsMessage.count({ where }),
      ]);
      return { rows: rows.map(toRow), total };
    },
  };
}
