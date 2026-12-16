import type { BulkAction, BulkActionType, BulkResult, BulkSkipped, BulkUndoResult } from '../api/bulk';
import { statusMeta } from './taskStatus';
import { dayText } from './i18n/day-words-l10n';
import { limitReason } from './bulk-selection';
import { msg, plural, t } from './i18n';
import { fmtList } from './i18n/format';

/**
 * Bulk task changes in words and rules the website shows: which actions the bar offers to whom, the
 * confirmation ("Move 12 tasks to Done? 2 will be skipped: …"), the summary ("18 updated · 2 not
 * changed") and Undo's answer ("12 put back · 1 left as it was: changed since").
 */

/** How long the summary offers Undo (the server keeps it a little longer). */
export const BULK_UNDO_SECONDS = 15;

export type BulkBarActionId = BulkActionType | 'merge';

export interface BarAction {
  id: BulkBarActionId;
  label: string;
  /** Shown but unavailable: why (null when it can be used). */
  unavailable: string | null;
}

export interface BarContext {
  /** How many are selected. */
  count: number;
  /** The selected tasks' projects (as known). */
  projectIds: string[];
  /** Some selected task's project isn't known (a task brought back by its id alone). */
  unknownProject: boolean;
  /** An administrator (the work, not settings: Manager View doesn't change it). */
  isAdmin: boolean;
  /** The projects this person runs (the project payload's canManage). */
  managedProjectIds: readonly string[];
  /** Move to another project: today's rule (null: not offered here). */
  move: { canMove: boolean; reason: string | null } | null;
  /** Merge: today's rule (null or show false: not offered). */
  merge: { show: boolean; reason: string | null } | null;
  /** A project's Archived tasks page: archived tasks take only Unarchive, Delete and Duplicate (review M10). */
  archivedView?: boolean;
}

const LABELS: Record<BulkBarActionId, string> = {
  status: msg('Status'),
  priority: msg('Priority'),
  assign: msg('Assign'),
  reassign: msg('Reassign'),
  unassign: msg('Unassign'),
  dueDate: msg('Due date'),
  project: msg('Project'),
  category: msg('Category'),
  guests: msg('Guests'),
  duplicate: msg('Duplicate'),
  archive: msg('Archive'),
  unarchive: msg('Unarchive'),
  delete: msg('Delete'),
  merge: msg('Merge'),
};

/**
 * The bar's actions, in its order. Everyone may try a change (each task is checked on its own, the
 * skipped ones listed after); Archive, Unarchive and Delete are offered only to administrators and the
 * people who run at least one selected task's project (employees never see them, as Merge). Category
 * and Guests need one project; more than 500 tasks (Duplicate: 20) and nothing can be applied.
 */
export function bulkBarActions(ctx: BarContext): BarAction[] {
  const oneProject = ctx.projectIds.length === 1 && !ctx.unknownProject;
  const managed = new Set(ctx.managedProjectIds);
  const runs = ctx.isAdmin || ctx.projectIds.some((id) => managed.has(id));
  const ids: BulkBarActionId[] = [];
  if (ctx.archivedView) {
    // Archived tasks are read-only: copied, unarchived or deleted — never edited.
    ids.push('duplicate');
    if (runs) ids.push('unarchive', 'delete');
  } else {
    ids.push('status', 'priority', 'assign', 'reassign', 'unassign', 'dueDate');
    if (ctx.move) ids.push('project');
    ids.push('category', 'guests', 'duplicate');
    // (Unarchive is on the Archived tasks page: the lists here show live tasks only.)
    if (runs) ids.push('archive', 'delete');
    if (ctx.merge?.show) ids.push('merge');
  }
  return ids.map((id) => {
    const limit = limitReason(ctx.count, id);
    let why: string | null = limit;
    if (!why && id === 'category' && !oneProject) why = t('Select tasks of one project to change their categories.');
    if (!why && id === 'guests' && !oneProject) why = t('Select tasks of one project to add guests.');
    if (!why && id === 'project') why = ctx.move?.canMove ? null : (ctx.move?.reason ?? null);
    if (!why && id === 'merge') why = ctx.merge?.reason ?? null;
    return { id, label: t(LABELS[id]), unavailable: why };
  });
}

/** "Sara", "Sara and Omar", "Sara, Omar and Lina" (Arabic: "سارة وعمر ولينا"). */
export function listNames(names: string[]): string {
  if (names.length <= 1) return names[0] ?? '';
  return fmtList(names);
}

const PRIORITY_WORD = { SUPER_URGENT: msg('Super Urgent'), URGENT: msg('Urgent'), HIGH: msg('High'), NORMAL: msg('Normal'), LOW: msg('Low') } as const;

/** What the confirmation's question needs to name things (people, categories, guests, the project, today). */
export interface ConfirmNames {
  people?: Record<string, string>;
  categories?: Record<string, string>;
  guests?: Record<string, string>;
  projectName?: string;
  /** The company's today ('YYYY-MM-DD'): a date this year says no year. */
  today?: string;
}

/** The confirmation's question: what changes, on how many tasks ("Move 12 tasks to Done?"). */
export function confirmTitle(action: BulkAction, count: number, names: ConfirmNames = {}): string {
  const named = (list: string[] | undefined, from: Record<string, string> | undefined, fallback: string) =>
    listNames((list ?? []).map((id) => from?.[id] ?? fallback));
  const someone = () => t('someone');
  switch (action.type) {
    case 'status':
      return plural(count, { one: 'Move {count} task to {status}?', other: 'Move {count} tasks to {status}?' }, { status: t(statusMeta(action.status).label) });
    case 'priority':
      return plural(count, { one: 'Set the priority of {count} task to {priority}?', other: 'Set the priority of {count} tasks to {priority}?' }, { priority: t(PRIORITY_WORD[action.priority]) });
    case 'assign':
      return plural(count, { one: 'Assign {people} to {count} task?', other: 'Assign {people} to {count} tasks?' }, { people: named(action.userIds, names.people, someone()) });
    case 'reassign':
      return plural(count, { one: 'Reassign {count} task to {people} only?', other: 'Reassign {count} tasks to {people} only?' }, { people: named(action.userIds, names.people, someone()) });
    case 'unassign':
      return action.userIds?.length
        ? plural(count, { one: 'Unassign {people} from {count} task?', other: 'Unassign {people} from {count} tasks?' }, { people: named(action.userIds, names.people, someone()) })
        : plural(count, { one: 'Unassign everyone from {count} task?', other: 'Unassign everyone from {count} tasks?' });
    case 'dueDate': {
      if (action.mode === 'clear') return plural(count, { one: 'Clear the due date of {count} task?', other: 'Clear the due date of {count} tasks?' });
      if (action.mode === 'set') {
        const sameYear = !names.today || action.date.slice(0, 4) === names.today.slice(0, 4);
        return plural(count, { one: 'Set the due date of {count} task to {date}?', other: 'Set the due date of {count} tasks to {date}?' }, { date: dayText(action.date, { year: !sameYear }) });
      }
      const d = Math.abs(action.days);
      const days = action.days > 0 ? plural(d, { one: '{count} day later', other: '{count} days later' }) : plural(d, { one: '{count} day earlier', other: '{count} days earlier' });
      return plural(count, { one: 'Move the due dates of {count} task {days}?', other: 'Move the due dates of {count} tasks {days}?' }, { days });
    }
    case 'project':
      return names.projectName
        ? plural(count, { one: 'Move {count} task to {project}?', other: 'Move {count} tasks to {project}?' }, { project: names.projectName })
        : plural(count, { one: 'Move {count} task to another project?', other: 'Move {count} tasks to another project?' });
    case 'category': {
      const add = named(action.add, names.categories, t('a category'));
      const remove = named(action.remove, names.categories, t('a category'));
      if (add && remove) return plural(count, { one: 'Add {add} and take {remove} off {count} task?', other: 'Add {add} and take {remove} off {count} tasks?' }, { add, remove });
      return add
        ? plural(count, { one: 'Add {add} to {count} task?', other: 'Add {add} to {count} tasks?' }, { add })
        : plural(count, { one: 'Take {remove} off {count} task?', other: 'Take {remove} off {count} tasks?' }, { remove });
    }
    case 'guests': {
      const guests = named(action.add, names.guests, t('a guest'));
      return action.add.length > 1
        ? plural(count, { one: 'Add {guests} to {count} task as guests?', other: 'Add {guests} to {count} tasks as guests?' }, { guests })
        : plural(count, { one: 'Add {guests} to {count} task as a guest?', other: 'Add {guests} to {count} tasks as a guest?' }, { guests });
    }
    case 'duplicate':
      return plural(count, { one: 'Duplicate {count} task?', other: 'Duplicate {count} tasks?' });
    case 'archive':
      return plural(count, { one: 'Archive {count} task?', other: 'Archive {count} tasks?' });
    case 'unarchive':
      return plural(count, { one: 'Unarchive {count} task?', other: 'Unarchive {count} tasks?' });
    case 'delete':
      return plural(count, { one: 'Move {count} task to the Recycle Bin?', other: 'Move {count} tasks to the Recycle Bin?' });
  }
}

/** Ordinary first words a reason may start with: lowered after "2 will be skipped:". */
const ORDINARY = new Set(['you', 'your', 'already', 'task', 'tasks', 'this', 'it', 'its', 'it’s', 'no', 'not', 'the', 'a', 'an', 'only', 'someone', 'changed', 'nothing', 'there', 'there’s']);

/**
 * The server's sentence after a colon: "You can’t …" → "you can’t …". A reason that starts with a name
 * ("Rig 3 is archived…", "Sara isn’t on…") is shown as the server wrote it.
 */
function lowerFirst(s: string): string {
  const first = s.split(/\s/, 1)[0] ?? '';
  return ORDINARY.has(first.toLocaleLowerCase('en')) ? s.charAt(0).toLocaleLowerCase('en') + s.slice(1) : s;
}

/** The skipped tasks grouped by their reason, in the order first met: [reason, how many]. */
function byReason(skipped: BulkSkipped[]): [string, number][] {
  const m = new Map<string, number>();
  for (const s of skipped) m.set(s.reason, (m.get(s.reason) ?? 0) + 1);
  return [...m];
}

/**
 * The confirmation's lines from the dry run: how many will change, how many will be skipped and why
 * ("2 will be skipped: you can’t move tasks in Rig 3."), and the notes ("2 will wait for approval.").
 */
export function confirmLines(result: BulkResult): string[] {
  const lines = [result.changed.length === 0 ? t('Nothing would change.') : plural(result.changed.length, { one: '{count} task will change.', other: '{count} tasks will change.' })];
  for (const [reason, n] of byReason(result.skipped)) lines.push(plural(n, { one: '{count} will be skipped: {reason}', other: '{count} will be skipped: {reason}' }, { reason: lowerFirst(reason) }));
  const notes = new Map<string, { text: string; n: number }>();
  for (const c of result.changed) {
    if (!c.note) continue;
    const had = notes.get(c.note.code);
    notes.set(c.note.code, { text: c.note.text, n: (had?.n ?? 0) + 1 });
  }
  for (const [code, { text, n }] of notes) {
    if (code === 'WAITS_FOR_APPROVAL') lines.push(plural(n, { one: '{count} will wait for approval.', other: '{count} will wait for approval.' }));
    // 1.34.1 (final review, 10 Dec 2026): archiving the newest copy of a repeating task pauses its repeat.
    else if (code === 'REPEAT_PAUSES')
      lines.push(plural(n, { one: '{count} repeats: its repeat stops while it’s archived. Unarchive it to start again.', other: '{count} repeat: their repeats stop while they’re archived. Unarchive them to start again.' }));
    else lines.push(t('{text} ({count}).', { text, count: n }));
  }
  return lines;
}

/** Each action's summary in its own words ("4 copied · 1 not copied"); null: "updated / not changed". */
function doneText(action: BulkActionType, n: number): string {
  switch (action) {
    case 'project':
      return plural(n, { one: '{count} moved', other: '{count} moved' });
    case 'duplicate':
      return plural(n, { one: '{count} copied', other: '{count} copied' });
    case 'delete':
      return plural(n, { one: '{count} moved to the Recycle Bin', other: '{count} moved to the Recycle Bin' });
    case 'archive':
      return plural(n, { one: '{count} archived', other: '{count} archived' });
    case 'unarchive':
      return plural(n, { one: '{count} unarchived', other: '{count} unarchived' });
    default:
      return plural(n, { one: '{count} updated', other: '{count} updated' });
  }
}

function leftText(action: BulkActionType, n: number): string {
  if (action === 'project') return plural(n, { one: '{count} not moved', other: '{count} not moved' });
  if (action === 'duplicate') return plural(n, { one: '{count} not copied', other: '{count} not copied' });
  return plural(n, { one: '{count} not changed', other: '{count} not changed' });
}

/** "18 updated · 2 not changed" (each action in its own words: "4 copied · 1 not copied"). */
export function summaryText(result: BulkResult): string {
  const head = doneText(result.action, result.changed.length);
  return result.skipped.length ? t('{done} · {left}', { done: head, left: leftText(result.action, result.skipped.length) }) : head;
}

/** A skipped task in the summary's list: "RIG-2 Set out" — never naming one the person can't open. */
export function skippedLabel(s: BulkSkipped): string {
  return s.key ? `${s.key} ${s.title ?? ''}`.trim() : t('A task you can’t open');
}

/** Undo's answer: "12 put back · 1 left as it was: changed since". */
export function undoText(result: BulkUndoResult): string {
  const head = plural(result.restored.length, { one: '{count} put back', other: '{count} put back' });
  if (result.skipped.length === 0) return head;
  const why = (s: BulkSkipped) => (s.code === 'CHANGED_SINCE' ? t('changed since') : lowerFirst(s.reason).replace(/[.\s]+$/, ''));
  const groups = new Map<string, number>();
  for (const s of result.skipped) groups.set(why(s), (groups.get(why(s)) ?? 0) + 1);
  const reasons = groups.size === 1 ? [...groups.keys()][0]! : [...groups].map(([w, n]) => t('{count} {reason}', { count: n, reason: w })).join(t('; '));
  const n = result.skipped.length;
  const left = plural(n, { one: '{count} left as it was: {reasons}', other: '{count} left as they were: {reasons}' }, { reasons });
  return t('{done} · {left}', { done: head, left });
}

/**
 * The tasks a live `task:*` event is about: a bulk change sends one event per project naming its tasks
 * in `ids` (and no `id`); a single change names its task in `id`.
 */
export function taskIdsOfLiveEvent(payload: unknown): string[] {
  if (!payload || typeof payload !== 'object') return [];
  const p = payload as { id?: unknown; ids?: unknown };
  if (Array.isArray(p.ids)) return p.ids.filter((x): x is string => typeof x === 'string');
  return typeof p.id === 'string' ? [p.id] : [];
}
