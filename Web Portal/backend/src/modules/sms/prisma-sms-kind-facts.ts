import type { PrismaClient } from '@prisma/client';
import { STAFF_ONLY_WHERE } from '../clients/client-kind';
import { MEETING_LEAD_MS, meetingStop, planMeetingSms, type MeetingFacts, type SmsExtraSource } from './sms-kinds';

/**
 * More SMS (12 Dec 2026): the database reads behind the new kinds' sources (sms-kinds.ts is the pure part). Each source
 * reads only what it needs: meetings starting in the next 15 minutes, and the meetings of waiting messages.
 */

/** A booking that doesn't hold its room: the meeting has no room to name. */
const ROOMLESS = ['CANCELLED', 'DECLINED', 'CLASH', 'RELEASED'];

export function createPrismaMeetingSource(deps: { prisma: PrismaClient; timeZone: string; appUrl: string }): SmsExtraSource {
  const { prisma } = deps;
  const select = {
    id: true,
    title: true,
    startAt: true,
    status: true,
    deletedAt: true,
    timeZone: true,
    location: true,
    onlineLink: true,
    organizerId: true,
    roomBooking: { select: { status: true, room: { select: { name: true } } } },
    attendees: { where: { userId: { not: null } }, select: { userId: true, response: true } },
  } as const;
  type Row = { id: string; title: string; startAt: Date; status: string; deletedAt: Date | null; timeZone: string | null; location: string | null; onlineLink: string | null; organizerId: string; roomBooking: { status: string; room: { name: string } } | null; attendees: { userId: string | null; response: string }[] };

  /** Only staff get these (a guest or client account is never texted). */
  async function staffOf(ids: string[]): Promise<Set<string>> {
    if (ids.length === 0) return new Set();
    return new Set((await prisma.user.findMany({ where: { id: { in: ids }, ...STAFF_ONLY_WHERE }, select: { id: true } })).map((u) => u.id));
  }

  async function factsOf(rows: Row[]): Promise<MeetingFacts[]> {
    const staff = await staffOf([...new Set(rows.flatMap((m) => [m.organizerId, ...m.attendees.map((a) => a.userId!)]))]);
    return rows.map((m) => {
      const room = m.roomBooking && !ROOMLESS.includes(m.roomBooking.status) ? m.roomBooking.room.name : null;
      const where = room ?? (m.onlineLink ? 'Online' : m.location?.trim() || null);
      const of = (r: string) => m.attendees.filter((a) => a.response === r && staff.has(a.userId!)).map((a) => a.userId!);
      return {
        id: m.id,
        title: m.title,
        startAt: m.startAt,
        status: m.status,
        deleted: !!m.deletedAt,
        timeZone: m.timeZone || deps.timeZone,
        where,
        organizerId: staff.has(m.organizerId) ? m.organizerId : '',
        acceptedIds: of('ACCEPTED'),
        declinedIds: of('DECLINED'),
      };
    });
  }

  return {
    kind: 'MEETING',
    async plan(at) {
      const rows = (await prisma.meeting.findMany({
        where: { status: 'SCHEDULED', deletedAt: null, startAt: { gt: at, lte: new Date(at.getTime() + MEETING_LEAD_MS) } },
        select,
      })) as Row[];
      const facts = await factsOf(rows);
      return planMeetingSms({ now: at, meetings: facts, appUrl: deps.appUrl }).filter((p) => p.userId);
    },
    async stop(rows, at) {
      const ids = [...new Set(rows.map((r) => r.refId?.replace(/^meeting:/, '')).filter((x): x is string => !!x))];
      const found = await factsOf((await prisma.meeting.findMany({ where: { id: { in: ids } }, select })) as Row[]);
      const byId = new Map(found.map((m) => [`meeting:${m.id}`, m]));
      const out = new Map<string, string>();
      for (const r of rows) {
        const why = meetingStop(r, r.refId ? byId.get(r.refId) : undefined, at);
        if (why) out.set(r.id, why);
      }
      return out;
    },
  };
}
