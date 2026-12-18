import { Prisma, type PrismaClient, type Meeting } from '@prisma/client';
import type {
  MeetingRepository,
  MeetingRecord,
  CreateMeetingData,
  UpdateMeetingData,
  MeetingListFilter,
  RecurrenceRule,
  MeetingAccessCore,
  MeetingSeriesStore,
  EndedMeetingSweep,
  BusyMeetingsStore,
} from './meeting-repository';
import { BUSY_ROWS_LIMIT } from './meeting-repository';
import { hasActiveCompany, LIVE_PROJECT_WHERE } from '../companies/company-access';
import { MEETING_DEFAULT_LENGTH_MS } from './meeting-end';

type Row = Meeting;

function toRecord(r: Row): MeetingRecord {
  return {
    id: r.id,
    title: r.title,
    description: r.description,
    category: r.category,
    status: r.status,
    projectId: r.projectId,
    companyId: r.companyId,
    organizerId: r.organizerId,
    location: r.location,
    roomId: r.roomId ?? null,
    roomPrivate: !!r.roomPrivate,
    onlineLink: r.onlineLink,
    // 1.23 Teams links: the marker and whether it's still to be made — never the Teams meeting's id.
    onlineMeetingProvider: r.onlineMeetingProvider === 'TEAMS' ? 'TEAMS' : null,
    teamsLinkPending: r.onlineMeetingProvider === 'TEAMS' && !r.onlineMeetingId,
    startAt: r.startAt,
    endAt: r.endAt,
    timeZone: r.timeZone,
    recurrenceRule: (r.recurrenceRule as RecurrenceRule | null) ?? null,
    recurrenceParentId: r.recurrenceParentId,
    recurrenceStart: r.recurrenceStart,
    templateId: r.templateId,
    transcript: r.transcript,
    invitesSentAt: r.invitesSentAt,
    reminderSentAt: r.reminderSentAt,
    createdById: r.createdById,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
    seriesId: r.seriesId,
  };
}

/** A record with its deletion time (series bookkeeping sees deleted meetings too). */
const withDeleted = (r: Row): MeetingRecord => ({ ...toRecord(r), deletedAt: r.deletedAt });

/** The columns an update may set (undefined leaves a column unchanged). */
function updateData(patch: UpdateMeetingData): Prisma.MeetingUncheckedUpdateInput {
  return {
    ...(patch.title !== undefined ? { title: patch.title } : {}),
    ...(patch.description !== undefined ? { description: patch.description } : {}),
    ...(patch.category !== undefined ? { category: patch.category } : {}),
    ...(patch.status !== undefined ? { status: patch.status } : {}),
    ...(patch.projectId !== undefined ? { projectId: patch.projectId } : {}),
    ...(patch.companyId !== undefined ? { companyId: patch.companyId } : {}),
    ...(patch.organizerId !== undefined ? { organizerId: patch.organizerId } : {}),
    ...(patch.location !== undefined ? { location: patch.location } : {}),
    ...(patch.roomId !== undefined ? { roomId: patch.roomId } : {}),
    ...(patch.roomPrivate !== undefined ? { roomPrivate: patch.roomPrivate } : {}),
    ...(patch.onlineLink !== undefined ? { onlineLink: patch.onlineLink } : {}),
    ...(patch.onlineMeetingProvider !== undefined ? { onlineMeetingProvider: patch.onlineMeetingProvider } : {}),
    ...(patch.startAt !== undefined ? { startAt: patch.startAt } : {}),
    ...(patch.endAt !== undefined ? { endAt: patch.endAt } : {}),
    ...(patch.timeZone !== undefined ? { timeZone: patch.timeZone } : {}),
    // null clears the rule (a series made one-off again); undefined leaves it unchanged.
    ...(patch.recurrenceRule !== undefined
      ? { recurrenceRule: patch.recurrenceRule === null ? Prisma.DbNull : (patch.recurrenceRule as unknown as Prisma.InputJsonValue) }
      : {}),
    ...(patch.recurrenceParentId !== undefined ? { recurrenceParentId: patch.recurrenceParentId } : {}),
    ...(patch.recurrenceStart !== undefined ? { recurrenceStart: patch.recurrenceStart } : {}),
    ...(patch.invitesSentAt !== undefined ? { invitesSentAt: patch.invitesSentAt } : {}),
  };
}

/** Approved minutes taken off a project's client page because their meeting was re-filed under another project. */
export interface ClientMinutesHidden {
  meetingId: string;
  fromProjectId: string | null;
  toProjectId: string | null;
}

/**
 * A meeting re-filed under another project (or none) takes its minutes off the client page they were
 * shown on — in the same transaction as the move. Returns what was hidden, or null.
 */
async function hideMinutesMovedAway(tx: Prisma.TransactionClient, meetingId: string, projectId: string | null): Promise<ClientMinutesHidden | null> {
  const shown = await tx.meetingMinutes.findFirst({ where: { meetingId, clientVisible: true }, select: { clientVisibleProjectId: true } });
  if (!shown || (shown.clientVisibleProjectId !== null && shown.clientVisibleProjectId === projectId)) return null;
  await tx.meetingMinutes.updateMany({ where: { meetingId }, data: { clientVisible: false, clientVisibleProjectId: null, clientShowRisks: false } });
  return { meetingId, fromProjectId: shown.clientVisibleProjectId, toProjectId: projectId };
}

/**
 * Which meetings a list shows (MeetingListFilter.scope) as a where clause — the meetings list's rule, and
 * the one search (1.23) asks for its meetings: with a pick, the picked company's meetings only (its
 * projects' ids only filter the person's own meetings; nothing of a project they can't see is returned);
 * otherwise the person's own meetings (with an active company of their own) and their projects' meetings.
 * `{}` (no condition) when the scope has none (an administrator listing everything).
 *
 * A person's own meetings are those they organize, created or attend — meeting-access.ts's people of a
 * meeting (review #21: a creator who handed a meeting to another organizer, or copied one with
 * Duplicate, may open it, so it stays in their lists and search).
 */
export const ownMeetingWhere = (userId: string): Prisma.MeetingWhereInput[] => [{ organizerId: userId }, { createdById: userId }, { attendees: { some: { userId } } }];

export async function meetingScopeWhere(prisma: Pick<PrismaClient, 'projectCompany' | 'companyMember'>, scope: NonNullable<MeetingListFilter['scope']>): Promise<Prisma.MeetingWhereInput> {
  if (scope.pick) {
    const { companyId, everyone } = scope.pick;
    const ofCompany = (await prisma.projectCompany.findMany({ where: { companyId }, select: { projectId: true } })).map((r) => r.projectId);
    const own: Prisma.MeetingWhereInput = everyone ? {} : { OR: ownMeetingWhere(scope.userId) };
    return {
      OR: [
        { projectId: { in: scope.projectIds ?? [] } },
        { projectId: { in: ofCompany }, ...own },
        { projectId: null, companyId, ...own },
      ],
    };
  }
  if (scope.projectIds === null) return {};
  // companies: being one of a meeting's people counts only with an active company of their own.
  const or: Prisma.MeetingWhereInput[] = scope.admin || (await hasActiveCompany(prisma, scope.userId)) ? ownMeetingWhere(scope.userId) : [{ id: '' }];
  if (scope.projectIds.length > 0) or.push({ projectId: { in: scope.projectIds } });
  return { OR: or };
}

/** A meeting row's access facts (accessCore / accessCores). */
function accessCoreOf(row: { organizerId: string; createdById: string; projectId: string | null; attendees: Array<{ userId: string | null; isOrganizer: boolean; response: string }> }): MeetingAccessCore {
  const staff = row.attendees.filter((a): a is typeof a & { userId: string } => !!a.userId);
  return {
    organizerId: row.organizerId,
    createdById: row.createdById,
    projectId: row.projectId,
    attendeeUserIds: staff.map((a) => a.userId),
    coOrganizerIds: staff.filter((a) => a.isOrganizer).map((a) => a.userId),
    activeAttendeeUserIds: staff.filter((a) => a.response !== 'DECLINED').map((a) => a.userId),
  };
}

export function createPrismaMeetingRepository(
  prisma: PrismaClient,
  hooks: { onClientMinutesHidden?: (hidden: ClientMinutesHidden) => void } = {},
): MeetingRepository & MeetingSeriesStore & EndedMeetingSweep & BusyMeetingsStore {
  const reportHidden = (hidden: (ClientMinutesHidden | null)[]) => {
    for (const h of hidden) if (h) hooks.onClientMinutesHidden?.(h);
  };
  return {
    async create(data: CreateMeetingData) {
      const row = await prisma.meeting.create({
        data: {
          title: data.title,
          description: data.description ?? null,
          category: data.category ?? null,
          status: data.status ?? 'DRAFT',
          projectId: data.projectId ?? null,
          companyId: data.companyId ?? null,
          organizerId: data.organizerId,
          location: data.location ?? null,
          roomId: data.roomId ?? null,
          roomPrivate: data.roomPrivate ?? false,
          onlineLink: data.onlineLink ?? null,
          onlineMeetingProvider: data.onlineMeetingProvider ?? null,
          startAt: data.startAt,
          endAt: data.endAt ?? null,
          timeZone: data.timeZone ?? null,
          recurrenceRule: (data.recurrenceRule ?? undefined) as Prisma.InputJsonValue | undefined,
          recurrenceParentId: data.recurrenceParentId ?? null,
          recurrenceStart: data.recurrenceStart ?? null,
          templateId: data.templateId ?? null,
          invitesSentAt: data.invitesSentAt ?? null,
          createdById: data.createdById,
          seriesId: data.seriesId ?? null,
        },
      });
      return toRecord(row);
    },

    async findById(id) {
      const row = await prisma.meeting.findFirst({ where: { id, deletedAt: null } });
      return row ? toRecord(row) : null;
    },

    async list(filter: MeetingListFilter) {
      const where: Prisma.MeetingWhereInput = { deletedAt: null };
      if (filter.projectId) where.projectId = filter.projectId;
      if (filter.status) where.status = filter.status;
      if (filter.organizerId) where.organizerId = filter.organizerId;
      if (filter.from || filter.to) where.startAt = { ...(filter.from ? { gte: filter.from } : {}), ...(filter.to ? { lt: filter.to } : {}) };
      // Object-level scope: non-admins see meetings they organize/attend or in their accessible projects.
      const scoped = filter.scope ? await meetingScopeWhere(prisma, filter.scope) : {};
      if (scoped.OR) where.OR = scoped.OR;
      // A calendar range lists every meeting in it, soonest first.
      if (filter.from || filter.to) {
        return (await prisma.meeting.findMany({ where, orderBy: { startAt: 'asc' }, take: 2000 })).map(toRecord);
      }
      // The plain list, newest first: every meeting still to come (repeating meetings make many
      // copies weeks ahead, which must not push today's out) and the 500 most recent before now.
      const now = new Date();
      const [upcoming, past] = await Promise.all([
        prisma.meeting.findMany({ where: { ...where, startAt: { gte: now } }, orderBy: { startAt: 'asc' }, take: 2000 }),
        prisma.meeting.findMany({ where: { ...where, startAt: { lt: now } }, orderBy: { startAt: 'desc' }, take: 500 }),
      ]);
      return [...upcoming.reverse(), ...past].map(toRecord);
    },

    async update(id, patch: UpdateMeetingData) {
      if (patch.projectId === undefined) {
        const row = await prisma.meeting.update({ where: { id }, data: updateData(patch) });
        return toRecord(row);
      }
      const { row, hidden } = await prisma.$transaction(async (tx) => {
        const row = await tx.meeting.update({ where: { id }, data: updateData(patch) });
        return { row, hidden: await hideMinutesMovedAway(tx, id, patch.projectId ?? null) };
      });
      reportHidden([hidden]);
      return toRecord(row);
    },

    async softDelete(id) {
      await prisma.meeting.update({ where: { id }, data: { deletedAt: new Date() } });
    },

    async accessCore(id): Promise<MeetingAccessCore | null> {
      const row = await prisma.meeting.findFirst({
        where: { id, deletedAt: null },
        select: { organizerId: true, createdById: true, projectId: true, attendees: { select: { userId: true, isOrganizer: true, response: true } } },
      });
      return row ? accessCoreOf(row) : null;
    },

    // Speed (Dec 2026): many meetings' access facts in one read (the Dashboard priorities, review lists).
    async accessCores(ids): Promise<Map<string, MeetingAccessCore>> {
      if (ids.length === 0) return new Map();
      const rows = await prisma.meeting.findMany({
        where: { id: { in: [...ids] }, deletedAt: null },
        select: { id: true, organizerId: true, createdById: true, projectId: true, attendees: { select: { userId: true, isOrganizer: true, response: true } } },
      });
      return new Map(rows.map((row) => [row.id, accessCoreOf(row)]));
    },

    async memberships(userId, meetingIds) {
      const out = new Map<string, { coOrganizer: boolean; invited: boolean }>();
      if (meetingIds.length === 0) return out;
      const rows = await prisma.meetingAttendee.findMany({
        where: { userId, meetingId: { in: [...meetingIds] } },
        select: { meetingId: true, isOrganizer: true, response: true },
      });
      for (const r of rows) {
        const was = out.get(r.meetingId);
        out.set(r.meetingId, { coOrganizer: (was?.coOrganizer ?? false) || r.isOrganizer, invited: (was?.invited ?? false) || r.response !== 'DECLINED' });
      }
      return out;
    },

    async markInvitesSent(id, at) {
      await prisma.meeting.update({ where: { id }, data: { invitesSentAt: at } });
    },

    async markReminderSent(id, at) {
      await prisma.meeting.update({ where: { id }, data: { reminderSentAt: at } });
    },

    async busyBetween(userIds, from, to, excludeMeetingId) {
      if (userIds.length === 0) return [];
      const rows = await prisma.meeting.findMany({
        where: {
          deletedAt: null,
          status: { not: 'CANCELLED' },
          ...(excludeMeetingId ? { id: { not: excludeMeetingId } } : {}),
          startAt: { lt: to },
          AND: [
            // Overlaps the window: ends after it starts (no end: an hour after its start).
            { OR: [{ endAt: { gt: from } }, { endAt: null, startAt: { gt: new Date(from.getTime() - MEETING_DEFAULT_LENGTH_MS) } }] },
            { OR: [{ organizerId: { in: userIds } }, { attendees: { some: { userId: { in: userIds } } } }] },
          ],
        },
        select: { id: true, title: true, startAt: true, endAt: true, organizerId: true, attendees: { where: { userId: { in: userIds } }, select: { userId: true } } },
        orderBy: { startAt: 'asc' },
        take: BUSY_ROWS_LIMIT,
      });
      return rows.map((m) => ({
        meetingId: m.id,
        title: m.title,
        start: m.startAt,
        end: m.endAt ?? new Date(m.startAt.getTime() + MEETING_DEFAULT_LENGTH_MS),
        userIds: [...new Set([...(userIds.includes(m.organizerId) ? [m.organizerId] : []), ...m.attendees.map((a) => a.userId).filter((u): u is string => !!u)])],
      }));
    },

    async visibleTo(meetingIds, userId, projectIds) {
      if (meetingIds.length === 0) return new Set<string>();
      if (projectIds === null) return new Set(meetingIds);
      // companies: being one of a meeting's people counts only with an active company of their own.
      const own = (await hasActiveCompany(prisma, userId)) ? ownMeetingWhere(userId) : [];
      const rows = await prisma.meeting.findMany({
        where: {
          id: { in: meetingIds },
          OR: [...own, ...(projectIds.length ? [{ projectId: { in: projectIds } }] : []), { id: '' }],
        },
        select: { id: true },
      });
      return new Set(rows.map((r) => r.id));
    },

    async completeEnded(now) {
      const ended = await prisma.meeting.findMany({
        where: {
          deletedAt: null,
          status: { in: ['SCHEDULED', 'IN_PROGRESS'] },
          // The same rule as meetingHasEnded: its end time, else an hour after it starts.
          OR: [{ endAt: { lte: now } }, { endAt: null, startAt: { lte: new Date(now.getTime() - MEETING_DEFAULT_LENGTH_MS) } }],
        },
        select: { id: true },
      });
      const ids = ended.map((m) => m.id);
      if (ids.length) {
        // The status check again, so a meeting cancelled meanwhile stays cancelled.
        await prisma.meeting.updateMany({ where: { id: { in: ids }, status: { in: ['SCHEDULED', 'IN_PROGRESS'] } }, data: { status: 'COMPLETED' } });
      }
      return ids;
    },

    async findAnyById(id) {
      const row = await prisma.meeting.findUnique({ where: { id } });
      return row ? withDeleted(row) : null;
    },

    async listSeries(rootId) {
      const rows = await prisma.meeting.findMany({
        where: { OR: [{ id: rootId }, { recurrenceParentId: rootId }] },
        orderBy: [{ recurrenceStart: 'asc' }, { startAt: 'asc' }],
      });
      // The first meeting leads even if it was moved after a later one.
      return rows.map(withDeleted).sort((a, b) => (a.id === rootId ? -1 : b.id === rootId ? 1 : 0));
    },

    async listSeriesRoots() {
      const rows = await prisma.meeting.findMany({
        where: { recurrenceParentId: null, recurrenceRule: { not: Prisma.DbNull } },
        take: 5000,
      });
      // 1.22: an archived project is read-only — its repeating meetings make no more meetings (its own
      // status, or all its companies archived); reopening it lets the next top-up carry on.
      const projectIds = [...new Set(rows.map((r) => r.projectId).filter((id): id is string => !!id))];
      const archived = projectIds.length
        ? new Set((await prisma.project.findMany({ where: { id: { in: projectIds }, NOT: LIVE_PROJECT_WHERE }, select: { id: true } })).map((p) => p.id))
        : new Set<string>();
      return rows
        .filter((r) => !r.projectId || !archived.has(r.projectId))
        .map(withDeleted)
        .filter((r) => r.recurrenceRule && !r.recurrenceRule.paused);
    },

    async applySeriesChanges(changes, remove = []) {
      if (changes.length === 0 && remove.length === 0) return;
      const hidden = await prisma.$transaction(async (tx) => {
        // Clear the places being changed or freed first: two meetings swapping places never share one.
        const clearing = [...changes.filter((c) => c.patch.recurrenceStart !== undefined).map((c) => c.id), ...remove];
        if (clearing.length) await tx.meeting.updateMany({ where: { id: { in: clearing } }, data: { recurrenceStart: null } });
        if (remove.length) {
          await tx.meeting.updateMany({
            where: { id: { in: remove } },
            data: { deletedAt: new Date(), recurrenceParentId: null, recurrenceRule: Prisma.DbNull },
          });
        }
        for (const c of changes) await tx.meeting.update({ where: { id: c.id }, data: updateData(c.patch) });
        // Meetings re-filed under another project leave their old client page in the same write.
        const moved: (ClientMinutesHidden | null)[] = [];
        for (const c of changes) if (c.patch.projectId !== undefined) moved.push(await hideMinutesMovedAway(tx, c.id, c.patch.projectId ?? null));
        return moved;
      });
      reportHidden(hidden);
    },

    async removeMany(ids, opts) {
      if (ids.length === 0) return;
      await prisma.meeting.updateMany({
        where: { id: { in: ids } },
        data: { deletedAt: new Date(), ...(opts?.detach ? { recurrenceParentId: null, recurrenceStart: null, recurrenceRule: Prisma.DbNull } : {}) },
      });
    },
  };
}
