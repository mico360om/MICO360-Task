import type { PrismaClient } from '@prisma/client';
import { NOT_COUNTED_KINDS, type ErrorWindowFacts, type SiteWatchRow } from './site-alert-rules';

/** The one row the site check writes (scripts/site-watchdog.mjs). */
export const SITE_WATCH_ID = 'main';

/**
 * The Error log's last 15 minutes, from error_groups and error_events (open rows only). A row's occurrences in the
 * window: all of them when it was first seen in the window (its count), otherwise the occurrences kept in the window
 * (each row keeps its newest 20, so one old error repeating fast counts at most 20 here — the server count still
 * reaches its limit of 10, and a new error counts in full).
 */
export function createPrismaSiteAlertFacts(prisma: PrismaClient) {
  return {
    async errors(since: Date, newSince: Date): Promise<ErrorWindowFacts> {
      const [groups, fresh] = await Promise.all([
        prisma.errorGroup.findMany({
          where: { status: 'OPEN', lastSeenAt: { gte: since }, kind: { notIn: [...NOT_COUNTED_KINDS] } },
          select: { id: true, kind: true, count: true, firstSeenAt: true },
        }),
        prisma.errorGroup.findMany({
          where: { status: 'OPEN', kind: 'SERVER', firstSeenAt: { gte: newSince } },
          select: { id: true, title: true, count: true },
          orderBy: { count: 'desc' },
          take: 20,
        }),
      ]);
      const older = groups.filter((g) => g.firstSeenAt < since).map((g) => g.id);
      const inWindow = new Map<string, number>();
      if (older.length) {
        const sums = await prisma.errorEvent.groupBy({ by: ['groupId'], where: { groupId: { in: older }, at: { gte: since } }, _sum: { count: true } });
        for (const s of sums) inWindow.set(s.groupId, s._sum.count ?? 0);
      }
      let server = 0;
      let any = 0;
      for (const g of groups) {
        const n = g.firstSeenAt >= since ? g.count : (inWindow.get(g.id) ?? 0);
        any += n;
        if (g.kind === 'SERVER') server += n;
      }
      return { server, any, newServer: fresh.map((g) => ({ id: g.id, title: g.title, count: g.count })) };
    },

    async watch(): Promise<SiteWatchRow | null> {
      const r = await prisma.siteWatch.findUnique({ where: { id: SITE_WATCH_ID } });
      return r ? { checkedAt: r.checkedAt, ok: r.ok, detail: r.detail, downSince: r.downSince, lastAlertAt: r.lastAlertAt, lastAlert: r.lastAlert } : null;
    },
  };
}
