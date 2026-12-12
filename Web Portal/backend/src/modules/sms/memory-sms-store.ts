import { randomUUID } from 'node:crypto';
import { OPEN_STATUSES, type NewSmsRow, type SmsRow, type SmsStore } from './sms-store';

/** The outbox in memory (unit tests and the fake-gateway script). Same rules as the Prisma store. */
export function createMemorySmsStore(now: () => Date = () => new Date()): SmsStore & { rows: SmsRow[] } {
  const rows: SmsRow[] = [];
  const open = (r: SmsRow) => OPEN_STATUSES.includes(r.status);
  return {
    rows,
    async existingKeys(keys) {
      const set = new Set(keys);
      return new Set(rows.filter((r) => set.has(r.dedupeKey)).map((r) => r.dedupeKey));
    },
    async insert(row: NewSmsRow) {
      if (rows.some((r) => r.dedupeKey === row.dedupeKey)) return null;
      const at = row.createdAt ?? now();
      const made: SmsRow = {
        id: row.id ?? `sms${randomUUID().replace(/-/g, '').slice(0, 22)}`,
        reason: null,
        attempts: 0,
        heldUntil: null,
        acceptedAt: null,
        sentAt: null,
        deliveredAt: null,
        failedAt: null,
        cancelledAt: null,
        checkAfter: null,
        gatewayState: null,
        claimedAt: null,
        notDeliveredAt: null,
        managersTold: null,
        emailSentAt: null,
        gateway: null,
        createdAt: at,
        updatedAt: at,
        ...row,
      } as SmsRow;
      rows.push(made);
      return { ...made };
    },
    async get(id) {
      const r = rows.find((x) => x.id === id);
      return r ? { ...r } : null;
    },
    async update(id, patch, onlyIf) {
      const r = rows.find((x) => x.id === id);
      if (!r || (onlyIf && !onlyIf.includes(r.status))) return false;
      Object.assign(r, patch, { updatedAt: now() });
      return true;
    },
    async open() {
      return rows.filter((r) => open(r) && r.kind !== 'TEST').map((r) => ({ ...r }));
    },
    async due(at, limit) {
      return rows
        .filter((r) => open(r) && r.kind !== 'TEST' && r.nextAttemptAt.getTime() <= at.getTime())
        .sort((a, b) => a.nextAttemptAt.getTime() - b.nextAttemptAt.getTime())
        .slice(0, limit)
        .map((r) => ({ ...r }));
    },
    async claim(id, at) {
      const r = rows.find((x) => x.id === id);
      if (!r || !open(r)) return false;
      Object.assign(r, { status: 'SENDING', claimedAt: at, updatedAt: at });
      return true;
    },
    async staleClaims(before, limit) {
      return rows
        .filter((r) => r.status === 'SENDING' && r.kind !== 'TEST' && r.claimedAt && r.claimedAt.getTime() < before.getTime())
        .sort((a, b) => a.claimedAt!.getTime() - b.claimedAt!.getTime())
        .slice(0, limit)
        .map((r) => ({ ...r }));
    },
    async settleClaim(id, claimedAt, patch) {
      const r = rows.find((x) => x.id === id);
      if (!r || r.status !== 'SENDING' || r.claimedAt?.getTime() !== claimedAt.getTime()) return false;
      Object.assign(r, patch, { updatedAt: now() });
      return true;
    },
    async otherSending(taskId, userId, exceptId, since) {
      return rows.some((r) => r.taskId === taskId && r.userId === userId && r.id !== exceptId && r.status === 'SENDING' && !!r.claimedAt && r.claimedAt.getTime() >= since.getTime());
    },
    async expireTests(before, at, reason) {
      let n = 0;
      for (const r of rows) {
        if (r.kind === 'TEST' && (open(r) || r.status === 'SENDING') && r.createdAt.getTime() < before.getTime()) {
          Object.assign(r, { status: 'CANCELLED', claimedAt: null, cancelledAt: at, reason, updatedAt: at });
          n++;
        }
      }
      return n;
    },
    async toCheck(at, limit) {
      return rows.filter((r) => r.status === 'SENT' && r.checkAfter && r.checkAfter.getTime() <= at.getTime()).slice(0, limit).map((r) => ({ ...r }));
    },
    async lastAccepted(taskId, userId) {
      const times = rows.filter((r) => r.taskId === taskId && r.userId === userId && r.acceptedAt).map((r) => r.acceptedAt!.getTime());
      return times.length ? new Date(Math.max(...times)) : null;
    },
    async overdueCounts(taskIds) {
      const ids = new Set(taskIds);
      const out = new Map<string, number>();
      for (const r of rows) {
        if (r.kind !== 'OVERDUE' || r.status === 'CANCELLED' || r.status === 'BLOCKED' || !r.taskId || !ids.has(r.taskId)) continue;
        const k = `${r.taskId}|${r.userId}|${r.dueDay}`;
        out.set(k, (out.get(k) ?? 0) + 1);
      }
      return out;
    },
    async cancelOtherReminders(taskId, userId, exceptId, reason, at) {
      let n = 0;
      for (const r of rows) {
        if (r.taskId === taskId && r.userId === userId && r.id !== exceptId && open(r) && (r.kind === 'BEFORE' || r.kind === 'OVERDUE')) {
          Object.assign(r, { status: 'CANCELLED', reason, cancelledAt: at, updatedAt: at });
          n++;
        }
      }
      return n;
    },
    async notDeliveredDue(q, limit) {
      const t = (d: Date | null) => d?.getTime() ?? NaN;
      return rows
        .filter(
          (r) =>
            r.kind !== 'TEST' &&
            !r.notDeliveredAt &&
            ((r.status === 'FAILED' && t(r.failedAt) >= q.failedSince.getTime()) || (r.status === 'SENT' && t(r.acceptedAt) >= q.acceptedSince.getTime() && t(r.acceptedAt) <= q.acceptedBefore.getTime())),
        )
        .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
        .slice(0, limit)
        .map((r) => ({ ...r }));
    },
    async markNotDelivered(id, at) {
      const r = rows.find((x) => x.id === id);
      if (!r || r.notDeliveredAt) return false;
      Object.assign(r, { notDeliveredAt: at, updatedAt: now() });
      return true;
    },
    async usageRows(from, to) {
      const inside = (d: Date | null) => !!d && d.getTime() >= from.getTime() && d.getTime() < to.getTime();
      return rows.filter((r) => inside(r.acceptedAt) || inside(r.failedAt) || inside(r.createdAt)).map((r) => ({ ...r }));
    },
    async stuckCount(before) {
      return rows.filter((r) => r.status === 'SENT' && !r.sentAt && !!r.acceptedAt && r.acceptedAt.getTime() < before.getTime() && (r.gatewayState === 'Pending' || r.gatewayState === 'Processed')).length;
    },
    async list(filter, page) {
      const ids = filter.taskIds ? new Set(filter.taskIds) : null;
      const hit = rows
        .filter(
          (r) =>
            (!filter.statuses || filter.statuses.includes(r.status)) &&
            (!filter.kinds || filter.kinds.includes(r.kind)) &&
            (!filter.from || r.createdAt.getTime() >= filter.from.getTime()) &&
            (!filter.to || r.createdAt.getTime() < filter.to.getTime()) &&
            (!filter.userId || r.userId === filter.userId) &&
            (!ids || (r.taskId !== null && ids.has(r.taskId))),
        )
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || (a.id < b.id ? 1 : -1));
      return { rows: hit.slice(page.skip, page.skip + page.take).map((r) => ({ ...r })), total: hit.length };
    },
  };
}
