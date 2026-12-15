import type { PrismaClient } from '@prisma/client';
import { noteText } from '../../lib/rich-text';
import { STAFF_ONLY_WHERE } from '../clients/client-kind';
import { zonedDayKey } from '../../lib/due-date';
import { createPrismaFinalMinutesRepository } from './final-minutes-repository';
import type { NamedPerson } from './meeting-ai-words';
import { localeOf, type BriefMeeting, type BriefReader, type PrepBriefStore } from './prep-brief';
import type { SuggestionInput } from './action-suggestions';

/**
 * AI for meetings (16 Dec 2026): what the three features read from MySQL / MariaDB — the meeting's notes, people and
 * action items (suggestions), the prep brief's facts, and people's names and languages. Read-only.
 */

const LIVE = { deletedAt: null, status: { notIn: ['CANCELLED' as const] } };
const nameOf = (u: { firstName: string; lastName: string; username: string }) => `${u.firstName} ${u.lastName}`.trim() || u.username;

export interface SuggestionData extends SuggestionInput {
  meeting: { id: string; title: string; projectId: string | null; organizerId: string };
}

export function createPrismaAiMeetings(prisma: PrismaClient, opts: { timeZone: string }) {
  const finalMinutes = createPrismaFinalMinutesRepository(prisma);
  async function names(userIds: string[]): Promise<Map<string, string>> {
    if (!userIds.length) return new Map();
    const rows = await prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, firstName: true, lastName: true, username: true } });
    return new Map(rows.map((u) => [u.id, nameOf(u)]));
  }

  /** The meeting's notes (plain words), its people (organizer + invited staff), action items and agenda — for suggestions. */
  async function suggestionData(meetingId: string): Promise<SuggestionData | null> {
    const m = await prisma.meeting.findFirst({
      where: { id: meetingId, deletedAt: null },
      select: { id: true, title: true, startAt: true, timeZone: true, projectId: true, organizerId: true },
    });
    if (!m) return null;
    const [notes, attendees, items, agenda] = await Promise.all([
      prisma.meetingNote.findMany({ where: { meetingId, deletedAt: null }, select: { id: true, body: true, bodyFormat: true, type: true, taskId: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], take: 300 }),
      prisma.meetingAttendee.findMany({ where: { meetingId, userId: { not: null } }, select: { userId: true } }),
      prisma.actionItem.findMany({ where: { meetingId }, select: { description: true }, take: 500 }),
      prisma.agendaItem.findMany({ where: { meetingId }, select: { title: true }, orderBy: { position: 'asc' }, take: 50 }),
    ]);
    const ids = [...new Set([m.organizerId, ...attendees.flatMap((a) => (a.userId ? [a.userId] : []))])];
    const users = await prisma.user.findMany({ where: { id: { in: ids }, status: 'ACTIVE' }, select: { id: true, firstName: true, lastName: true, username: true } });
    const people: NamedPerson[] = users.map((u) => ({ id: u.id, name: nameOf(u), aliases: [u.username] }));
    return {
      meeting: { id: m.id, title: m.title, projectId: m.projectId, organizerId: m.organizerId },
      title: m.title,
      meetingDay: zonedDayKey(m.startAt, m.timeZone || opts.timeZone),
      people,
      notes: notes.map((n) => ({ id: n.id, text: noteText({ body: n.body, bodyFormat: n.bodyFormat }), type: n.type, taskId: n.taskId })),
      existing: items.map((i) => i.description),
      agenda: agenda.map((a) => a.title),
    };
  }

  /** A person's roles and language; null when not an active user. */
  async function reader(userId: string): Promise<BriefReader | null> {
    const u = await prisma.user.findFirst({ where: { id: userId, status: 'ACTIVE' }, select: { id: true, locale: true, roles: { select: { role: { select: { name: true } } } } } });
    return u ? { id: u.id, locale: localeOf(u.locale), roles: u.roles.map((r) => r.role.name) } : null;
  }

  /** The people a person could invite, before the known-people rule: active staff (never client accounts). */
  async function activeStaff(): Promise<NamedPerson[]> {
    const rows = await prisma.user.findMany({
      where: { deletedAt: null, status: 'ACTIVE', ...STAFF_ONLY_WHERE },
      select: { id: true, firstName: true, lastName: true, username: true },
      take: 5000,
    });
    return rows.map((u) => ({ id: u.id, name: nameOf(u), aliases: [u.username] }));
  }

  const briefStore: PrepBriefStore = {
    async meeting(id): Promise<BriefMeeting | null> {
      const m = await prisma.meeting.findFirst({
        where: { id, deletedAt: null },
        select: { id: true, title: true, startAt: true, timeZone: true, status: true, projectId: true, organizerId: true, companyId: true },
      });
      const project = m?.projectId ? await prisma.project.findUnique({ where: { id: m.projectId }, select: { name: true, mainCompanyId: true } }) : null;
      return m
        ? { id: m.id, title: m.title, startAt: m.startAt, timeZone: m.timeZone, status: m.status, projectId: m.projectId, projectName: project?.name ?? null, organizerId: m.organizerId, companyId: project?.mainCompanyId ?? m.companyId }
        : null;
    },

    async previousMeeting(meetingId) {
      const m = await prisma.meeting.findUnique({ where: { id: meetingId }, select: { id: true, startAt: true, seriesId: true, recurrenceParentId: true, recurrenceRule: true, projectId: true } });
      if (!m) return null;
      const before = { ...LIVE, id: { not: m.id }, startAt: { lt: m.startAt } };
      const pick = { orderBy: { startAt: 'desc' as const }, select: { id: true, title: true, startAt: true } };
      // 1. Its MeetingSeries. 2. Its repeat. 3. Its project's last meeting.
      if (m.seriesId) {
        const prev = await prisma.meeting.findFirst({ where: { ...before, seriesId: m.seriesId }, ...pick });
        if (prev) return prev;
      }
      const root = m.recurrenceParentId ?? (m.recurrenceRule ? m.id : null);
      if (root) {
        const prev = await prisma.meeting.findFirst({ where: { ...before, OR: [{ id: root }, { recurrenceParentId: root }] }, ...pick });
        if (prev) return prev;
      }
      if (m.projectId) return prisma.meeting.findFirst({ where: { ...before, projectId: m.projectId }, ...pick });
      return null;
    },

    async openActionItems(meetingId) {
      const rows = await prisma.actionItem.findMany({
        where: { meetingId, status: { notIn: ['COMPLETED', 'CANCELLED'] } },
        select: { id: true, description: true, assigneeId: true, dueDate: true },
        orderBy: [{ dueDate: 'asc' }, { createdAt: 'asc' }],
        take: 100,
      });
      return rows.map((r) => ({ id: r.id, text: r.description.trim(), assigneeId: r.assigneeId, dueDate: r.dueDate }));
    },

    async decisions(meetingId) {
      // The approved Final MOM's decisions (a draft isn't everyone's to see), else the DECISION notes.
      const fm = await finalMinutes.get(meetingId).catch(() => null);
      if (fm && fm.status === 'APPROVED' && fm.content.decisions.length) return fm.content.decisions;
      const notes = await prisma.meetingNote.findMany({ where: { meetingId, deletedAt: null, type: 'DECISION' }, select: { body: true, bodyFormat: true }, orderBy: { createdAt: 'asc' }, take: 30 });
      return notes.map((n) => noteText({ body: n.body, bodyFormat: n.bodyFormat }).trim()).filter(Boolean);
    },

    async overdueTasks(projectId, before) {
      const rows = await prisma.task.findMany({
        where: { projectId, deletedAt: null, archivedAt: null, completedAt: null, approvalRequestedAt: null, dueDate: { lt: before }, column: { category: { not: 'DONE' } } },
        select: { id: true, key: true, title: true, dueDate: true, assignees: { select: { userId: true } } },
        orderBy: [{ dueDate: 'asc' }, { createdAt: 'asc' }],
        take: 50,
      });
      return rows.map((r) => ({ id: r.id, key: r.key, title: r.title, dueDate: r.dueDate!, assigneeIds: r.assignees.map((a) => a.userId) }));
    },

    async meetingsOf(userId, from, to) {
      const rows = await prisma.meeting.findMany({
        where: {
          deletedAt: null,
          status: { in: ['SCHEDULED', 'IN_PROGRESS'] },
          startAt: { gte: from, lt: to },
          OR: [{ organizerId: userId }, { attendees: { some: { userId, response: { not: 'DECLINED' } } } }],
        },
        select: { id: true },
        orderBy: { startAt: 'asc' },
        take: 50,
      });
      return rows.map((r) => r.id);
    },

    async meetingsBetween(from, to) {
      const rows = await prisma.meeting.findMany({
        where: { deletedAt: null, status: { in: ['SCHEDULED', 'IN_PROGRESS'] }, startAt: { gte: from, lt: to } },
        select: { id: true, organizerId: true, attendees: { where: { userId: { not: null }, response: { not: 'DECLINED' } }, select: { userId: true } } },
        orderBy: { startAt: 'asc' },
        take: 500,
      });
      return rows.map((r) => ({ id: r.id, userIds: [...new Set([r.organizerId, ...r.attendees.flatMap((a) => (a.userId ? [a.userId] : []))])] }));
    },

    names,
  };

  return { suggestionData, reader, activeStaff, names, briefStore };
}

export type PrismaAiMeetings = ReturnType<typeof createPrismaAiMeetings>;
