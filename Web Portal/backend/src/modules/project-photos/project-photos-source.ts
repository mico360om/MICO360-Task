/** Reads the pictures on a project's tasks and on the notes of its meetings (the project page's Photos tab, 27 Dec 2026). */
import type { Prisma, PrismaClient } from '@prisma/client';
import { personName } from '../tasks/task-export';

/** The picture kinds the tab shows (docs/superpowers/specs/2026-12-27-photos-decisions-helper-design.md). */
export const PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];

export type PhotoKind = 'task' | 'meeting';
export interface PhotoRow {
  kind: PhotoKind;
  /** The attachment's own id (task_attachments or meeting_note_attachments). */
  id: string;
  storageKey: string;
  filename: string;
  createdAt: Date;
  /** Who added it. */
  by: string;
  /** The task (key and title) or the meeting (title) it is on. */
  on: { id: string; key: string | null; title: string };
  /** "Show to client" (task files only). */
  clientVisible: boolean;
}

export interface PhotoRange {
  projectId: string;
  /** Only these meetings' pictures: the ones the person may open in full. */
  meetingIds: string[];
  kinds: PhotoKind[];
  /** From this moment… */
  from?: Date;
  /** …to before this one. */
  before?: Date;
}
/** A place in the list: right after this picture. */
export interface PhotoPlace {
  at: Date;
  kind: PhotoKind;
  id: string;
}

export interface ProjectPhotosSource {
  project(projectId: string): Promise<{ code: string; name: string; color: string | null; icon: string | null; imageUrl: string | null } | null>;
  /** The project's meetings with a picture on a note (nothing deleted): who may open them is asked next. */
  meetingsWithPhotos(projectId: string): Promise<string[]>;
  /** At most `take` pictures after `after`, the newest first. */
  page(range: PhotoRange, take: number, after?: PhotoPlace): Promise<PhotoRow[]>;
  /** The pictures marked "Show to client": how many, and the newest `take` ids. */
  shownToClient(range: PhotoRange, take: number): Promise<{ total: number; ids: string[] }>;
  /** These pictures, as far as they are in the range (any order). */
  byIds(range: PhotoRange, ids: Array<{ kind: PhotoKind; id: string }>): Promise<PhotoRow[]>;
}

const taskSelect = {
  id: true, storageKey: true, filename: true, createdAt: true, clientVisible: true,
  uploadedBy: { select: { firstName: true, lastName: true, username: true } },
  task: { select: { id: true, key: true, title: true } },
} as const;
const meetingSelect = { id: true, storageKey: true, fileName: true, createdAt: true, uploadedById: true, note: { select: { meeting: { select: { id: true, title: true } } } } } as const;

/** One order for both lists: the newest first; at the same moment tasks' pictures first, then by id as the database sorts them. */
export function mergePhotos(tasks: PhotoRow[], meetings: PhotoRow[], take: number): PhotoRow[] {
  const out: PhotoRow[] = [];
  let i = 0;
  let j = 0;
  while (out.length < take && (i < tasks.length || j < meetings.length)) {
    const t = tasks[i];
    const m = meetings[j];
    if (t && (!m || t.createdAt.getTime() >= m.createdAt.getTime())) {
      out.push(t);
      i++;
    } else {
      out.push(m!);
      j++;
    }
  }
  return out;
}

/** What comes after a place, in one of the two lists. */
function afterPlace(kind: PhotoKind, after: PhotoPlace | undefined) {
  if (!after) return {};
  if (kind === after.kind) return { OR: [{ createdAt: { lt: after.at } }, { createdAt: after.at, id: { lt: after.id } }] };
  return { createdAt: kind === 'meeting' ? { lte: after.at } : { lt: after.at } };
}

export function createPrismaProjectPhotosSource(prisma: PrismaClient): ProjectPhotosSource {
  const days = (r: PhotoRange) => (r.from || r.before ? { createdAt: { ...(r.from ? { gte: r.from } : {}), ...(r.before ? { lt: r.before } : {}) } } : {});
  const onTasks = (r: PhotoRange): Prisma.AttachmentWhereInput => ({ ...days(r), mimeType: { in: PHOTO_TYPES }, task: { is: { projectId: r.projectId, deletedAt: null } } });
  const onMeetings = (r: PhotoRange): Prisma.MeetingNoteAttachmentWhereInput => ({
    ...days(r),
    mimeType: { in: PHOTO_TYPES },
    note: { is: { deletedAt: null, meetingId: { in: r.meetingIds }, meeting: { is: { projectId: r.projectId, deletedAt: null } } } },
  });

  const taskRow = (a: Prisma.AttachmentGetPayload<{ select: typeof taskSelect }>): PhotoRow => ({
    kind: 'task', id: a.id, storageKey: a.storageKey, filename: a.filename, createdAt: a.createdAt, by: personName(a.uploadedBy), on: a.task, clientVisible: a.clientVisible,
  });
  async function meetingRows(rows: Prisma.MeetingNoteAttachmentGetPayload<{ select: typeof meetingSelect }>[]): Promise<PhotoRow[]> {
    // The row keeps its uploader's id only.
    const people = rows.length ? await prisma.user.findMany({ where: { id: { in: [...new Set(rows.map((a) => a.uploadedById))] } }, select: { id: true, firstName: true, lastName: true, username: true } }) : [];
    const names = new Map(people.map((u) => [u.id, personName(u)]));
    return rows.map((a) => ({
      kind: 'meeting', id: a.id, storageKey: a.storageKey, filename: a.fileName, createdAt: a.createdAt, by: names.get(a.uploadedById) ?? '—', on: { ...a.note.meeting, key: null }, clientVisible: false,
    }));
  }

  return {
    project: (projectId) => prisma.project.findFirst({ where: { id: projectId, deletedAt: null }, select: { code: true, name: true, color: true, icon: true, imageUrl: true } }),

    async meetingsWithPhotos(projectId) {
      const rows = await prisma.meeting.findMany({
        where: { projectId, deletedAt: null, notes: { some: { deletedAt: null, attachments: { some: { mimeType: { in: PHOTO_TYPES } } } } } },
        select: { id: true },
      });
      return rows.map((m) => m.id);
    },

    async page(range, take, after) {
      const orderBy = [{ createdAt: 'desc' as const }, { id: 'desc' as const }];
      const [tasks, meetings] = await Promise.all([
        range.kinds.includes('task') ? prisma.attachment.findMany({ where: { AND: [onTasks(range), afterPlace('task', after)] }, orderBy, take, select: taskSelect }) : [],
        range.kinds.includes('meeting') && range.meetingIds.length ? prisma.meetingNoteAttachment.findMany({ where: { AND: [onMeetings(range), afterPlace('meeting', after)] }, orderBy, take, select: meetingSelect }) : [],
      ]);
      return mergePhotos(tasks.map(taskRow), await meetingRows(meetings), take);
    },

    async shownToClient(range, take) {
      if (!range.kinds.includes('task')) return { total: 0, ids: [] };
      const where = { ...onTasks(range), clientVisible: true };
      const [total, rows] = await Promise.all([
        prisma.attachment.count({ where }),
        prisma.attachment.findMany({ where, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take, select: { id: true } }),
      ]);
      return { total, ids: rows.map((a) => a.id) };
    },

    async byIds(range, ids) {
      const of = (kind: PhotoKind) => ids.filter((x) => x.kind === kind).map((x) => x.id);
      const [tasks, meetings] = await Promise.all([
        of('task').length ? prisma.attachment.findMany({ where: { ...onTasks(range), id: { in: of('task') } }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], select: taskSelect }) : [],
        of('meeting').length && range.meetingIds.length ? prisma.meetingNoteAttachment.findMany({ where: { ...onMeetings(range), id: { in: of('meeting') } }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], select: meetingSelect }) : [],
      ]);
      return mergePhotos(tasks.map(taskRow), await meetingRows(meetings), ids.length);
    },
  };
}
