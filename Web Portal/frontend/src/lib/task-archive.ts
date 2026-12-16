import { create } from 'zustand';
import { msg, t } from './i18n';
import { dayKeyIn, instantDayText } from './i18n/day-words-l10n';
import { isProjectArchived } from './project-archive';
import type { RecurrenceRule } from './recurrence';

/**
 * Task archive (bulk lane; owner, 10 Nov 2026: "hide but keep"). An archived task is read-only and out of
 * every board and list; search still finds it, its project's "Archived tasks" list shows it, and Unarchive
 * brings it back. Administrators and the people who run its project archive and unarchive (the server
 * checks too); a task of an archived project can't be either until the project is reopened.
 */

/** The words of a task that can't be changed while archived (the server's own, 409 TASK_ARCHIVED). */
export const TASK_ARCHIVED_TEXT = msg('This task is archived — unarchive it first.');

/** "3 Nov" this year, "3 Nov 2025" another — in the company's time zone. */
export function archivedDay(at: string, timeZone: string, now: Date = new Date()): string {
  const d = new Date(at);
  if (Number.isNaN(d.getTime())) return '';
  const sameYear = dayKeyIn(d, timeZone).slice(0, 4) === dayKeyIn(now, timeZone).slice(0, 4);
  return instantDayText(d, timeZone, { year: !sameYear });
}

/** The panel's banner: "Archived on 3 Nov by Ali — read-only" (who, when known). */
export function archivedBannerText(task: { archivedAt?: string | null }, byName: string | null | undefined, timeZone: string, now: Date = new Date()): string {
  if (!task.archivedAt) return '';
  const day = archivedDay(task.archivedAt, timeZone, now);
  if (day && byName) return t('Archived on {day} by {name} — read-only', { day, name: byName });
  if (day) return t('Archived on {day} — read-only', { day });
  if (byName) return t('Archived by {name} — read-only', { name: byName });
  return t('Archived — read-only');
}

/** A list row's line: "Archived 3 Nov by Ali". */
export function archivedLine(task: { archivedAt?: string | null }, byName: string | null | undefined, timeZone: string, now: Date = new Date()): string {
  if (!task.archivedAt) return '';
  const day = archivedDay(task.archivedAt, timeZone, now);
  if (day && byName) return t('Archived {day} by {name}', { day, name: byName });
  if (day) return t('Archived {day}', { day });
  if (byName) return t('Archived by {name}', { name: byName });
  return t('Archived');
}

/**
 * May this person archive / unarchive the project's tasks? Administrators and whoever runs it (the
 * project's `canManage`), never in an archived project (the server refuses: reopen it first).
 */
export function mayArchiveTasks(opts: { isAdmin: boolean; project?: { canManage?: boolean; status: string; archived?: boolean } | null }): boolean {
  const { isAdmin, project } = opts;
  if (!project || isProjectArchived(project)) return false;
  return isAdmin || project.canManage === true;
}

/** The notice after an archive: "RIG-12 archived" with Undo (the app shell shows it: ArchiveUndoToast). */
export interface ArchiveNotice {
  text: string;
  taskId: string;
  key: string;
}

export const useArchiveNotice = create<{ notice: ArchiveNotice | null }>(() => ({ notice: null }));

/** 1.34.1 (final review, 10 Dec 2026): what archiving the newest copy of a repeating task does (row 47's pause). */
export const ARCHIVE_PAUSES_REPEAT_TEXT = msg('Its repeat stops while it’s archived. Unarchive it to start again.');

export function showArchiveNotice(task: { id: string; key: string; recurrenceRule?: RecurrenceRule | null }): void {
  // 1.34.1 (final review, 10 Dec 2026): the task that carries the repeat (its newest copy) makes no copies while
  // it is archived — say so, so the pause is never a surprise.
  const repeats = !!task.recurrenceRule && !task.recurrenceRule.paused;
  const archived = t('{key} archived', { key: task.key });
  const text = repeats ? t('{first}. {second}', { first: archived, second: t(ARCHIVE_PAUSES_REPEAT_TEXT) }) : archived;
  useArchiveNotice.setState({ notice: { text, taskId: task.id, key: task.key } });
}

export function clearArchiveNotice(): void {
  useArchiveNotice.setState({ notice: null });
}

/** The query key of a project's Archived tasks list. */
export const archivedTasksKey = (projectId: string) => ['project-archived-tasks', projectId] as const;
