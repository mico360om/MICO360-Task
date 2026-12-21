import type { QueryClient } from '@tanstack/react-query';
import { PROJECTS_OVERVIEW_KEY } from '../api/projects';
import { TIMELINE_ROOT } from '../api/planning';
import { BOOKMARKS_KEY } from '../api/bookmarks';
import { STARRED_KEY } from '../api/starred';

/**
 * Every cached query that shows task data somewhere in the app: the board, My Tasks, the calendar,
 * the dashboard (all tasks + activity), project pages (task list, stats), search results, the open
 * drawer and the admin reports. One list so no task change can leave a view stale.
 */
export const TASK_QUERY_ROOTS = [
  'board',
  'my-tasks',
  'tasks',
  'project-tasks',
  'calendar-tasks',
  'calendar',
  'task',
  'assignees',
  'task-activity',
  'activity',
  'search',
  'report-status',
  'report-projects',
  'report-workload',
  'report-completion',
  'report-timeseries',
  // The Workload page counts open tasks due each day and overdue ones.
  'workload',
  // A project's Inspections tab lists its due checks and schedules (tasks that carry a form).
  'project-inspections',
  // The To approve list and the Dashboard's approvals card (tasks waiting for approval).
  'approvals',
  // 1.23.4: the Dashboard's My Priorities Today.
  'dashboard-priorities',
  // 1.23.5: a project's health, Next actions and Recent activity (its Overview tab).
  'project-health',
  'project-next-actions',
  'project-activity',
  // 1.23.3: My Tasks' "Checklist items for me" (a finished task's items leave it).
  'my-checklist-items',
  // Task archive: a project's Archived tasks list (and the project page's figures that count its archived Done tasks).
  'project-archived-tasks',
  // 1.34.1 (review 7 Dec 2026, rows 10 + 28): the Management page (overview + its task lists), the KPI pages
  // (Performance, project and management KPIs) and the full search results list tasks under their own roots.
  'management',
  'kpis',
  'search-all',
] as const;

/** Views under another root that count tasks: the Projects page's card figures (open, overdue, next due…) and the Timeline's. */
// 1.34.1 (review 7 Dec 2026, row 28): the Bookmarks lists show a task's title and status. A task's own bookmark
// ids (['bookmarks', 'ids', …]) don't change with the task, so only the lists are named.
// Starred items: the ids too — a merge moves a star to the kept task, a task put back shows it again.
export const TASK_FIGURE_KEYS: readonly (readonly string[])[] = [PROJECTS_OVERVIEW_KEY, TIMELINE_ROOT, [...BOOKMARKS_KEY, 'list'], [...STARRED_KEY]];

/** Refresh every task-related view after any task mutation (create, edit, move, assign, delete…). */
export function invalidateTaskQueries(qc: QueryClient): Promise<void> {
  const keys = [...TASK_QUERY_ROOTS.map((root) => [root]), ...TASK_FIGURE_KEYS.map((k) => [...k])];
  return Promise.all(keys.map((queryKey) => qc.invalidateQueries({ queryKey }))).then(() => undefined);
}
