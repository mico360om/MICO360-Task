import { Prisma, type ColumnCategory, type PrismaClient, type Task } from '@prisma/client';
import {
  TaskKeyConflictError,
  TaskVersionConflictError,
  type BinMark,
  type CreateTaskData,
  type ProjectLookup,
  type TaskListFilter,
  type TaskListPage,
  type TaskRecord,
  type TaskRepository,
  type UpdateTaskData,
} from './task-repository';
import type { RecurrenceRule } from './recurrence';
import type { MonthWindow } from './month-list';
import type { CarryForwardRepo } from './carry-forward-service';
import type { CarryLogEntry } from './board-date';
import { paletteColorFor } from './tag-repository';
import { highestKeyNumberIn } from './task-keys';
import { summarizeExternalContacts } from './external-contacts';
import { ClientIdTakenError, isClientIdConflict } from '../offline/client-id';
import { toExternalContactRecord } from './prisma-external-contact-repository';
import { companyOfProject, findOrCreateGuest, guestColumns, guestIdsOnProject, seesWholeList, toTaskGuestRecord } from '../guests/guest-store';
import { GUEST_LIMITS } from './guest-contacts';
import { LIVE_PROJECT_WHERE } from '../companies/company-access';
import { currentAcceptance } from '../clients/sign-off';
import { checklistTreeOf, leafCounts } from './checklist-tree';
import { rowsFromTree } from './checklist-service';
import { NOT_ARCHIVED, archivedWhere } from './task-archive-where';
import { PERSON_SUMMARY_SELECT, personSummary } from '../../lib/person-summary';
import { uniqueTarget } from '../../lib/driver-error';
import { unfinishedEarlierWhere } from './prisma-earlier-tasks';

type TagRelation = { tag: { id: string; name: string; color: string } };
type AssigneeRelation = { user: { id: string; username: string; firstName: string | null; lastName: string | null; avatarUrl: string | null } };
// 1.23.1: a merged task's merge columns aren't read here (merged tasks aren't live tasks), nor the
// Recycle Bin's (deleted tasks aren't live tasks either). Duplicate Task: nor the task a copy was made
// from, nor the comment a task was made from (single-task details read them on their own; never list rows). Notification & Scheduling: nor the
// task's own reminder schedule (read by its own route).
type EnrichedTask = Omit<Task, 'carryForwardLog' | 'mergedIntoId' | 'mergedAt' | 'mergedById' | 'mergeId' | 'deletedById' | 'binExpiresAt' | 'deleteBatchId' | 'duplicatedFromId' | 'sourceCommentId' | 'reminderScheduleId' | 'clientId' | 'superUrgentAt' | 'superUrgentById' | 'readyNoticeAt'> & {
  /** Absent on list rows — the carry-forward history is only returned for a single task. */
  carryForwardLog?: Prisma.JsonValue;
  /** Its old keys (a single task only). */
  keyAliases?: { key: string }[];
  column?: { category: string; enabled?: boolean } | null;
  tags?: TagRelation[];
  assignees?: AssigneeRelation[];
  checklist?: { id: string; parentId: string | null; done: boolean }[];
  _count?: { comments: number; attachments: number; dependencies?: number };
  /** Its external contacts, in order: names and companies on list rows, every field for a single task. */
  externalContacts?: { id?: string; name: string; company: string | null; guestId?: string | null }[];
  /** 1.24: its categories. */
  categories?: { category: { id: string; name: string; color: string; retiredAt: Date | null; position: number } }[];
  /** Custom task fields: its values. */
  fieldValues?: { fieldId: string; value: string }[];
};

function toRecord(t: EnrichedTask): TaskRecord {
  return {
    id: t.id,
    key: t.key,
    title: t.title,
    description: t.description,
    projectId: t.projectId,
    columnId: t.columnId,
    columnCategory: t.column?.category ?? null,
    // Switched off in Manage columns: the task isn't on its project's board (nor the combined one).
    columnHidden: t.column ? t.column.enabled === false : undefined,
    tags: t.tags ? t.tags.map((tt) => ({ id: tt.tag.id, name: tt.tag.name, color: tt.tag.color })) : undefined,
    position: t.position,
    priority: t.priority,
    startDate: t.startDate,
    dueDate: t.dueDate,
    estimatedHours: t.estimatedHours,
    actualHours: t.actualHours,
    progress: t.progress,
    isMilestone: t.isMilestone ?? false,
    weight: t.weight ?? null,
    clientVisible: t.clientVisible ?? false,
    // 1.23: its description shows in the Client portal too; a client's sign-off of this finish.
    clientShowDescription: t.clientShowDescription ?? false,
    clientAcceptedAt: currentAcceptance({ columnCategory: t.column?.category ?? null, completedAt: t.completedAt, approvalRequestedAt: t.approvalRequestedAt ?? null, clientAcceptedAt: t.clientAcceptedAt ?? null }),
    createdById: t.createdById,
    completedAt: t.completedAt,
    boardDate: t.boardDate ?? null,
    ...(t.carryForwardLog !== undefined ? { carryForwardLog: (t.carryForwardLog as unknown as CarryLogEntry[] | null) ?? null } : {}),
    recurrenceRule: (t.recurrenceRule as unknown as RecurrenceRule | null) ?? null,
    recurrenceParentId: t.recurrenceParentId,
    meetingId: t.meetingId ?? null,
    inspectionFormId: t.inspectionFormId ?? null,
    inspectionPlace: t.inspectionPlace ?? null,
    needsApproval: t.needsApproval ?? false,
    approvalRequestedAt: t.approvalRequestedAt ?? null,
    approvalRequestedById: t.approvalRequestedById ?? null,
    approvedAt: t.approvedAt ?? null,
    approvedById: t.approvedById ?? null,
    // Task archive (absent from an older select: not archived).
    archivedAt: t.archivedAt ?? null,
    archivedById: t.archivedById ?? null,
    version: t.version,
    createdAt: t.createdAt,
    updatedAt: t.updatedAt,
    // Avatar hotfix (owner, 10 Nov): each face's photo too (null: initials), read with the row.
    ...(t.assignees ? { assignees: t.assignees.map((a) => personSummary(a.user)) } : {}),
    ...(t._count || t.checklist
      ? {
          counts: {
            comments: t._count?.comments ?? 0,
            attachments: t._count?.attachments ?? 0,
            // 1.23.3: the real to-do items only (no sub-items), so a card's 8/12 is never double-counted.
            checklistDone: leafCounts(t.checklist ?? []).done,
            checklistTotal: leafCounts(t.checklist ?? []).total,
          },
        }
      : {}),
    // Task dependencies (18 Dec 2026): list rows' "Waiting on N" — its unfinished earlier tasks (none once it is done).
    ...(t._count?.dependencies !== undefined ? { waitingOn: t.column?.category === 'DONE' || t.completedAt ? 0 : t._count.dependencies } : {}),
    ...(t.externalContacts
      ? {
          externalSummary: summarizeExternalContacts(t.externalContacts),
          // 1.24: its guests in short (cards, filters): a row not converted yet stands for itself.
          guests: t.externalContacts.map((c) => ({ id: c.guestId ?? c.id ?? '', name: c.name, company: c.company })),
        }
      : {}),
    ...(t.categories ? { categories: categoriesOf(t.categories) } : {}),
    ...(t.fieldValues ? { fields: Object.fromEntries(t.fieldValues.map((v) => [v.fieldId, v.value])) } : {}),
  };
}

/** 1.24: a task's categories as rows show them, in their project's order. */
function categoriesOf(rows: NonNullable<EnrichedTask['categories']>): { id: string; name: string; color: string; retired: boolean }[] {
  return rows
    .map((r) => r.category)
    .sort((a, b) => a.position - b.position || a.name.localeCompare(b.name))
    .map((c) => ({ id: c.id, name: c.name, color: c.color, retired: c.retiredAt !== null }));
}

/** What a delete writes: the Recycle Bin's marks (an older caller without one: just when). */
function binData(mark: BinMark | undefined): Prisma.TaskUncheckedUpdateManyInput {
  if (!mark) return { deletedAt: new Date() };
  return { deletedAt: mark.at, deletedById: mark.by, binExpiresAt: mark.expiresAt, deleteBatchId: mark.batchId };
}

/** Live tasks only: not deleted, and not in a deleted project. */
export const liveTaskWhere = { deletedAt: null, project: { is: { deletedAt: null } } } satisfies Prisma.TaskWhereInput;

/**
 * Task archive: a list's tasks — live and not archived (boards, lists, My Tasks, the calendar, sweeps).
 * A single task's read keeps liveTaskWhere: an archived task still opens (read-only).
 */
export const listedTaskWhere = { ...liveTaskWhere, ...NOT_ARCHIVED } satisfies Prisma.TaskWhereInput;

/**
 * Month view (month-list.ts): the tasks that may show in a month's window — completed in it (a Done
 * task with no completion time: changed in it), open and running into it (started before its end, due
 * after its start or not at all), open and due in it, open and overdue before it (the current month
 * only), and open ones with no dates (the "No date" chip). Wider than the rule; never narrower.
 */
export function monthWindowWhere(w: MonthWindow): Prisma.TaskWhereInput {
  const open: Prisma.TaskWhereInput = { completedAt: null, column: { is: { category: { not: 'DONE' } } } };
  return {
    OR: [
      { completedAt: { gte: w.from, lt: w.to } },
      { completedAt: null, column: { is: { category: 'DONE' } }, updatedAt: { gte: w.from, lt: w.to } },
      { ...open, startDate: { lt: w.to }, OR: [{ dueDate: null }, { dueDate: { gte: w.from } }] },
      { ...open, dueDate: { gte: w.from, lt: w.to } },
      ...(w.carry ? [{ ...open, dueDate: { lt: w.to } }] : []),
      { ...open, startDate: null, dueDate: null },
    ],
  };
}

/** True for a unique-constraint violation on the task key (a concurrent create took it). */
export function isTaskKeyConflict(err: unknown): boolean {
  if (!(err instanceof Prisma.PrismaClientKnownRequestError) || err.code !== 'P2002') return false;
  const text = uniqueTarget(err);
  // MySQL reports the index name, and every unique index is named …_key — so rule the others out.
  if (/recurrenceSourceId|clientId/i.test(text)) return false;
  return /key/i.test(text);
}

/**
 * The highest key number a project has used (0 for none): its tasks' keys — every task ever created
 * in it or moved into it, deleted ones too — and the old keys of tasks that moved out. The next key is
 * this + 1. The highest, not a count: a gap (a number a create or move skipped) never makes the next
 * one collide, and a fresh read after losing a race to another task gives exactly the next number.
 * The keys are compared as numbers here (task-keys), not in SQL, so MySQL and PostgreSQL agree.
 * Recycle Bin: and the project's mark — the highest number of a task erased for good — so erasing the
 * newest task (or a merge's main task) never frees a number.
 */
export async function highestKeyNumber(db: Pick<PrismaClient, 'task' | 'taskKeyAlias' | 'project'> | Prisma.TransactionClient, projectId: string): Promise<number> {
  const [tasks, oldKeys, project] = await Promise.all([
    db.task.findMany({ where: { projectId }, select: { key: true } }),
    db.taskKeyAlias.findMany({ where: { projectId }, select: { key: true } }),
    db.project.findUnique({ where: { id: projectId }, select: { taskNumberMark: true } }),
  ]);
  return Math.max(project?.taskNumberMark ?? 0, highestKeyNumberIn([...tasks, ...oldKeys].map((k) => k.key)));
}

/** True when `key` was a task's key before it moved project: it is never given to another task. */
export async function isOldKey(db: Pick<PrismaClient, 'taskKeyAlias'> | Prisma.TransactionClient, key: string): Promise<boolean> {
  return (await db.taskKeyAlias.findUnique({ where: { key }, select: { id: true } })) !== null;
}

/** `code-n` for the first n from `from` up that isn't an old key (a guard: old keys are counted already). */
export async function firstFreeKey(db: Pick<PrismaClient, 'taskKeyAlias'> | Prisma.TransactionClient, code: string, from: number): Promise<string> {
  for (let n = from; ; n++) {
    const key = `${code}-${n}`;
    if (!(await isOldKey(db, key))) return key;
  }
}

/** True for a unique-constraint violation on a recurring copy's source: that task already has its next copy. */
export function isRecurrenceCopyConflict(err: unknown): boolean {
  if (!(err instanceof Prisma.PrismaClientKnownRequestError) || err.code !== 'P2002') return false;
  return /recurrenceSourceId/i.test(uniqueTarget(err));
}

// Every scalar except the carry-forward history, which can grow long and is left out of lists.
const listScalars = {
  id: true, key: true, title: true, description: true, projectId: true, columnId: true, position: true,
  priority: true, startDate: true, dueDate: true, estimatedHours: true, actualHours: true, progress: true, isMilestone: true, weight: true,
  clientVisible: true, createdById: true, completedAt: true, boardDate: true, recurrenceRule: true, recurrenceParentId: true, recurrenceSourceId: true,
  meetingId: true, inspectionFormId: true, inspectionPlace: true, version: true, createdAt: true, updatedAt: true, deletedAt: true,
  needsApproval: true, approvalRequestedAt: true, approvalRequestedById: true, approvedAt: true, approvedById: true,
  clientShowDescription: true, clientAcceptedAt: true, clientAcceptedById: true,
  // Task archive: list rows of an archived task say so (the project's "Archived tasks" list, search).
  archivedAt: true, archivedById: true,
} as const;

/**
 * Offline app snapshot: a task changed after `t` — itself, or a comment added/edited/deleted, a checklist item, a
 * file, a person added, or a history line (made or, for an offline change, sent). A person or tag taken off leaves a
 * history line; anything still missed is caught by the app's full refresh every 24 hours.
 */
function changedSinceWhere(t: Date): Prisma.TaskWhereInput {
  const after = { gt: t };
  return {
    OR: [
      { updatedAt: after },
      { comments: { some: { OR: [{ createdAt: after }, { editedAt: after }, { deletedAt: after }] } } },
      { checklist: { some: { updatedAt: after } } },
      { attachments: { some: { createdAt: after } } },
      { assignees: { some: { assignedAt: after } } },
      { activities: { some: { OR: [{ createdAt: after }, { sentAt: after }] } } },
    ],
  };
}

/** The rows `list(filter)` reads — scope and the simple filters, in the database. */
function listWhere(filter: TaskListFilter): Prisma.TaskWhereInput {
  const and: Prisma.TaskWhereInput[] = [];
  if (filter.ids) and.push({ id: { in: filter.ids } });
  if (filter.projectId) and.push({ projectId: filter.projectId });
  if (filter.projectIds) and.push({ projectId: { in: filter.projectIds } });
  if (filter.columnId) and.push({ columnId: filter.columnId });
  if (filter.assigneeId) and.push({ assignees: { some: { userId: filter.assigneeId } } });
  if (filter.boardDate) and.push({ boardDate: filter.boardDate });
  if (filter.priorities?.length) and.push({ priority: { in: filter.priorities as Task['priority'][] } });
  if (filter.categories?.length) and.push({ column: { category: { in: filter.categories as ColumnCategory[] } } });
  if (filter.tagIds?.length) and.push({ tags: { some: { tagId: { in: filter.tagIds } } } });
  if (filter.dueBefore) and.push({ dueDate: { lte: filter.dueBefore } });
  if (filter.dueAfter) and.push({ dueDate: { gte: filter.dueAfter } });
  if (filter.startBefore) and.push({ startDate: { lte: filter.startBefore } });
  if (filter.startAfter) and.push({ startDate: { gte: filter.startAfter } });
  if (filter.recurring) and.push({ recurrenceRule: { not: Prisma.DbNull } });
  if (filter.awaitingApproval) and.push({ approvalRequestedAt: { not: null } });
  // Speed (Dec 2026): the Dashboard's due-soon list and the overdue list, narrowed here instead of in memory.
  if (filter.open) and.push({ completedAt: null, column: { category: { not: 'DONE' } } });
  if (filter.dated) and.push({ dueDate: { not: null } });
  if (filter.notAwaitingApproval) and.push({ approvalRequestedAt: null });
  if (filter.notInArchivedProject) and.push({ project: { status: { not: 'ARCHIVED' } } });
  if (filter.boardDayBefore) and.push({ OR: [{ boardDate: null }, { boardDate: { lt: filter.boardDayBefore } }] });
  if (filter.month) and.push(monthWindowWhere(filter.month));
  if (filter.changedSince) and.push(changedSinceWhere(filter.changedSince));
  if (filter.after) and.push({ OR: [{ createdAt: { gt: filter.after.createdAt } }, { createdAt: filter.after.createdAt, id: { gt: filter.after.id } }] });
  // Task archive: none by default (every view), only them (a project's "Archived tasks"), or counted (figures).
  and.push(archivedWhere(filter.archived));
  return { ...liveTaskWhere, AND: and };
}

/** A list's own order: board position, then when made — then id (1.34.1, row 18: a page never splits a tie). */
const LIST_ORDER: Prisma.TaskOrderByWithRelationInput[] = [{ position: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }];

/**
 * 1.34.1 (review 7 Dec 2026, row 18): a page's order — as the in-memory sort (task-filter filterAndSortTasks, a
 * stable sort of the list's own order) puts them: the field first, ties in the list's order. A missing due date
 * counts as the latest one (last going up, first going down); priorities rank as the enum (LOW … URGENT).
 */
function pageOrder(page: TaskListPage): Prisma.TaskOrderByWithRelationInput[] {
  const order = page.order === 'desc' ? 'desc' : 'asc';
  switch (page.sort) {
    case undefined:
      return LIST_ORDER;
    case 'dueDate':
      return [{ dueDate: { sort: order, nulls: order === 'asc' ? 'last' : 'first' } }, ...LIST_ORDER];
    case 'archivedAt':
      return [{ archivedAt: 'desc' }, ...LIST_ORDER];
    case 'keyset':
      return [{ createdAt: 'asc' }, { id: 'asc' }];
    default:
      return [{ [page.sort]: order }, ...LIST_ORDER];
  }
}

/**
 * 1.24: a new task's guests — guests picked on the website (already checked: its company's, not retired), and
 * contacts sent the old way (the Android app, the extension), each linked to the company's guest with those
 * details by the duplicate rule (or a new guest). One row per guest: the same guest twice keeps one, with both
 * remarks.
 */
async function writeGuests(
  tx: Prisma.TransactionClient,
  taskId: string,
  projectId: string,
  createdById: string,
  contacts: NonNullable<CreateTaskData['externalContacts']>,
  picked: NonNullable<CreateTaskData['guestLinks']>,
): Promise<void> {
  const companyId = await companyOfProject(tx, projectId);
  const taskKey = (await tx.task.findUnique({ where: { id: taskId }, select: { key: true } }))?.key;
  // 1.24: another company's person on a shared project is matched only among the guests on its tasks.
  const onlyAmong = contacts.length && !(await seesWholeList(tx, { id: createdById }, companyId)) ? await guestIdsOnProject(tx, projectId) : null;
  type Guest = { name: string; company: string | null; designation: string | null; email: string | null; phone: string | null };
  const byGuest = new Map<string, { guest: Guest; remarks: string[] }>();
  for (const p of picked) {
    const guest = await tx.guestContact.findUniqueOrThrow({ where: { id: p.guestId } });
    const seen = byGuest.get(guest.id) ?? { guest, remarks: [] };
    if (p.note) seen.remarks.push(p.note);
    byGuest.set(guest.id, seen);
  }
  for (const c of contacts) {
    const guest = await findOrCreateGuest(tx, companyId, { name: c.name, company: c.company, designation: c.designation, email: c.email, phone: c.phone }, createdById, { taskKey, onlyAmong });
    const seen = byGuest.get(guest.id) ?? { guest, remarks: [] };
    if (c.remarks) seen.remarks.push(c.remarks);
    byGuest.set(guest.id, seen);
  }
  let position = 0;
  for (const [guestId, { guest, remarks }] of byGuest) {
    const note = remarks.join('\n').slice(0, GUEST_LIMITS.note) || null;
    await tx.taskExternalContact.create({ data: { taskId, guestId, position: position++, createdById, remarks: note, ...guestColumns(guest) } });
  }
}

export function createPrismaTaskRepository(prisma: PrismaClient): TaskRepository {
  // Always join the column's category (Kanban stage) and the task's tags so every
  // task payload carries them (used for status classification, tag filtering + display).
  const withColumn = {
    column: { select: { category: true, enabled: true } },
    tags: { include: { tag: true } },
    // Its external contacts in short (the card line, search and the company filter) — 1.24: its guests.
    externalContacts: { select: { id: true, name: true, company: true, guestId: true }, orderBy: { position: 'asc' } },
    // 1.24: its categories.
    categories: { select: { category: { select: { id: true, name: true, color: true, retiredAt: true, position: true } } } },
    // Custom task fields (15 Dec 2026): its values (cards, the table, filters, the form).
    fieldValues: { select: { fieldId: true, value: true } },
  } as const;
  const contactsInFull = { orderBy: { position: 'asc' }, include: { guest: { select: { retiredAt: true } } } } as const;
  // Enrich list rows for card display: assignees + lightweight aggregate counts. `_count`
  // + a `select`-only checklist keep this a single query (no N+1) with minimal payload.
  const listSelect = {
    ...listScalars,
    ...withColumn,
    assignees: { select: { user: { select: PERSON_SUMMARY_SELECT } } },
    checklist: { where: { deletedAt: null }, select: { id: true, parentId: true, done: true } },
    // 1.34.1 (review 7 Dec 2026, row 48): a deleted comment is kept (deletedAt) — the card counts live ones only.
    _count: { select: { comments: { where: { deletedAt: null } }, attachments: true, dependencies: { where: unfinishedEarlierWhere } } },
  } as const;
  /**
   * 1.51.1 (speed): what short rows send (task-summary-view: its column, people and categories, the dates and marks)
   * — no description, tags, contacts, fields, checklist or counts.
   */
  const summaryScalars = { ...listScalars, description: false } as const;
  const summarySelect = {
    ...summaryScalars,
    column: withColumn.column,
    categories: withColumn.categories,
    assignees: listSelect.assignees,
  } as const;
  const repo: TaskRepository = {
    async create(data: CreateTaskData) {
      const tagNames = data.tagNames ?? [];
      const assigneeIds = [...new Set(data.assigneeIds ?? [])];
      // 1.23.3: its checklists (the tree the New task form and templates send; an old flat list is one "Checklist").
      const tree = data.checklists ?? checklistTreeOf(data.checklist ?? []);
      const externalContacts = data.externalContacts ?? [];
      const guestLinks = data.guestLinks ?? [];
      const categoryIds = [...new Set(data.categoryIds ?? [])];
      // A key a task had before it moved project still finds that task: never give it to another one.
      if (await isOldKey(prisma, data.key)) throw new TaskKeyConflictError(data.key);
      try {
        // Task, tags, assignees and checklist are one nested write — all of it lands or none of it does.
        const write = (db: Pick<PrismaClient, 'task'>) => db.task.create({
          include: withColumn,
          data: {
            ...(data.id ? { id: data.id } : {}),
            key: data.key,
            title: data.title,
            projectId: data.projectId,
            columnId: data.columnId,
            createdById: data.createdById,
            description: data.description ?? undefined,
            priority: data.priority ?? undefined,
            startDate: data.startDate ?? undefined,
            dueDate: data.dueDate ?? undefined,
            estimatedHours: data.estimatedHours ?? undefined,
            progress: data.progress ?? undefined,
            isMilestone: data.isMilestone ?? undefined,
            weight: data.weight ?? undefined,
            completedAt: data.completedAt ?? undefined,
            boardDate: data.boardDate ?? undefined,
            recurrenceRule: (data.recurrenceRule ?? undefined) as unknown as Prisma.InputJsonValue | undefined,
            recurrenceParentId: data.recurrenceParentId ?? undefined,
            meetingId: data.meetingId ?? undefined,
            inspectionFormId: data.inspectionFormId ?? undefined,
            inspectionPlace: data.inspectionPlace ?? undefined,
            needsApproval: data.needsApproval ?? undefined,
            approvalRequestedAt: data.approvalRequestedAt ?? undefined,
            approvalRequestedById: data.approvalRequestedById ?? undefined,
            approvedAt: data.approvedAt ?? undefined,
            approvedById: data.approvedById ?? undefined,
            duplicatedFromId: data.duplicatedFromId ?? undefined,
            sourceCommentId: data.sourceCommentId ?? undefined,
            // Offline app: the id the installed app gave it, and when it was made offline.
            ...(data.clientId ? { clientId: data.clientId } : {}),
            ...(data.createdAt ? { createdAt: data.createdAt } : {}),
            superUrgentAt: data.superUrgentAt ?? undefined,
            superUrgentById: data.superUrgentById ?? undefined,
            ...(tagNames.length
              ? {
                  tags: {
                    create: tagNames.map((name) => ({
                      tag: { connectOrCreate: { where: { name }, create: { name, color: paletteColorFor(name) } } },
                    })),
                  },
                }
              : {}),
            ...(assigneeIds.length ? { assignees: { create: assigneeIds.map((userId) => ({ userId })) } } : {}),
          },
        });
        if (tree.length === 0 && externalContacts.length === 0 && guestLinks.length === 0 && categoryIds.length === 0) return toRecord(await write(prisma));
        // With its checklists, guests or categories, one transaction: all of it lands or none of it does.
        const t = await prisma.$transaction(async (tx) => {
          const made = await write(tx);
          if (tree.length) {
            const rows = rowsFromTree(made.id, tree, data.createdById, new Date());
            await tx.checklistList.createMany({ data: rows.lists });
            if (rows.items.length) await tx.checklistItem.createMany({ data: rows.items });
          }
          if (externalContacts.length || guestLinks.length) await writeGuests(tx, made.id, data.projectId, data.createdById, externalContacts, guestLinks);
          if (categoryIds.length) await tx.taskCategory.createMany({ data: categoryIds.map((categoryId) => ({ taskId: made.id, categoryId, addedById: data.createdById })), skipDuplicates: true });
          return externalContacts.length || guestLinks.length || categoryIds.length ? tx.task.findUniqueOrThrow({ where: { id: made.id }, include: withColumn }) : made;
        });
        return toRecord(t);
      } catch (err) {
        if (isClientIdConflict(err)) throw new ClientIdTakenError();
        if (isTaskKeyConflict(err)) throw new TaskKeyConflictError(data.key);
        throw err;
      }
    },
    async findByClientId(createdById, clientId) {
      const row = await prisma.task.findFirst({ where: { createdById, clientId, ...liveTaskWhere }, select: { id: true } });
      return row ? repo.findById(row.id) : null;
    },
    async findById(id) {
      const t = await prisma.task.findFirst({
        where: { id, ...liveTaskWhere },
        include: { ...withColumn, externalContacts: contactsInFull, keyAliases: { select: { key: true }, orderBy: { createdAt: 'asc' } } },
      });
      if (!t) return null;
      // Only a series member can have a next copy. Deleted copies count: a skipped one still means
      // this task's next copy was made (and the unique source guard would refuse another).
      const next = t.recurrenceParentId
        ? await prisma.task.findFirst({ where: { recurrenceSourceId: id }, select: { id: true } })
        : null;
      return {
        ...toRecord(t),
        recurrenceNextId: next?.id ?? null,
        formerKeys: (t.keyAliases ?? []).map((a) => a.key),
        externalContacts: (t.externalContacts ?? []).map(toExternalContactRecord),
        // 1.24: its guests in full (the task panel's Assigned box).
        taskGuests: (t.externalContacts ?? []).map(toTaskGuestRecord),
      };
    },
    async list(filter, opts) {
      if (opts?.shape === 'summary') {
        // Short rows never send the description: read without it.
        const short = await prisma.task.findMany({ where: listWhere(filter), select: summarySelect, orderBy: LIST_ORDER });
        return short.map((t) => toRecord({ ...t, description: null }));
      }
      const ts = await prisma.task.findMany({ where: listWhere(filter), select: listSelect, orderBy: LIST_ORDER });
      return ts.map(toRecord);
    },
    async listLite(filter) {
      const ts = await prisma.task.findMany({
        where: listWhere(filter),
        select: { id: true, projectId: true, priority: true, position: true, createdAt: true, updatedAt: true, startDate: true, dueDate: true, assignees: { select: { user: { select: { id: true } } } } },
        orderBy: LIST_ORDER,
      });
      return ts.map(({ assignees, ...t }) => ({ ...t, assigneeIds: assignees.flatMap((a) => (a.user ? [a.user.id] : [])) }));
    },
    async listPage(filter, page) {
      // 1.34.1 (review 7 Dec 2026, row 18): the page and the count in the database — never every task, then cut.
      const where = listWhere(filter);
      const [ts, total] = await Promise.all([
        prisma.task.findMany({ where, select: listSelect, orderBy: pageOrder(page), skip: page.skip, ...(page.take !== undefined ? { take: page.take } : {}) }),
        prisma.task.count({ where }),
      ]);
      return { rows: ts.map(toRecord), total };
    },
    async update(id, patch: UpdateTaskData, opts) {
      const { recurrenceRule, carryForwardLog, ...rest } = patch;
      const data: Prisma.TaskUpdateInput = { ...rest, version: { increment: 1 } };
      if (recurrenceRule !== undefined) {
        // A nullable Json column needs Prisma's DbNull sentinel to store SQL NULL.
        data.recurrenceRule = recurrenceRule === null ? Prisma.DbNull : (recurrenceRule as unknown as Prisma.InputJsonValue);
      }
      if (carryForwardLog !== undefined) {
        data.carryForwardLog = carryForwardLog === null ? Prisma.DbNull : (carryForwardLog as unknown as Prisma.InputJsonValue);
      }
      if (opts?.expectedVersion !== undefined) {
        // One conditional statement: only the edit made from the current version is saved.
        const { count } = await prisma.task.updateMany({ where: { id, version: opts.expectedVersion }, data: data as Prisma.TaskUncheckedUpdateManyInput });
        if (count === 0) throw new TaskVersionConflictError(id);
        return toRecord(await prisma.task.findUniqueOrThrow({ where: { id }, include: withColumn }));
      }
      const t = await prisma.task.update({ where: { id }, data, include: withColumn });
      return toRecord(t);
    },
    async softDelete(id, mark) {
      // Only a live task (a merge at the same moment keeps its merged record as it is).
      await prisma.task.updateMany({ where: { id, deletedAt: null }, data: binData(mark) });
    },
    async updateSeries(seriesId, patch, opts = {}) {
      // One atomic UPDATE over the series members — no full-table scan, no loop.
      const { recurrenceRule, carryForwardLog, ...rest } = patch;
      const data: Prisma.TaskUpdateManyMutationInput = { ...rest, version: { increment: 1 } };
      if (recurrenceRule !== undefined) {
        data.recurrenceRule = recurrenceRule === null ? Prisma.DbNull : (recurrenceRule as unknown as Prisma.InputJsonValue);
      }
      if (carryForwardLog !== undefined) {
        data.carryForwardLog = carryForwardLog === null ? Prisma.DbNull : (carryForwardLog as unknown as Prisma.InputJsonValue);
      }
      await prisma.task.updateMany({
        where: {
          deletedAt: null,
          OR: [{ id: seriesId }, { recurrenceParentId: seriesId }],
          // 1.34.1 (review 7 Dec 2026, row 5): a copy moved to another project belongs to that project now.
          ...(opts.projectId ? { projectId: opts.projectId } : {}),
          ...(opts.excludeId ? { id: { not: opts.excludeId } } : {}),
          ...(opts.openOnly ? { completedAt: null, column: { category: { not: 'DONE' } } } : {}),
        },
        data,
      });
    },
    async softDeleteSeries(seriesId, mark, opts = {}) {
      // One statement over every live member (a copy made meanwhile goes too); its batch says which went.
      // 1.34.1 (review 7 Dec 2026, row 5): only those still in the project asked for (a moved copy is another board's).
      const inProject = opts.projectId ? { projectId: opts.projectId } : {};
      await prisma.task.updateMany({ where: { deletedAt: null, ...inProject, OR: [{ id: seriesId }, { recurrenceParentId: seriesId }] }, data: binData(mark) });
      if (!mark?.batchId) return [];
      return (await prisma.task.findMany({ where: { deleteBatchId: mark.batchId }, select: { id: true } })).map((t) => t.id);
    },
    async countByProject(projectId) {
      // The highest number used — deleted tasks and old keys of tasks moved away too — so keys never repeat.
      return highestKeyNumber(prisma, projectId);
    },
    async findColumn(columnId) {
      const c = await prisma.kanbanColumn.findUnique({ where: { id: columnId }, select: { id: true, projectId: true, category: true } });
      return c ?? null;
    },
    async reorderInColumn(columnId, orderedIds) {
      // Scoped to live tasks of this column, so stray ids (other columns/projects, deleted tasks)
      // are ignored. Position isn't content, so the version stays put (no false edit conflicts).
      await prisma.$transaction(
        orderedIds.map((id, index) =>
          prisma.task.updateMany({ where: { id, columnId, deletedAt: null }, data: { position: index } }),
        ),
      );
    },
  };
  return repo;
}

/** Prisma-backed data access for the daily carry-forward sweep (per-date boards). */
export function createPrismaCarryForwardRepo(prisma: PrismaClient): CarryForwardRepo {
  return {
    async listCarryCandidates(beforeAnchor) {
      const ts = await prisma.task.findMany({
        where: {
          deletedAt: null,
          // Task archive: an archived task stays on its day (it is on no board).
          archivedAt: null,
          // Live projects that carry forward: one switched off keeps its tasks on their days. The
          // setting is read at each sweep, so a project switched back on carries on the next night.
          // 1.22: an archived project (its own status, or all its companies) is read-only — skipped.
          project: { is: { deletedAt: null, carryForward: true, ...LIVE_PROJECT_WHERE } },
          completedAt: null,
          boardDate: { lt: beforeAnchor },
          column: { category: { not: 'DONE' } },
        },
        select: { id: true, completedAt: true, boardDate: true, column: { select: { category: true } }, project: { select: { carryForward: true } } },
      });
      return ts.map((t) => ({
        id: t.id,
        columnCategory: t.column.category,
        completedAt: t.completedAt,
        boardDate: t.boardDate!,
        projectCarryForward: t.project.carryForward,
      }));
    },
    async applyCarry(id, toAnchor, entry) {
      // Read-modify-write the append-only JSON history, then move the board day. The nightly
      // move is bookkeeping, not an edit, so it keeps the task's updatedAt.
      const cur = await prisma.task.findUnique({ where: { id }, select: { carryForwardLog: true, updatedAt: true } });
      if (!cur) return;
      const log = Array.isArray(cur.carryForwardLog) ? (cur.carryForwardLog as unknown[]) : [];
      await prisma.task.update({
        where: { id },
        data: { boardDate: toAnchor, carryForwardLog: [...log, entry] as unknown as Prisma.InputJsonValue, updatedAt: cur.updatedAt },
      });
    },
  };
}

export function createPrismaProjectLookup(prisma: PrismaClient): ProjectLookup {
  return {
    async getCodeById(id) {
      const p = await prisma.project.findFirst({ where: { id, deletedAt: null }, select: { code: true } });
      return p?.code ?? null;
    },
    async getTaskSettings(id) {
      return prisma.project.findFirst({ where: { id, deletedAt: null }, select: { defaultDueToday: true, newTasksNeedApproval: true } });
    },
  };
}
