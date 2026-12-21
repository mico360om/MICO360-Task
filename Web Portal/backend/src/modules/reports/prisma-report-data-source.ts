import type { PrismaClient } from '@prisma/client';
import { Prisma } from '@prisma/client';
import type { ReportDataSource, ReportScope } from './report-service';
import { STAFF_ONLY_WHERE } from '../clients/client-kind';
import { effectiveWeight, weightDefaultsOf } from '../project-health/completion';
import { guestLabel } from '../tasks/guest-contacts';

/** Speed (Dec 2026, audit fix 5): the report's scope as conditions — the viewer's projects, the project, the person, the period. */
function scopeWhere(scope?: ReportScope): Prisma.TaskWhereInput[] {
  if (!scope) return [];
  const and: Prisma.TaskWhereInput[] = [];
  if (scope.projectIds) and.push({ projectId: { in: scope.projectIds } });
  if (scope.projectId) and.push({ projectId: scope.projectId });
  if (scope.userId) and.push({ assignees: { some: { userId: scope.userId } } });
  if (scope.createdBefore) and.push({ createdAt: { lt: scope.createdBefore } });
  // A task finished before the period doesn't count; one without a completion time is kept (it may sit in a Done
  // column, whose last change then stands in — the rules decide).
  if (scope.doneSince) and.push({ OR: [{ completedAt: null }, { completedAt: { gte: scope.doneSince } }] });
  return and;
}

export function createPrismaReportDataSource(prisma: PrismaClient): ReportDataSource {
  return {
    async getTasks(scope?: ReportScope) {
      const tasks = await prisma.task.findMany({
        // Exclude tasks of soft-deleted projects too, otherwise a deleted project's tasks keep
        // inflating the dashboard totals/overdue and add an orphan bar to project completion.
        // Speed (Dec 2026): narrowed by the report's scope (a superset of what counts — report-service scopeOf).
        where: { deletedAt: null, project: { is: { deletedAt: null } }, AND: scopeWhere(scope) },
        include: {
          // 1.23.5: how the project counts completion, and its default weights.
          project: { select: { name: true, completionMode: true, weightUrgent: true, weightHigh: true, weightNormal: true, weightLow: true } },
          column: { select: { category: true, name: true } },
          assignees: { select: { userId: true } },
          // 1.24: its guests and categories (the task list exports).
          externalContacts: { select: { name: true, company: true }, orderBy: { position: 'asc' } },
          categories: { select: { category: { select: { name: true, position: true } } } },
          // Custom task fields: its values of live fields (the task list exports).
          fieldValues: { where: { field: { archivedAt: null } }, select: { value: true, field: { select: { name: true, type: true, currency: true, position: true } } } },
        },
      });
      // 1.23.1: the main task's row says which tasks were merged into it.
      // The merged tasks themselves (merges are few) — never every task's id in one IN (…) list.
      const merged = await prisma.task.findMany({ where: { mergedIntoId: { not: null } }, select: { key: true, mergedIntoId: true }, orderBy: [{ mergedAt: 'asc' }, { key: 'asc' }] });
      const mergedFrom = new Map<string, string[]>();
      for (const m of merged) mergedFrom.set(m.mergedIntoId!, [...(mergedFrom.get(m.mergedIntoId!) ?? []), m.key]);
      return tasks.map((t) => ({
        id: t.id,
        projectId: t.projectId,
        projectName: t.project.name,
        columnCategory: t.column.category,
        createdAt: t.createdAt,
        dueDate: t.dueDate,
        // Older rows can sit in a DONE column without a completion time (created straight into
        // Done, or moved there via an edit); their last update is the best stand-in, so the trend
        // and the snapshot reports agree they are done.
        completedAt: t.completedAt ?? (t.column.category === 'DONE' ? t.updatedAt : null),
        assigneeIds: t.assignees.map((a) => a.userId),
        key: t.key,
        title: t.title,
        priority: t.priority,
        columnName: t.column.name,
        approvalRequestedAt: t.approvalRequestedAt,
        weight: effectiveWeight(t, weightDefaultsOf(t.project)),
        byWeight: t.project.completionMode === 'WEIGHT',
        ...(mergedFrom.has(t.id) ? { mergedFrom: mergedFrom.get(t.id) } : {}),
        guests: t.externalContacts.map(guestLabel),
        // Task archive: reports leave it out unless "Include archived" is ticked.
        archivedAt: t.archivedAt,
        categories: t.categories.map((c) => c.category).sort((a, b) => a.position - b.position || a.name.localeCompare(b.name, 'en')).map((c) => c.name),
        fields: t.fieldValues.map((v) => ({ ...v.field, value: v.value })),
      }));
    },
    /**
     * Activity count (21 Dec 2026): the Activity page's lines (never a deleted project's), counted in the database by
     * project and person. A rule's lines have no person: the page names the rule, not the administrator it acted as.
     */
    async getActivity(scope) {
      if (scope.projectIds && scope.projectIds.length === 0) return [];
      const and: Prisma.Sql[] = [scope.projectIds ? Prisma.sql`p.id IN (${Prisma.join(scope.projectIds)}) AND p.deletedAt IS NULL` : Prisma.sql`(a.projectId IS NULL OR p.deletedAt IS NULL)`];
      if (scope.userId) and.push(Prisma.sql`a.userId = ${scope.userId}`);
      if (scope.from) and.push(Prisma.sql`a.createdAt >= ${scope.from}`);
      if (scope.before) and.push(Prisma.sql`a.createdAt < ${scope.before}`);
      const rows = await prisma.$queryRaw<Array<{ projectId: string | null; userId: string; byRule: number | bigint; n: number | bigint }>>`
        SELECT x.projectId, x.userId, x.byRule, COUNT(*) AS n
        FROM (
          SELECT a.projectId, a.userId, (JSON_EXTRACT(a.meta, '$.byRule.id') IS NOT NULL) AS byRule
          FROM task_activity a LEFT JOIN projects p ON p.id = a.projectId
          WHERE ${Prisma.join(and, ' AND ')}
        ) x
        GROUP BY x.projectId, x.userId, x.byRule`;
      return rows
        .map((r) => ({ projectId: r.projectId, userId: Number(r.byRule) ? null : r.userId, count: Number(r.n) }))
        .filter((r) => !scope.userId || r.userId !== null);
    },
    async getUsers() {
      // 1.23: client accounts are never a row of the staff reports.
      const users = await prisma.user.findMany({ where: { deletedAt: null, ...STAFF_ONLY_WHERE }, select: { id: true, username: true, firstName: true, lastName: true } });
      return users.map((u) => ({ id: u.id, username: u.username, name: [u.firstName, u.lastName].filter(Boolean).join(' ').trim() || u.username }));
    },
  };
}
