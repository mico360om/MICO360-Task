import type { PrismaClient, Prisma } from '@prisma/client';
import type { ActivityRecord, ActivityRepository, ActivityScope, CreateActivityData } from './activity-repository';
import { PERSON_SUMMARY_SELECT, photoOf } from '../../lib/person-summary';
import { TASK_PAGE } from './activity-repository';

// Join the actor + task + project so the feed reads as "who did what to which task" (no N+1).
const withContext = {
  user: { select: { ...PERSON_SUMMARY_SELECT, roles: { select: { role: { select: { name: true } } } } } },
  task: { select: { id: true, key: true, title: true } },
  project: { select: { id: true, name: true } },
} as const;

type Row = Prisma.ActivityGetPayload<{ include: typeof withContext }>;
const displayName = (u: { firstName: string | null; lastName: string | null; username: string }) =>
  [u.firstName, u.lastName].filter(Boolean).join(' ') || u.username;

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
    actor: rule ? { id: `rule:${rule.id}`, name: `Automatic rule: ${rule.name}`, avatarUrl: null } : a.user ? { id: a.user.id, name: a.user.roles.some((r) => r.role.name === 'CLIENT') ? `${displayName(a.user)} (client)` : displayName(a.user), avatarUrl: photoOf(a.user.avatarUrl) } : null,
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
function between(from: Date, to: Date, scope: ActivityScope): Prisma.ActivityWhereInput {
  return {
    createdAt: { gte: from, lt: to },
    ...(scope.projectIds
      ? { projectId: { in: scope.projectIds }, project: { is: { deletedAt: null } } }
      : { OR: [{ projectId: null }, { project: { is: { deletedAt: null } } }] }),
    ...(scope.actions ? { action: { in: scope.actions } } : {}),
  };
}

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
  };
}
