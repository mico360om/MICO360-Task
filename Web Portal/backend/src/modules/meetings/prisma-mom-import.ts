import type { Prisma, PrismaClient } from '@prisma/client';
import { ConflictError } from '../../lib/http-errors';
import { noteText } from '../../lib/rich-text';
import { normalizeFinalMinutes, type FinalMinutesContent } from './final-minutes';
import { meetingScopeWhere } from './prisma-meeting-repository';
import type { MeetingListScope } from './meeting-repository';
import { filterPlan, LOCKED_MESSAGE, mergeFinalMinutes, normalize, type ImportCounts, type ImportPlan, type MeetingContents, type TargetState } from './mom-import';

/** A meeting that can be imported from, as the picker lists it. */
export interface ImportSourceRow {
  id: string;
  title: string;
  startAt: string;
  status: string;
  projectId: string | null;
  projectName: string | null;
  /** Why it is listed first: the same series (named or repeat), the same project — or neither. */
  related: 'series' | 'project' | null;
}

export interface ImportSourcesQuery {
  /** The meetings list's scope for this person (meetingListScope): only meetings they may open. */
  scope: MeetingListScope;
  targetId: string;
  q?: string;
  limit: number;
}

export interface MomImportStore {
  sources(query: ImportSourcesQuery): Promise<ImportSourceRow[]>;
  contents(meetingId: string): Promise<MeetingContents | null>;
  targetState(meetingId: string): Promise<TargetState | null>;
  /** Write the import in one transaction (all or nothing); duplicates are checked again inside it. */
  apply(targetId: string, plan: ImportPlan, actorId: string): Promise<ImportCounts>;
}

type Db = Prisma.TransactionClient | PrismaClient;

/** Final MOM content as stored (plain text from before the sections were kept as JSON is the summary). */
function readContent(raw: string): FinalMinutesContent {
  try {
    return normalizeFinalMinutes(JSON.parse(raw));
  } catch {
    return normalizeFinalMinutes({ summary: raw });
  }
}

async function readTarget(db: Db, meetingId: string): Promise<TargetState | null> {
  const m = await db.meeting.findFirst({
    where: { id: meetingId, deletedAt: null },
    select: {
      id: true, title: true, status: true, projectId: true, organizerId: true,
      attendees: { select: { userId: true, externalName: true, externalEmail: true } },
      agendaItems: { select: { id: true, title: true }, orderBy: [{ position: 'asc' }, { createdAt: 'asc' }] },
      actionItems: { select: { id: true, copiedFromId: true } },
      minutes: { select: { content: true, status: true } },
    },
  });
  if (!m) return null;
  return {
    meeting: { id: m.id, title: m.title, status: m.status, projectId: m.projectId, organizerId: m.organizerId },
    attendees: m.attendees,
    agenda: m.agendaItems,
    actionItems: m.actionItems,
    finalMinutes: m.minutes ? { content: readContent(m.minutes.content), status: m.minutes.status === 'APPROVED' ? 'APPROVED' : 'DRAFT' } : null,
  };
}

const SOURCE_SELECT = { id: true, title: true, startAt: true, status: true, projectId: true, seriesId: true, recurrenceParentId: true } as const;

export function createPrismaMomImportStore(prisma: PrismaClient, now: () => Date = () => new Date()): MomImportStore {
  return {
    async sources({ scope, targetId, q, limit }) {
      const target = await prisma.meeting.findFirst({ where: { id: targetId }, select: { projectId: true, seriesId: true, recurrenceParentId: true } });
      if (!target) return [];
      const scoped = await meetingScopeWhere(prisma, scope);
      const words = (q ?? '').trim();
      const projectHits = words ? (await prisma.project.findMany({ where: { name: { contains: words }, deletedAt: null }, select: { id: true }, take: 200 })).map((p) => p.id) : [];
      const base: Prisma.MeetingWhereInput[] = [
        scoped,
        { deletedAt: null, id: { not: targetId } },
        ...(words ? [{ OR: [{ title: { contains: words } }, ...(projectHits.length ? [{ projectId: { in: projectHits } }] : [])] }] : []),
      ];
      const family = target.recurrenceParentId ?? targetId;
      const series: Prisma.MeetingWhereInput[] = [{ recurrenceParentId: family }, { id: family }, ...(target.seriesId ? [{ seriesId: target.seriesId }] : [])];
      const relatedOr: Prisma.MeetingWhereInput[] = [...series, ...(target.projectId ? [{ projectId: target.projectId }] : [])];
      // The rest: none of those (a column left empty is "not the same" — NOT on its own would drop it in SQL).
      const differs = (field: 'projectId' | 'seriesId' | 'recurrenceParentId', value: string): Prisma.MeetingWhereInput => ({ OR: [{ [field]: null }, { [field]: { not: value } }] });
      const unrelated: Prisma.MeetingWhereInput[] = [
        { id: { not: family } },
        differs('recurrenceParentId', family),
        ...(target.seriesId ? [differs('seriesId', target.seriesId)] : []),
        ...(target.projectId ? [differs('projectId', target.projectId)] : []),
      ];
      const order: Prisma.MeetingOrderByWithRelationInput[] = [{ startAt: 'desc' }, { id: 'asc' }];
      const related = await prisma.meeting.findMany({ where: { AND: [...base, { OR: relatedOr }] }, select: SOURCE_SELECT, orderBy: order, take: limit });
      const others =
        related.length < limit
          ? await prisma.meeting.findMany({ where: { AND: [...base, ...unrelated] }, select: SOURCE_SELECT, orderBy: order, take: limit - related.length })
          : [];
      const rows = [...related, ...others];
      const projectIds = [...new Set(rows.map((r) => r.projectId).filter((p): p is string => !!p))];
      const names = new Map((projectIds.length ? await prisma.project.findMany({ where: { id: { in: projectIds } }, select: { id: true, name: true } }) : []).map((p) => [p.id, p.name]));
      const inSeries = (r: (typeof rows)[number]) => r.recurrenceParentId === family || r.id === family || (!!target.seriesId && r.seriesId === target.seriesId);
      return rows.map((r) => ({
        id: r.id,
        title: r.title,
        startAt: r.startAt.toISOString(),
        status: r.status,
        projectId: r.projectId,
        projectName: r.projectId ? (names.get(r.projectId) ?? null) : null,
        related: inSeries(r) ? 'series' : target.projectId && r.projectId === target.projectId ? 'project' : null,
      }));
    },

    async contents(meetingId) {
      const m = await prisma.meeting.findFirst({
        where: { id: meetingId, deletedAt: null },
        select: {
          id: true, title: true, startAt: true, projectId: true,
          attendees: { orderBy: { createdAt: 'asc' }, select: { id: true, userId: true, externalName: true, externalEmail: true, role: true, department: true } },
          agendaItems: { orderBy: [{ position: 'asc' }, { createdAt: 'asc' }], select: { id: true, title: true, ownerId: true, expectedMinutes: true, position: true } },
          actionItems: {
            orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
            select: { id: true, description: true, assigneeId: true, dueDate: true, priority: true, status: true, progress: true, completedAt: true, taskId: true, agendaItemId: true, copiedFromId: true },
          },
          notes: { where: { deletedAt: null }, orderBy: { createdAt: 'asc' }, select: { type: true, body: true, bodyFormat: true, agendaItem: { select: { title: true } } } },
          minutes: { select: { content: true, status: true } },
        },
      });
      if (!m) return null;
      return {
        meeting: { id: m.id, title: m.title, startAt: m.startAt, projectId: m.projectId },
        attendees: m.attendees,
        agenda: m.agendaItems,
        actionItems: m.actionItems,
        finalMinutes: m.minutes ? readContent(m.minutes.content) : null,
        // 1.34.1 (review 7 Dec 2026, row 17): the routes offer a draft only to an editor of this meeting.
        ...(m.minutes ? { finalMinutesStatus: m.minutes.status === 'APPROVED' ? ('APPROVED' as const) : ('DRAFT' as const) } : {}),
        notes: m.notes.map((n) => ({ type: n.type, text: noteText({ body: n.body, bodyFormat: n.bodyFormat }), agendaTitle: n.agendaItem?.title ?? null })),
      };
    },

    targetState: (meetingId) => readTarget(prisma, meetingId),

    async apply(targetId, plan, actorId) {
      return prisma.$transaction(
        async (tx) => {
          // One import of a meeting at a time: the second waits here, then finds the first one's rows.
          await tx.$queryRaw`SELECT id FROM meetings WHERE id = ${targetId} FOR UPDATE`;
          const state = await readTarget(tx, targetId);
          if (!state) throw new ConflictError('This meeting was deleted.', 'MEETING_GONE');
          const kept = filterPlan(plan, state);

          for (const a of kept.attendees) {
            await tx.meetingAttendee.create({
              data: { meetingId: targetId, userId: a.userId, externalName: a.externalName, externalEmail: a.externalEmail?.trim().toLowerCase() || null, role: a.role, department: a.department },
            });
          }

          // Topics by their words: an action item joins the topic of the same title (new or already there).
          const topicOf = new Map(state.agenda.map((t) => [normalize(t.title), t.id]));
          let position = (await tx.agendaItem.aggregate({ where: { meetingId: targetId }, _max: { position: true } }))._max.position ?? -1;
          for (const t of kept.agenda) {
            position += 1;
            const made = await tx.agendaItem.create({ data: { meetingId: targetId, title: t.title, ownerId: t.ownerId, expectedMinutes: t.expectedMinutes, position } });
            topicOf.set(normalize(t.title), made.id);
          }

          for (const i of kept.actionItems) {
            await tx.actionItem.create({
              data: {
                meetingId: targetId,
                projectId: state.meeting.projectId,
                agendaItemId: i.agendaTitle ? (topicOf.get(normalize(i.agendaTitle)) ?? null) : null,
                description: i.description,
                assigneeId: i.assigneeId,
                dueDate: i.dueDate,
                priority: i.priority,
                // A finished item stays finished (Ruling 5); an open one keeps how far it got.
                status: i.status,
                progress: i.progress,
                completedAt: i.completedAt,
                taskId: i.taskId,
                copiedFromId: i.id,
                createdById: actorId,
              },
            });
          }

          let added = { discussion: 0, decisions: 0 };
          if (kept.discussion.length || kept.decisions.length) {
            const row = await tx.meetingMinutes.findUnique({ where: { meetingId: targetId }, select: { content: true, status: true } });
            if (row?.status === 'APPROVED') throw new ConflictError(LOCKED_MESSAGE, 'FINAL_MINUTES_APPROVED');
            const merged = mergeFinalMinutes(row ? readContent(row.content) : null, kept.discussion, kept.decisions);
            added = merged.added;
            if (added.discussion || added.decisions) {
              const content = JSON.stringify(merged.content);
              await tx.meetingMinutes.upsert({ where: { meetingId: targetId }, create: { meetingId: targetId, content, status: 'DRAFT', generatedAt: now() }, update: { content, generatedAt: now() } });
            }
          }

          return {
            attendees: kept.attendees.length,
            agendaItems: kept.agenda.length,
            actionItems: kept.actionItems.length,
            discussion: added.discussion,
            decisions: added.decisions,
            skipped: kept.skipped + (kept.discussion.length - added.discussion) + (kept.decisions.length - added.decisions),
          };
        },
        { timeout: 60_000, maxWait: 10_000 },
      );
    },
  };
}
