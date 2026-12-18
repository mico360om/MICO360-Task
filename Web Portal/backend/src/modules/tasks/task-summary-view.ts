import type { TaskRecord } from './task-repository';

/**
 * Speed (Dec 2026): the project page's Overview — its tiles, Work done, milestones, deadlines, who has what, tasks by
 * status, priority and category — reads only these fields of each task. `GET /tasks?view=summary` answers them
 * alone (about a third of the full rows: no description, counts, contacts, fields or history), so a big project's
 * Overview no longer downloads every task in full. Every other view (and any client that doesn't ask) gets full rows.
 */
export const SUMMARY_FIELDS = [
  'id', 'key', 'title', 'projectId', 'columnId', 'columnCategory', 'columnHidden', 'position', 'priority',
  'startDate', 'dueDate', 'boardDate', 'completedAt', 'isMilestone', 'weight', 'needsApproval', 'approvalRequestedAt',
  'archivedAt', 'assignees', 'categories',
] as const;

export type TaskSummaryRow = Partial<Pick<TaskRecord, (typeof SUMMARY_FIELDS)[number] & keyof TaskRecord>>;

export function summaryRows(rows: readonly TaskRecord[]): TaskSummaryRow[] {
  return rows.map((row) => {
    const out: Record<string, unknown> = {};
    const source = row as unknown as Record<string, unknown>;
    for (const field of SUMMARY_FIELDS) if (field in source) out[field] = source[field];
    return out as TaskSummaryRow;
  });
}
