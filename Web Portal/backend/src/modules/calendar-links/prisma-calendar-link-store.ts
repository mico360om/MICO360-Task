import type { PrismaClient } from '@prisma/client';
import type { CalendarLinkStore, LinkRow, LinkStatus } from './calendar-link-store';

const DAY = 86_400_000;

type Row = {
  id: string;
  userId: string;
  name: string;
  color: string;
  urlEnc: string;
  urlHint: string;
  status: string;
  problem: string | null;
  lastTriedAt: Date | null;
  lastOkAt: Date | null;
  eventCount: number;
  failures: number;
  nextTryAt: Date | null;
  readingUntil: Date | null;
  createdAt: Date;
};
const asLink = (r: Row): LinkRow => ({ ...r, status: (['new', 'ok', 'error'].includes(r.status) ? r.status : 'new') as LinkStatus });

/** Calendar integration: pasted calendar links and their copied events on Prisma. */
export function createPrismaCalendarLinkStore(prisma: PrismaClient): CalendarLinkStore {
  return {
    async list(userId) {
      return (await prisma.calendarLink.findMany({ where: { userId }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] })).map(asLink);
    },
    async get(id) {
      const r = await prisma.calendarLink.findUnique({ where: { id } });
      return r ? asLink(r) : null;
    },
    async count(userId) {
      return prisma.calendarLink.count({ where: { userId } });
    },
    async add(data) {
      return asLink(await prisma.calendarLink.create({ data }));
    },
    async update(id, patch) {
      return asLink(await prisma.calendarLink.update({ where: { id }, data: patch }));
    },
    async remove(id) {
      // The events go with it (ON DELETE CASCADE); deleteMany: removing twice is harmless.
      await prisma.calendarLink.deleteMany({ where: { id } });
    },
    async claim(linkId, now, until) {
      // One read of a link at a time: overlapping reads (Add or Refresh while the sweep reads it) would fight over
      // its events' rows.
      const r = await prisma.calendarLink.updateMany({ where: { id: linkId, OR: [{ readingUntil: null }, { readingUntil: { lte: now } }] }, data: { readingUntil: until } });
      return r.count === 1;
    },
    async release(linkId) {
      await prisma.calendarLink.updateMany({ where: { id: linkId }, data: { readingUntil: null } });
    },
    async replaceEvents(linkId, events, at) {
      const link = await prisma.calendarLink.findUnique({ where: { id: linkId }, select: { userId: true } });
      if (!link) return;
      await prisma.$transaction(async (tx) => {
        await tx.calendarLinkEvent.deleteMany({ where: { linkId } });
        for (let i = 0; i < events.length; i += 500) {
          await tx.calendarLinkEvent.createMany({
            data: events.slice(i, i + 500).map((e) => ({ linkId, userId: link.userId, uid: e.uid, title: e.title, location: e.location, allDay: e.allDay, startAt: e.startAt, endAt: e.endAt })),
          });
        }
        await tx.calendarLink.updateMany({ where: { id: linkId }, data: { status: 'ok', problem: null, lastTriedAt: at, lastOkAt: at, eventCount: events.length, failures: 0, nextTryAt: null, readingUntil: null } });
      });
    },
    async markFailed(linkId, problem, at, retry) {
      await prisma.calendarLink.updateMany({ where: { id: linkId }, data: { status: 'error', problem: problem.slice(0, 32), lastTriedAt: at, failures: retry.failures, nextTryAt: retry.nextTryAt, readingUntil: null } });
    },
    async due(before, limit, now) {
      const rows = await prisma.calendarLink.findMany({
        where: {
          AND: [
            { OR: [{ lastTriedAt: null }, { lastTriedAt: { lt: before } }] },
            { OR: [{ nextTryAt: null }, { nextTryAt: { lte: now } }] },
            { OR: [{ readingUntil: null }, { readingUntil: { lte: now } }] },
          ],
          user: { status: 'ACTIVE', deletedAt: null },
        },
        orderBy: [{ lastTriedAt: 'asc' }, { id: 'asc' }],
        take: limit,
      });
      return rows.map(asLink);
    },
    async eventsBetween(userId, from, to) {
      // An all-day event's endAt is its last day's midnight: a day earlier covers it.
      const rows = await prisma.calendarLinkEvent.findMany({
        where: { userId, startAt: { lt: to }, endAt: { gte: new Date(from.getTime() - DAY) } },
        include: { link: { select: { name: true, color: true } } },
        orderBy: [{ startAt: 'asc' }, { id: 'asc' }],
        take: 3000,
      });
      return rows
        .filter((e) => (e.allDay ? e.endAt.getTime() + DAY : Math.max(e.endAt.getTime(), e.startAt.getTime() + 1)) > from.getTime())
        .map(({ link, ...e }) => ({ ...e, linkName: link.name, linkColor: link.color }));
    },
  };
}
