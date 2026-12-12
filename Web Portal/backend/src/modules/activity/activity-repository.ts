export interface ActivityRecord {
  id: string;
  taskId: string | null;
  projectId: string | null;
  userId: string;
  action: string;
  meta: unknown;
  createdAt: Date;
  /** Offline app: when a change made offline reached the server (createdAt is when it was made); null = made online. */
  sentAt?: Date | null;
  /** The user who performed the action (joined on list; the feed's "who"), with their photo (null: initials). */
  actor?: { id: string; name: string; avatarUrl?: string | null } | null;
  /** The task the action was on (joined on list). */
  task?: { id: string; key: string; title: string } | null;
  /** The project the action was in (joined on list). */
  project?: { id: string; name: string } | null;
  /**
   * Sign in as (12 Dec 2026): the administrator who made the change while signed in as `userId`, and (a task's
   * history) their name. Administrators only: the routes take it out for everyone else (the person isn't told).
   */
  actedById?: string | null;
  actedBy?: { id: string; name: string } | null;
}

export interface CreateActivityData {
  taskId?: string | null;
  projectId?: string | null;
  userId: string;
  action: string;
  meta?: unknown;
  /** Offline app: when the change was made (default now) and when it was sent. */
  createdAt?: Date;
  sentAt?: Date | null;
}

/** Which changes a calendar question covers: these projects (`null` = an administrator's, unscoped) and, with a filter, these actions. */
export interface ActivityScope {
  projectIds: string[] | null;
  actions?: string[] | null;
}

/** 1.34.1 (review 7 Dec 2026, row 50): how many of a task's history lines come at a time (newest first). */
export const TASK_PAGE = 100;

export interface ActivityRepository {
  create(data: CreateActivityData): Promise<ActivityRecord>;
  /**
   * A task's history, newest first, `limit` lines (default TASK_PAGE) at a time; `before` = the last line of the
   * page before (1.34.1, row 50: older lines were never reachable). Ordered by time, then id.
   */
  listForTask(taskId: string, page?: { limit?: number; before?: string | null }): Promise<ActivityRecord[]>;
  /**
   * The newest activity, newest first. With `projectIds`, only activity in those projects — the
   * filter runs in the query, before the limit, so quiet projects still fill their feed.
   */
  listRecent(limit?: number, projectIds?: string[] | null): Promise<ActivityRecord[]>;
  /** When each change in the scope happened, from `from` up to (not including) `to` — the calendar counts them per day. */
  timesBetween(from: Date, to: Date, scope: ActivityScope): Promise<Date[]>;
  /**
   * The changes in the scope from `from` up to `to`, newest first (ties by id), at most `limit`;
   * `before`: carry on after that change (the last one already shown).
   */
  listBetween(from: Date, to: Date, scope: ActivityScope, page: { limit: number; before?: string | null }): Promise<ActivityRecord[]>;
}
