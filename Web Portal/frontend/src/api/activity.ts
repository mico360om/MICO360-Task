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

const withKind = (params: URLSearchParams, kind?: ActivityKind | '') => {
  if (kind) params.set('kind', kind);
  return params;
};

export function activityApi(client: ApiClient) {
  return {
    recent: () => client.get<{ data: ApiActivity[] }>('/activity').then((r) => r.data),
    /** The calendar: changes per day from `from` to `to` ('YYYY-MM-DD', both included). */
    days: (from: string, to: string, kind?: ActivityKind | '') =>
      client.get<{ data: ActivityDayCount[] }>(`/activity?${withKind(new URLSearchParams({ from, to }), kind)}`).then((r) => r.data),
    /** One day's changes, 100 at a time; `before`: the `next` of the page before. */
    day: (day: string, opts: { kind?: ActivityKind | ''; before?: string | null } = {}) => {
      const params = withKind(new URLSearchParams({ day }), opts.kind);
      if (opts.before) params.set('before', opts.before);
      return client.get<ActivityDayPage>(`/activity?${params}`);
    },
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
