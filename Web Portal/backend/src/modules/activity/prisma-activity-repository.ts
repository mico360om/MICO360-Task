import { Prisma, type PrismaClient } from '@prisma/client';
import type { ActivityRecord, ActivityRepository, ActivityScope, CreateActivityData } from './activity-repository';
import { PERSON_SUMMARY_SELECT, personSummary, photoOf } from '../../lib/person-summary';
import { NO_ACTIVITY, TASK_PAGE } from './activity-repository';

// Join the actor + task + project so the feed reads as "who did what to which task" (no N+1).
const withContext = {
  user: { select: { ...PERSON_SUMMARY_SELECT, roles: { select: { role: { select: { name: true } } } } } },
  task: { select: { id: true, key: true, title: true } },
  project: { select: { id: true, name: true } },
} as const;

type Row = Prisma.ActivityGetPayload<{ include: typeof withContext }>;
const displayName = (u: { firstName: string | null; lastName: string | null; username: string }) =>
  [u.firstName, u.lastName].filter(Boolean).join(' ') || u.username;

/** As the feed names them: a client account says so. */
const actorName = (u: { firstName: string | null; lastName: string | null; username: string; roles: { role: { name: string } }[] }) =>
  u.roles.some((r) => r.role.name === 'CLIENT') ? `${displayName(u)} (client)` : displayName(u);

/** Automatic rules (15 Dec 2026): a line a rule wrote names the rule, not the administrator it acted as. */
export function ruleOfMeta(meta: unknown): { id: string; name: string } | null {
  const r = meta && typeof meta === 'object' ? (meta as { byRule?: unknown }).byRule : null;
  if (!r || typeof r !== 'object') return null;
  const { id, name } = r as { id?: unknown; name?: unknown };
  return typeof id === 'string' && typeof name === 'string' ? { id, name } : null;
}

function toRecord(a: Row): ActivityRecord {
  const rule = ruleOfMeta(a.meta);
  return {
    id: a.id,
    taskId: a.taskId,
    projectId: a.projectId,
    userId: a.userId,
    action: a.action,
    meta: a.meta,
    createdAt: a.createdAt,
    sentAt: a.sentAt,
    actedById: a.actedById ?? null,
    // 1.23: a client account's line reads "Fatma Al Harthy (client)" in the team's history.
    // Avatar hotfix (owner, 10 Nov): the line's face is their photo (null: initials), read with the row.
    actor: rule ? { id: `rule:${rule.id}`, name: `Automatic rule: ${rule.name}`, avatarUrl: null } : a.user ? { id: a.user.id, name: actorName(a.user), avatarUrl: photoOf(a.user.avatarUrl) } : null,
    task: a.task ? { id: a.task.id, key: a.task.key, title: a.task.title } : null,
    project: a.project ? { id: a.project.id, name: a.project.name } : null,
  };
}

/** Sign in as: the names of the administrators who made some of these changes as someone (one read, only when any did). */
async function withActedByNames(prisma: PrismaClient, records: ActivityRecord[]): Promise<ActivityRecord[]> {
  const ids = [...new Set(records.map((r) => r.actedById).filter((id): id is string => !!id))];
  if (ids.length === 0) return records;
  const people = await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, firstName: true, lastName: true, username: true } });
  const names = new Map(people.map((p) => [p.id, displayName(p)]));
  return records.map((r) => (r.actedById ? { ...r, actedBy: { id: r.actedById, name: names.get(r.actedById) ?? 'An administrator' } } : r));
}

/**
 * The rows a scope covers between two instants: in those projects (an administrator: any, or none)
 * and never in a deleted project — the same rule as the feed — and, with a filter, those actions.
 */
function between(from: Date | null, to: Date | null, scope: ActivityScope): Prisma.ActivityWhereInput {
  return {
    ...(from || to ? { createdAt: { ...(from ? { gte: from } : {}), ...(to ? { lt: to } : {}) } } : {}),
    ...(scope.taskId ? { taskId: scope.taskId } : {}),
    // One person's own changes: a line an automatic rule wrote as them names the rule, so it isn't theirs.
    ...(scope.userId ? { userId: scope.userId, meta: { path: '$.byRule.id', equals: Prisma.DbNull } } : {}),
    ...(scope.projectIds
      ? { projectId: { in: scope.projectIds }, project: { is: { deletedAt: null } } }
      : { OR: [{ projectId: null }, { project: { is: { deletedAt: null } } }] }),
    ...(scope.actions ? { action: { in: scope.actions } } : {}),
  };
}

/**
 * The same rows for the counts, in SQL (as the reports' activity count): `a` the lines, `p` their project, `t` their
 * task and `tp` the project it is in now. shownTask: a task the Tasks view may list — there, not deleted or merged,
 * and in a project of the scope today.
 */
const FROM_LINES = Prisma.sql`task_activity a LEFT JOIN projects p ON p.id = a.projectId LEFT JOIN tasks t ON t.id = a.taskId LEFT JOIN projects tp ON tp.id = t.projectId`;
const NOT_A_RULE = Prisma.sql`JSON_EXTRACT(a.meta, '$.byRule.id') IS NULL`;
function linesWhere(from: Date, to: Date | null, scope: ActivityScope): Prisma.Sql {
  const and: Prisma.Sql[] = [Prisma.sql`a.createdAt >= ${from}`];
  if (to) and.push(Prisma.sql`a.createdAt < ${to}`);
  and.push(scope.projectIds ? Prisma.sql`p.id IN (${Prisma.join(scope.projectIds)}) AND p.deletedAt IS NULL` : Prisma.sql`(a.projectId IS NULL OR p.deletedAt IS NULL)`);
  if (scope.actions) and.push(Prisma.sql`a.action IN (${Prisma.join(scope.actions)})`);
  if (scope.taskId) and.push(Prisma.sql`a.taskId = ${scope.taskId}`);
  if (scope.userId) and.push(Prisma.sql`a.userId = ${scope.userId} AND ${NOT_A_RULE}`);
  return Prisma.join(and, ' AND ');
}
const shownTask = (scope: ActivityScope): Prisma.Sql =>
  Prisma.sql`t.id IS NOT NULL AND t.deletedAt IS NULL AND tp.deletedAt IS NULL${scope.projectIds ? Prisma.sql` AND tp.id IN (${Prisma.join(scope.projectIds)})` : Prisma.empty}`;

const TASK_ROW = {
  id: true, key: true, title: true, priority: true, dueDate: true, completedAt: true, approvalRequestedAt: true, archivedAt: true,
  column: { select: { name: true, category: true } },
  assignees: { select: { user: { select: PERSON_SUMMARY_SELECT } } },
  project: { select: { id: true, name: true, code: true, icon: true, color: true, imageUrl: true } },
} as const;
type Count = number | bigint;

export function createPrismaActivityRepository(prisma: PrismaClient): ActivityRepository {
  return {
    async create(data: CreateActivityData) {
      const a = await prisma.activity.create({
        data: {
          userId: data.userId,
          action: data.action,
          taskId: data.taskId ?? undefined,
          projectId: data.projectId ?? undefined,
          meta: (data.meta as Prisma.InputJsonValue) ?? undefined,
          ...(data.createdAt ? { createdAt: data.createdAt } : {}),
          ...(data.sentAt ? { sentAt: data.sentAt } : {}),
        },
      });
      return { id: a.id, taskId: a.taskId, projectId: a.projectId, userId: a.userId, action: a.action, meta: a.meta, createdAt: a.createdAt, sentAt: a.sentAt };
    },
    async listForTask(taskId, page = {}) {
      // 1.34.1 (review 7 Dec 2026, row 50): a page at a time, carrying on after the last line shown (`before`):
      // older, or as old with a smaller id — a stable order, so "Show older" never skips or repeats a line.
      const last = page.before ? await prisma.activity.findFirst({ where: { id: page.before, taskId }, select: { id: true, createdAt: true } }) : null;
      if (page.before && !last) return [];
      const after: Prisma.ActivityWhereInput = last ? { OR: [{ createdAt: { lt: last.createdAt } }, { createdAt: last.createdAt, id: { lt: last.id } }] } : {};
      const rows = await prisma.activity.findMany({ where: { AND: [{ taskId }, after] }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: page.limit ?? TASK_PAGE, include: withContext });
      return withActedByNames(prisma, rows.map(toRecord));
    },
    async listRecent(limit, projectIds) {
      const rows = await prisma.activity.findMany({
        // Scope before the limit; a deleted project's activity drops out of the feed.
        where: projectIds
          ? { projectId: { in: projectIds }, project: { is: { deletedAt: null } } }
          : { OR: [{ projectId: null }, { project: { is: { deletedAt: null } } }] },
        orderBy: { createdAt: 'desc' },
        take: limit ?? 50,
        include: withContext,
      });
      return rows.map(toRecord);
    },
    async timesBetween(from, to, scope) {
      const rows = await prisma.activity.findMany({ where: between(from, to, scope), select: { createdAt: true } });
      return rows.map((r) => r.createdAt);
    },
    async listBetween(from, to, scope, page) {
      // Carry on after the last change shown: older, or as old with a smaller id (the order's tie-break).
      const last = page.before ? await prisma.activity.findUnique({ where: { id: page.before }, select: { id: true, createdAt: true } }) : null;
      if (page.before && !last) return [];
      const after: Prisma.ActivityWhereInput = last ? { OR: [{ createdAt: { lt: last.createdAt } }, { createdAt: last.createdAt, id: { lt: last.id } }] } : {};
      const rows = await prisma.activity.findMany({
        where: { AND: [between(from, to, scope), after] },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: page.limit,
        include: withContext,
      });
      return rows.map(toRecord);
    },
    async summarize(from, to, scope) {
      if (scope.projectIds?.length === 0) return { ...NO_ACTIVITY };
      const [r] = await prisma.$queryRaw<Array<{ changes: Count; tasks: Count; created: Count; completed: Count; moved: Count; assigned: Count }>>`
        SELECT COUNT(*) AS changes,
               COUNT(DISTINCT CASE WHEN ${shownTask(scope)} THEN a.taskId END) AS tasks,
               COUNT(CASE WHEN a.action = 'CREATED' THEN 1 END) AS created,
               COUNT(CASE WHEN a.action IN ('COMPLETED', 'APPROVED') THEN 1 END) AS completed,
               COUNT(CASE WHEN a.action = 'MOVED' THEN 1 END) AS moved,
               COUNT(CASE WHEN a.action = 'ASSIGNED' THEN 1 END) AS assigned
        FROM ${FROM_LINES}
        WHERE ${linesWhere(from, to, scope)}`;
      const n = (v: Count | undefined) => Number(v ?? 0);
      return { changes: n(r?.changes), tasks: n(r?.tasks), created: n(r?.created), completed: n(r?.completed), moved: n(r?.moved), assigned: n(r?.assigned) };
    },
    async tasksBetween(from, to, scope, page) {
      if (scope.projectIds?.length === 0) return { rows: [], total: 0 };
      const where = Prisma.sql`${linesWhere(from, to, scope)} AND ${shownTask(scope)}`;
      const after = page.after
        ? Prisma.sql`HAVING MAX(a.createdAt) < ${page.after.at} OR (MAX(a.createdAt) = ${page.after.at} AND a.taskId < ${page.after.taskId})`
        : Prisma.empty;
      const [found, [all]] = await Promise.all([
        prisma.$queryRaw<Array<{ taskId: string; n: Count; latestAt: Date }>>`
          SELECT a.taskId, COUNT(*) AS n, MAX(a.createdAt) AS latestAt
          FROM ${FROM_LINES}
          WHERE ${where}
          GROUP BY a.taskId ${after}
          ORDER BY latestAt DESC, a.taskId DESC
          LIMIT ${page.limit}`,
        prisma.$queryRaw<Array<{ n: Count }>>`SELECT COUNT(DISTINCT a.taskId) AS n FROM ${FROM_LINES} WHERE ${where}`,
      ]);
      const total = Number(all?.n ?? 0);
      if (found.length === 0) return { rows: [], total };
      const [tasks, lines] = await Promise.all([
        prisma.task.findMany({ where: { id: { in: found.map((f) => f.taskId) } }, select: TASK_ROW }),
        // Each task's newest line: those at its latest moment (more than one now and then: the highest id).
        prisma.activity.findMany({
          where: { AND: [between(from, to, scope), { OR: found.map((f) => ({ taskId: f.taskId, createdAt: f.latestAt })) }] },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          include: withContext,
        }),
      ]);
      const taskOf = new Map(tasks.map((t) => [t.id, t]));
      const latestOf = new Map<string, Row>();
      for (const l of lines) if (l.taskId && !latestOf.has(l.taskId)) latestOf.set(l.taskId, l);
      const rows = found.flatMap((f) => {
        const t = taskOf.get(f.taskId);
        const latest = latestOf.get(f.taskId);
        if (!t || !latest) return []; // gone between the two reads
        const { column, assignees, archivedAt, project, ...rest } = t;
        const task = {
          ...rest,
          archived: archivedAt !== null,
          status: { name: column.name, category: column.category },
          assignees: assignees.map((a) => personSummary(a.user)),
          project: { ...project, icon: project.icon ?? null },
        };
        return [{ task, changes: Number(f.n), latest: toRecord(latest) }];
      });
      return { rows, total };
    },
    async peopleSince(from, scope) {
      if (scope.projectIds?.length === 0) return [];
      const rows = await prisma.$queryRaw<Array<{ userId: string }>>`
        SELECT DISTINCT a.userId FROM task_activity a LEFT JOIN projects p ON p.id = a.projectId
        WHERE ${linesWhere(from, null, scope)} AND ${NOT_A_RULE}`;
      if (rows.length === 0) return [];
      const users = await prisma.user.findMany({ where: { id: { in: rows.map((r) => r.userId) } }, select: withContext.user.select });
      return users.map((u) => ({ id: u.id, name: actorName(u) })).sort((a, b) => a.name.localeCompare(b.name, 'en'));
    },
  };
}
