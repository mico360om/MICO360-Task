import { ApiError, type ApiClient, type RequestOptions } from '../lib/api-client';
import { t } from '../lib/i18n';
import type { ChecklistTree } from '../lib/checklist-tree';
import type { RecurrenceRule } from '../lib/recurrence';
import type { ExternalContactDraft, ExternalContactSummary } from '../lib/external-contacts';
import type { ApiExternalContact } from './external-contacts';
import type { ApiTaskGuest } from './guests';
import type { TaskCategoryChip } from './categories';
import { announceNextOccurrence, type NextOccurrence } from '../lib/recur-notice';

/**
 * 16 Dec 2026: a move, an edit or an approval that finished a repeating task answers its next copy too — the task
 * notice says so (lib/recur-notice), wherever the change was made; callers still get the task.
 */
type WithNext = { data: ApiTask; nextOccurrence?: NextOccurrence | null };
const taskWithNotice = (r: WithNext): ApiTask => {
  announceNextOccurrence(r.nextOccurrence);
  return r.data;
};

/** SUPER_URGENT (SMS alerts, 11 Dec 2026): tasks only — projects, templates and action items keep the four. */
export type Priority = 'LOW' | 'NORMAL' | 'HIGH' | 'URGENT' | 'SUPER_URGENT';

/** The recurrence rule model is shared with the API (lib/recurrence.ts is a copy of the backend's). */
export type { RecurrenceRule };

/** The meeting a task was created from, as the viewer may see it. */
export interface TaskMeetingLink {
  id: string;
  /** Null when the viewer may not see the meeting: they learn only that there is one. */
  title: string | null;
  startAt: string | null;
  canView: boolean;
}

/** A person named on a task's approval. */
export interface ApprovalPerson {
  id: string;
  name: string;
}

/** A task's approval as its details show it to the signed-in person (single-task responses). */
export interface TaskApprovalInfo {
  /** They may approve it or send it back (they run the project, or are an administrator). */
  canApprove: boolean;
  /** Who finished it (asked for approval). */
  requestedBy: ApprovalPerson | null;
  /** Who approved it last. */
  approvedBy: ApprovalPerson | null;
  /** The one person who runs the project; null when several do (or none). */
  approverName: string | null;
}

/** A task waiting for the signed-in person's approval (GET /tasks/approvals). */
export interface ApprovalTask extends ApiTask {
  project: { id: string; code: string; name: string; color: string | null; icon: string | null; imageUrl: string | null };
  requestedBy: ApprovalPerson | null;
}

export interface ApiTask {
  id: string;
  /** Offline app: changed (or made) without a connection and not sent yet — "Waiting to send" (never from the server). */
  offlinePending?: boolean;
  key: string;
  title: string;
  description: string | null;
  projectId: string;
  columnId: string;
  /** The task's Kanban stage (status), joined from its column. */
  columnCategory?: string | null;
  /** True when its column is switched off in Manage columns (not on the board). */
  columnHidden?: boolean;
  position: number;
  priority: Priority;
  startDate: string | null;
  dueDate: string | null;
  progress: number;
  completedAt: string | null;
  boardDate?: string | null;
  /** Append-only carry-forward history (per-date boards). */
  carryForwardLog?: { from: string; to: string; at: string }[] | null;
  createdAt: string;
  updatedAt: string;
  /** Optimistic-concurrency version (bumped on every update/move). */
  version?: number;
  /** Task dependencies: how many of its earlier tasks ("Blocked by") aren't finished (list rows; 0 once it is Done). */
  waitingOn?: number;
  /** A milestone: a key date or deliverable of its project (older servers leave it out). */
  isMilestone?: boolean;
  /** Task archive: when it was archived (null/absent: it isn't) — read-only and out of every board and list until unarchived. */
  archivedAt?: string | null;
  /** Who archived it. */
  archivedById?: string | null;
  /** 1.23.5: its weight in its project's completion (1–10 points); null = the project's default for its priority. */
  weight?: number | null;
  /** Shown on the project's client page and in the Client portal (its title, status and due date). */
  clientVisible?: boolean;
  /** 1.23: its description is shown to the client too ("Also show its description"; only while shown). */
  clientShowDescription?: boolean;
  /** 1.23: when a client accepted it in the Client portal (only while that applies to its current finish). */
  clientAcceptedAt?: string | null;
  /** The repeat rule — only the newest copy of a recurring series carries it. */
  recurrenceRule?: RecurrenceRule | null;
  /** Set on every copy of a recurring series: the first task's id. */
  recurrenceParentId?: string | null;
  /** The copy made from this task (single-task responses). Set = an earlier copy of its series. */
  recurrenceNextId?: string | null;
  /** The meeting this task was created from (a Live note made into a task). */
  meetingId?: string | null;
  /** That meeting, for the task's details (single-task responses; null when none or deleted). */
  meeting?: TaskMeetingLink | null;
  /** Keys it had before it moved to another project, oldest first (single-task responses): "RIG-4" for OPS-17. */
  formerKeys?: string[];
  /** The inspection form it is carried out with (a scheduled check, or a one-off task with a form). */
  inspectionFormId?: string | null;
  /** Where the check is done ("Rig 3"). */
  inspectionPlace?: string | null;
  /** That form (single-task responses): its title, and whether it was deleted since (it can still be done). */
  inspectionForm?: { id: string; title: string; deleted: boolean } | null;
  /** It needs the OK of whoever runs its project before it counts as done (older servers leave it out). */
  needsApproval?: boolean;
  /** Set while it waits for approval: finished, but not done yet. */
  approvalRequestedAt?: string | null;
  approvalRequestedById?: string | null;
  /** Its last approval. */
  approvedAt?: string | null;
  approvedById?: string | null;
  /** Its approval as the signed-in person sees it (single-task responses). */
  approval?: TaskApprovalInfo;
  /** Who created it (older servers may leave it out). */
  createdById?: string;
  /**
   * May the signed-in person delete it — its creator, or the one person it's assigned to, among those
   * who may delete tasks at all (single-task responses; older servers leave it out: lib/task-delete-rule).
   */
  canDelete?: boolean;
  /** May they delete its entire repeating series (only the series' creator; single-task responses). */
  canDeleteSeries?: boolean;
  /** A repeating task: how many live tasks its series has (the delete question: "the entire series (12 tasks)"). */
  seriesSize?: number;
  /** Assignees (present on list responses; used for card avatars), each with their photo (null or left out by an older server: initials). */
  assignees?: { id: string; name: string; avatarUrl?: string | null }[];
  /** Its tags (list and single-task responses; the Table view's optional Tags column). */
  tags?: { id: string; name: string; color: string }[];
  /** Aggregate counts for card badges (present on list responses). */
  counts?: { comments: number; attachments: number; checklistDone: number; checklistTotal: number };
  /** Its external contacts in short — the first one's name and company, how many, every name and company (null: none; older servers leave it out). */
  externalSummary?: ExternalContactSummary | null;
  /** Its external contacts in full, in order (single-task responses). */
  externalContacts?: ApiExternalContact[];
  /** 1.24: its guests in short, in order (list and single-task responses; older servers leave it out). */
  guests?: { id: string; name: string; company: string | null }[];
  /** 1.24: its guests in full, with this task's note for each (single-task responses). */
  taskGuests?: ApiTaskGuest[];
  /** 1.24: its categories, in its project's order (retired ones marked). */
  categories?: TaskCategoryChip[];
  /** Custom task fields (15 Dec 2026): its values by field id, each in its type's stored form (lib/task-fields). */
  fields?: Record<string, string>;
  /** 1.23.1: the tasks merged into it (single-task responses): its "Merged from" panel opens from them. */
  mergedFrom?: { id: string; key: string; mergeId: string }[];
  /** 1.23.1: opened by a merged task's id (an old link or notice): which one, when and by whom. */
  mergeNotice?: { key: string; mergedAt: string | null; mergedByName: string | null };
  /** Duplicate Task (single-task responses): the task it was copied from — null when none, or the reader can't open it. */
  duplicatedFrom?: { id: string; key: string } | null;
  /** Duplicate Task (single-task responses): its copies the reader can open, oldest first. */
  copies?: { id: string; key: string }[];
  /** Comment to task (single-task responses): the task whose comment it was made from (`commentId` null: deleted since) — null when none, or the reader can't open it. */
  fromComment?: { id: string; key: string; commentId: string | null } | null;
}

/** Duplicate Task: the New task form's pre-fill for a copy (GET /tasks/:id/duplicate). */
export interface DuplicatePrefill {
  original: { id: string; key: string; title: string; projectId: string };
  task: {
    title: string;
    description: string | null;
    projectId: string;
    /** The original project's first To-do column. */
    columnId: string | null;
    priority: Priority;
    /** Company calendar days, 'YYYY-MM-DD'. */
    startDate: string | null;
    dueDate: string | null;
    estimatedHours: number | null;
    isMilestone: boolean;
    weight: number | null;
    tags: string[];
    assigneeIds: string[];
    checklists: ChecklistTree;
    externalContacts: { name: string; company: string | null; designation: string | null; email: string | null; phone: string | null; remarks: string | null }[];
    /** 1.24: its guests (an older server sends none) — each with this task's note, which the copy keeps. */
    guests?: { id: string; name: string; company: string | null; designation: string | null; email: string | null; phone: string | null; note: string | null }[];
    /** 1.24: its categories (an older server sends none). */
    categoryIds?: string[];
    /** Custom task fields: the original's values by field id (its project's fields; an older server sends none). */
    fields?: Record<string, string>;
    inspectionFormId: string | null;
    inspectionPlace: string | null;
  };
  watchers: { id: string; name: string }[];
  files: { id: string; filename: string; sizeBytes: number; mimeType: string }[];
}

/** Duplicate Task: the reviewed form (the New task form's fields, the column optional) and the files tick. */
export type DuplicateInput = Omit<NewTaskInput, 'columnId' | 'startDate'> & {
  columnId?: string;
  /** 'YYYY-MM-DD'; null: none of its own. Left out: the original's. */
  startDate?: string | null;
  recurrenceRule?: RecurrenceRule | null;
  copyFiles: boolean;
};

/** How the copy's files went. */
export interface DuplicateFiles {
  total: number;
  copied: number;
  failed: { filename: string; reason: string }[];
}

export interface NewTaskInput {
  title: string;
  projectId: string;
  columnId: string;
  description?: string;
  priority?: Priority;
  dueDate?: string;
  /** Its start day ('YYYY-MM-DD'). Later than today, the task waits on that day's board (unless a board day is sent). */
  startDate?: string;
  /** Board day (YYYY-MM-DD) for per-date boards; defaults to today server-side. */
  boardDate?: string;
  /** A key date or deliverable of the project. */
  isMilestone?: boolean;
  /** 1.23.5: 1–10 points (projects counting by weight); null/left out = the project's default for its priority. */
  weight?: number | null;
  /**
   * People to assign, applied in the same request as the create. Omit to let the server apply the
   * project's default (its owner); an explicit list — even [] — is used as-is.
   */
  assigneeIds?: string[];
  /** Its checklist's items, in order (e.g. from a task template), created with the task (older form). */
  checklist?: string[];
  /** 1.23.3: its checklists with titles and nesting, created with the task (wins over `checklist`). */
  checklists?: ChecklistTree;
  /** Its external contacts (people outside the company responsible for it), in order, created with the task. */
  externalContacts?: ExternalContactDraft[];
  /** 1.24: guests from the project's company list (and this task's note for each); needs a team member too. */
  guests?: { guestId: string; note?: string | null }[];
  /** 1.24: its categories. Sent (even []) they are checked — a project that needs one refuses none. */
  categoryIds?: string[];
  /** The inspection form it is carried out with, and where (a check). */
  inspectionFormId?: string | null;
  inspectionPlace?: string | null;
  /** Needs approval; left out, the project's "New tasks in this project need approval" decides. */
  needsApproval?: boolean;
  /** Comment to task: the comment it is made from (in the same project; the server checks it). */
  sourceCommentId?: string;
}

export interface CreateTaskOptions {
  /** Stable `Idempotency-Key`, so a retried/replayed create never makes a second task. */
  idempotencyKey?: string;
  /** Offline app: the task's own id until the server answers (X-Client-Id), the same one a queued copy carries. */
  clientId?: string;
}

/** What happens to people assigned to a moved task who aren't on the new project's team. */
export type AssigneeChoice = 'ADD_TO_TEAM' | 'UNASSIGN';

/** A project a task can be moved to. */
export interface MoveProject {
  id: string;
  code: string;
  name: string;
  status: string;
  color: string | null;
  icon: string | null;
  imageUrl: string | null;
}

/** Where the signed-in person may move tasks (GET /tasks/move-targets). */
export interface MoveTargets {
  /** An administrator: any task, to any open project. */
  managesAll: boolean;
  /** Projects whose tasks they may move out (the ones they manage). */
  managedProjectIds: string[];
  /** Open projects they may move tasks into. */
  projects: MoveProject[];
}

export interface MovePerson {
  id: string;
  name: string;
}

/** What moving one task would change (POST /tasks/move-preview). */
export interface TaskMovePreview {
  id: string;
  key: string;
  title: string;
  from: { id: string; code: string; name: string } | null;
  canMove: boolean;
  /** Why it can't be moved, in words. */
  reason: string | null;
  /** The key it would get, e.g. "OPS-17" (the next free number now). */
  newKey: string | null;
  /** The stage it is in now (its column's category). */
  currentCategory: string | null;
  /** It is completed now (a Done column, or a completion time). */
  completed: boolean;
  /** The column it goes to unless another is chosen (the same kind as now, else the first). */
  columnId: string | null;
  milestoneCleared: boolean;
  /** 'YYYY-MM-DD': the due date it gets from the new project's "New tasks are due today". */
  dueDate: string | null;
  repeat: 'SERIES' | 'COPY' | null;
  /** People assigned to it who aren't on the new project's team. */
  outsiders: MovePerson[];
}

/**
 * 1.24: what a move does to a task's categories and guests (POST /tasks/move-preview sends them with each task).
 * Kept apart from TaskMovePreview, whose fields the Android app's copy mirrors (its drift test).
 */
export interface TaskMoveExtras {
  /** Its categories the new project has no category of the same name for (dropped by the move). */
  categoriesDropped?: string[];
  /** Custom task fields (15 Dec 2026): its filled fields the new project has none of the same name and type for. */
  fieldsDropped?: string[];
  /** How many of its guests are copied onto the new project's company list (another company's project). */
  guestsCopied?: number;
}

export interface MovePreview {
  project: MoveProject & { defaultDueToday: boolean };
  /** The new project's columns, in board order. */
  columns: { id: string; name: string; category: string; position: number; enabled: boolean }[];
  tasks: TaskMovePreview[];
  /** Everyone not on the new team, across the tasks that can move. */
  outsiders: MovePerson[];
}

export interface MoveInput {
  projectId: string;
  /** A column of the new project; left out, each task goes to the same kind of column as now. */
  columnId?: string;
  /** Required when someone assigned isn't on the new team. */
  assignees?: AssigneeChoice;
}

export interface MoveResult {
  task: ApiTask;
  from: { projectId: string; name: string; key: string };
  to: { projectId: string; name: string; key: string };
  addedToTeam: MovePerson[];
  unassigned: MovePerson[];
  milestoneCleared: boolean;
  dueDateSet: string | null;
  /** The move completed it (into a Done column) or re-opened it (out of one). */
  statusChange?: 'COMPLETED' | 'REOPENED' | null;
}

export type BulkMoveItem = ({ taskId: string; ok: true } & MoveResult) | { taskId: string; ok: false; error: { code: string; message: string; details?: unknown } };

export interface BulkMoveResult {
  results: BulkMoveItem[];
  moved: number;
  failed: number;
}

function createHeaders(opts?: CreateTaskOptions): { headers: Record<string, string> } | undefined {
  const headers: Record<string, string> = {};
  if (opts?.idempotencyKey) headers['Idempotency-Key'] = opts.idempotencyKey;
  if (opts?.clientId) headers['X-Client-Id'] = opts.clientId;
  return Object.keys(headers).length ? { headers } : undefined;
}

/**
 * Task dependencies (18 Dec 2026, warn only). The website asks the server to check a start (X-Start-Check: ask):
 * while earlier tasks aren't finished it answers 409 EARLIER_TASKS_NOT_FINISHED with their list, and the person
 * chooses Start anyway (sent again, confirmed) or Cancel (START_CANCELLED: put back, nothing said). The dialog is
 * loaded only then (lib/start-early). `ask: false`: a change replayed later, with nobody to ask.
 */
export interface StartOptions {
  ask?: boolean;
}
export const START_EARLY_CODE = 'EARLIER_TASKS_NOT_FINISHED';
export const START_CANCELLED = 'START_CANCELLED';

/** The person chose Cancel in the "Earlier tasks aren't finished yet" warning (quiet: the change is put back). */
export const isStartCancelled = (e: unknown): boolean => e instanceof ApiError && e.code === START_CANCELLED;

async function askingToStart<T>(send: (opts?: RequestOptions) => Promise<T>, opts?: StartOptions): Promise<T> {
  if (opts?.ask === false) return send();
  try {
    return await send({ headers: { 'X-Start-Check': 'ask' } });
  } catch (e) {
    if (!(e instanceof ApiError) || e.code !== START_EARLY_CODE) throw e;
    const { confirmStart } = await import('../lib/start-early');
    // Quiet on the Board, the task panel and the Table; elsewhere these words show.
    if (!(await confirmStart(e.details))) throw new ApiError(409, START_CANCELLED, t('Not started: its earlier tasks aren’t finished yet.'));
    return send({ headers: { 'X-Start-Check': 'confirmed' } });
  }
}

/** Send reminder (20 Dec 2026): what the dialog offers (GET /tasks/:id/remind). */
export interface RemindOptions {
  canSend: boolean;
  reason: string | null;
  channels: Record<'email' | 'sms', { available: boolean; reason: string | null }>;
  recipients: { id: string; name: string; avatarUrl: string | null; active: boolean; hasEmail: boolean; hasPhone: boolean; phoneAllowed: boolean }[];
  noteMax: number;
}
export type RemindEmailStatus = 'sent' | 'queued' | 'noEmail' | 'blocked' | 'failed' | 'inactive';
export type RemindSmsStatus = 'sent' | 'retrying' | 'noPhone' | 'country' | 'limit' | 'failed' | 'inactive';
/** What each person got (POST /tasks/:id/remind). */
export interface RemindResult {
  userId: string;
  name: string;
  email?: { status: RemindEmailStatus; text: string };
  sms?: { status: RemindSmsStatus; text: string };
}
export interface RemindInput {
  channels: ('email' | 'sms')[];
  userIds: string[];
  note?: string;
}

export function tasksApi(client: ApiClient) {
  return {
    /** Send reminder: who may be reminded, and how. */
    remindOptions: (id: string) => client.get<{ data: RemindOptions }>(`/tasks/${id}/remind`).then((r) => r.data),
    /** Send reminder: send it now; each person's result. 409 REMINDER_JUST_SENT for a double click. */
    remind: (id: string, input: RemindInput) => client.post<{ data: { results: RemindResult[] } }>(`/tasks/${id}/remind`, input).then((r) => r.data.results),
    /** The task as a document: an Excel workbook or a PDF. */
    exportFile: (id: string, format: 'xlsx' | 'pdf') => client.getBlob(`/tasks/${id}/export.${format}`),
    list: (projectId?: string, boardDate?: string) => {
      const qs = new URLSearchParams();
      if (projectId) qs.set('projectId', projectId);
      if (boardDate) qs.set('boardDate', boardDate);
      const suffix = qs.toString();
      return client.get<{ data: ApiTask[] }>(suffix ? `/tasks?${suffix}` : '/tasks').then((r) => r.data);
    },
    /**
     * The board's month view: the tasks that show in `month` (YYYY-MM) — one project's, or every one the
     * person can see — and those without dates (the "No date" chip; lib/board-month tells them apart).
     */
    listMonth: (projectId: string | undefined, month: string) => {
      const qs = new URLSearchParams({ month, undated: 'true' });
      if (projectId) qs.set('projectId', projectId);
      return client.get<{ data: ApiTask[] }>(`/tasks?${qs.toString()}`).then((r) => r.data);
    },
    /**
     * Speed (Dec 2026): a project's tasks with only what its Overview reads (status, dates, people, categories — no
     * description, counts or fields); `archived`: its archived ones, the same way (their Done ones count in the figures).
     */
    listSummary: (projectId: string, opts: { archived?: boolean } = {}) =>
      client
        .get<{ data: ApiTask[] }>(`/tasks?${new URLSearchParams({ projectId, ...(opts.archived ? { archived: 'only' } : {}), view: 'summary' }).toString()}`)
        .then((r) => r.data),
    /** Task archive: a project's archived tasks (its "Archived tasks" list), newest archived first. */
    listArchived: (projectId: string) => client.get<{ data: ApiTask[] }>(`/tasks?${new URLSearchParams({ projectId, archived: 'only' }).toString()}`).then((r) => r.data),
    /** Task archive: archive / unarchive one task (administrators and the people who run its project); answers the task. */
    archive: (id: string) => client.post<{ data: ApiTask }>(`/tasks/${id}/archive`, {}).then((r) => r.data),
    unarchive: (id: string) => client.post<{ data: ApiTask }>(`/tasks/${id}/unarchive`, {}).then((r) => r.data),
    mine: () => client.get<{ data: ApiTask[] }>('/tasks/mine').then((r) => r.data),
    /**
     * Speed (Dec 2026, audit fix 1): the Dashboard's "Due soon" — open tasks with a due date that have started (not
     * waiting for a later start day), soonest first, `limit` of them. Sorted and cut by the server, never every task.
     */
    dueSoon: (limit: number) =>
      client
        .get<{ data: ApiTask[] }>(`/tasks?${new URLSearchParams({ open: 'true', dated: 'true', started: 'true', sort: 'dueDate', order: 'asc', limit: String(limit) }).toString()}`)
        .then((r) => r.data),
    get: (id: string) => client.get<{ data: ApiTask }>(`/tasks/${id}`).then((r) => r.data),
    create: (input: NewTaskInput, opts?: CreateTaskOptions) =>
      client
        .post<{ data: ApiTask }>('/tasks', input, createHeaders(opts))
        .then((r) => r.data),
    update: (
      id: string,
      patch: Omit<Partial<NewTaskInput>, 'dueDate' | 'startDate' | 'externalContacts' | 'guests' | 'categoryIds'> & {
        progress?: number;
        columnId?: string;
        dueDate?: string | null;
        /** A not-started task whose start moves later waits on that day's board; earlier (or cleared), today's. */
        startDate?: string | null;
        recurrenceRule?: RecurrenceRule | null;
        /** 'series' applies the edit to every occurrence of a recurring task. */
        scope?: 'one' | 'series';
        /** Reject with 409 VERSION_CONFLICT if the task changed since this version was read. */
        expectedVersion?: number;
        /** Meant for its repeating series' newest copy (a schedule): 409 RECURRENCE_NOT_NEWEST otherwise. */
        requireNewest?: boolean;
      },
      opts?: StartOptions,
    ) => askingToStart((h) => client.put<WithNext>(`/tasks/${id}`, patch, h), opts).then(taskWithNotice),
    move: (id: string, columnId: string, position?: number, opts?: StartOptions) =>
      askingToStart((h) => client.patch<WithNext>(`/tasks/${id}/move`, { columnId, ...(position !== undefined ? { position } : {}) }, h), opts).then(taskWithNotice),
    /** Task dependencies: its unfinished earlier tasks (the ones the person can't open counted, never named). */
    earlier: (id: string) => client.get<{ data: { tasks: unknown[]; hidden: number } }>(`/tasks/${id}/earlier`).then((r) => r.data),
    remove: (id: string, scope?: 'series') =>
      client.del<void>(scope ? `/tasks/${id}?scope=${scope}` : `/tasks/${id}`),
    /** Duplicate Task: the review form's pre-fill (only what the person may see). */
    duplicatePrefill: (id: string) => client.get<{ data: DuplicatePrefill }>(`/tasks/${id}/duplicate`).then((r) => r.data),
    /** Duplicate Task: the copy, and how its files went. One Idempotency-Key per attempt: a double click makes one copy. */
    duplicate: (id: string, input: DuplicateInput, opts?: CreateTaskOptions) =>
      client
        .post<{ data: ApiTask; files: DuplicateFiles }>(`/tasks/${id}/duplicate`, input, opts?.idempotencyKey ? { headers: { 'Idempotency-Key': opts.idempotencyKey } } : undefined)
        .then((r) => ({ task: r.data, files: r.files })),
    /** Admin: run the per-date carry-forward sweep on demand. */
    runCarryForward: () => client.post<{ data: { carried: number } }>('/tasks/carry-forward', {}).then((r) => r.data),
    /** Where the signed-in person may move tasks to, and whose tasks they may move. */
    moveTargets: () => client.get<{ data: MoveTargets }>('/tasks/move-targets').then((r) => r.data),
    /** What moving these tasks to `projectId` would change (nothing is moved). */
    movePreview: (taskIds: string[], projectId: string) =>
      client.post<{ data: MovePreview }>('/tasks/move-preview', { taskIds, projectId }).then((r) => r.data),
    /** Move one task to another project. */
    // Task dependencies (review, 18 Dec): into a started column it starts the task — the same ask and warning.
    moveToProject: (id: string, input: MoveInput, opts?: StartOptions) =>
      askingToStart((h) => client.post<{ data: MoveResult }>(`/tasks/${id}/move-to-project`, input, h), opts).then((r) => r.data),
    /** Move several tasks to another project: a result for each. */
    moveManyToProject: (taskIds: string[], input: MoveInput) =>
      client.post<{ data: BulkMoveResult }>('/tasks/move-to-project', { taskIds, ...input }).then((r) => r.data),
    /** The tasks waiting for the signed-in person's approval, and whether they approve any project's tasks. */
    approvals: () => client.get<{ data: { canApprove: boolean; tasks: ApprovalTask[] } }>('/tasks/approvals').then((r) => r.data),
    /** Approve a waiting task: it is done now. */
    approve: (id: string, expectedVersion?: number) =>
      client.post<WithNext>(`/tasks/${id}/approve`, expectedVersion !== undefined ? { expectedVersion } : {}).then(taskWithNotice),
    /** Send a waiting task back with a reason: it is in progress again. */
    sendBack: (id: string, reason: string, expectedVersion?: number) =>
      client.post<{ data: ApiTask }>(`/tasks/${id}/send-back`, { reason, ...(expectedVersion !== undefined ? { expectedVersion } : {}) }).then((r) => r.data),
    /** Re-sequence a column's tasks (intra-column drag reordering). */
    reorder: (columnId: string, orderedIds: string[]) =>
      client.put<{ data: { ok: boolean } }>(`/columns/${columnId}/tasks/reorder`, { orderedIds }).then((r) => r.data),
  };
}

export type TasksApi = ReturnType<typeof tasksApi>;
