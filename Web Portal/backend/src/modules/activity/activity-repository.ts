import type { PersonSummary } from '../../lib/person-summary';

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
  /** Only what this person did themselves (a line an automatic rule wrote is nobody's, as in the reports). */
  userId?: string | null;
  /** Only this task's changes. */
  taskId?: string | null;
}

/** The Activity page's figures for a period (21 Dec 2026): counted by the database, over the feed's own lines. */
export interface ActivitySummary {
  /** Every line. */
  changes: number;
  /** Different tasks with at least one line — the Tasks view's rows (never a deleted task). */
  tasks: number;
  created: number;
  /** Finished, or approved as finished. A reopening is not counted (the Completed filter shows those too). */
  completed: number;
  moved: number;
  assigned: number;
}
export const NO_ACTIVITY: Readonly<ActivitySummary> = { changes: 0, tasks: 0, created: 0, completed: 0, moved: 0, assigned: 0 };

/** A task that changed in a period, as the Tasks view shows it. */
export interface ActivityTask {
  id: string;
  key: string;
  title: string;
  priority: string;
  dueDate: Date | null;
  completedAt: Date | null;
  approvalRequestedAt: Date | null;
  archived: boolean;
  status: { name: string; category: string };
  assignees: PersonSummary[];
  project: { id: string; name: string; code: string; icon: string | null; color: string; imageUrl: string | null };
}
export interface ActivityTaskRow {
  task: ActivityTask;
  /** How many changes in the scope it had. */
  changes: number;
  /** The newest of them. */
  latest: ActivityRecord;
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
   * `before`: carry on after that change (the last one already shown). A `null` end is open (the whole list).
   */
  listBetween(from: Date | null, to: Date | null, scope: ActivityScope, page: { limit: number; before?: string | null }): Promise<ActivityRecord[]>;
  /** The figures for a period. */
  summarize(from: Date, to: Date, scope: ActivityScope): Promise<ActivitySummary>;
  /**
   * The tasks with a change in the scope, the latest change first (ties by task id), at most `limit`, after `after`;
   * and how many there are in all. Never a deleted (or merged) task, nor one that is now in a project outside the scope.
   */
  tasksBetween(from: Date, to: Date, scope: ActivityScope, page: { limit: number; after?: { at: Date; taskId: string } | null }): Promise<{ rows: ActivityTaskRow[]; total: number }>;
  /** Who made the changes in the scope since then, by name (for the person filter). */
  peopleSince(from: Date, scope: ActivityScope): Promise<{ id: string; name: string }[]>;
}
