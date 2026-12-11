import { NotFoundError, ValidationError } from '../../lib/http-errors';
import type {
  ActionItemRepository,
  ActionItemRecord,
  ActionItemStatus,
  Priority,
  AssigneeListFilter,
} from './action-item-repository';
import type { CanEditMeeting } from './meeting-access';
import { isOverdue } from '../../lib/due-date';

const STATUSES: ActionItemStatus[] = ['OPEN', 'IN_PROGRESS', 'PENDING', 'COMPLETED', 'CANCELLED'];
const PRIORITIES: Priority[] = ['LOW', 'NORMAL', 'HIGH', 'URGENT'];
const CLOSED: ActionItemStatus[] = ['COMPLETED', 'CANCELLED'];
/** A chain of copies is followed this far at most (a safety stop; real chains are a few meetings long). */
const CHAIN_MAX = 200;

/** An action item plus a computed `overdue` flag (past due and still actionable). */
export type ActionItemView = ActionItemRecord & { overdue: boolean };

export interface AddActionItemInput {
  description: string;
  assigneeId?: string | null;
  priority?: Priority;
  dueDate?: Date | null;
  agendaItemId?: string | null;
  sourceNoteId?: string | null;
  projectId?: string | null;
  taskId?: string | null;
  /** Offline app: when the item was made on the phone (default: now). */
  createdAt?: Date;
}

export interface UpdateActionItemInput {
  description?: string;
  /** 1.23.0: the agenda topic it belongs to (one of its own meeting's), or null for none. */
  agendaItemId?: string | null;
  assigneeId?: string | null;
  priority?: Priority;
  dueDate?: Date | null;
  progress?: number;
}

export interface ActionItemServiceDeps {
  actionItems: ActionItemRepository;
  onChanged?: (meetingId: string | null) => void;
  now?: () => Date;
  /** Company time zone: an item is overdue once its due day is before today there. */
  timeZone?: string;
  /** Meeting editors may delete any of the meeting's items. Open when not wired. */
  canEditMeeting?: CanEditMeeting;
  /**
   * 1.23.0: the meeting an agenda topic is on (null: no such topic) — an item's topic must be one of
   * its own meeting's. Not wired (tests that don't care): any topic is taken as given.
   */
  topicMeetingOf?: (agendaItemId: string) => Promise<string | null>;
}

/**
 * Security review (Dec 2026): how ticking a copy done reaches the items it was copied from. The caller
 * passes the person's own rights: an older item is closed only when `mayClose` says they may change it
 * (the chain stops at the first one they may not), and `onClosed` writes that meeting's History. With no
 * `mayClose` (no person known: a client, a sweep), none of the older items are closed.
 */
export interface CloseOriginalsOptions {
  mayClose?: (original: ActionItemRecord) => Promise<boolean>;
  onClosed?: (before: ActionItemRecord, after: ActionItemRecord) => Promise<void>;
}

export interface ActionItemService {
  /** May this user manage the given meeting's action items? */
  canEditMeeting: CanEditMeeting;
  getItem(id: string): Promise<ActionItemRecord>;
  listByMeeting(meetingId: string): Promise<ActionItemView[]>;
  listMine(userId: string, filter?: AssigneeListFilter): Promise<ActionItemView[]>;
  addItem(meetingId: string | null, createdById: string, input: AddActionItemInput): Promise<ActionItemRecord>;
  updateItem(id: string, patch: UpdateActionItemInput): Promise<ActionItemRecord>;
  setStatus(id: string, status: ActionItemStatus, originals?: CloseOriginalsOptions): Promise<ActionItemRecord>;
  removeItem(id: string): Promise<void>;
  /**
   * The items tracked as a board task follow it: completed when it is done, open again when it is
   * reopened. Cancelled items are left as they are.
   */
  followTask(taskId: string, done: boolean, originals?: CloseOriginalsOptions): Promise<void>;
}

const trim = (v: string | null | undefined): string | null => {
  const t = (v ?? '').trim();
  return t.length ? t : null;
};

export function createActionItemService(deps: ActionItemServiceDeps): ActionItemService {
  const { actionItems } = deps;
  const now = deps.now ?? (() => new Date());

  const timeZone = deps.timeZone ?? 'UTC';

  // Due dates are calendar days: an item due today is not overdue until tomorrow (company time).
  const overdue = (a: ActionItemRecord): boolean => !CLOSED.includes(a.status) && isOverdue(a.dueDate, timeZone, now());
  const view = (a: ActionItemRecord): ActionItemView => ({ ...a, overdue: overdue(a) });

  const NOT_THIS_AGENDA = 'That topic is not on this meeting’s agenda.';
  /** A topic must be on the item's own meeting's agenda (an item of no meeting has none). */
  async function checkTopic(meetingId: string | null, agendaItemId: string | null): Promise<void> {
    if (!agendaItemId) return;
    if (!meetingId) throw new ValidationError(NOT_THIS_AGENDA);
    if (deps.topicMeetingOf && (await deps.topicMeetingOf(agendaItemId)) !== meetingId) throw new ValidationError(NOT_THIS_AGENDA);
  }

  async function require(id: string): Promise<ActionItemRecord> {
    const a = await actionItems.findById(id);
    if (!a) throw new NotFoundError('Action item not found.');
    return a;
  }

  const service: ActionItemService = {
    canEditMeeting: (userId, roles, meetingId) => (deps.canEditMeeting ? deps.canEditMeeting(userId, roles, meetingId) : Promise.resolve(true)),

    async getItem(id) {
      return require(id);
    },

    async listByMeeting(meetingId) {
      return (await actionItems.listByMeeting(meetingId)).map(view);
    },

    async listMine(userId, filter) {
      return (await actionItems.listForAssignee(userId, filter)).map(view);
    },

    async addItem(meetingId, createdById, input) {
      const description = (input.description ?? '').trim();
      if (!description) throw new ValidationError('An action item needs a description.');
      if (input.priority && !PRIORITIES.includes(input.priority)) throw new ValidationError('Invalid priority.');
      await checkTopic(meetingId, trim(input.agendaItemId));
      const rec = await actionItems.create({
        meetingId,
        description,
        createdById,
        assigneeId: trim(input.assigneeId),
        priority: input.priority ?? 'NORMAL',
        dueDate: input.dueDate ?? null,
        agendaItemId: trim(input.agendaItemId),
        sourceNoteId: trim(input.sourceNoteId),
        projectId: trim(input.projectId),
        taskId: trim(input.taskId),
        ...(input.createdAt ? { createdAt: input.createdAt } : {}),
      });
      deps.onChanged?.(meetingId);
      return rec;
    },

    async updateItem(id, patch) {
      if (patch.description !== undefined && !patch.description.trim()) throw new ValidationError('An action item needs a description.');
      if (patch.priority && !PRIORITIES.includes(patch.priority)) throw new ValidationError('Invalid priority.');
      if (patch.progress !== undefined && (patch.progress < 0 || patch.progress > 100)) throw new ValidationError('Progress must be 0–100.');
      const current = await require(id);
      if (patch.agendaItemId !== undefined) await checkTopic(current.meetingId, trim(patch.agendaItemId));
      const rec = await actionItems.update(id, {
        ...(patch.description !== undefined ? { description: patch.description.trim() } : {}),
        ...(patch.agendaItemId !== undefined ? { agendaItemId: trim(patch.agendaItemId) } : {}),
        ...(patch.assigneeId !== undefined ? { assigneeId: trim(patch.assigneeId) } : {}),
        ...(patch.priority !== undefined ? { priority: patch.priority } : {}),
        ...(patch.dueDate !== undefined ? { dueDate: patch.dueDate } : {}),
        ...(patch.progress !== undefined ? { progress: patch.progress } : {}),
      });
      deps.onChanged?.(current.meetingId);
      return rec;
    },

    async setStatus(id, status, originals) {
      if (!STATUSES.includes(status)) throw new ValidationError('Invalid action item status.');
      const current = await require(id);
      const completed = status === 'COMPLETED';
      const at = now();
      const rec = await actionItems.update(id, {
        status,
        completedAt: completed ? at : null,
        ...(completed ? { progress: 100 } : {}),
      });
      deps.onChanged?.(current.meetingId);
      // Import from previous MOM (owner, 3 Dec 2026): ticking a copy done marks the items it was copied
      // from done too (only that way: reopening a copy, or ticking an older one, changes nothing else).
      if (completed && originals?.mayClose) {
        const seen = new Set<string>([id]);
        let parentId = current.copiedFromId ?? null;
        while (parentId && !seen.has(parentId) && seen.size <= CHAIN_MAX) {
          seen.add(parentId);
          const parent = await actionItems.findById(parentId);
          if (!parent) break;
          // Only as far as the person may change the older items: never past one they may not.
          if (!(await originals.mayClose(parent))) break;
          if (!CLOSED.includes(parent.status)) {
            const closed = await actionItems.update(parent.id, { status: 'COMPLETED', completedAt: at, progress: 100 });
            deps.onChanged?.(parent.meetingId);
            await originals?.onClosed?.(parent, closed);
          }
          parentId = parent.copiedFromId ?? null;
        }
      }
      return rec;
    },

    async removeItem(id) {
      const current = await require(id);
      await actionItems.remove(id);
      deps.onChanged?.(current.meetingId);
    },

    async followTask(taskId, done, originals) {
      for (const item of await actionItems.listByTask(taskId)) {
        if (item.status === 'CANCELLED' || (item.status === 'COMPLETED') === done) continue;
        await service.setStatus(item.id, done ? 'COMPLETED' : 'OPEN', originals);
      }
    },
  };
  return service;
}
