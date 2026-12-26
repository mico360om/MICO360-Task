import type { Prisma, PrismaClient } from '@prisma/client';
import { finalMinutesShown } from './final-minutes';
import type { CreateMeetingData } from './meeting-repository';
import type { CreateTaskFromNoteOverrides } from './note-task-service';

/**
 * 1.25.3 (owner, 2 Dec — "Duplicate MOM does not copy all data"): what happens to the copy's notes and action
 * items that had become board tasks in the original. Owner: "Give Option" — the person duplicating chooses.
 *   none — copied without the task (the default);
 *   link — copied still linked to the same tasks;
 *   new  — a new task is made for each, as "Create task" would (done by the caller, after the copy is saved).
 */
export type DuplicateTasksMode = 'none' | 'link' | 'new';

/** A copied note to make a new task from ('new' mode), with what the original's task said. */
export interface DuplicateTaskNote {
  noteId: string;
  overrides: CreateTaskFromNoteOverrides;
}

export interface DuplicateContentsResult {
  meetingId: string;
  /** 'new' mode only: the copied notes to make tasks from. Empty otherwise. */
  taskNotes: DuplicateTaskNote[];
}

/** What the person copying may see of the original. */
export interface DuplicateOptions {
  /**
   * May they see a draft Final MOM (they may edit the original)? Without it only final minutes come along.
   * 1.34.1 (review 7 Dec 2026, row 17): the Final MOM panel's own rule (finalMinutesShown).
   */
  draftMinutes: boolean;
}

export interface MeetingDuplicator {
  /** How many different board tasks the meeting's notes and action items are linked to (asks the question or not). */
  linkedTaskCount(meetingId: string): Promise<number>;
  /** Save the copy — the meeting and everything in it — in one go: all of it or none of it. */
  copy(sourceId: string, data: CreateMeetingData, actorId: string, mode: DuplicateTasksMode, opts?: DuplicateOptions): Promise<DuplicateContentsResult>;
}

/**
 * Owner answer "Fresh start": the copy is a new, unheld meeting — nobody has answered or attended, no topic is
 * done, no action is under way, no checklist line is ticked and the minutes are a draft again. Everything that
 * was written (attendees, agenda, every kind of note, comments, checklists, action items, minutes) is copied.
 * The original is only read.
 */
export function createMeetingDuplicator(prisma: PrismaClient): MeetingDuplicator {
  async function linkedTaskIds(db: Prisma.TransactionClient | PrismaClient, meetingId: string): Promise<Set<string>> {
    const [notes, items] = await Promise.all([
      db.meetingNote.findMany({ where: { meetingId, deletedAt: null, taskId: { not: null } }, select: { taskId: true } }),
      db.actionItem.findMany({ where: { meetingId, taskId: { not: null } }, select: { taskId: true } }),
    ]);
    return new Set([...notes, ...items].map((r) => r.taskId!));
  }

  return {
    async linkedTaskCount(meetingId) {
      return (await linkedTaskIds(prisma, meetingId)).size;
    },

    async copy(sourceId, data, actorId, mode, opts = { draftMinutes: false }) {
      return prisma.$transaction(async (tx) => {
        const src = await tx.meeting.findFirstOrThrow({
          where: { id: sourceId, deletedAt: null },
          include: {
            attendees: { orderBy: { createdAt: 'asc' } },
            agendaItems: { orderBy: [{ position: 'asc' }, { createdAt: 'asc' }] },
            notes: { where: { deletedAt: null }, orderBy: { createdAt: 'asc' }, include: { deciders: { orderBy: { position: 'asc' } }, checklist: { orderBy: { position: 'asc' } }, comments: { orderBy: { createdAt: 'asc' } } } },
            actionItems: { orderBy: { createdAt: 'asc' } },
            minutes: true,
          },
        });

        const meeting = await tx.meeting.create({
          data: {
            title: data.title,
            description: data.description ?? null,
            category: data.category ?? null,
            status: data.status ?? 'DRAFT',
            projectId: data.projectId ?? null,
            companyId: data.companyId ?? null,
            organizerId: data.organizerId,
            location: data.location ?? null,
            onlineLink: data.onlineLink ?? null,
            startAt: data.startAt,
            endAt: data.endAt ?? null,
            timeZone: data.timeZone ?? null,
            templateId: src.templateId,
            transcript: src.transcript,
            createdById: data.createdById,
          },
        });

        const attendeeOf = new Map<string, string>();
        for (const a of src.attendees) {
          const made = await tx.meetingAttendee.create({
            data: {
              meetingId: meeting.id,
              userId: a.userId,
              externalName: a.externalName,
              externalEmail: a.externalEmail,
              role: a.role,
              department: a.department,
              isOrganizer: a.isOrganizer, // 1.26: co-organizers stay co-organizers
              createdAt: a.createdAt,
              // Fresh start: invited (not yet sent), no answer, no attendance.
            },
          });
          attendeeOf.set(a.id, made.id);
        }

        const topicOf = new Map<string, string>();
        for (const t of src.agendaItems) {
          const made = await tx.agendaItem.create({
            data: {
              meetingId: meeting.id,
              title: t.title,
              ownerId: t.ownerId,
              expectedMinutes: t.expectedMinutes,
              position: t.position,
              linkedPrevActionId: t.linkedPrevActionId,
              createdAt: t.createdAt,
            },
          });
          topicOf.set(t.id, made.id);
        }
        const topic = (id: string | null) => (id ? (topicOf.get(id) ?? null) : null);

        const taskedNotes = new Set(src.notes.filter((n) => n.taskId).map((n) => n.id));
        // 'new': an item that "Create task" made for an action note is made again with its new task (else two).
        const remade = (i: (typeof src.actionItems)[number]) => mode === 'new' && !!i.taskId && !!i.sourceNoteId && taskedNotes.has(i.sourceNoteId);
        const keepTask = (taskId: string | null) => (mode === 'link' ? taskId : null);

        const itemOf = new Map<string, string>();
        for (const i of src.actionItems) {
          if (remade(i)) continue;
          const made = await tx.actionItem.create({
            data: {
              meetingId: meeting.id,
              agendaItemId: topic(i.agendaItemId),
              projectId: i.projectId,
              description: i.description,
              assigneeId: i.assigneeId,
              priority: i.priority,
              dueDate: i.dueDate,
              taskId: keepTask(i.taskId),
              createdById: actorId,
              // Fresh start: open, nothing done.
            },
          });
          itemOf.set(i.id, made.id);
        }

        const noteOf = new Map<string, string>();
        const taskNotes: DuplicateTaskNote[] = [];
        for (const n of src.notes) {
          const made = await tx.meetingNote.create({
            data: {
              meetingId: meeting.id,
              agendaItemId: topic(n.agendaItemId),
              authorId: n.authorId,
              type: n.type,
              body: n.body,
              bodyFormat: n.bodyFormat,
              highlighted: n.highlighted,
              taskId: keepTask(n.taskId),
              actionItemId: n.actionItemId ? (itemOf.get(n.actionItemId) ?? null) : null,
              createdAt: n.createdAt,
              // Who decided it, a guest by their row on the copy (someone taken off the meeting since keeps their name).
              deciders: {
                create: n.deciders.map((d) => ({
                  userId: d.userId,
                  attendeeId: d.attendeeId ? (attendeeOf.get(d.attendeeId) ?? d.attendeeId) : null,
                  guestName: d.guestName,
                  guestEmail: d.guestEmail,
                  position: d.position,
                })),
              },
            },
          });
          noteOf.set(n.id, made.id);
          for (const c of n.checklist) {
            await tx.meetingNoteChecklistItem.create({ data: { noteId: made.id, text: c.text, position: c.position } });
          }
          for (const c of n.comments) {
            await tx.meetingNoteComment.create({ data: { noteId: made.id, authorId: c.authorId, body: c.body, createdAt: c.createdAt } });
          }
          if (mode === 'new' && n.taskId) {
            const task = await tx.task.findFirst({ where: { id: n.taskId }, select: { title: true, priority: true, projectId: true } });
            const item = src.actionItems.find((i) => i.sourceNoteId === n.id && i.taskId === n.taskId);
            taskNotes.push({
              noteId: made.id,
              overrides: {
                ...(task ? { title: task.title, priority: task.priority, projectId: task.projectId } : {}),
                ...(item
                  ? { title: item.description.slice(0, 500), priority: item.priority, assigneeId: item.assigneeId, dueDate: item.dueDate ? item.dueDate.toISOString() : null }
                  : {}),
              },
            });
          }
        }

        // An action item keeps pointing at the note it came from — the copy's note.
        for (const i of src.actionItems) {
          const made = itemOf.get(i.id);
          const note = i.sourceNoteId ? noteOf.get(i.sourceNoteId) : undefined;
          if (made && note) await tx.actionItem.update({ where: { id: made }, data: { sourceNoteId: note } });
        }

        // 1.34.1 (review 7 Dec 2026, row 17): a draft Final MOM only for someone who may see it (an editor).
        if (src.minutes && finalMinutesShown(src.minutes.status, opts.draftMinutes)) {
          await tx.meetingMinutes.create({ data: { meetingId: meeting.id, content: src.minutes.content } });
        }

        return { meetingId: meeting.id, taskNotes };
      }, { timeout: 60_000, maxWait: 10_000 });
    },
  };
}
