import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import type { ApiTask, Priority, RecurrenceRule } from '../api/tasks';
import { PriorityBadge } from './ui/PriorityBadge';
import { countsByWeight, projectWeights } from '../lib/project-health';
import { ClientEyeIcon, MilestoneIcon } from './TaskCard';
import { InspectionChip } from './inspections/inspection-ui';
import { Toggle } from './ui/Toggle';
import { ProjectAvatar, type ProjectLook } from './ProjectAvatar';
import { recurrenceSummary } from '../lib/recurrence-summary';
import { isTaskLate } from '../lib/due-display';
import { formatDueDay } from '../lib/i18n/day-words-l10n';
import { DEFAULT_TIME_ZONE } from '../lib/company-clock';
import { formatMeetingDay } from '../lib/meetingFormat';
import { dayText, instantDayText } from '../lib/i18n/day-words-l10n';
import { useMediaQuery } from '../lib/useMediaQuery';
import { Icon } from './meeting/kit';
import type { MentionPerson } from '../lib/mentions';
import { InlineDescription, InlineTitle } from './task-drawer/inline-text';
import { PropertiesPanel, type DrawerAssignee, type DrawerStatusColumn, type FieldPatch } from './task-drawer/properties';
import { NestedChecklists, type ChecklistActions, type ChecklistRemovedBatch } from './checklists/NestedChecklists';
import type { ChecklistAt, CLList, CLPerson } from '../lib/checklist-tree';
import { todayKey } from '../lib/due-date';
import { CommentsSection, type DrawerComment, type ReplyToComment } from './task-drawer/comments';
import { ActivityTimeline, type DrawerActivity } from './task-drawer/activity';
import { drawerGuests } from './task-drawer/guests';
import { CategoriesBox } from './task-drawer/categories';
import type { PickableCategory } from './task-form/category-picker';
import { AttachmentsSection, type DrawerAttachment, type LoadOfficePreview, type SetFileClientVisible } from './task-drawer/attachments';
import { DependenciesSection, type DrawerDependencies, type DrawerTaskRef } from './task-drawer/dependencies';
import { ExportMenu, MoreActionsMenu, WatchButton } from './task-drawer/menus';
import { DuplicateLinks } from './task-drawer/duplicate-links';
import { FromCommentLink } from './task-drawer/comment-task-links';
import { ShortcutHint, useShortcut, useShortcutHint, useShortcutSettings } from './shortcuts/ShortcutProvider';
import { t } from '../lib/i18n';
import { tParts } from './i18n/fill';
import { NEEDS_INTERNET, useNeedsInternet } from '../lib/offline/online-only';
import { ConfirmDialog } from './ui/ConfirmDialog';
import { deleteAsk, seriesDeleteAsk } from '../lib/recycle-bin';
import type { StepDirection, TaskStepper } from '../lib/task-steps';
import { TaskKey } from './TaskKey';
import { mergedFromKeys } from '../lib/task-merge';
import { StatusPill as SchemeStatusPill } from './ui/StatusPill';
import { OVERDUE_CLASS } from '../lib/colour-classes';
import { archivedBannerText } from '../lib/task-archive';
import { ArchivedBadge } from './task-archive/ArchivedBadge';
import { ArchivedBanner } from './task-archive/ArchivedBanner';
import { StarButton } from './stars/StarButton';
import { TaskBookmarkButton, type TaskBookmarks } from './bookmarks/TaskBookmarks';
import { NeedsInternetArea } from './offline/NeedsInternet';
import { AiTranslate } from './ai-files/ai-files';
import { columnName } from '../lib/column-words';

/** A carried-forward day ('YYYY-MM-DD') in words — "20 Oct 2026" — as the rest of the panel writes days. */
const carriedDay = (key: string) => dayText(key) || key;

/** Below 768px (the md width, in em as the layout's widths are). */
const PHONE_QUERY = '(max-width: 47.9375em)';

/** A checklist item as the panel gets it (1.23.3: in a checklist, under a parent, with a person and a due day). */
export interface DrawerChecklistItem {
  id: string;
  text: string;
  done: boolean;
  position?: number;
  listId?: string;
  parentId?: string | null;
  assignee?: CLPerson | null;
  /** 'YYYY-MM-DD'. */
  dueDate?: string | null;
  /** Offline app: kept on this device, sent when back online. */
  offlinePending?: boolean;
}
export type DrawerChecklistList = CLList;

export type { DrawerAssignee, DrawerStatusColumn, DrawerComment, DrawerActivity, DrawerAttachment, DrawerDependencies, DrawerTaskRef };

export interface TaskDrawerProps {
  task: ApiTask;
  /** Company time zone: a task is overdue only once its due day is before today there. */
  timeZone?: string;
  /** A failed action (assign, upload, delete, status…) to show at the top of the drawer. */
  actionError?: string | null;
  onDismissError?: () => void;
  /** Every checklist item, list by list in tree order. */
  checklist: DrawerChecklistItem[];
  /** 1.23.3: the task's checklists (none yet, or an older server: one "Checklist"). */
  checklistLists?: DrawerChecklistList[];
  comments: DrawerComment[];
  /** The comments have loaded (until then an empty list isn't "no comments"; default: loaded). */
  commentsLoaded?: boolean;
  /** Who I am, for my comment while it is on its way. */
  me?: { name: string; avatarUrl?: string | null };
  /** My id: A (assign to me) adds me when I'm one of the people who can be assigned. */
  myId?: string;
  onToggleChecklistItem?: (id: string, done: boolean) => Promise<void> | void;
  /** Add an item at a place (a checklist, under a parent, after a sibling); answers its id. */
  onAddChecklistItem?: (text: string, at: ChecklistAt) => Promise<string | void> | string | void;
  onRenameChecklistItem?: (id: string, text: string) => Promise<void> | void;
  /** Delete an item (and its sub-items); answers the batch Undo restores. */
  onRemoveChecklistItem?: (id: string) => Promise<ChecklistRemovedBatch | void> | ChecklistRemovedBatch | void;
  /** 1.23.3: everything else the checklists offer (sub-items, people, dates, moves, copies, whole checklists, restore). */
  checklistActions?: ChecklistActions;
  /** Opened at a checklist item (…&item=<id>): it is brought into view and marked. */
  checklistFocusItemId?: string | null;
  /** Deleted checklist items and checklists that can still be restored (their batches), for Restore in the history. */
  checklistRestorable?: ReadonlySet<string>;
  /** Ask AI to break the task into steps; the user reviews them before any is added. */
  onSuggestChecklist?: () => Promise<string[] | void>;
  /** Ask AI for a recommended priority + reason; the user applies it or not. */
  onSuggestPriority?: () => Promise<{ priority: Priority; reason: string }>;
  /**
   * Post a comment; resolves with the saved comment's id (when known), rejects with the reason when it could not be
   * posted (the comment stays, "Not sent", with its words).
   */
  onAddComment?: (body: string) => Promise<unknown> | void;
  /** Save a comment's new text; rejects with a message to show when it could not be saved. */
  onEditComment?: (id: string, body: string) => Promise<void> | void;
  onDeleteComment?: (id: string) => void;
  /**
   * Reply to any comment (owner, 10 Nov; 1.23: a client's) — `clientVisible`: in a client's thread, the client sees
   * the reply and gets it by email. Rejects with the reason to show when it couldn't be sent (the draft is kept).
   */
  onReplyComment?: ReplyToComment;
  /** Who an @mention in this task's comments would notify — suggested while typing, marked in comments. */
  mentionable?: MentionPerson[];
  assignees?: DrawerAssignee[];
  assignableUsers?: DrawerAssignee[];
  onAssignUser?: (userId: string) => Promise<void> | void;
  onUnassignUser?: (userId: string) => Promise<void> | void;
  attachments?: DrawerAttachment[];
  /** Upload one file, reporting how much has been sent (0–1); rejects with the reason on failure. */
  onUploadFile?: (file: File, onProgress?: (fraction: number) => void) => Promise<unknown> | void;
  onDeleteAttachment?: (id: string) => Promise<void> | void;
  /** Loads the text of a Word / Excel / PowerPoint attachment for its in-app preview. */
  onPreviewAttachment?: LoadOfficePreview;
  /** 1.23.7: "Show to client" on a file — for whoever may show the task to clients (as onSetClientVisible). */
  onSetAttachmentClientVisible?: SetFileClientVisible;
  dependencies?: DrawerDependencies;
  availableTasks?: DrawerTaskRef[];
  onAddDependency?: (dependsOnTaskId: string) => Promise<void> | void;
  /** Speed (Dec 2026): the blocker picker is about to be used — its choices (the project's tasks) are read then. */
  onSearchTasks?: () => void;
  onRemoveDependency?: (dependsOnTaskId: string) => Promise<void> | void;
  onSetRecurrence?: (rule: RecurrenceRule | null) => Promise<void> | void;
  /** The project's columns (Kanban stages) so status can be changed by moving the task. */
  statusColumns?: DrawerStatusColumn[];
  onChangeStatus?: (columnId: string) => Promise<void | 'cancelled'> | void;
  /** Task activity history (newest first). */
  activity?: DrawerActivity[];
  /**
   * Save an edit to one of the task's core fields — with `'series'` on a recurring task, apply it to
   * every occurrence. Rejects with the reason to show when it could not be saved.
   */
  onSaveEdit?: (patch: FieldPatch, scope?: 'series') => void | Promise<void>;
  /** @deprecated Inline edits show their own saving state. */
  savePending?: boolean;
  /** Delete the task — with `'series'` on a recurring task, delete the whole series. */
  onDelete?: (scope?: 'series') => void;
  /** Why this person may not delete this task: Delete task is shown greyed out, saying so. */
  deleteBlocked?: string | null;
  /** Why they may not delete its entire series: "Entire series" is shown greyed out, saying so. */
  seriesDeleteBlocked?: string | null;
  /** A repeating task: how many tasks its series has ("the entire series (12 tasks)"). */
  seriesSize?: number | null;
  /** Whether the current user is watching (following) this task. */
  watching?: boolean;
  /** How many people watch this task. */
  watcherCount?: number;
  /** Toggle the current user's watch on this task. */
  onToggleWatch?: () => void;
  /** 1.25.0: the person's bookmarks on this task and its comments (Bookmark in the header and beside Reply). */
  bookmarks?: TaskBookmarks;
  /** Comment to task: open the New task form filled in from a comment (absent: the viewer can't add tasks to this project). */
  onMakeTask?: (commentId: string) => void;
  /** 1.25.0: opened at a comment (…&comment=<id>): it is shown, brought into view and marked. */
  focusCommentId?: string | null;
  /** Dec 2026 Smart reply (its switch on): a suggested answer to a comment, put in the reply box to edit. */
  onSuggestReply?: (commentId: string) => Promise<{ text: string | null; note: string | null }>;
  /** Dec 2026 "Catch me up" (its switch on): shown under the description. */
  catchUp?: ReactNode;
  /** Download the task as an Excel workbook or a PDF. */
  onExport?: (format: 'xlsx' | 'pdf') => Promise<void>;
  /** Open the full edit form (every field at once). */
  onEdit?: () => void;
  /** The task's project, named in the header (1.23.5: with how it counts completion, for the Weight field). */
  project?: ProjectLook & { id: string; completionMode?: 'COUNT' | 'WEIGHT'; weightUrgent?: number; weightHigh?: number; weightNormal?: number; weightLow?: number };
  /** Move the task to another project (in “More actions”). */
  onMoveToProject?: () => void;
  /** Duplicate Task: "Duplicate…" in the actions menu (a copy, reviewed in the New task form). */
  onDuplicate?: () => void;
  /** Send reminder (20 Dec 2026): beside Assigned and in "More actions" — anyone on the task, when someone else is assigned. */
  onRemind?: () => void;
  /** Why a reminder can't be sent now ("Needs internet"): shown, unavailable. */
  remindUnavailable?: string | null;
  /** Why it can't be moved now: the item is shown, unavailable, saying so. */
  moveUnavailable?: string | null;
  /** Save it as a task template (in “More actions”; whoever runs its project). */
  onSaveAsTemplate?: () => void;
  /**
   * Show the task on (or take it off) the project's client page — offered to whoever runs the
   * project. Rejects with the reason to show when it couldn't be changed.
   */
  onSetClientVisible?: (visible: boolean) => Promise<void> | void;
  /**
   * 1.23: "Also show its description" (only while the task is shown to the client). Rejects with
   * the reason to show when it couldn't be changed.
   */
  onSetClientDescription?: (show: boolean) => Promise<void> | void;
  /** The task's inspections (carried out for it, or the one it follows up), beside its details. */
  inspections?: ReactNode;
  /** Custom task fields (15 Dec 2026): the task's extra fields (the container's TaskFieldsBox). */
  taskFields?: ReactNode;
  /** The "Approval" section (needs approval; Approve / Send back while it waits) — first while it waits. */
  approval?: ReactNode;
  /**
   * 1.24 Guests (people outside the company, for the record; shown under Assigned after the team):
   * put one from the company's list on the task, take one off, change this task's note for one. Each
   * rejects with the reason to show. Without them the guests are shown read-only.
   */
  onAddGuest?: (guestId: string) => Promise<void> | void;
  onRemoveGuest?: (guestId: string) => Promise<void> | void;
  onSetGuestNote?: (guestId: string, note: string | null) => Promise<void> | void;
  /** 1.24 Categories: the project's list to pick from (null while it loads), whether it needs one, and saving the task's set. */
  categoryChoices?: PickableCategory[] | null;
  requireCategory?: boolean;
  onSetCategories?: (categoryIds: string[]) => Promise<void> | void;
  /** Previous / Next through the list the task was opened from (none: no steps shown). */
  stepper?: TaskStepper;
  /** 1.23.1: merge it with other tasks (in “More actions”; administrators and its project's managers). */
  onMerge?: () => void;
  /** Why it can't be merged now: the item is shown, unavailable, saying so. */
  mergeUnavailable?: string | null;
  /** The "Merged from" panel (the tasks merged into this one), beside its details. */
  mergedFrom?: ReactNode;
  /** Calendar scheduling: the task's Reminders and Planned time, beside its details. */
  scheduling?: ReactNode;
  /** Opened by a merged task's number or link: "MICO-14 was merged into this task on 5 Nov by Khurram." */
  mergeNotice?: string | null;
  /** Checklist items and history lines that came with a merged task, by id ("From MICO-14"). */
  checklistFromKeys?: Record<string, string>;
  activityFromKeys?: Record<string, string>;
  /**
   * Task archive: "Archive" in More actions (administrators and the people who run its project; only for a
   * task that isn't archived). An archived task's panel is read-only: the container passes no editing actions.
   */
  onArchive?: () => void;
  /** Task archive: Unarchive on an archived task's banner (the same people); rejects with the reason to show. */
  onUnarchive?: () => Promise<void> | void;
  /** Task archive: who archived it, for the banner ("Archived on 3 Nov by Ali — read-only"). */
  archivedByName?: string | null;
  onClose: () => void;
}

export type { TaskStepper };

/** Something typed in the panel and not yet saved (a title, description, comment or checklist box marks itself). */
export const UNSAVED_FIELD = '[data-unsaved]';

const STEP_BUTTON =
  'inline-flex h-9 flex-none items-center justify-center gap-1 rounded-lg border border-line px-2 text-sm font-semibold text-ink transition-colors hover:border-brand hover:text-brand disabled:cursor-default disabled:opacity-40 disabled:hover:border-line disabled:hover:text-ink max-sm:w-11 max-sm:px-0 touch-wide:h-11 touch-wide:!min-w-11';
const Chevron = ({ dir }: { dir: StepDirection }) => (
  <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="rtl:rotate-180">
    <path d={dir === 'previous' ? 'M15 18l-6-6 6-6' : 'M9 18l6-6-6-6'} />
  </svg>
);

const NO_PEOPLE: MentionPerson[] = [];

/** The header's status: tinted in its status's colour (1.23.8 one colour scheme, components/ui/StatusPill). */
function StatusPill({ category }: { category?: string | null }) {
  return <SchemeStatusPill category={category} testId="status-pill" className="!px-2 !text-xs" />;
}

const CalendarIcon = () => (
  <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <rect x="3" y="4" width="18" height="18" rx="2" />
    <path d="M16 2v4M8 2v4M3 10h18" />
  </svg>
);

/**
 * "Show to client": whether the project's client page and the Client portal list this task (its
 * title, status and due date) — and, with a tick of its own while it is shown, its description (1.23).
 */
function ClientViewSwitch({
  on,
  onChange,
  description,
  onDescription,
}: {
  on: boolean;
  onChange: (visible: boolean) => Promise<void> | void;
  description: boolean;
  onDescription?: (show: boolean) => Promise<void> | void;
}) {
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  // The description tick shows what was ticked while it saves, until the task says so too (back as
  // it was if the save fails; after a moment, whatever the task says).
  const [ticking, setTicking] = useState<boolean | null>(null);
  useEffect(() => {
    if (ticking === null || saving) return;
    if (ticking === description) {
      setTicking(null);
      return;
    }
    const t = setTimeout(() => setTicking(null), 1000);
    return () => clearTimeout(t);
  }, [ticking, saving, description]);
  const run = async (save: () => Promise<void> | void) => {
    setSaving(true);
    setProblem(null);
    try {
      await save();
    } catch (err) {
      setTicking(null);
      setProblem(err instanceof Error && err.message && !/^Request failed/.test(err.message) ? err.message : t('Couldn’t change it. Please try again.'));
    } finally {
      setSaving(false);
    }
  };
  return (
    <section aria-labelledby="task-client-heading" className="rounded-xl border border-line p-3">
      <div className="flex items-center justify-between gap-3">
        <h3 id="task-client-heading" className="eyebrow">{t('Client view')}</h3>
        <Toggle on={on} onChange={() => void run(() => onChange(!on))} label={t('Show to client')} describedBy="task-client-hint" disabled={saving} />
      </div>
      <p id="task-client-hint" className="mt-1 text-xs leading-relaxed text-ink-2">
        {t('Show to client: its title, status and due date appear on the project’s client page and in the Client portal, where clients with access may comment on it or sign it off, if allowed.')}
        {' '}{t('Its description only with “Also show its description”, files only those marked “Show to client”. Never people or the team’s comments, except replies marked “Visible to client”.')}
      </p>
      {on && onDescription ? (
        <label className="mt-2 flex min-h-9 cursor-pointer items-center gap-2 text-sm text-ink touch-wide:min-h-11">
          <input
            type="checkbox"
            checked={ticking ?? description}
            disabled={saving}
            onChange={(e) => {
              const show = e.target.checked;
              setTicking(show);
              void run(() => onDescription(show));
            }}
            className="h-4 w-4 flex-none accent-[rgb(var(--c-brand))]"
          />
          {t('Also show its description')}</label>
      ) : null}
      {problem ? <p role="alert" className="mt-1 text-xs font-medium text-danger">{problem}</p> : null}
    </section>
  );
}

/** 1.23: "Client accepted · 30 Oct 2026" — the client signed off this finish in the Client portal. */
function ClientAcceptedMark({ at, timeZone }: { at: string; timeZone: string }) {
  const day = instantDayText(at, timeZone);
  return (
    <span className="inline-flex items-center gap-1 rounded-md bg-success-soft px-1.5 py-0.5 text-xs font-semibold text-success" title={t('The client signed it off in the Client portal')}>
      <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M20 6 9 17l-5-5" />
      </svg>
      {day ? t('Client accepted · {day}', { day }) : t('Client accepted')}
    </span>
  );
}

/** The meeting the task was created from: a link to it, or — for someone not part of it — just a mention. */
function MeetingLink({ meeting, timeZone }: { meeting: NonNullable<ApiTask['meeting']>; timeZone: string }) {
  if (!meeting.canView || !meeting.title) {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-ground px-2 py-0.5 text-xs font-medium text-ink-2 [&_svg]:h-3.5 [&_svg]:w-3.5">
        {Icon.calendar}
        {t('From a meeting you’re not part of')}
      </span>
    );
  }
  const day = meeting.startAt ? formatMeetingDay(meeting.startAt, timeZone) : '';
  return (
    <Link
      to={`/meetings/${encodeURIComponent(meeting.id)}`}
      title={t('Open the meeting this task was created from')}
      className="inline-flex min-h-7 max-w-full items-center gap-1 rounded-full bg-brand/10 px-2 text-xs font-medium text-brand transition-colors hover:bg-brand/15 hover:underline [&_svg]:h-3.5 [&_svg]:w-3.5 [&_svg]:flex-none"
    >
      {Icon.calendar}
      <span className="truncate">{tParts(t('From meeting: {title}'), { title: <bdi dir="auto">{meeting.title}</bdi> })}</span>
      {day ? <span className="flex-none">· {day}</span> : null}
    </Link>
  );
}

export function TaskDrawer({
  task,
  timeZone = DEFAULT_TIME_ZONE,
  actionError,
  onDismissError,
  checklist,
  checklistLists = [],
  comments,
  onToggleChecklistItem,
  onAddChecklistItem,
  onRenameChecklistItem,
  onRemoveChecklistItem,
  checklistActions,
  checklistFocusItemId,
  checklistRestorable,
  onSuggestChecklist,
  onSuggestPriority,
  commentsLoaded,
  me,
  myId,
  onAddComment,
  onEditComment,
  onDeleteComment,
  onReplyComment,
  onSuggestReply,
  catchUp,
  mentionable = NO_PEOPLE,
  assignees,
  assignableUsers = [],
  onAssignUser,
  onUnassignUser,
  attachments = [],
  onUploadFile,
  onDeleteAttachment,
  onPreviewAttachment,
  onSetAttachmentClientVisible,
  dependencies,
  availableTasks = [],
  onAddDependency,
  onRemoveDependency,
  onSearchTasks,
  onSetRecurrence,
  statusColumns = [],
  onChangeStatus,
  activity = [],
  onSaveEdit,
  onDelete,
  deleteBlocked,
  seriesDeleteBlocked,
  seriesSize = null,
  watching,
  watcherCount,
  onToggleWatch,
  bookmarks,
  onMakeTask,
  focusCommentId,
  onExport,
  onEdit,
  project,
  onMoveToProject,
  onDuplicate,
  onRemind,
  remindUnavailable,
  moveUnavailable,
  onSaveAsTemplate,
  onSetClientVisible,
  onSetClientDescription,
  inspections,
  taskFields,
  approval,
  onAddGuest,
  onRemoveGuest,
  onSetGuestNote,
  categoryChoices,
  requireCategory = false,
  onSetCategories,
  stepper,
  onMerge,
  mergeUnavailable,
  mergedFrom,
  scheduling,
  mergeNotice,
  checklistFromKeys,
  activityFromKeys,
  onArchive,
  onUnarchive,
  archivedByName,
  onClose,
}: TaskDrawerProps) {
  // Escape / focus trapping live in TaskDrawerContainer, so they also work while loading or on errors.
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  // E edits the task and Delete asks to delete it, while this panel is open.
  const rootRef = useRef<HTMLDivElement>(null);
  const keepRef = useRef<HTMLButtonElement>(null);
  useShortcut('edit', () => onEdit?.(), { scope: rootRef, enabled: !!onEdit });
  useShortcut('delete', () => setConfirmingDelete(true), { scope: rootRef, enabled: !!onDelete && !deleteBlocked });
  const editHint = useShortcutHint('edit');
  const deleteHint = useShortcutHint('delete');
  // Previous / Next (and K / J): something typed and not saved asks first, as the edit form does.
  const [askStep, setAskStep] = useState<StepDirection | null>(null);
  const previousRef = useRef<HTMLButtonElement>(null);
  const nextRef = useRef<HTMLButtonElement>(null);
  const stepTo = (dir: StepDirection) => (dir === 'next' ? stepper?.onNext : stepper?.onPrevious);
  const step = (dir: StepDirection) => {
    const go = stepTo(dir);
    if (!go) return;
    if (rootRef.current?.querySelector(UNSAVED_FIELD)) setAskStep(dir);
    else go();
  };
  useShortcut('next', () => step('next'), { scope: rootRef, enabled: !!stepper?.onNext });
  useShortcut('previous', () => step('previous'), { scope: rootRef, enabled: !!stepper?.onPrevious });
  const nextHint = useShortcutHint('next');
  const previousHint = useShortcutHint('previous');
  // Keyboard shortcuts, Dec 2026 update: M (done / not done again), A (assign to me), C (the comment box), B (bookmark),
  // Shift+D (duplicate) — each only when this panel offers that action to the person; each says what it did.
  const { announce } = useShortcutSettings();
  const offline = useNeedsInternet();
  const doneColumn = statusColumns.find((c) => c.category === 'DONE');
  const isDone = task.columnCategory === 'DONE';
  // Not done again: back to To Do (else the first column that isn't Done).
  const reopenColumn = statusColumns.find((c) => c.category === 'TODO') ?? statusColumns.find((c) => c.category !== 'DONE');
  const doneTarget = isDone ? reopenColumn : doneColumn;
  useShortcut(
    'done',
    () => {
      if (!doneTarget || !onChangeStatus) return;
      void onChangeStatus(doneTarget.id);
      announce(t('Status: {status}', { status: columnName(doneTarget.name) }));
    },
    { scope: rootRef, enabled: !!onChangeStatus && !!doneTarget && doneTarget.id !== task.columnId },
  );
  const canAssignMe = !!onAssignUser && !!myId && assignableUsers.some((u) => u.id === myId);
  useShortcut(
    'assignMe',
    () => {
      if (!myId || !onAssignUser) return;
      if ((assignees ?? []).some((a) => a.id === myId)) return announce(t('You’re already assigned'));
      void onAssignUser(myId);
      announce(t('Assigned to you'));
    },
    { scope: rootRef, enabled: canAssignMe },
  );
  /** The comment box, in view and ready to type in (C, and the phone's "Comment" button at the top). */
  const toCommentBox = () => {
    const box = rootRef.current?.querySelector<HTMLTextAreaElement>('textarea[data-comment-box]');
    box?.scrollIntoView?.({ block: 'center' });
    box?.focus();
  };
  useShortcut('comment', toCommentBox, { scope: rootRef, enabled: !!onAddComment });
  useShortcut(
    'bookmark',
    () => {
      if (!bookmarks) return;
      const was = Boolean(bookmarks.taskBookmarkId);
      bookmarks.toggleTask();
      announce(was ? t('Bookmark removed') : t('Bookmarked'));
    },
    { scope: rootRef, enabled: !!bookmarks },
  );
  useShortcut('duplicate', () => (offline ? announce(t(NEEDS_INTERNET)) : onDuplicate?.()), { scope: rootRef, enabled: !!onDuplicate });
  const placeId = useId();
  // The panel of the task just stepped to: focus stays on the step pressed (the other at the end).
  const stepFocus = useRef(stepper?.focus ?? null);
  useEffect(() => {
    const dir = stepFocus.current;
    if (!dir) return;
    const pressed = dir === 'next' ? nextRef.current : previousRef.current;
    const other = dir === 'next' ? previousRef.current : nextRef.current;
    (pressed && !pressed.disabled ? pressed : other)?.focus();
  }, []);
  const deleteWhyId = useId();
  const seriesWhyId = useId();
  // Asked to delete: focus moves to the safe answer, so Enter keeps the task.
  useEffect(() => {
    if (confirmingDelete) keepRef.current?.focus();
  }, [confirmingDelete]);
  // Every copy of a recurring series can be edited or deleted as a series; the newest carries the rule.
  const inSeries = Boolean(task.recurrenceRule || task.recurrenceParentId);
  const [scope, setScope] = useState<'one' | 'series'>('one');
  const saveField = onSaveEdit ? (patch: FieldPatch) => onSaveEdit(patch, inSeries && scope === 'series' ? 'series' : undefined) : undefined;

  // Calendar-day rule in the company zone; a finished task is never overdue, nor one waiting for approval.
  const overdue = isTaskLate(task, timeZone);
  // Task archive: an archived task's banner (when, by whom, read-only).
  const archivedText = task.archivedAt ? archivedBannerText(task, archivedByName, timeZone) : '';
  const dueText = formatDueDay(task.dueDate, timeZone);
  const carried = task.carryForwardLog && task.carryForwardLog.length > 0 ? task.carryForwardLog : null;

  // Client view, "Needs approval" (while the task isn't waiting), an inspection to start, files and
  // blockers: beside the work on a wide screen and under the details on a tablet; on a phone after
  // the checklist and comments, which come first.
  const phone = useMediaQuery(PHONE_QUERY);
  const former = mergedFromKeys(task).former;
  // 1.24: its guests (in full from the task, else a list row's short ones) and its categories.
  const guests = useMemo(() => drawerGuests(task), [task.taskGuests, task.guests]);
  const categories = task.categories;
  const showCategories = categories !== undefined && (categories.length > 0 || (categoryChoices?.length ?? 0) > 0 || requireCategory);
  // The checklists: the panel's own changes, then everything else the container offers.
  // Only a new list from the server is new items (a tick waiting for the server stays while the panel redraws).
  const checklistItems = useMemo(
    () => checklist.map((i) => ({ id: i.id, listId: i.listId ?? '', parentId: i.parentId ?? null, text: i.text, done: i.done, assignee: i.assignee ?? null, dueDate: i.dueDate ?? null, ...(i.offlinePending ? { offlinePending: true } : {}) })),
    [checklist],
  );
  const listActions: ChecklistActions = {
    toggle: onToggleChecklistItem,
    addItem: onAddChecklistItem ? (at, text) => onAddChecklistItem(text, at) : undefined,
    rename: onRenameChecklistItem,
    remove: onRemoveChecklistItem,
    ...checklistActions,
  };
  const sideParts = (
    <>
      {mergedFrom}
      {onSetClientVisible ? (
        // Offline app (fix round 1): Show to client and Also show its description need the server.
        <NeedsInternetArea>
          <ClientViewSwitch on={!!task.clientVisible} onChange={onSetClientVisible} description={!!task.clientShowDescription} onDescription={onSetClientDescription} />
        </NeedsInternetArea>
      ) : null}
      {task.approvalRequestedAt ? null : approval}
      {task.inspectionFormId ? null : inspections}
      {scheduling}
      <AttachmentsSection
        attachments={attachments}
        onUpload={onUploadFile}
        onDelete={onDeleteAttachment}
        onPreview={onPreviewAttachment}
        onSetClientVisible={onSetAttachmentClientVisible}
        taskShownToClient={!!task.clientVisible}
      />
      {dependencies ? (
        <DependenciesSection taskId={task.id} dependencies={dependencies} availableTasks={availableTasks} onAdd={onAddDependency} onRemove={onRemoveDependency} onSearchTasks={onSearchTasks} />
      ) : null}
    </>
  );

  // One column on a phone and a tablet; on a wide screen the details, files and links sit beside the
  // work and the discussion. The document order is what is seen, so reading and Tab follow it everywhere.
  return (
    <div ref={rootRef} data-shortcut-refresh role="dialog" aria-modal="true" aria-label={t('Task {key}', { key: task.key })} className="keyboard-flow flex h-full w-full flex-col border-s border-line bg-surface shadow-lg">
      {/* A plain div, not <header>: inside a dialog that would be a second page "banner" landmark. */}
      <div data-testid="task-header" className="flex-none border-b border-line px-4 pb-3 pt-3 sm:px-6 sm:pt-4">
        {/* Speed & ease of use (Dec 2026): from a tablet up the chips keep at least 16rem — with less room they take the
            first line and the steps and buttons wrap under them (at 768 px they used to sit on top of Previous). */}
        <div className="flex flex-wrap items-center gap-2">
          {/* On a phone the chips have a row of their own under the buttons (with Star beside Bookmark they had too little room). */}
          <div data-header-chips className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1.5 max-sm:order-1 max-sm:basis-full sm:min-w-[16rem]">
            {project ? (
              <span data-testid="task-project" className="inline-flex min-w-0 max-w-[14rem] items-center gap-1.5 text-xs font-medium text-ink-2">
                <ProjectAvatar project={project} size="xs" />
                <span dir="auto" className="truncate">{project.name}</span>
              </span>
            ) : null}
            <TaskKey value={task.key} size="lg" />
            {former.length > 0 ? (
              // Its old numbers still find it (search, "open RIG-4"). 1.23.1: merged tasks' numbers are in "Merged from".
              <span className="text-xs text-ink-3" title={t('Its old number still finds it in search')}>
                {t('Formerly {keys}', { keys: former.join(', ') })}
              </span>
            ) : null}
            <StatusPill category={task.columnCategory} />
            {task.archivedAt ? <ArchivedBadge title={archivedText} /> : null}
            {task.clientAcceptedAt ? <ClientAcceptedMark at={task.clientAcceptedAt} timeZone={timeZone} /> : null}
            <PriorityBadge priority={task.priority} />
            {task.isMilestone ? (
              <span className="inline-flex items-center gap-1 rounded-md bg-brand/10 px-1.5 py-0.5 text-xs font-semibold text-brand">
                <MilestoneIcon size={12} />
                {t('Milestone')}</span>
            ) : null}
            {task.inspectionFormId ? <InspectionChip size="sm" /> : null}
            {task.clientVisible ? (
              <span className="inline-flex items-center gap-1 rounded-md bg-info-soft px-1.5 py-0.5 text-xs font-semibold text-info" title={t('Shown on the project’s client page')}>
                <ClientEyeIcon size={12} />
                {t('Visible to client')}</span>
            ) : null}
            {dueText ? (
              <span className={`inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-xs font-medium ${overdue ? OVERDUE_CLASS.chip : 'text-ink-2'}`}>
                <CalendarIcon />
                {overdue ? <span>{t('Overdue')} ·</span> : <span className="sr-only">{t('Due')}</span>}
                <time dateTime={task.dueDate ?? undefined}>{dueText}</time>
              </span>
            ) : null}
          </div>
          {stepper ? (
            <div
              role="group"
              aria-label={t('Step through the list')}
              // From a small tablet up, beside the actions; on a phone a row of its own under them (the key,
              // status and dates keep their room), the steps spread across it.
              className="flex flex-none items-center gap-1 border-e border-line pe-1.5 max-sm:order-last max-sm:basis-full max-sm:justify-between max-sm:border-e-0 max-sm:pe-0"
            >
              <button
                ref={previousRef}
                type="button"
                onClick={() => step('previous')}
                disabled={!stepper.onPrevious}
                aria-label={t('Previous task')}
                aria-describedby={placeId}
                title={previousHint ? previousHint.title(t('Previous task')) : t('Previous task')}
                aria-keyshortcuts={previousHint?.aria}
                className={STEP_BUTTON}
              >
                <Chevron dir="previous" />
                <span className="max-sm:sr-only">{t('Previous')}</span>
              </button>
              <span id={placeId} className="whitespace-nowrap px-0.5 text-xs tabular-nums text-ink-2">
                {t('{position} of {total}', { position: stepper.position, total: stepper.total })}
              </span>
              <button
                ref={nextRef}
                type="button"
                onClick={() => step('next')}
                disabled={!stepper.onNext}
                aria-label={t('Next task')}
                aria-describedby={placeId}
                title={nextHint ? nextHint.title(t('Next task')) : t('Next task')}
                aria-keyshortcuts={nextHint?.aria}
                className={STEP_BUTTON}
              >
                <span className="max-sm:sr-only">{t('Next')}</span>
                <Chevron dir="next" />
              </button>
            </div>
          ) : null}
          <div className="flex flex-none items-center gap-1.5 max-sm:w-full max-sm:justify-end">
            {onEdit ? (
              <button
                type="button"
                onClick={onEdit}
                aria-label={t('Edit task')}
                title={editHint ? editHint.title(t('Edit every detail of the task')) : t('Edit every detail of the task')}
                aria-keyshortcuts={editHint?.aria}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-line px-2.5 text-sm font-semibold text-ink transition-colors hover:border-brand hover:text-brand touch-wide:h-11"
              >
                <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M12 20h9" /><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z" />
                </svg>
                <span aria-hidden="true" className="hidden sm:inline">{t('Edit')}</span>
                <ShortcutHint action="edit" />
              </button>
            ) : null}
            {onAddComment ? (
              // Phones (Dec 2026): the comment box is a screen or more down the panel — one tap takes you there.
              <button
                type="button"
                onClick={toCommentBox}
                className="inline-flex h-11 items-center gap-1.5 rounded-lg border border-line px-2.5 text-sm font-semibold text-ink transition-colors hover:border-brand hover:text-brand sm:hidden"
              >
                <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
                </svg>
                {t('Comments')}
              </button>
            ) : null}
            {/* Starred items: this person's own star, apart from Bookmark. (An archived task has none.) */}
            {task.archivedAt ? null : <StarButton kind="task" id={task.id} name={t('{key}: {title}', { key: task.key, title: task.title })} words />}
            {bookmarks ? <TaskBookmarkButton bm={bookmarks} /> : null}
            {onToggleWatch ? <WatchButton watching={Boolean(watching)} count={watcherCount} onToggle={onToggleWatch} className="hidden sm:inline-flex" /> : null}
            {onExport ? <ExportMenu onExport={onExport} className="hidden sm:block" /> : null}
            <MoreActionsMenu
              watching={watching}
              onToggleWatch={onToggleWatch}
              onExport={onExport}
              onDuplicate={onDuplicate}
              onMoveToProject={onMoveToProject}
              moveUnavailable={moveUnavailable}
              onSaveAsTemplate={onSaveAsTemplate}
              onMerge={onMerge}
              mergeUnavailable={mergeUnavailable}
              onArchive={task.archivedAt ? undefined : onArchive}
              onRemind={onRemind}
              remindUnavailable={remindUnavailable}
              className={onDuplicate || onMoveToProject || onSaveAsTemplate || onMerge || onRemind || (onArchive && !task.archivedAt) ? '' : 'sm:hidden'}
            />
            <button
              type="button"
              onClick={onClose}
              aria-label={t('Close')}
              title={t('Close (Esc)')}
              className="grid h-9 w-9 flex-none place-items-center rounded-lg text-ink-2 transition-colors hover:bg-ground hover:text-ink touch-wide:h-11 touch-wide:w-11"
            >
              <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                <path d="M18 6 6 18M6 6l12 12" />
              </svg>
            </button>
          </div>
        </div>
        <div className="mt-2">
          <InlineTitle title={task.title} onSave={saveField ? (title) => saveField({ title }) : undefined} />
        </div>
        {inSeries || carried || task.meeting || task.duplicatedFrom || task.copies?.length || task.fromComment ? (
          <div className="mt-2 flex flex-wrap gap-1.5">
            {task.meeting ? <MeetingLink meeting={task.meeting} timeZone={timeZone} /> : null}
            {/* Duplicate Task: the task it was copied from, and its copies (only those the reader may open). */}
            <DuplicateLinks from={task.duplicatedFrom} copies={task.copies} />
            {/* Comment to task: the task whose comment it was made from (only for whoever may open it). */}
            {task.fromComment ? <FromCommentLink from={task.fromComment} /> : null}
            {task.recurrenceRule ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-brand/10 px-2 py-0.5 text-xs font-medium text-brand">{Icon.repeat}{recurrenceSummary(task.recurrenceRule)}</span>
            ) : inSeries ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-ground px-2 py-0.5 text-xs font-medium text-ink-2">{Icon.repeat}{t('Part of a repeating series')}</span>
            ) : null}
            {carried ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-ground px-2 py-0.5 text-xs font-medium text-ink-2" title={carried.map((e) => `${carriedDay(e.from)} → ${carriedDay(e.to)}`).join('\n')}>
                {t('↪ Carried forward {count}× · since {day}', { count: carried.length, day: carriedDay(carried[0]!.from) })}
              </span>
            ) : null}
          </div>
        ) : null}
      </div>

      <div className="keyboard-flow-body flex-1 overflow-y-auto overscroll-contain px-4 pb-4 sm:px-6 sm:pb-5">
        {/* The top space is a spacer, not padding: the comments' write box sticks flush under the header
            (a scroller's top padding would leave a strip where the comments show through above it). */}
        <div aria-hidden="true" className="h-4 sm:h-5" />
        {task.archivedAt ? <ArchivedBanner text={archivedText} onUnarchive={onUnarchive} /> : null}
        {mergeNotice ? (
          <p role="status" className="mb-4 rounded-lg bg-info-soft px-3 py-2 text-sm text-info">
            {mergeNotice}
          </p>
        ) : null}
        {actionError ? (
          <div role="alert" className="mb-4 flex items-start justify-between gap-3 rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
            <span>{actionError}</span>
            {onDismissError ? (
              <button type="button" onClick={onDismissError} className="flex-none text-xs font-semibold underline">
                {t('Dismiss')}</button>
            ) : null}
          </div>
        ) : null}

        {/* Offline app: a change made here without a connection, kept on this device until it is sent. */}
        {task.offlinePending ? (
          <p role="status" data-offline-waiting className="mb-4 rounded-lg bg-ground px-3 py-2 text-sm text-ink-2">
            {tParts(t('{waiting} — saved on this device, sent when you’re back online.'), { waiting: <span className="font-semibold text-ink">{t('Waiting to send')}</span> })}
          </p>
        ) : null}
        {/* A check (a task that carries a form) is done by carrying out its inspection: that comes first. */}
        {/* Waiting for approval: the approver's buttons (or whose approval it waits for) come first. */}
        {task.approvalRequestedAt && approval ? <div className="mb-6">{approval}</div> : null}
        {task.inspectionFormId && inspections ? <div className="mb-6">{inspections}</div> : null}
        <div className="flex flex-col gap-6 lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(17rem,20rem)] lg:grid-rows-[auto_auto_auto_auto_1fr] lg:items-start lg:gap-x-8 lg:gap-y-7">
          <section aria-labelledby="task-desc-heading" className="lg:col-start-1 lg:row-start-1">
            <h3 id="task-desc-heading" className="eyebrow mb-1.5">
              {t('Description')}</h3>
            <InlineDescription description={task.description} onSave={saveField ? (description) => saveField({ description }) : undefined} />
            {task.description?.trim() ? <AiTranslate key={task.description} kind="task" id={task.id} /> : null}
            {catchUp}
          </section>
          {/* The details sit right after the description in reading (and Tab) order — beside the
              work on a wide screen (spanning every row; the last row soaks up any extra height),
              under the description on a tablet or phone. On a phone (below 768px) Client view, "Needs
              approval", files and blockers wait until after the checklist and comments: they are placed there in the
              page itself (not moved by CSS), so Tab and a screen reader follow what is seen. */}
          <div className="flex min-w-0 flex-col gap-5 lg:col-start-2 lg:row-span-5 lg:row-start-1">
            <PropertiesPanel
              task={task}
              timeZone={timeZone}
              statusColumns={statusColumns}
              onChangeStatus={onChangeStatus}
              onSaveField={saveField}
              onSuggestPriority={onSuggestPriority}
              onSetRecurrence={onSetRecurrence}
              assignees={assignees}
              assignableUsers={assignableUsers}
              onAssignUser={onAssignUser}
              onUnassignUser={onUnassignUser}
              onRemind={onRemind}
              remindUnavailable={remindUnavailable}
              inSeries={inSeries}
              scope={scope}
              onScope={setScope}
              weightDefaults={countsByWeight(project) ? projectWeights(project) : null}
              guests={guests}
              onAddGuest={onAddGuest}
              onRemoveGuest={onRemoveGuest}
              onSetGuestNote={onSetGuestNote}
            />
            {showCategories ? <CategoriesBox categories={categories ?? []} choices={categoryChoices} requireCategory={requireCategory} onSave={onSetCategories} /> : null}
            {taskFields}
            {phone ? null : sideParts}
          </div>
          <div className="min-w-0 lg:col-start-1 lg:row-start-2">
            <NestedChecklists
              lists={checklistLists}
              items={checklistItems}
              actions={listActions}
              people={assignableUsers}
              today={todayKey(timeZone)}
              memoryKey={task.id}
              focusItemId={checklistFocusItemId}
              onSuggest={onSuggestChecklist}
              fromKeys={checklistFromKeys}
            />
          </div>
          <div className="min-w-0 lg:col-start-1 lg:row-start-3">
            <CommentsSection comments={comments} loaded={commentsLoaded} me={me} people={mentionable} onAdd={onAddComment} onEdit={onEditComment} onDelete={onDeleteComment} onReply={onReplyComment} onMakeTask={onMakeTask} bookmarks={bookmarks ? { isBookmarked: bookmarks.isCommentBookmarked, toggle: bookmarks.toggleComment } : undefined} focusCommentId={focusCommentId} onSuggestReply={onSuggestReply} />
          </div>
          {phone ? <div className="flex min-w-0 flex-col gap-5">{sideParts}</div> : null}
          {activity.length > 0 ? (
            <div className="min-w-0 lg:col-start-1 lg:row-start-4">
              {/* 1.34.1 (review 7 Dec 2026, row 50): taskId — "Show older" reads history past the newest 100 lines. */}
              <ActivityTimeline taskId={task.id} activity={activity} fromKeys={activityFromKeys} restorable={checklistRestorable} onRestore={checklistActions?.restore} />
            </div>
          ) : null}
        </div>
      </div>

      {/* Deleting is kept apart from everything else, and always asks first. */}
      {onDelete ? (
        <div data-drawer-footer className="flex-none border-t border-line px-4 py-2.5 sm:px-6">
          {confirmingDelete ? (
            // 1.23.2 (owner): at the right of the bottom bar, where Delete task is.
            <div role="group" aria-label={t('Confirm delete')} className="flex flex-wrap items-center justify-end gap-2">
              {/* On a phone the question takes its own line, so the buttons stay together under it. */}
              {/* Recycle Bin: nothing is lost at once — it can be restored for 60 days (Undo right after). */}
              <span className="text-end text-sm text-ink max-sm:basis-full">{inSeries ? seriesDeleteAsk(seriesSize) : deleteAsk()}</span>
              <button type="button" onClick={() => onDelete()} className="h-9 rounded-lg bg-danger px-3 text-xs font-semibold text-white transition-colors hover:brightness-95 sm:h-8 touch-wide:h-11">
                {inSeries ? t('This copy') : t('Delete')}
              </button>
              {inSeries ? (
                <button
                  type="button"
                  onClick={() => {
                    if (!seriesDeleteBlocked) onDelete('series');
                  }}
                  aria-disabled={seriesDeleteBlocked ? 'true' : undefined}
                  aria-describedby={seriesDeleteBlocked ? seriesWhyId : undefined}
                  title={seriesDeleteBlocked ?? undefined}
                  className="h-9 rounded-lg bg-danger px-3 text-xs font-semibold text-white transition-colors hover:brightness-95 aria-disabled:cursor-not-allowed aria-disabled:opacity-50 aria-disabled:hover:brightness-100 sm:h-8 touch-wide:h-11"
                >
                  {seriesSize && seriesSize > 1 ? t('Entire series ({count})', { count: seriesSize }) : t('Entire series')}
                </button>
              ) : null}
              <button ref={keepRef} type="button" onClick={() => setConfirmingDelete(false)} className="h-9 rounded-lg px-3 text-xs font-medium text-ink-2 transition-colors hover:bg-ground sm:h-8 touch-wide:h-11">
                {t('Cancel')}</button>
              {inSeries && seriesDeleteBlocked ? (
                <span id={seriesWhyId} className="basis-full text-end text-xs text-ink-3">
                  {seriesDeleteBlocked}
                </span>
              ) : null}
            </div>
          ) : (
            // 1.23.2 (owner: "keep it on right align"): Delete task at the far right, its reason just before it
            // (wrapping above it, right-aligned, on a narrow panel).
            <div className="flex flex-wrap items-center justify-end gap-x-2 gap-y-1">
              {deleteBlocked ? (
                <span id={deleteWhyId} className="text-end text-xs text-ink-3">
                  {deleteBlocked}
                </span>
              ) : null}
              <button
                type="button"
                onClick={() => {
                  if (!deleteBlocked) setConfirmingDelete(true);
                }}
                title={deleteBlocked ?? deleteHint?.title(t('Delete task'))}
                aria-keyshortcuts={deleteBlocked ? undefined : deleteHint?.aria}
                aria-disabled={deleteBlocked ? 'true' : undefined}
                aria-describedby={deleteBlocked ? deleteWhyId : undefined}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg px-2 text-xs font-medium text-ink-3 transition-colors hover:bg-danger-soft hover:text-danger aria-disabled:cursor-not-allowed aria-disabled:opacity-60 aria-disabled:hover:bg-transparent aria-disabled:hover:text-ink-3 sm:h-8 touch-wide:h-11"
              >
                <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M6 6v14a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2V6M10 11v6M14 11v6" />
                </svg>
                {t('Delete task')}{deleteBlocked ? null : <ShortcutHint action="delete" />}
              </button>
            </div>
          )}
        </div>
      ) : null}
      {askStep ? (
        <ConfirmDialog
          title={t('Discard your changes?')}
          confirmLabel={t('Discard')}
          keepLabel={t('Keep editing')}
          onConfirm={() => {
            const go = stepTo(askStep);
            setAskStep(null);
            go?.();
          }}
          onClose={() => setAskStep(null)}
        >
          {askStep === 'next' ? t('What you typed in this task hasn’t been saved. It is lost if you open the next task.') : t('What you typed in this task hasn’t been saved. It is lost if you open the previous task.')}
        </ConfirmDialog>
      ) : null}
    </div>
  );
}
