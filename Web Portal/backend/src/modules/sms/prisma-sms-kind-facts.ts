import type { PrismaClient } from '@prisma/client';
import { STAFF_ONLY_WHERE } from '../clients/client-kind';
import { LIVE_PROJECT_WHERE } from '../companies/company-access';
import { NOT_ARCHIVED } from '../tasks/task-archive-where';
import { isTaskDone } from '../tasks/task-status';
import { workingHoursBetween } from '../kpis/working-time';
import type { WorkCalendar, WorkHours } from '../../lib/working-days';
import { MEETING_LEAD_MS, approvalRef, meetingStop, planMeetingSms, type ApprovalFacts, type ApprovalFactsPort, type MeetingFacts, type SmsExtraSource, type UrgentTaskFacts } from './sms-kinds';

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

/**
 * More SMS, kind 3: the approvals waiting for a decision — finished tasks waiting for approval (their project's
 * approvers, never the one who asked) and room bookings waiting for an administrator (active administrators: they
 * decide them). The wait starts when the task was finished / the booking was made.
 */
export function createPrismaApprovalFacts(deps: {
  prisma: PrismaClient;
  timeZone: string;
  approvers(projectId: string, exceptId: string | null): Promise<string[]>;
  rules(companyId: string | null): Promise<{ calendar: WorkCalendar; hours: WorkHours }>;
}): ApprovalFactsPort {
  const { prisma } = deps;
  const taskSelect = { id: true, key: true, title: true, approvalRequestedAt: true, approvalRequestedById: true, deletedAt: true, archivedAt: true, mergedIntoId: true, projectId: true, project: { select: { mainCompanyId: true, deletedAt: true } } } as const;
  const roomSelect = { id: true, status: true, createdAt: true, startAt: true, endAt: true, companyId: true, room: { select: { name: true } } } as const;

  async function admins(): Promise<string[]> {
    return (await prisma.user.findMany({ where: { status: 'ACTIVE', deletedAt: null, ...STAFF_ONLY_WHERE, roles: { some: { role: { name: 'ADMIN' } } } }, select: { id: true } })).map((u) => u.id);
  }

  type TaskRow = { id: string; key: string; title: string; approvalRequestedAt: Date | null; approvalRequestedById: string | null; deletedAt: Date | null; archivedAt: Date | null; mergedIntoId: string | null; projectId: string; project: { mainCompanyId: string | null; deletedAt: Date | null } };
  async function ofTasks(rows: TaskRow[]): Promise<ApprovalFacts[]> {
    return Promise.all(
      rows.map(async (t) => {
        const open = !!t.approvalRequestedAt && !t.deletedAt && !t.archivedAt && !t.mergedIntoId && !t.project.deletedAt;
        return {
          ref: approvalRef('TASK', t.id),
          kind: 'TASK' as const,
          taskId: t.id,
          key: t.key,
          title: t.title,
          startAt: null,
          requestedAt: t.approvalRequestedAt ?? new Date(0),
          open,
          approverIds: open ? await deps.approvers(t.projectId, t.approvalRequestedById) : [],
          companyId: t.project.mainCompanyId,
          timeZone: deps.timeZone,
        };
      }),
    );
  }
  type RoomRow = { id: string; status: string; createdAt: Date; startAt: Date; endAt: Date; companyId: string | null; room: { name: string } };
  function ofRooms(rows: RoomRow[], approverIds: string[], now: Date): ApprovalFacts[] {
    return rows.map((b) => ({
      ref: approvalRef('ROOM', b.id),
      kind: 'ROOM' as const,
      taskId: null,
      key: null,
      title: b.room.name,
      startAt: b.startAt,
      requestedAt: b.createdAt,
      open: b.status === 'PENDING' && b.endAt > now,
      approverIds,
      companyId: b.companyId,
      timeZone: deps.timeZone,
    }));
  }

  return {
    async waiting(before, since) {
      const tasks = (await prisma.task.findMany({
        where: { approvalRequestedAt: { lte: before, gte: since }, deletedAt: null, archivedAt: null, mergedIntoId: null },
        select: taskSelect,
        take: 500,
      })) as TaskRow[];
      const now = new Date();
      const rooms = (await prisma.roomBooking.findMany({ where: { status: 'PENDING', createdAt: { lte: before, gte: since }, endAt: { gt: now } }, select: roomSelect, take: 500 })) as RoomRow[];
      return [...(await ofTasks(tasks)), ...ofRooms(rooms, rooms.length ? await admins() : [], now)].filter((a) => a.open);
    },
    async byRefs(refs) {
      const taskIds = refs.filter((r) => r.startsWith('task:')).map((r) => r.slice(5));
      const roomIds = refs.filter((r) => r.startsWith('room:')).map((r) => r.slice(5));
      const tasks = taskIds.length ? ((await prisma.task.findMany({ where: { id: { in: taskIds } }, select: taskSelect })) as TaskRow[]) : [];
      const rooms = roomIds.length ? ((await prisma.roomBooking.findMany({ where: { id: { in: roomIds } }, select: roomSelect })) as RoomRow[]) : [];
      return [...(await ofTasks(tasks)), ...ofRooms(rooms, rooms.length ? await admins() : [], new Date())];
    },
    async workingHours(companyId, from, to, timeZone) {
      const r = await deps.rules(companyId);
      return workingHoursBetween(from, to, timeZone, r.calendar, r.hours);
    },
  };
}

/** More SMS, kind 4: open Urgent tasks (not Super Urgent) whose due day is before today and not before `sinceDay`. */
export function createPrismaUrgentOverdueTasks(prisma: PrismaClient) {
  return async (today: string, sinceDay: string): Promise<UrgentTaskFacts[]> => {
    const rows = await prisma.task.findMany({
      where: {
        priority: 'URGENT',
        dueDate: { lt: new Date(`${today}T00:00:00.000Z`), gte: new Date(`${sinceDay}T00:00:00.000Z`) },
        deletedAt: null,
        mergedIntoId: null,
        completedAt: null,
        ...NOT_ARCHIVED,
        project: { is: { deletedAt: null, ...LIVE_PROJECT_WHERE } },
        assignees: { some: {} },
      },
      select: { id: true, key: true, title: true, dueDate: true, completedAt: true, column: { select: { category: true } }, assignees: { select: { userId: true } } },
      take: 1000,
    });
    return rows
      .filter((t) => !isTaskDone({ columnCategory: t.column?.category ?? null, completedAt: t.completedAt }))
      .map((t) => ({ id: t.id, key: t.key, title: t.title, dueDay: t.dueDate!.toISOString().slice(0, 10), assigneeIds: t.assignees.map((a) => a.userId) }));
  };
}
