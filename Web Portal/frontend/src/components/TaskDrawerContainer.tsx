import { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../api/client';
import { checklistApi, type ChecklistPlace } from '../api/checklist';
import type { ChecklistAt } from '../lib/checklist-tree';
import { commentsApi, type ApiComment, type CommentReply } from '../api/comments';
import { useTaskCommentsRealtime } from '../lib/useTaskCommentsRealtime';
import { attachmentsApi, type ApiAttachment } from '../api/attachments';
import { dependenciesApi } from '../api/dependencies';
import { assigneesApi } from '../api/assignees';
import { membersApi } from '../api/members';
import { usersApi } from '../api/users';
import { columnsApi } from '../api/columns';
import { activityActorName, activityApi } from '../api/activity';
import { watchersApi } from '../api/watchers';
import { aiApi } from '../api/ai';
import { isStartCancelled, tasksApi, type Priority, type RecurrenceRule } from '../api/tasks';
import { downloadBlob, fileNameOf, fileSlug } from '../lib/download';
import { ApiError } from '../lib/api-client';
import { invalidateTaskQueries } from '../lib/task-cache';
import { useCompanyTimeZone } from '../lib/company-clock';
import { useDialog } from '../hooks/useDialog';
import { useAuthStore } from '../stores/auth-store';
import { TaskDrawer, UNSAVED_FIELD, type DrawerTaskRef, type TaskStepper } from './TaskDrawer';
import { ConfirmDialog } from './ui/ConfirmDialog';
import { TaskFormDialog, categoriesKey } from './task-form/TaskFormDialog';
import { MoveTaskDialog, useMoveTargets } from './MoveTaskDialog';
import { SaveTaskTemplateDialog } from './templates/SaveAsTemplate';
import { useProjectsWith } from '../lib/useProjectsWith';
import { clientSharesApi } from '../api/client-shares';
import { TaskInspections } from './inspections/TaskInspections';
import { moveAvailability, movedText } from '../lib/task-move';
import { TaskApproval } from './approvals/TaskApproval';
import { guestsApi } from '../api/guests';
import { categoriesApi } from '../api/categories';
import { approvalNotice } from '../lib/approvals';
import { DELETE_NOT_ALLOWED, DELETE_NOT_ALLOWED_CODE, DELETE_SERIES_NOT_ALLOWED, mayDeleteSeries, mayDeleteTask } from '../lib/task-delete-rule';
import { isProjectArchived, projectReadOnly } from '../lib/project-archive';
import { taskMergeApi, type MergeResult } from '../api/task-merge';
import { invalidateMergeQueries, mergeAvailability, mergeNoticeText } from '../lib/task-merge';
import { addedToMainText, onMergedWrite } from '../lib/merged-write';
import { todayKey } from '../lib/due-date';
import { MergeTasksDialog } from './MergeTasksDialog';
import { MergedFromPanel } from './task-merge/MergedFromPanel';
import { MergedToast } from './task-merge/MergedToast';
import { UndoMergeDialog } from './task-merge/UndoMergeDialog';
import { TaskScheduling } from './task-drawer/scheduling';
import { DeletedTaskPanel } from './recycle-bin/DeletedTaskPanel';
import { BIN_KEY } from '../api/recycle-bin';
import { binNoticeFor, showBinNotice } from '../lib/bin-notice';
import { archivedTasksKey, mayArchiveTasks, showArchiveNotice } from '../lib/task-archive';
import { moveTaskOnline } from '../lib/offline-replay';
import { useRealId } from '../lib/offline/created-ids';
import { SheetHandle } from './phone/SheetHandle';
import {
  assigneesAction,
  categoriesAction,
  fieldsAction,
  checklistAddAction,
  checklistRemoveAction,
  checklistUpdateAction,
  commentAddAction,
  commentEditAction,
  newClientId,
  runOrQueue,
  taskMoveAction,
  taskUpdateAction,
} from '../lib/offline/task-actions';
import { OfflineFileError, uploadOrQueue } from '../lib/offline/blobs';
import { NEEDS_INTERNET, useNeedsInternet } from '../lib/offline/online-only';
import { useTaskBookmarks } from './bookmarks/TaskBookmarks';
import { taskFieldsApi } from '../api/task-fields';
import { loadWithRecovery } from '../lib/update-recovery';
import { onTheTask, othersAssigned } from '../lib/task-remind';
import { useAiDailyStatus } from './ai-daily/useAiDailyStatus';
import { aiDailyApi } from '../api/ai-daily';
import { AskMicoAi } from './mico-ai/AskMicoAi';

// Dec 2026 Catch me up: its own chunk, loaded when the task opens with the switch on.
const CatchUpPanel = lazy(loadWithRecovery(() => import('./ai-daily/CatchUpPanel')));
// Send reminder (20 Dec 2026): its own chunk, loaded when the dialog opens.
const SendReminderDialog = lazy(loadWithRecovery(() => import('./task-remind/SendReminderDialog')));
import { useProjectTaskFields } from '../lib/useProjectTaskFields';
import { TaskFieldsBox } from './task-fields/TaskFieldsBox';
import { t as tx } from '../lib/i18n';
import { commentTaskDraft, type FromComment } from '../lib/comment-task';

export interface TaskDrawerContainerProps {
  taskId: string;
  onClose: () => void;
  /** 1.23.3: opened at a checklist item (…&item=<id>). */
  focusItemId?: string | null;
  /** 1.25.0: opened at a comment (…&comment=<id>, from a bookmark). */
  focusCommentId?: string | null;
  /** Previous / Next through the list the task was opened from (the app shell's panel; 1.22). */
  stepper?: TaskStepper;
}

/** A readable message for a failed drawer action (the server's own message when it sent one). */
function failureText(e: unknown, fallback: string): string {
  // Offline app: a file this device couldn't keep (too large, no space) — its own words.
  if (e instanceof OfflineFileError) return e.message;
  if (e instanceof ApiError) {
    if (e.status === 413) return tx('That file is too large to upload.');
    // A refusal under the delete rule says why (who may delete it); any other 403, the plain words.
    if (e.status === 403 && e.code !== DELETE_NOT_ALLOWED_CODE) return tx('You don’t have permission to do that.');
    if (e.code === 'VERSION_CONFLICT') return tx('Someone else changed this task. Reload it and try again.');
    if (e.message) return e.message;
  }
  if (e instanceof Error && !(e instanceof ApiError)) return tx('{reason} Check your connection and try again.', { reason: fallback });
  return fallback;
}

/** Run an action for the drawer, turning a failure into an Error carrying the message to show. */
async function attempt<T>(action: () => Promise<T>, fallback: string): Promise<T> {
  try {
    return await action();
  } catch (e) {
    throw new Error(failureText(e, fallback));
  }
}

/** "First Last", or the username when someone has no name set. */
const fullName = (u: { firstName: string | null; lastName: string | null; username: string }) =>
  [u.firstName, u.lastName].filter(Boolean).join(' ') || u.username;

/**
 * The task panel for one task. 1.23.1: a merged task's id (an old link, a notice) opens its main task —
 * the server answers with the main task, and the panel shows that one (every read and change by its own
 * id), with a line saying which task was asked for.
 */
export function TaskDrawerContainer(given: TaskDrawerContainerProps) {
  const queryClient = useQueryClient();
  // Offline app: a task made offline, opened under its client id, follows its real id once it is sent.
  const realTaskId = useRealId(given.taskId);
  const props = { ...given, taskId: realTaskId };
  const asked = useQuery({ queryKey: ['task', props.taskId], queryFn: () => tasksApi(apiClient).get(props.taskId) });
  const mainId = asked.data && asked.data.id && asked.data.id !== props.taskId ? asked.data.id : null;
  const timeZone = useCompanyTimeZone();
  const notice = mainId && asked.data?.mergeNotice ? mergeNoticeText(asked.data.mergeNotice, timeZone, todayKey(timeZone)) : null;
  // Something added on a panel opened before its task was merged went to the main task: say where, and
  // show the main task (reading the task again finds it).
  const [added, setAdded] = useState<string | null>(null);
  useEffect(
    () =>
      onMergedWrite((m) => {
        setAdded(addedToMainText(m));
        void invalidateMergeQueries(queryClient);
      }),
    [queryClient],
  );
  useEffect(() => {
    if (!added) return;
    const t = setTimeout(() => setAdded(null), 8000);
    return () => clearTimeout(t);
  }, [added]);
  return (
    <>
      <TaskDrawerPanel key={mainId ?? props.taskId} {...props} taskId={mainId ?? props.taskId} mergeNotice={notice} />
      {added
        ? createPortal(
            <div className="pointer-events-none fixed inset-x-0 bottom-20 z-[70] flex justify-center px-4 sm:bottom-6">
              <p role="status" className="pointer-events-auto flex items-center gap-3 rounded-full border border-line bg-surface px-4 py-2 text-sm font-medium text-ink shadow-lift">
                <span>{added}</span>
                <button type="button" onClick={() => setAdded(null)} aria-label={tx('Dismiss')} className="text-ink-2 hover:text-ink touch-wide:!min-h-11">
                  ✕
                </button>
              </p>
            </div>,
            document.body,
          )
        : null}
    </>
  );
}

/** A place in the checklists as the server takes it (the implicit first "Checklist" has no id yet). */
const placeOf = (at: ChecklistAt): ChecklistPlace => ({ listId: at.listId || undefined, parentId: at.parentId, afterId: at.afterId });

function TaskDrawerPanel({ taskId, onClose, stepper, mergeNotice, focusItemId, focusCommentId }: TaskDrawerContainerProps & { mergeNotice: string | null }) {
  const queryClient = useQueryClient();
  // Offline app (Task 15): the installed app offline — the actions that need the server say so.
  const needsInternet = useNeedsInternet();
  // 1.25.0: the person's bookmarks on this task and its comments (one request).
  const bookmarks = useTaskBookmarks(taskId);
  const timeZone = useCompanyTimeZone();
  const isAdmin = useAuthStore((s) => s.isAdmin());
  const isClient = useAuthStore((s) => s.isClient());
  const myId = useAuthStore((s) => s.user?.id);
  // 1.34.1 (review 7 Dec 2026, row 7): one way to close for Escape, the dim area and the Close / X buttons.
  // Something typed and not saved (each box marks itself, as for Previous / Next) or a comment still sending or
  // marked "Not sent" asks "Discard your changes?" first, instead of being thrown away with the panel.
  const [askClose, setAskClose] = useState(false);
  const requestClose = () => {
    if (dialogRef.current?.querySelector(UNSAVED_FIELD)) setAskClose(true);
    else onClose();
  };
  // Escape closes, focus moves into the panel and stays there, and returns to the trigger on close —
  // in every state (loading, not found, loaded), so the drawer can always be dismissed.
  const dialogRef = useDialog(requestClose, { initialFocus: 'container' });
  // 1.34.1 (row 7): the dim area closes only a press that started on it (not a text selection let go over it).
  const pressOnDim = useRef(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [moving, setMoving] = useState(false);
  // Duplicate Task: the New task form, filled in from this task.
  const [duplicating, setDuplicating] = useState(false);
  // Comment to task (25 Dec 2026): the New task form, filled in from this comment.
  const [fromComment, setFromComment] = useState<FromComment | null>(null);
  // Send reminder (20 Dec 2026): the dialog.
  const [reminding, setReminding] = useState(false);
  const [savingTemplate, setSavingTemplate] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  // 1.23.1: the merge dialog, the notice after a merge (with Undo), and the Undo question.
  const [merging, setMerging] = useState(false);
  const [merged, setMerged] = useState<MergeResult | null>(null);
  const [undoing, setUndoing] = useState<string | null>(null);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 6000);
    return () => clearTimeout(t);
  }, [toast]);
  const failed = (fallback: string) => (e: unknown) => setActionError(failureText(e, fallback));
  // Stepped to another task (Previous / Next): nothing of the last one's stays open over it.
  const [shownTaskId, setShownTaskId] = useState(taskId);
  if (shownTaskId !== taskId) {
    setShownTaskId(taskId);
    setActionError(null);
    setEditing(false);
    setMoving(false);
    setDuplicating(false);
    setFromComment(null);
    setReminding(false);
    setSavingTemplate(false);
    setToast(null);
    setMerging(false);
    setUndoing(null);
  }

  const taskQ = useQuery({ queryKey: ['task', taskId], queryFn: () => tasksApi(apiClient).get(taskId) });
  // Dec 2026 AI helpers on a task (each with its switch in AI Management).
  const aiDaily = useAiDailyStatus();
  const checklistQ = useQuery({ queryKey: ['checklist', taskId], queryFn: () => checklistApi(apiClient).list(taskId) });
  // 1.23.3: deleted items and checklists that can still be restored (Restore in the history). An older
  // server has no such list: nothing to restore, asked once.
  const deletedQ = useQuery({ queryKey: ['checklist-deleted', taskId], queryFn: () => checklistApi(apiClient).deleted(taskId), retry: false });
  const restorable = useMemo(() => new Set((Array.isArray(deletedQ.data) ? deletedQ.data : []).map((b) => b.batchId)), [deletedQ.data]);
  const commentsQ = useQuery({ queryKey: ['comments', taskId], queryFn: () => commentsApi(apiClient).list(taskId) });
  // Comments, newest first (owner, 10 Nov): comments added, changed or deleted by anyone show without reopening —
  // read again through the comments' own checks.
  useTaskCommentsRealtime(
    taskQ.data?.projectId,
    taskId,
    () => void queryClient.invalidateQueries({ queryKey: ['comments', taskId] }),
    // A bulk change took this task along (its status, people, dates…): the panel reads it again.
    () => {
      for (const key of ['task', 'assignees', 'task-activity']) void queryClient.invalidateQueries({ queryKey: [key, taskId] });
    },
  );
  const mentionableQ = useQuery({ queryKey: ['mentionable', taskId], queryFn: () => commentsApi(apiClient).mentionable(taskId), staleTime: 60_000 });
  const mentionable = useMemo(
    () => (Array.isArray(mentionableQ.data) ? mentionableQ.data : []).map((p) => ({ id: p.id, username: p.username, name: fullName(p), avatarUrl: p.avatarUrl })),
    [mentionableQ.data],
  );
  const attachmentsQ = useQuery({ queryKey: ['attachments', taskId], queryFn: () => attachmentsApi(apiClient).list(taskId) });
  const dependenciesQ = useQuery({ queryKey: ['dependencies', taskId], queryFn: () => dependenciesApi(apiClient).list(taskId) });
  const projectId = taskQ.data?.projectId;
  // Speed (Dec 2026, audit fix 2): the project's tasks are read only when the blocker picker is used (and slim) —
  // opening a task no longer downloads the whole project (2.9 MB on a big one). Linked tasks come named with
  // their dependency answer.
  const [blockerSearch, setBlockerSearch] = useState(false);
  const projectTasksQ = useQuery({
    queryKey: ['project-tasks', projectId, 'summary'],
    queryFn: () => tasksApi(apiClient).listSummary(projectId as string),
    enabled: !!projectId && blockerSearch,
    staleTime: 30_000,
  });
  const columnsQ = useQuery({
    queryKey: ['columns', projectId], // same key as the board/composer so one invalidation refreshes every view
    queryFn: () => columnsApi(apiClient).list(projectId as string),
    enabled: !!projectId,
  });
  const columns = Array.isArray(columnsQ.data) ? columnsQ.data : [];
  // The task's project team: who can be assigned (any member may assign — not only admins) and
  // whether I manage the project (managers and admins may delete tasks).
  const membersQ = useQuery({
    queryKey: ['members', projectId],
    queryFn: () => membersApi(apiClient).list(projectId as string),
    enabled: !!projectId,
  });
  const members = Array.isArray(membersQ.data) ? membersQ.data : [];
  // Its project, for the header (the list is cached for every page), and who may move it elsewhere.
  // (1.22: also a project off an administrator's "Show my projects only" list, opened by its link.)
  const project = useProjectsWith(projectId).projects.find((p) => p.id === projectId);
  // Whoever runs the project (its owner, named manager or a manager on its team — the server says)
  // and admins may delete its tasks; an older server that doesn't say: MANAGER members.
  const runsProject = isAdmin || (project?.canManage ?? members.some((m) => m.id === myId && m.role === 'MANAGER'));
  const moveTargets = useMoveTargets(Boolean(projectId));
  const canMove = projectId ? moveAvailability(projectId, moveTargets, project?.name) : null;
  // 1.23.1 Merge tasks: administrators and whoever manages the task's project (the server checks every project).
  const readOnly = project ? projectReadOnly(project) : null;
  // Task archive: an archived task is read-only (no editing actions are passed to the panel); administrators
  // and the people who run its project archive and unarchive it — never in an archived project.
  const archived = Boolean(taskQ.data?.archivedAt);
  // As Delete in this panel: archiving is work, so an administrator in Manager View may still archive (the server agrees).
  const mayArchive = mayArchiveTasks({ isAdmin, project: project ?? null });
  const canMerge = projectId ? mergeAvailability(projectId, moveTargets, { readOnly: readOnly ? (readOnly === 'archived' ? tx('{name} is archived — reopen it first.', { name: project!.name }) : tx('{name} is completed — reopen it first.', { name: project!.name })) : null }) : null;
  // 1.41.0: the panel is the MAIN task's — a merged task's old link (taskId = the merged task) answers with the main
  // task, so ask for its merges, not the old id's (which has none: the panel and the "from" labels went missing).
  const mergesOf = taskQ.data?.id ?? taskId;
  const mergesQ = useQuery({
    queryKey: ['task-merges', mergesOf],
    queryFn: () => taskMergeApi(apiClient).mergedFrom(mergesOf),
    enabled: Boolean(taskQ.data?.mergedFrom?.length),
  });
  const labels = taskQ.data?.mergedFrom?.length ? mergesQ.data?.labels : undefined;
  const afterMerge = () => {
    setActionError(null);
    void invalidateMergeQueries(queryClient);
  };

  // 1.24: the project's categories (the Categories box picks from them; the task form shares the cache).
  const categoriesQ = useQuery({
    queryKey: categoriesKey(projectId ?? ''),
    queryFn: () => categoriesApi(apiClient).forProject(projectId as string),
    enabled: !!projectId,
    staleTime: 30_000,
  });
  const projectCategories = categoriesQ.data && Array.isArray(categoriesQ.data.categories) ? categoriesQ.data : null;
  // Custom task fields (15 Dec 2026): the project's extra fields, shown and edited in the panel.
  const projectTaskFields = useProjectTaskFields(taskQ.data?.projectId);

  const activityQ = useQuery({ queryKey: ['task-activity', taskId], queryFn: () => activityApi(apiClient).forTask(taskId) });
  const watchStatusQ = useQuery({ queryKey: ['task-watch', taskId], queryFn: () => watchersApi(apiClient).status(taskId) });
  const watchersQ = useQuery({ queryKey: ['task-watchers', taskId], queryFn: () => watchersApi(apiClient).list(taskId) });

  /** After any change to this task, refresh every view that shows tasks (board, lists, calendar, dashboard…) and its timeline. */
  const refreshTaskViews = () => {
    setActionError(null);
    void queryClient.invalidateQueries({ queryKey: ['task-activity', taskId] });
    void invalidateTaskQueries(queryClient);
  };

  const toggleWatchM = useMutation({
    mutationFn: async () => {
      if (watchStatusQ.data) await watchersApi(apiClient).unwatch(taskId);
      else await watchersApi(apiClient).watch(taskId);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['task-watch', taskId] });
      queryClient.invalidateQueries({ queryKey: ['task-watchers', taskId] });
    },
    onError: failed(tx('Couldn’t change watching.')),
  });

  // Offline app: a status change waits to be sent when there is no connection — not one the approvals rule judges
  // (a task that needs approval: the server decides whether it finishes or waits), which needs the connection.
  const moveM = useMutation({
    mutationFn: (columnId: string) => {
      const online = () => moveTaskOnline(tasksApi(apiClient), taskId, columnId);
      return taskQ.data?.needsApproval ? online() : runOrQueue(taskMoveAction(taskId, columnId, online));
    },
    onSuccess: (t) => (t === 'queued' ? setActionError(null) : refreshTaskViews()),
  });

  // Task approvals: the tick, Approve and Send back — each from the version on screen.
  const afterApproval = (t: { id: string }) => {
    queryClient.setQueryData(['task', taskId], (old: unknown) => (old && typeof old === 'object' ? { ...old, ...t } : t));
    void queryClient.invalidateQueries({ queryKey: ['comments', taskId] }); // a send-back's reason is a comment
    refreshTaskViews();
  };
  // A refusal (changed meanwhile, approved by someone else) reloads the task, so a retry is from what is there now.
  const reloadTask = () => void queryClient.invalidateQueries({ queryKey: ['task', taskId] });
  const tickM = useMutation({
    mutationFn: (on: boolean) => tasksApi(apiClient).update(taskId, { needsApproval: on, expectedVersion: taskQ.data?.version }),
    onSuccess: afterApproval,
    onError: reloadTask,
  });
  const approveM = useMutation({ mutationFn: () => tasksApi(apiClient).approve(taskId, taskQ.data?.version), onSuccess: afterApproval, onError: reloadTask });
  const sendBackM = useMutation({ mutationFn: (reason: string) => tasksApi(apiClient).sendBack(taskId, reason, taskQ.data?.version), onSuccess: afterApproval, onError: reloadTask });

  const invalidateAttachments = () => {
    queryClient.invalidateQueries({ queryKey: ['attachments', taskId] });
    refreshTaskViews(); // card attachment counts
  };
  // Offline app: in the installed app without a connection, the file is kept on this device and waits to upload
  // (listed at once, "Waiting to upload"); a tab uploads exactly as before.
  const uploadM = useMutation({
    mutationFn: ({ file, onProgress }: { file: File; onProgress?: (fraction: number) => void }) =>
      uploadOrQueue(taskId, file, (ids) => attachmentsApi(apiClient).upload(taskId, file, onProgress, ids)),
    // Kept or uploaded: the file list and the task views (card counts) are read again (a waiting file stays listed).
    onSuccess: invalidateAttachments,
  });
  const deleteM = useMutation({
    mutationFn: (id: string) => attachmentsApi(apiClient).remove(id),
    onSuccess: invalidateAttachments,
  });

  /**
   * 1.24 Guests and categories: saved one change at a time, then the task (its Assigned list, its
   * chips), its history and every view showing its card line or chips are read again. A guest someone
   * else took off meanwhile (404) refreshes the task too, so it goes.
   */
  const refreshTask = () => {
    void queryClient.invalidateQueries({ queryKey: ['task', taskId] });
    refreshTaskViews();
  };
  const saveTaskPart = (write: () => Promise<unknown>, fallback: string) =>
    attempt(async () => {
      try {
        await write();
      } catch (e) {
        if (e instanceof ApiError && e.status === 404) refreshTask();
        throw e;
      }
      refreshTask();
    }, fallback);

  const invalidateDeps = () => {
    void queryClient.invalidateQueries({ queryKey: ['dependencies', taskId] });
    void queryClient.invalidateQueries({ queryKey: ['task-activity', taskId] }); // the timeline names the blocker
  };
  const addDepM = useMutation({
    mutationFn: (dependsOnTaskId: string) => dependenciesApi(apiClient).add(taskId, dependsOnTaskId),
    onSuccess: invalidateDeps,
  });
  const removeDepM = useMutation({
    mutationFn: (dependsOnTaskId: string) => dependenciesApi(apiClient).remove(taskId, dependsOnTaskId),
    onSuccess: invalidateDeps,
  });

  const recurrenceM = useMutation({
    mutationFn: (rule: RecurrenceRule | null) => tasksApi(apiClient).update(taskId, { recurrenceRule: rule }),
    onSuccess: refreshTaskViews,
  });

  // Inline edits are awaited by the drawer, which shows "Saving… / Saved" or the server's reason.
  const editM = useMutation({
    mutationFn: (input: {
      patch: { title?: string; description?: string; priority?: Priority; dueDate?: string | null; weight?: number | null };
      scope?: 'series';
    }) => {
      const online = () => tasksApi(apiClient).update(taskId, { ...input.patch, ...(input.scope ? { scope: input.scope } : {}) });
      // A change for the whole repeating series needs the connection (the server changes every copy).
      return input.scope ? online() : runOrQueue(taskUpdateAction(taskId, input.patch, online));
    },
    onSuccess: (t) => (t === 'queued' ? setActionError(null) : refreshTaskViews()),
  });

  const deleteTaskM = useMutation({
    mutationFn: (scope?: 'series') => tasksApi(apiClient).remove(taskId, scope),
    onSuccess: (_done, scope) => {
      // Recycle Bin: "RIG-12 moved to the Recycle Bin · Undo" for a few seconds (the app shell shows it).
      const t = taskQ.data;
      if (t) showBinNotice(binNoticeFor({ id: taskId, key: t.key }, scope === 'series' ? (t.seriesSize ?? 0) : null));
      queryClient.removeQueries({ queryKey: ['task', taskId] });
      void queryClient.invalidateQueries({ queryKey: BIN_KEY });
      refreshTaskViews();
      onClose();
    },
    onError: failed(tx('Couldn’t delete the task.')),
  });

  // Task archive: archived, it leaves every board and list — the panel closes and "MICO-1 archived · Undo"
  // shows at the foot of the window (the app shell: ArchiveUndoToast), as a delete does.
  const archiveM = useMutation({
    mutationFn: () => tasksApi(apiClient).archive(taskId),
    onSuccess: (t) => {
      const shown = taskQ.data;
      showArchiveNotice({ id: taskId, key: t?.key ?? shown?.key ?? '', recurrenceRule: t ? t.recurrenceRule : shown?.recurrenceRule });
      queryClient.setQueryData(['task', taskId], (old: unknown) => (old && typeof old === 'object' ? { ...old, ...t } : t));
      if (projectId) void queryClient.invalidateQueries({ queryKey: archivedTasksKey(projectId) });
      refreshTaskViews();
      onClose();
    },
    onError: failed(tx('Couldn’t archive the task.')),
  });
  /** Unarchive from the banner: the task is back on its board, editable again. */
  const unarchive = () =>
    attempt(async () => {
      const t = await tasksApi(apiClient).unarchive(taskId);
      queryClient.setQueryData(['task', taskId], (old: unknown) => (old && typeof old === 'object' ? { ...old, ...t, archivedAt: null, archivedById: null } : t));
      if (projectId) void queryClient.invalidateQueries({ queryKey: archivedTasksKey(projectId) });
      refreshTaskViews();
    }, tx('Couldn’t unarchive the task.'));

  /** Every view of the checklist refreshed; done once the checklist itself has been read again. */
  const invalidateChecklist = () => {
    void queryClient.invalidateQueries({ queryKey: ['checklist-deleted', taskId] });
    refreshTaskViews(); // progress + checklist counts on cards, My Tasks' items for me, the calendar, the history
    return queryClient.invalidateQueries({ queryKey: ['checklist', taskId] });
  };
  /**
   * A checklist change saved, then every view of it refreshed; a refusal carries the server's words.
   * It answers once the checklist has been read again (1.23.3 review), so what comes next — typing on
   * after a new item, its sub-item box — has its place on screen.
   */
  const saveChecklist = <T,>(action: () => Promise<T>, fallback: string) =>
    attempt(async () => {
      const result = await action();
      // Offline app: kept to send later and already on screen — nothing to read again (no connection to read it).
      if (result !== 'queued') await invalidateChecklist();
      return result;
    }, fallback);
  const cl = checklistApi(apiClient);
  const editCommentM = useMutation({
    mutationFn: ({ id, body }: { id: string; body: string }) => runOrQueue(commentEditAction(taskId, id, body, () => commentsApi(apiClient).update(id, body))),
    onSuccess: (saved) => (saved === 'queued' ? undefined : queryClient.invalidateQueries({ queryKey: ['comments', taskId] })),
  });
  const deleteCommentM = useMutation({
    mutationFn: (id: string) => commentsApi(apiClient).remove(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['comments', taskId] });
      refreshTaskViews(); // comment counts
    },
    onError: failed(tx('Couldn’t delete the comment.')),
  });
  const addCommentM = useMutation({
    // A reply carries the comment it answers (and, in a client's thread, "Visible to client" when ticked).
    mutationFn: async ({ body, reply }: { body: string; reply?: CommentReply }): Promise<ApiComment & { queued?: true }> => {
      const clientId = newClientId();
      const saved = await runOrQueue(commentAddAction(taskId, body, reply, clientId, () => commentsApi(apiClient).add(taskId, body, reply, clientId)));
      if (saved !== 'queued') return saved;
      // Offline app: kept to send later; it shows in the list ("Waiting to send") under its own id until then.
      const shown = queryClient.getQueryData<ApiComment[]>(['comments', taskId])?.find((c) => c.id === clientId);
      return { ...(shown ?? { id: clientId, taskId, userId: myId ?? '', body, createdAt: new Date().toISOString() }), queued: true };
    },
    onSuccess: (saved) => {
      if (saved?.queued) return;
      // The saved comment shows at once (a comment on its way meets it here), then the list is read again.
      if (saved && typeof saved === 'object' && saved.id && saved.taskId === taskId) {
        queryClient.setQueryData<ApiComment[]>(['comments', taskId], (old) => (Array.isArray(old) && !old.some((c) => c.id === saved.id) ? [...old, saved] : old));
      }
      void queryClient.invalidateQueries({ queryKey: ['comments', taskId] });
      refreshTaskViews(); // comment counts
    },
  });

  // AI: break the task into steps — returned for the user to review; nothing is added here.
  const suggestChecklist = async () => {
    const t = taskQ.data;
    if (!t) return [];
    return attempt(() => aiApi(apiClient).breakdown(t.title, t.description ?? undefined), tx('The AI suggestion failed.'));
  };
  // AI: recommend a priority for the task (the drawer shows it for the user to apply).
  const suggestPriority = async () => {
    const t = taskQ.data!;
    return attempt(() => aiApi(apiClient).suggestPriority(t.title, t.description ?? undefined, t.dueDate ?? null), tx('The AI suggestion failed.'));
  };

  const assigneesQ = useQuery({ queryKey: ['assignees', taskId], queryFn: () => assigneesApi(apiClient).list(taskId) });
  // Which of them may delete this task: its creator, or the one person it's assigned to (and its
  // entire series, its creator). The server says; one that doesn't: the same rule, worked out here.
  const facts = { viewerId: myId ?? '', mayManage: runsProject, createdById: taskQ.data?.createdById ?? '' };
  const canDeleteTask = taskQ.data?.canDelete ?? mayDeleteTask({ ...facts, assigneeIds: (assigneesQ.data ?? []).map((a) => a.id) });
  const canDeleteSeries = taskQ.data?.canDeleteSeries ?? mayDeleteSeries({ ...facts, seriesCreatorId: facts.createdById });
  // Send reminder (20 Dec 2026): someone on the task, someone else assigned, the task not archived.
  const assigneeIds = (assigneesQ.data ?? []).map((a) => a.id);
  const mayRemind =
    !archived &&
    !isClient &&
    othersAssigned(assigneeIds, myId) &&
    onTheTask({ myId, isClient, isAdmin, runsProject, createdById: taskQ.data?.createdById, assigneeIds, watcherIds: Array.isArray(watchersQ.data) ? watchersQ.data.map((w) => w.id) : [] });
  // Directory (non-admin accessible, with names + avatars) to attribute comment authors.
  const directoryQ = useQuery({ queryKey: ['directory'], queryFn: () => usersApi(apiClient).directory() });
  const directory = Array.isArray(directoryQ.data) ? directoryQ.data : [];
  const authorName = (userId: string) => {
    const u = directory.find((d) => d.id === userId);
    return u ? `${u.firstName} ${u.lastName}`.trim() || u.username : tx('Unknown');
  };
  // Comment to task: anyone who can open the project may add tasks to it (the server checks) — not a closed project,
  // an archived task, a client, or offline.
  const mayMakeTask = !!project && !readOnly && !archived && !isClient && !needsInternet;
  const makeTaskFrom = (commentId: string) => {
    const comment = (Array.isArray(commentsQ.data) ? commentsQ.data : []).find((c) => c.id === commentId);
    if (!comment || !taskQ.data) return;
    // Names of anyone mentioned: those who can be now, then the rest of the staff (someone who has left the project).
    const known = new Set(mentionable.map((p) => p.id));
    const everyone = [...mentionable, ...directory.filter((d) => !known.has(d.id)).map((d) => ({ id: d.id, username: d.username, name: fullName(d) }))];
    const { mentionedIds, ...words } = commentTaskDraft(comment.body, everyone);
    setFromComment({ commentId, taskKey: taskQ.data.key, projectId: taskQ.data.projectId, ...words, assigneeIds: mentionedIds.filter((id) => members.some((m) => m.id === id)) });
  };
  const avatarOf = (userId: string) => directory.find((d) => d.id === userId)?.avatarUrl ?? null;
  const invalidateAssignees = () => {
    queryClient.invalidateQueries({ queryKey: ['assignees', taskId] });
    refreshTaskViews(); // card avatars, My Tasks, calendar filters
  };
  const assignM = useMutation({
    mutationFn: (userId: string) => runOrQueue(assigneesAction(taskId, { add: [userId], remove: [] }, () => assigneesApi(apiClient).assign(taskId, userId))),
    onSuccess: (r) => (r === 'queued' ? undefined : invalidateAssignees()),
  });
  const unassignM = useMutation({
    mutationFn: (userId: string) => runOrQueue(assigneesAction(taskId, { add: [], remove: [userId] }, () => assigneesApi(apiClient).unassign(taskId, userId))),
    onSuccess: (r) => (r === 'queued' ? undefined : invalidateAssignees()),
  });

  // The blocker picker's choices: the project's tasks with their current status (read when the picker is used).
  const columnById = new Map(columns.map((c) => [c.id, c]));
  const candidates: DrawerTaskRef[] = (Array.isArray(projectTasksQ.data) ? projectTasksQ.data : []).map((t) => {
    const col = columnById.get(t.columnId);
    return { id: t.id, key: t.key, title: t.title, statusName: col?.name, statusCategory: col?.category, done: col ? col.category === 'DONE' : Boolean(t.completedAt) };
  });
  // Linked tasks with their current status, as the dependency answer names them (any project — a blocker stays
  // linked when either task moves; an archived one is marked).
  const linkedRefs = dependenciesQ.data?.refs;
  const taskRefs = new Map<string, DrawerTaskRef>(
    (linkedRefs ?? []).map((r) => [
      r.id,
      { id: r.id, key: r.key, title: r.title, statusName: r.statusName ?? undefined, statusCategory: r.statusCategory ?? undefined, done: r.done, ...(r.archived ? { archived: true } : {}) },
    ]),
  );
  // An answer without names (an older server): each linked task is read on its own, as before.
  const elsewhere = dependenciesQ.data && !linkedRefs ? [...dependenciesQ.data.blockedBy, ...dependenciesQ.data.blocks] : [];
  const elsewhereQs = useQueries({
    queries: [...new Set(elsewhere)].map((id) => ({ queryKey: ['task', id], queryFn: () => tasksApi(apiClient).get(id), staleTime: 30_000 })),
  });
  for (const q of elsewhereQs) {
    const t = q.data;
    if (t && !taskRefs.has(t.id)) {
      // Task archive: an archived blocker (read on its own: it is on no list) no longer blocks — marked so.
      taskRefs.set(t.id, { id: t.id, key: t.key, title: t.title, statusCategory: t.columnCategory ?? undefined, done: t.columnCategory === 'DONE' || Boolean(t.completedAt), ...(t.archivedAt ? { archived: true } : {}) });
    }
  }
  const toRef = (id: string): DrawerTaskRef => taskRefs.get(id) ?? { id, key: id, title: id };
  const dependencies = dependenciesQ.data
    ? { blockedBy: dependenciesQ.data.blockedBy.map(toRef), blocks: dependenciesQ.data.blocks.map(toRef), hidden: dependenciesQ.data.hidden }
    : undefined;

  const closeButton = (
    <button onClick={requestClose} className="self-start rounded-lg border border-line px-3 py-1.5 text-sm font-medium text-ink transition-colors hover:bg-ground">
      {tx('Close')}</button>
  );

  // Portalled to <body> so the overlay's `position: fixed` is viewport-relative — never confined to
  // a transformed ancestor (the page-transition wrapper), which would offset/clip the drawer.
  return createPortal(
    <div
      className="above-keyboard fixed inset-0 z-40 flex justify-end bg-scrim animate-fade-in max-sm:items-end"
      onMouseDown={(e) => {
        pressOnDim.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        const started = pressOnDim.current;
        pressOnDim.current = false;
        if (started && e.target === e.currentTarget) requestClose();
      }}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        data-sheet
        // Phone app (15 Dec 2026): on a phone the panel is a sheet rising from the foot of the screen, with a grip to
        // drag it down (the panel's Close and Escape still close it); from 640px it slides in from the side as before.
        className="flex h-full w-full flex-col outline-none animate-slide-in-right max-sm:h-[calc(100%-0.75rem)] max-sm:overflow-hidden max-sm:rounded-t-2xl max-sm:bg-surface max-sm:animate-sheet-in sm:max-w-xl md:max-w-2xl lg:max-w-4xl xl:max-w-5xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sm:hidden">
          <SheetHandle onClose={requestClose} />
        </div>
        <div className="min-h-0 flex-1">
        {taskQ.data ? (
          <TaskDrawer
            // A task of its own each step: the last one's drafts and questions don't carry over.
            key={taskQ.data.id}
            task={taskQ.data}
            stepper={stepper}
            timeZone={timeZone}
            actionError={actionError}
            onDismissError={() => setActionError(null)}
            checklist={checklistQ.data?.items ?? []}
            checklistLists={checklistQ.data?.lists ?? []}
            onToggleChecklistItem={archived ? undefined : (id, done) => saveChecklist(() => runOrQueue(checklistUpdateAction(taskId, id, { done }, () => cl.toggle(id, done))), tx('Couldn’t update the checklist.')).then(() => undefined)}
            onAddChecklistItem={
              archived
                ? undefined
                : (text, at) => {
                    const clientId = newClientId();
                    return saveChecklist(() => runOrQueue(checklistAddAction(taskId, text, placeOf(at), clientId, () => cl.add(taskId, text, placeOf(at), clientId))), tx('Couldn’t add the checklist item.')).then((item) =>
                      item === 'queued' ? clientId : item.id,
                    );
                  }
            }
            onRenameChecklistItem={archived ? undefined : (id, text) => saveChecklist(() => runOrQueue(checklistUpdateAction(taskId, id, { text }, () => cl.rename(id, text))), tx('Couldn’t rename the checklist item.')).then(() => undefined)}
            onRemoveChecklistItem={archived ? undefined : (id) => saveChecklist(() => runOrQueue(checklistRemoveAction(taskId, id, () => cl.remove(id))), tx('Couldn’t delete the checklist item.')).then((r) => (r === 'queued' ? undefined : r))}
            checklistActions={archived ? undefined : {
              addItems: (at, texts) => saveChecklist(() => cl.addMany(taskId, texts, placeOf(at)), tx('Couldn’t add the items.')).then((r) => (Array.isArray(r?.items) ? r.items.map((i) => i.id) : undefined)),
              duplicate: (id) => saveChecklist(() => cl.duplicate(id), tx('Couldn’t duplicate the item.')).then(() => undefined),
              move: (id, how) => saveChecklist(() => cl.move(id, how), tx('Couldn’t move the item.')).then(() => undefined),
              assign: (id, userId) => saveChecklist(() => cl.assign(id, userId), tx('Couldn’t change who it’s for.')).then(() => undefined),
              setDue: (id, day) => saveChecklist(() => cl.setDue(id, day), tx('Couldn’t save the due date.')).then(() => undefined),
              addList: (title, afterId) => saveChecklist(() => cl.addList(taskId, title, afterId), tx('Couldn’t add the checklist.')).then((list) => list.id),
              renameList: (id, title) => saveChecklist(() => cl.renameList(id, title), tx('Couldn’t rename the checklist.')).then(() => undefined),
              duplicateList: (id) => saveChecklist(() => cl.duplicateList(id), tx('Couldn’t duplicate the checklist.')).then(() => undefined),
              removeList: (id) => saveChecklist(() => cl.removeList(id), tx('Couldn’t delete the checklist.')),
              restore: (batchId) => saveChecklist(() => cl.restore(taskId, batchId), tx('Couldn’t restore it.')).then(() => undefined),
            }}
            checklistFocusItemId={focusItemId}
            bookmarks={bookmarks}
            onMakeTask={mayMakeTask ? makeTaskFrom : undefined}
            focusCommentId={focusCommentId}
            onSuggestReply={aiDaily?.smartReply ? (commentId) => aiDailyApi(apiClient).reply(taskId, commentId) : undefined}
            catchUp={
              <div className="mt-2 flex flex-wrap items-start gap-x-1 gap-y-1 empty:hidden">
                {aiDaily?.catchUp ? <Suspense fallback={null}><CatchUpPanel key={taskId} taskId={taskId} /></Suspense> : null}
                <AskMicoAi about={{ type: 'task', id: taskQ.data.id, label: `${taskQ.data.key} ${taskQ.data.title}` }} className="tap inline-flex min-h-9 items-center gap-1.5 rounded-lg px-2 text-sm font-semibold text-brand hover:bg-ground touch-wide:!min-h-11" />
              </div>
            }
            checklistRestorable={restorable}
            onSuggestChecklist={archived || !aiDaily?.aiReady ? undefined : suggestChecklist}
            onSuggestPriority={archived || !aiDaily?.aiReady ? undefined : suggestPriority}
            commentsLoaded={commentsQ.isSuccess}
            me={myId ? { name: authorName(myId), avatarUrl: avatarOf(myId) } : undefined}
            myId={myId ?? undefined}
            comments={(Array.isArray(commentsQ.data) ? commentsQ.data : []).map((c) => ({
              id: c.id,
              body: c.body,
              // 1.23: a client's comment names its writer itself (clients aren't in the directory).
              // Automatic rules (15 Dec 2026): a rule's comment names the rule, not the administrator it acts as.
              authorName: c.byRule ? tx('Automatic rule: {rule}', { rule: c.byRule }) : c.fromClient ? c.clientAuthor?.name || tx('Client') : authorName(c.userId),
              // A reply to their reply starts "@username" (clients can't be mentioned).
              authorUsername: c.fromClient || c.byRule ? null : (directory.find((d) => d.id === c.userId)?.username ?? null),
              mine: !c.fromClient && !c.byRule && c.userId === myId,
              authorAvatar: c.fromClient || c.byRule ? null : avatarOf(c.userId),
              createdAt: c.createdAt,
              edited: Boolean(c.editedAt),
              waiting: c.offlinePending === true,
              parentId: c.parentId ?? null,
              fromClient: c.fromClient === true,
              organisation: c.fromClient ? (c.clientAuthor?.organisation ?? null) : null,
              clientVisible: c.clientVisible === true,
              fromKey: labels?.comments[c.id] ?? null,
              tasks: c.tasks,
              // The server allows the author to edit, and the author or an admin to delete.
              canEdit: !c.byRule && c.userId === myId,
              canDelete: c.userId === myId || isAdmin,
            }))}
            onAddComment={archived ? undefined : (body) => attempt(() => addCommentM.mutateAsync({ body }), tx('Couldn’t post the comment.')).then((saved) => saved?.id)}
            onReplyComment={archived ? undefined : (parentId, body, clientVisible) =>
              attempt(() => addCommentM.mutateAsync({ body, reply: { parentId, clientVisible } }), tx('Couldn’t send the reply.')).then(() => undefined)
            }
            onEditComment={archived ? undefined : (id, body) => attempt(() => editCommentM.mutateAsync({ id, body }), tx('Couldn’t save the comment.')).then(() => undefined)}
            onDeleteComment={archived ? undefined : (id) => deleteCommentM.mutate(id)}
            mentionable={mentionable}
            assignees={(assigneesQ.data ?? []).map((a) => ({ id: a.id, name: fullName(a), avatarUrl: avatarOf(a.id) }))}
            assignableUsers={members.map((u) => ({ id: u.id, name: fullName(u), avatarUrl: avatarOf(u.id) }))}
            onAssignUser={archived ? undefined : (userId) => attempt(() => assignM.mutateAsync(userId), tx('Couldn’t assign that person.')).then(() => undefined)}
            onUnassignUser={archived ? undefined : (userId) => attempt(() => unassignM.mutateAsync(userId), tx('Couldn’t remove that assignee.')).then(() => undefined)}
            attachments={(attachmentsQ.data ?? []).map((a) => ({
              id: a.id,
              filename: a.filename,
              url: a.url,
              sizeBytes: a.sizeBytes,
              mimeType: a.mimeType,
              createdAt: a.createdAt,
              // The server lets the uploader, or an admin, delete a file.
              canDelete: a.uploadedById === myId || isAdmin,
              // 1.23.7: a client's file, and whether the project's clients see it.
              fromClient: a.fromClient === true,
              clientVisible: a.clientVisible === true,
              // Offline app: attached without a connection, opened from this device until it is uploaded.
              ...(a.offlinePending ? { waiting: true } : {}),
              ...(a.localBlobId ? { localBlobId: a.localBlobId } : {}),
            }))}
            // 1.23.7 "Show to client" on a file: the same people as the task's own switch (the server checks too).
            onSetAttachmentClientVisible={
              runsProject && !archived
                ? async (attachmentId, visible) => {
                    try {
                      const updated = await attachmentsApi(apiClient).setClientVisible(taskId, attachmentId, visible);
                      queryClient.setQueryData<ApiAttachment[]>(['attachments', taskId], (old) =>
                        Array.isArray(old) ? old.map((a) => (a.id === attachmentId ? { ...a, ...updated, clientVisible: updated?.clientVisible ?? visible } : a)) : old,
                      );
                    } catch (e) {
                      // A refusal says why in the server's words (who may; an archived project).
                      const said = e instanceof ApiError && e.status === 403 && !/^Request failed/.test(e.message) ? e.message : '';
                      throw new Error(said || failureText(e, tx('Couldn’t change who sees the file.')));
                    }
                  }
                : undefined
            }
            onUploadFile={archived ? undefined : (file, onProgress) => attempt(() => uploadM.mutateAsync({ file, onProgress }), tx('Couldn’t upload that file.'))}
            onPreviewAttachment={(id) => attachmentsApi(apiClient).preview(id)}
            onDeleteAttachment={archived ? undefined : (id) => attempt(() => deleteM.mutateAsync(id), tx('Couldn’t remove the attachment.')).then(() => undefined)}
            dependencies={dependencies}
            availableTasks={candidates}
            onSearchTasks={() => setBlockerSearch(true)}
            onAddDependency={archived ? undefined : (id) => attempt(() => addDepM.mutateAsync(id), tx('Couldn’t add the blocker.')).then(() => undefined)}
            onRemoveDependency={archived ? undefined : (id) => attempt(() => removeDepM.mutateAsync(id), tx('Couldn’t remove the blocker.')).then(() => undefined)}
            onSetRecurrence={archived ? undefined : (rule) => attempt(() => recurrenceM.mutateAsync(rule), tx('Couldn’t save the repeat rule.')).then(() => undefined)}
            statusColumns={columns.map((c) => ({ id: c.id, name: c.name, category: c.category }))}
            onChangeStatus={archived ? undefined : (columnId) =>
              // Task dependencies: Cancel in the "Earlier tasks aren’t finished yet" warning leaves it as it was, quietly.
              attempt(() => moveM.mutateAsync(columnId).catch((e: unknown) => (isStartCancelled(e) ? ('cancelled' as const) : Promise.reject(e))), tx('Couldn’t change the status.')).then((t) => {
                if (t === 'cancelled') return t;
                if (t === 'queued') return;
                // A task that needs approval, finished by someone who can't approve, waits instead.
                const notice = approvalNotice(columnId, t);
                if (notice) setToast(notice);
              })
            }
            activity={(Array.isArray(activityQ.data) ? activityQ.data : []).map((a) => ({
              id: a.id,
              action: a.action,
              actorName: activityActorName(a, authorName(a.userId)),
              createdAt: a.createdAt,
              meta: a.meta ?? null,
            }))}
            onSaveEdit={archived ? undefined : (patch, scope) => attempt(() => editM.mutateAsync({ patch, scope }), tx('Couldn’t save your changes.')).then(() => undefined)}
            // Only admins and this project's managers may delete tasks at all — the others get no button.
            // Of those, someone else's task (not theirs alone) shows it greyed out, saying why.
            onDelete={runsProject ? (scope) => deleteTaskM.mutate(scope) : undefined}
            // Offline app (Task 15): deleting, moving and merging need the server — "Needs internet" offline.
            deleteBlocked={runsProject && !canDeleteTask ? tx(DELETE_NOT_ALLOWED) : needsInternet ? tx(NEEDS_INTERNET) : null}
            seriesDeleteBlocked={runsProject && !canDeleteSeries ? tx(DELETE_SERIES_NOT_ALLOWED) : null}
            seriesSize={taskQ.data.seriesSize ?? null}
            watching={watchStatusQ.data ?? false}
            watcherCount={Array.isArray(watchersQ.data) ? watchersQ.data.length : 0}
            onToggleWatch={() => toggleWatchM.mutate()}
            onExport={async (format) => {
              const blob = await tasksApi(apiClient).exportFile(taskId, format);
              const t = taskQ.data!;
              downloadBlob(fileNameOf(blob) ?? `${t.key}-${fileSlug(t.title)}.${format}`, blob);
            }}
            onEdit={archived ? undefined : () => setEditing(true)}
            project={
              project
                ? {
                    id: project.id,
                    name: project.name,
                    color: project.color,
                    icon: project.icon,
                    imageUrl: project.imageUrl,
                    // 1.23.5: the Weight field shows for a project counting by weight.
                    completionMode: project.completionMode,
                    weightUrgent: project.weightUrgent,
                    weightHigh: project.weightHigh,
                    weightNormal: project.weightNormal,
                    weightLow: project.weightLow,
                  }
                : undefined
            }
            onMoveToProject={canMove && !archived ? () => setMoving(true) : undefined}
            // Duplicate: anyone who can open the task (the form offers the projects they may add tasks to; the server checks).
            onDuplicate={() => setDuplicating(true)}
            // Send reminder: anyone on the task (creator, assignee, watcher, whoever runs its project, admins), when
            // someone else is assigned; not on an archived task. The server checks again.
            onRemind={mayRemind ? () => setReminding(true) : undefined}
            remindUnavailable={needsInternet ? tx(NEEDS_INTERNET) : null}
            moveUnavailable={needsInternet ? tx(NEEDS_INTERNET) : canMove?.reason}
            // Save as template: whoever runs the project (the server checks too).
            onSaveAsTemplate={runsProject ? () => setSavingTemplate(true) : undefined}
            // Show to client: whoever runs the project (the server checks too).
            onSetClientVisible={
              runsProject && !archived
                ? async (visible) => {
                    const updated = await clientSharesApi(apiClient).setTaskVisible(taskId, visible);
                    // Hidden: its description is off too (the server says; an older one doesn't).
                    queryClient.setQueryData(['task', taskId], (old: unknown) =>
                      old && typeof old === 'object' ? { ...old, clientVisible: updated.clientVisible ?? visible, clientShowDescription: updated.clientShowDescription ?? (visible ? (old as { clientShowDescription?: boolean }).clientShowDescription : false) } : old,
                    );
                    refreshTaskViews();
                  }
                : undefined
            }
            // 1.23: "Also show its description" — only while it is shown (the server checks too).
            onSetClientDescription={
              runsProject && !archived
                ? (show) =>
                    attempt(async () => {
                      const updated = await clientSharesApi(apiClient).setTaskVisible(taskId, true, show);
                      queryClient.setQueryData(['task', taskId], (old: unknown) => (old && typeof old === 'object' ? { ...old, clientVisible: updated.clientVisible ?? true, clientShowDescription: updated.clientShowDescription ?? show } : old));
                      refreshTaskViews();
                    }, tx('Couldn’t change it.'))
                : undefined
            }
            approval={
              archived ? undefined : <TaskApproval
                task={taskQ.data!}
                onSetNeedsApproval={(on) => attempt(() => tickM.mutateAsync(on), tx('Couldn’t change “Needs approval”.')).then(() => undefined)}
                onApprove={() => attempt(() => approveM.mutateAsync(), tx('Couldn’t approve it.')).then(() => undefined)}
                onSendBack={(reason) => attempt(() => sendBackM.mutateAsync(reason), tx('Couldn’t send it back.')).then(() => undefined)}
              />
            }
            onAddGuest={archived ? undefined : (guestId) => saveTaskPart(() => guestsApi(apiClient).addToTask(taskId, guestId), tx('Couldn’t add the guest.'))}
            onRemoveGuest={archived ? undefined : (guestId) => saveTaskPart(() => guestsApi(apiClient).removeFromTask(taskId, guestId), tx('Couldn’t remove the guest.'))}
            onSetGuestNote={archived ? undefined : (guestId, note) => saveTaskPart(() => guestsApi(apiClient).setNote(taskId, guestId, note), tx('Couldn’t save the note.'))}
            categoryChoices={projectCategories?.categories ?? null}
            requireCategory={projectCategories?.requireCategory === true}
            // Fix round 1 (M-7): as in the task form — offline the change is kept and sent later (categoriesAction).
            onSetCategories={
              archived
                ? undefined
                : (ids) => {
                    const before = (taskQ.data!.categories ?? []).map((c) => c.id);
                    const diff = { add: ids.filter((i) => !before.includes(i)), remove: before.filter((i) => !ids.includes(i)) };
                    return saveTaskPart(() => runOrQueue(categoriesAction(taskId, diff, () => categoriesApi(apiClient).setForTask(taskId, ids), before)), tx('Couldn’t save the categories.'));
                  }
            }
            taskFields={
              projectTaskFields?.fields.length ? (
                <TaskFieldsBox
                  fields={projectTaskFields.fields}
                  values={taskQ.data!.fields ?? {}}
                  onSave={
                    archived
                      ? undefined
                      : (values) => {
                          const before = { ...(taskQ.data!.fields ?? {}) };
                          return saveTaskPart(() => runOrQueue(fieldsAction(taskId, values, () => taskFieldsApi(apiClient).setForTask(taskId, values), before)), tx('Couldn’t save the task fields.'));
                        }
                  }
                />
              ) : undefined
            }
            inspections={
              projectId ? (
                <TaskInspections
                  taskId={taskId}
                  projectId={projectId}
                  task={{ id: taskId, key: taskQ.data!.key, title: taskQ.data!.title }}
                  canStart={!archived && (!project || !isProjectArchived(project))}
                  form={taskQ.data!.inspectionFormId ? (taskQ.data!.inspectionForm ?? null) : null}
                  place={taskQ.data!.inspectionPlace ?? null}
                />
              ) : undefined
            }
            onMerge={canMerge?.show && !archived ? () => setMerging(true) : undefined}
            mergeUnavailable={needsInternet ? tx(NEEDS_INTERNET) : canMerge?.reason}
            mergeNotice={mergeNotice}
            checklistFromKeys={labels?.checklist}
            activityFromKeys={labels?.activity}
            scheduling={
              <TaskScheduling
                task={taskQ.data!}
                timeZone={timeZone}
                // Send reminder now (owner, 20 Dec 2026): the same dialog, from the Reminders box; same rule as the button.
                onRemindNow={mayRemind ? () => setReminding(true) : undefined}
                remindNowUnavailable={needsInternet ? tx(NEEDS_INTERNET) : null}
              />
            }
            // Task archive: Archive in More actions; an archived task's banner (who, when) with Unarchive.
            onArchive={mayArchive && !archived ? () => archiveM.mutate() : undefined}
            onUnarchive={mayArchive && archived ? unarchive : undefined}
            archivedByName={taskQ.data.archivedById ? authorName(taskQ.data.archivedById) : null}
            mergedFrom={
              mergesQ.data && mergesQ.data.merges.length > 0 ? (
                <MergedFromPanel panel={mergesQ.data} timeZone={timeZone} today={todayKey(timeZone)} onUndo={archived ? undefined : (mergeId) => setUndoing(mergeId)} />
              ) : undefined
            }
            onClose={requestClose}
          />
        ) : taskQ.isError && taskQ.error instanceof ApiError && taskQ.error.code === 'TASK_DELETED' ? (
          // Recycle Bin: a deleted task — read-only with Restore for someone who may restore it, else "This task was deleted".
          <DeletedTaskPanel taskId={taskId} onClose={requestClose} closeButton={closeButton} />
        ) : taskQ.isError ? (
          <div role="dialog" aria-modal="true" aria-label={tx('Task not available')} className="flex h-full w-full flex-col gap-3 border-s border-line bg-surface p-5">
            <p role="alert" className="text-sm text-ink">
              {taskQ.error instanceof ApiError && (taskQ.error.status === 404 || taskQ.error.status === 403)
                ? tx('Task not found, or you don’t have access to it. It may have been deleted.')
                : tx(tx('Couldn’t load this task.'))}
            </p>
            <div className="flex gap-2">
              {closeButton}
              {!(taskQ.error instanceof ApiError && (taskQ.error.status === 404 || taskQ.error.status === 403)) ? (
                <button onClick={() => void taskQ.refetch()} className="rounded-lg px-3 py-1.5 text-sm font-medium text-brand hover:bg-ground">
                  {tx('Retry')}</button>
              ) : null}
            </div>
          </div>
        ) : (
          <div role="dialog" aria-modal="true" aria-label={tx('Loading task')} aria-busy="true" className="flex h-full w-full flex-col gap-3 border-s border-line bg-surface p-5 text-ink-2">
            <p role="status">{tx('Loading…')}</p>
            {closeButton}
          </div>
        )}
        </div>
      </div>
      {editing && taskQ.data ? (
        // Its own layer above the panel; clicks inside it must not reach the panel's backdrop.
        <div onClick={(e) => e.stopPropagation()}>
          <TaskFormDialog task={taskQ.data} onClose={() => setEditing(false)} onSaved={() => setActionError(null)} />
        </div>
      ) : null}
      {duplicating && taskQ.data ? (
        // Its own layer above the panel; the copy's notice (with Open) comes from the app shell.
        <div onClick={(e) => e.stopPropagation()}>
          <TaskFormDialog duplicateOfId={taskQ.data.id} onClose={() => setDuplicating(false)} onCreated={refreshTaskViews} />
        </div>
      ) : null}
      {fromComment ? (
        // Comment to task: nothing is made until it is saved; its comment then shows the new task's number.
        <div onClick={(e) => e.stopPropagation()}>
          <TaskFormDialog
            fromComment={fromComment}
            defaultProjectId={fromComment.projectId}
            onClose={() => setFromComment(null)}
            onCreated={() => {
              void queryClient.invalidateQueries({ queryKey: ['comments', taskId] });
              refreshTaskViews();
            }}
          />
        </div>
      ) : null}
      {reminding && taskQ.data ? (
        <div onClick={(e) => e.stopPropagation()}>
          <Suspense fallback={null}>
            <SendReminderDialog task={{ id: taskQ.data.id, key: taskQ.data.key, title: taskQ.data.title }} onClose={() => setReminding(false)} />
          </Suspense>
        </div>
      ) : null}
      {moving && taskQ.data ? (
        <div onClick={(e) => e.stopPropagation()}>
          <MoveTaskDialog
            tasks={[{ id: taskQ.data.id, key: taskQ.data.key, title: taskQ.data.title, projectId: taskQ.data.projectId }]}
            onClose={() => setMoving(false)}
            onMoved={(result) => {
              setMoving(false);
              setToast(movedText(result));
              // The same task, now in another project: show it as it is, and refresh every view.
              queryClient.setQueryData(['task', taskId], (old: unknown) => (old && typeof old === 'object' ? { ...old, ...result.task } : result.task));
              refreshTaskViews();
            }}
          />
        </div>
      ) : null}
      {merging && taskQ.data ? (
        <div onClick={(e) => e.stopPropagation()}>
          <MergeTasksDialog
            onTop
            tasks={[{ id: taskQ.data.id, key: taskQ.data.key, title: taskQ.data.title, projectId: taskQ.data.projectId }]}
            onClose={() => setMerging(false)}
            onMerged={(result) => {
              setMerging(false);
              setMerged(result);
              // This task is the main one, or now part of it (the panel then shows the main task).
              afterMerge();
            }}
          />
        </div>
      ) : null}
      {undoing ? (
        <div onClick={(e) => e.stopPropagation()}>
          <UndoMergeDialog
            mergeId={undoing}
            onClose={() => setUndoing(null)}
            onUndone={(result) => {
              setUndoing(null);
              setMerged(null);
              setToast(result.text);
              afterMerge();
            }}
          />
        </div>
      ) : null}
      {merged ? <MergedToast text={merged.text} onUndo={() => setUndoing(merged.mergeId)} onDismiss={() => setMerged(null)} /> : null}
      {savingTemplate && taskQ.data ? (
        <div onClick={(e) => e.stopPropagation()}>
          <SaveTaskTemplateDialog taskId={taskQ.data.id} taskTitle={taskQ.data.title} checklistCount={checklistQ.data?.items?.length} hasDescription={!!taskQ.data.description?.trim()} onClose={() => setSavingTemplate(false)} />
        </div>
      ) : null}
      {askClose ? (
        <ConfirmDialog
          title={tx('Discard your changes?')}
          confirmLabel={tx('Discard')}
          keepLabel={tx('Keep editing')}
          onConfirm={() => {
            setAskClose(false);
            onClose();
          }}
          onClose={() => setAskClose(false)}
        >
          {tx('What you typed in this task hasn’t been saved. It is lost if you close the task.')}</ConfirmDialog>
      ) : null}
      {toast ? (
        // Above the panel, so it is seen while the task stays open.
        <div className="pointer-events-none fixed inset-x-0 bottom-6 z-50 flex justify-center px-4" onClick={(e) => e.stopPropagation()}>
          <p role="status" className="pointer-events-auto flex items-center gap-3 rounded-full border border-line bg-surface px-4 py-2 text-sm font-medium text-ink shadow-lift">
            <span>{toast}</span>
            <button type="button" onClick={() => setToast(null)} aria-label={tx('Dismiss')} className="text-ink-2 hover:text-ink">
              ✕
            </button>
          </p>
        </div>
      ) : null}
    </div>,
    document.body,
  );
}
