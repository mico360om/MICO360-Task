import { ConflictError, NotFoundError, ValidationError } from '../../lib/http-errors';
import { ClientIdTakenError, RepeatedCreateError } from '../offline/client-id';
import { EditConflictError, splitClashes, type Clash, type FieldKind } from '../offline/clash';
import type {
  UpdateActionItemData,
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
  /** Offline app: the installed app's id for it; sent again by the same person it answers the first item (RepeatedCreateError). */
  clientId?: string;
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

/** What a change to an item was made against (offline app): see UpdateNoteCheck (note-service.ts). */
export interface ActionItemCheck {
  base?: Record<string, unknown>;
  baseVersion?: number;
}

const FIELD_KINDS: Record<string, FieldKind> = { description: 'html', dueDate: 'day' };
/** The most times a clash check retries when someone saves between its read and its write. */
const MAX_TRIES = 3;
/** A base value no stored value can equal (a field checked without knowing what the person saw). */
const UNKNOWN_BASE = { unknown: true };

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
  /**
   * Offline app: one change (fields and status) made against `check` — a field someone else changed since
   * clashes (EditConflictError, the rest saved). The write is conditional on the version read, so a save
   * between the check and the write is noticed (checked again, up to 3 times).
   */
  updateChecked(id: string, patch: UpdateActionItemInput & { status?: ActionItemStatus }, check: ActionItemCheck, originals?: CloseOriginalsOptions): Promise<ActionItemRecord>;
  /** Offline app: the item this person made with that client id, or null. */
  findByClientId(createdById: string, clientId: string): Promise<ActionItemRecord | null>;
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

  // Import from previous MOM (owner, 3 Dec 2026): ticking a copy done marks the items it was copied
  // from done too (only that way: reopening a copy, or ticking an older one, changes nothing else).
  async function closeOriginals(current: ActionItemRecord, at: Date, originals: CloseOriginalsOptions): Promise<void> {
    if (!originals.mayClose) return;
    const seen = new Set<string>([current.id]);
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
        await originals.onClosed?.(parent, closed);
      }
      parentId = parent.copiedFromId ?? null;
    }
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
      const first = async (): Promise<never> => {
        const was = input.clientId && actionItems.findByClientId ? await actionItems.findByClientId(createdById, input.clientId) : null;
        if (!was || was.meetingId !== meetingId) throw new ConflictError('That id was already used for something else.', 'CLIENT_ID_IN_USE');
        throw new RepeatedCreateError(was);
      };
      if (input.clientId && actionItems.findByClientId && (await actionItems.findByClientId(createdById, input.clientId))) await first();
      let rec: ActionItemRecord;
      try {
        rec = await actionItems.create({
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
          ...(input.clientId ? { clientId: input.clientId } : {}),
        });
      } catch (err) {
        // Another send of the same create saved first.
        if (err instanceof ClientIdTakenError && input.clientId) return first();
        throw err;
      }
      deps.onChanged?.(meetingId);
      return rec;
    },

    async findByClientId(createdById, clientId) {
      return actionItems.findByClientId ? actionItems.findByClientId(createdById, clientId) : null;
    },

    async updateChecked(id, patch, check, originals) {
      if (patch.description !== undefined && !patch.description.trim()) throw new ValidationError('An action item needs a description.');
      if (patch.priority && !PRIORITIES.includes(patch.priority)) throw new ValidationError('Invalid priority.');
      if (patch.progress !== undefined && (patch.progress < 0 || patch.progress > 100)) throw new ValidationError('Progress must be 0–100.');
      if (patch.status !== undefined && !STATUSES.includes(patch.status)) throw new ValidationError('Invalid action item status.');
      for (let attempt = 1; attempt <= MAX_TRIES; attempt++) {
        const current = await require(id);
        if (patch.agendaItemId !== undefined) await checkTopic(current.meetingId, trim(patch.agendaItemId));
        const wanted: Record<string, unknown> = {
          ...(patch.description !== undefined ? { description: patch.description.trim() } : {}),
          ...(patch.agendaItemId !== undefined ? { agendaItemId: trim(patch.agendaItemId) } : {}),
          ...(patch.assigneeId !== undefined ? { assigneeId: trim(patch.assigneeId) } : {}),
          ...(patch.priority !== undefined ? { priority: patch.priority } : {}),
          ...(patch.dueDate !== undefined ? { dueDate: patch.dueDate } : {}),
          ...(patch.progress !== undefined ? { progress: patch.progress } : {}),
          ...(patch.status !== undefined ? { status: patch.status } : {}),
        };
        let apply = wanted;
        let clashes: Clash[] = [];
        const versionMoved = check.baseVersion !== undefined && current.version !== undefined && check.baseVersion !== current.version;
        if (check.base ? check.baseVersion === undefined || versionMoved : versionMoved) {
          const base = check.base ?? Object.fromEntries(Object.keys(wanted).map((f) => [f, UNKNOWN_BASE]));
          ({ apply, clashes } = splitClashes({ ...current } as unknown as Record<string, unknown>, base, wanted, { kinds: FIELD_KINDS, timeZone }));
          // An item keeps no record of who changed it last; it does of when.
          for (const c of clashes) c.changedAt = current.updatedAt.toISOString();
        }
        if (clashes.length && Object.keys(apply).length === 0) throw new EditConflictError(clashes, []);
        const status = apply.status as ActionItemStatus | undefined;
        const completed = status === 'COMPLETED';
        const at = now();
        const data: UpdateActionItemData = {
          ...(apply.description !== undefined ? { description: apply.description as string } : {}),
          ...(apply.agendaItemId !== undefined ? { agendaItemId: apply.agendaItemId as string | null } : {}),
          ...(apply.assigneeId !== undefined ? { assigneeId: apply.assigneeId as string | null } : {}),
          ...(apply.priority !== undefined ? { priority: apply.priority as Priority } : {}),
          ...(apply.dueDate !== undefined ? { dueDate: apply.dueDate as Date | null } : {}),
          ...(apply.progress !== undefined ? { progress: apply.progress as number } : {}),
          ...(status !== undefined ? { status, completedAt: completed ? at : null, ...(completed ? { progress: 100 } : {}) } : {}),
        };
        let rec: ActionItemRecord | null;
        if (actionItems.updateIfVersion && current.version !== undefined) rec = await actionItems.updateIfVersion(id, current.version, data);
        else rec = await actionItems.update(id, data);
        if (!rec) continue; // someone saved meanwhile: read again and check again
        deps.onChanged?.(current.meetingId);
        if (completed && originals?.mayClose) await closeOriginals(current, at, originals);
        if (clashes.length) throw new EditConflictError(clashes, Object.keys(apply));
        return rec;
      }
      throw new ConflictError('This action item changed while it was being saved. Try again.', 'VERSION_CONFLICT');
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
      if (completed && originals?.mayClose) await closeOriginals(current, at, originals);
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
