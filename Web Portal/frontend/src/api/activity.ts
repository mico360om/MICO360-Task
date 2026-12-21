import type { ApiClient } from '../lib/api-client';

export interface ApiActivity {
  id: string;
  taskId: string | null;
  projectId: string | null;
  userId: string;
  action: string;
  createdAt: string;
  /** Action details (e.g. { from, to } for a move, { assignee } for an assignment). */
  meta?: Record<string, unknown> | null;
  /** The user who performed the action (the feed's "who"), with their photo (null or left out: initials). */
  actor?: { id: string; name: string; avatarUrl?: string | null } | null;
  /** The task the action was on. */
  task?: { id: string; key: string; title: string } | null;
  /** The project the action was in. */
  project?: { id: string; name: string } | null;
  /**
   * Sign in as (12 Dec 2026): the administrator who made the change while signed in as the person. The server sends
   * it to administrators only (everyone else sees the change as the person's).
   */
  actedBy?: { id: string; name: string } | null;
}

/** The line's "who": the person, and "(by Admin X)" when an administrator made it signed in as them (administrators only). */
export function activityActorName(a: Pick<ApiActivity, 'actor' | 'actedBy'>, fallback: string): string {
  const who = a.actor?.name ?? fallback;
  return a.actedBy ? `${who} (by ${a.actedBy.name})` : who;
}

/** 1.34.1 (row 50): how many of a task's history lines the server sends at a time (its TASK_PAGE). */
export const TASK_ACTIVITY_PAGE = 100;

/** The Activity filters the server applies too (Completed also takes in reopenings and approvals). */
export type ActivityKind = 'CREATED' | 'MOVED' | 'COMPLETED' | 'ASSIGNED';

/** How many changes fell on a day (the site's days); days with none are left out. */
export interface ActivityDayCount {
  day: string;
  count: number;
}

/** One day's changes, newest first; `next`: where the next 100 start (null: that was all). */
export interface ActivityDayPage {
  data: ApiActivity[];
  next: string | null;
}

export type ActivityStatusFilter = 'BACKLOG' | 'TODO' | 'IN_PROGRESS' | 'BLOCKED' | 'REVIEW' | 'DONE' | 'OVERDUE';
/** The page's filters: a kind of change, one project, one person's own changes, departments ('a,none'), the task's status now, words. */
export interface ActivityFilters {
  kind?: ActivityKind | '';
  projectId?: string;
  userId?: string;
  departmentIds?: string;
  status?: ActivityStatusFilter | '';
  q?: string;
}
/**
 * A period's figures (21 Dec 2026). `completed` leaves reopenings out; `tasks` = different tasks, as the Tasks view
 * lists; `overdue` = of those, late now. The counts by kind leave the kind filter out, the rest follow every filter.
 */
export interface ActivityFiguresData {
  changes: number;
  tasks: number;
  created: number;
  completed: number;
  moved: number;
  assigned: number;
  reopened: number;
  other: number;
  overdue: number;
}
export type ActivityProject = { id: string; name: string; code: string; icon: string | null; color: string; imageUrl: string | null };
export type ActivityInsight =
  | { code: 'OVERDUE'; count: number; of: number }
  | { code: 'MORE_FINISHED' | 'MORE_CREATED'; completed: number; created: number }
  | { code: 'QUIET_PROJECTS'; count: number; of: number; names: string[] }
  | { code: 'BUSIEST_DAY'; day: string; count: number };
/** The page's dashboard for a period: its figures, the same for as many days before, and what they are made of. */
export interface ActivityOverview {
  figures: ActivityFiguresData;
  previous: Omit<ActivityFiguresData, 'overdue'>;
  days: ActivityDayCount[];
  statuses: { category: string; tasks: number }[];
  projects: { project: ActivityProject | null; changes: number }[];
  insights: ActivityInsight[];
}
/** A task that changed in a period: what it is now, how many changes it had, and the latest of them. */
export interface ActivityTaskRow {
  task: {
    id: string;
    key: string;
    title: string;
    priority: 'LOW' | 'NORMAL' | 'HIGH' | 'URGENT' | 'SUPER_URGENT';
    dueDate: string | null;
    completedAt: string | null;
    approvalRequestedAt: string | null;
    archived: boolean;
    status: { name: string; category: string };
    assignees: { id: string; name: string; avatarUrl: string | null }[];
    project: ActivityProject;
  };
  changes: number;
  latest: ApiActivity;
}
export interface ActivityTasksPage {
  data: ActivityTaskRow[];
  next: string | null;
  total: number;
}

/** The query string of these settings, the empty ones left out. */
const query = (settings: Record<string, string | null | undefined>) => {
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(settings)) if (v) params.set(k, v);
  return params.toString();
};

export function activityApi(client: ApiClient) {
  return {
    /** The newest 50 (the Dashboard). */
    recent: () => client.get<{ data: ApiActivity[] }>('/activity').then((r) => r.data),
    /** The list, newest first, 50 at a time; with `taskId`, `from` and `to`: one task's changes in a period. */
    feed: (opts: ActivityFilters & { taskId?: string; from?: string; to?: string; before?: string | null } = {}) => {
      const q = query({ ...opts });
      return client.get<ActivityDayPage>(`/activity/feed${q ? `?${q}` : ''}`);
    },
    /** The dashboard from `from` to `to` ('YYYY-MM-DD', company days, both included). */
    summary: (from: string, to: string, f: ActivityFilters = {}) => client.get<{ data: ActivityOverview }>(`/activity/summary?${query({ from, to, ...f })}`).then((r) => r.data),
    /** The tasks that changed from `from` to `to`, the latest change first, 25 at a time. */
    tasks: (from: string, to: string, f: ActivityFilters & { cursor?: string | null } = {}) => client.get<ActivityTasksPage>(`/activity/tasks?${query({ from, to, ...f })}`),
    /** Who made the changes this person can see (the last year), by name. */
    people: () => client.get<{ data: { id: string; name: string }[] }>('/activity/people').then((r) => r.data),
    /** The calendar: changes per day from `from` to `to` ('YYYY-MM-DD', both included). */
    days: (from: string, to: string, f: ActivityFilters = {}) =>
      client.get<{ data: ActivityDayCount[] }>(`/activity?${query({ from, to, ...f })}`).then((r) => r.data),
    /** One day's changes, 100 at a time; `before`: the `next` of the page before. */
    day: (day: string, opts: ActivityFilters & { before?: string | null } = {}) => client.get<ActivityDayPage>(`/activity?${query({ day, ...opts })}`),
    /** Activity history for a single task (newest first) — its newest TASK_ACTIVITY_PAGE lines. */
    forTask: (taskId: string) => client.get<{ data: ApiActivity[] }>(`/tasks/${taskId}/activity`).then((r) => r.data),
    /**
     * 1.34.1 (review 7 Dec 2026, row 50): an older page of a task's history ("Show older"): the lines before
     * `before` (the last one shown); `next` = where the page after starts (null: that was all).
     */
    forTaskPage: (taskId: string, before: string) =>
      client.get<ActivityDayPage>(`/tasks/${taskId}/activity?${new URLSearchParams({ before })}`),
  };
}
