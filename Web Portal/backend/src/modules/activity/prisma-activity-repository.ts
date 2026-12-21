import { Prisma, type PrismaClient } from '@prisma/client';
import type { ActivityRecord, ActivityRepository, ActivityScope, CreateActivityData } from './activity-repository';
import { escapeLike } from '../search/task-search-query';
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
 * The rows a scope covers between two instants, in SQL — one rule for the lists, the counts and every breakdown, so
 * they always agree. `a` the lines, `p` their project, `t` their task, `tp` the project it is in now, `c` its status and
 * `u` who made the change. In the scope's projects (an administrator: any, or none), never in a deleted project — the
 * feed's own rule — then the page's filters.
 */
const FROM_LINES = Prisma.sql`task_activity a LEFT JOIN projects p ON p.id = a.projectId LEFT JOIN tasks t ON t.id = a.taskId LEFT JOIN projects tp ON tp.id = t.projectId LEFT JOIN kanban_columns c ON c.id = t.columnId LEFT JOIN users u ON u.id = a.userId`;
const NOT_A_RULE = Prisma.sql`JSON_EXTRACT(a.meta, '$.byRule.id') IS NULL`;
/** The projects a scope reads: the one picked on the page, else all the person may see (null = any). */
const readable = (scope: ActivityScope): string[] | null => (scope.projectId ? [scope.projectId] : scope.projectIds);

/** `project` in one of the departments, or in none of them. */
function inDepartments(project: Prisma.Sql, d: { ids: string[]; none: boolean }): Prisma.Sql {
  const or: Prisma.Sql[] = [];
  if (d.ids.length) or.push(Prisma.sql`EXISTS (SELECT 1 FROM project_departments pd WHERE pd.projectId = ${project} AND pd.departmentId IN (${Prisma.join(d.ids)}))`);
  if (d.none) or.push(Prisma.sql`(${project} IS NOT NULL AND NOT EXISTS (SELECT 1 FROM project_departments pd WHERE pd.projectId = ${project}))`);
  return or.length ? Prisma.sql`(${Prisma.join(or, ' OR ')})` : Prisma.sql`TRUE`;
}

/**
 * A task the Tasks view may list — there, not deleted or merged, and in a project the person may see today (with a
 * project picked, a task moved on since still counts for what happened to it there).
 */
function shownTask(scope: ActivityScope): Prisma.Sql {
  const ids = scope.projectIds;
  return Prisma.sql`t.id IS NOT NULL AND t.deletedAt IS NULL AND tp.deletedAt IS NULL${ids ? Prisma.sql` AND tp.id IN (${Prisma.join(ids)})` : Prisma.empty}`;
}
/**
 * Late now, as lib/due-date and tasks/task-status say it: not done, not waiting for approval, not archived, and its due
 * day before today — a date-only due date (UTC midnight) by its own day, any other by the company's.
 */
function lateNow({ today }: ActivityScope): Prisma.Sql {
  if (!today) return Prisma.sql`FALSE`;
  return Prisma.sql`(t.completedAt IS NULL AND c.category <> 'DONE' AND t.approvalRequestedAt IS NULL AND t.archivedAt IS NULL AND t.dueDate IS NOT NULL
    AND t.dueDate < CASE WHEN TIME(t.dueDate) = '00:00:00' THEN ${today.utcStart} ELSE ${today.zonedStart} END)`;
}

// Arabic as the site's search reads it (search/text-normalize): the letter's forms as one, marks and tatweel left out.
const ARABIC = /[\u0600-\u06FF]/;
const LETTERS: [string, string][] = [['أ', 'ا'], ['إ', 'ا'], ['آ', 'ا'], ['ٱ', 'ا'], ['ة', 'ه'], ['ى', 'ي'], ['ئ', 'ي'], ['ی', 'ي'], ['ؤ', 'و'], ['ک', 'ك']];
const MARKS = '[\u064B-\u065F\u0670\u0640]';
const folded = (col: Prisma.Sql): Prisma.Sql => LETTERS.reduce((sql, [form, letter]) => Prisma.sql`REPLACE(${sql}, ${form}, ${letter})`, Prisma.sql`REGEXP_REPLACE(${col}, ${MARKS}, '')`);
const PERSON = Prisma.sql`COALESCE(NULLIF(CONCAT_WS(' ', NULLIF(u.firstName, ''), NULLIF(u.lastName, '')), ''), u.username)`;
/** A search word somewhere the line itself shows: the columns ignore case, and a % or _ is itself. */
function mentions(term: string): Prisma.Sql {
  const pattern = `%${escapeLike(term)}%`;
  const has = (col: Prisma.Sql) => Prisma.sql`${ARABIC.test(term) ? folded(col) : col} LIKE ${pattern} ESCAPE '!'`;
  return Prisma.sql`(${has(Prisma.sql`t.key`)} OR ${has(Prisma.sql`t.title`)} OR ${has(Prisma.sql`p.name`)} OR (${NOT_A_RULE} AND ${has(PERSON)}))`;
}

function linesWhere(from: Date | null, to: Date | null, scope: ActivityScope): Prisma.Sql {
  const ids = readable(scope);
  const and: Prisma.Sql[] = [ids ? Prisma.sql`a.projectId IN (${Prisma.join(ids)}) AND p.deletedAt IS NULL` : Prisma.sql`(a.projectId IS NULL OR p.deletedAt IS NULL)`];
  if (from) and.push(Prisma.sql`a.createdAt >= ${from}`);
  if (to) and.push(Prisma.sql`a.createdAt < ${to}`);
  if (scope.actions) and.push(Prisma.sql`a.action IN (${Prisma.join(scope.actions)})`);
  if (scope.taskId) and.push(Prisma.sql`a.taskId = ${scope.taskId}`);
  // One person's own changes: a line an automatic rule wrote as them names the rule, so it isn't theirs.
  if (scope.userId) and.push(Prisma.sql`a.userId = ${scope.userId} AND ${NOT_A_RULE}`);
  if (scope.departments) and.push(inDepartments(Prisma.sql`a.projectId`, scope.departments));
  if (scope.status) and.push(Prisma.sql`${shownTask(scope)} AND ${scope.status === 'OVERDUE' ? lateNow(scope) : Prisma.sql`c.category = ${scope.status}`}`);
  for (const term of scope.terms ?? []) and.push(mentions(term));
  return Prisma.join(and, ' AND ');
}

const TASK_ROW = {
  id: true, key: true, title: true, priority: true, dueDate: true, completedAt: true, approvalRequestedAt: true, archivedAt: true,
  column: { select: { name: true, category: true } },
  assignees: { select: { user: { select: PERSON_SUMMARY_SELECT } } },
  project: { select: { id: true, name: true, code: true, icon: true, color: true, imageUrl: true } },
} as const;
type Count = number | bigint;
const num = (v: Count | null | undefined) => Number(v ?? 0);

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
      if (scope.projectIds?.length === 0) return [];
      const rows = await prisma.$queryRaw<Array<{ createdAt: Date }>>`SELECT a.createdAt FROM ${FROM_LINES} WHERE ${linesWhere(from, to, scope)}`;
      return rows.map((r) => r.createdAt);
    },
    async listBetween(from, to, scope, page) {
      if (scope.projectIds?.length === 0) return [];
      // Carry on after the last change shown: older, or as old with a smaller id (the order's tie-break).
      const last = page.before ? await prisma.activity.findUnique({ where: { id: page.before }, select: { id: true, createdAt: true } }) : null;
      if (page.before && !last) return [];
      const after = last ? Prisma.sql` AND (a.createdAt < ${last.createdAt} OR (a.createdAt = ${last.createdAt} AND a.id < ${last.id}))` : Prisma.empty;
      const found = await prisma.$queryRaw<Array<{ id: string }>>`
        SELECT a.id FROM ${FROM_LINES} WHERE ${linesWhere(from, to, scope)}${after} ORDER BY a.createdAt DESC, a.id DESC LIMIT ${page.limit}`;
      if (found.length === 0) return [];
      const rows = await prisma.activity.findMany({ where: { id: { in: found.map((f) => f.id) } }, include: withContext });
      const rowOf = new Map(rows.map((r) => [r.id, r]));
      return found.flatMap((f) => (rowOf.has(f.id) ? [toRecord(rowOf.get(f.id)!)] : []));
    },
    async summarize(from, to, scope) {
      if (scope.projectIds?.length === 0) return { ...NO_ACTIVITY };
      // The counts by kind are of every kind; the rest only of the kind picked.
      const picked = scope.actions ? Prisma.sql`a.action IN (${Prisma.join(scope.actions)})` : Prisma.sql`TRUE`;
      const [r] = await prisma.$queryRaw<Array<Record<'allKinds' | 'changes' | 'tasks' | 'overdue' | 'created' | 'completed' | 'reopened' | 'moved' | 'assigned', Count>>>`
        SELECT COUNT(*) AS allKinds,
               COUNT(CASE WHEN ${picked} THEN 1 END) AS changes,
               COUNT(DISTINCT CASE WHEN ${picked} AND ${shownTask(scope)} THEN a.taskId END) AS tasks,
               COUNT(DISTINCT CASE WHEN ${picked} AND ${shownTask(scope)} AND ${lateNow(scope)} THEN a.taskId END) AS overdue,
               COUNT(CASE WHEN a.action = 'CREATED' THEN 1 END) AS created,
               COUNT(CASE WHEN a.action IN ('COMPLETED', 'APPROVED') THEN 1 END) AS completed,
               COUNT(CASE WHEN a.action = 'REOPENED' THEN 1 END) AS reopened,
               COUNT(CASE WHEN a.action = 'MOVED' THEN 1 END) AS moved,
               COUNT(CASE WHEN a.action = 'ASSIGNED' THEN 1 END) AS assigned
        FROM ${FROM_LINES}
        WHERE ${linesWhere(from, to, { ...scope, actions: null })}`;
      const [created, completed, reopened, moved, assigned] = [num(r?.created), num(r?.completed), num(r?.reopened), num(r?.moved), num(r?.assigned)];
      return { changes: num(r?.changes), tasks: num(r?.tasks), overdue: num(r?.overdue), created, completed, moved, assigned, reopened, other: num(r?.allKinds) - created - completed - reopened - moved - assigned };
    },
    async breakdown(from, to, scope) {
      if (scope.projectIds?.length === 0) return { statuses: [], projects: [] };
      const anyStatus = { ...scope, status: null };
      const anyProject = { ...scope, projectId: null };
      const [statuses, perProject] = await Promise.all([
        prisma.$queryRaw<Array<{ category: string; n: Count }>>`
          SELECT c.category AS category, COUNT(DISTINCT t.id) AS n FROM ${FROM_LINES}
          WHERE ${linesWhere(from, to, anyStatus)} AND ${shownTask(anyStatus)} GROUP BY c.category`,
        prisma.$queryRaw<Array<{ projectId: string | null; n: Count }>>`
          SELECT a.projectId AS projectId, COUNT(*) AS n FROM ${FROM_LINES}
          WHERE ${linesWhere(from, to, anyProject)} GROUP BY a.projectId`,
      ]);
      const ids = perProject.map((r) => r.projectId).filter((id): id is string => id !== null);
      const projects = ids.length ? await prisma.project.findMany({ where: { id: { in: ids } }, select: TASK_ROW.project.select }) : [];
      const projectOf = new Map(projects.map((p) => [p.id, { ...p, icon: p.icon ?? null }]));
      return {
        statuses: statuses.map((s) => ({ category: s.category, tasks: num(s.n) })),
        projects: perProject
          .map((r) => ({ project: r.projectId ? projectOf.get(r.projectId) ?? null : null, changes: num(r.n) }))
          .sort((a, b) => b.changes - a.changes || (a.project?.name ?? '').localeCompare(b.project?.name ?? '', 'en')),
      };
    },
    async quartersBetween(from, to, scope) {
      if (scope.projectIds?.length === 0) return [];
      // Dates are kept in UTC; every time zone's midnight falls on a quarter of an hour.
      const rows = await prisma.$queryRaw<Array<{ utcHour: string; quarter: Count; n: Count }>>`
        SELECT q.utcHour, q.quarter, COUNT(*) AS n
        FROM (SELECT DATE_FORMAT(a.createdAt, '%Y-%m-%dT%H') AS utcHour, FLOOR(MINUTE(a.createdAt) / 15) AS quarter FROM ${FROM_LINES} WHERE ${linesWhere(from, to, scope)}) q
        GROUP BY q.utcHour, q.quarter`;
      return rows.map((r) => ({ at: new Date(`${r.utcHour}:${String(num(r.quarter) * 15).padStart(2, '0')}:00Z`), count: num(r.n) }));
    },
    async quietProjects(from, to, scope, names) {
      const ids = readable(scope);
      if (ids?.length === 0) return { count: 0, of: 0, names: [] };
      const rows = await prisma.$queryRaw<Array<{ name: string; quiet: Count }>>`
        SELECT p.name, CASE WHEN EXISTS (SELECT 1 FROM task_activity a WHERE a.projectId = p.id AND a.createdAt >= ${from} AND a.createdAt < ${to}) THEN 0 ELSE 1 END AS quiet
        FROM projects p
        WHERE p.deletedAt IS NULL AND p.status = 'ACTIVE' AND p.createdAt < ${to}
          ${ids ? Prisma.sql`AND p.id IN (${Prisma.join(ids)})` : Prisma.empty} ${scope.departments ? Prisma.sql`AND ${inDepartments(Prisma.sql`p.id`, scope.departments)}` : Prisma.empty}
        ORDER BY p.name`;
      const quiet = rows.filter((r) => num(r.quiet) === 1).map((r) => r.name);
      return { count: quiet.length, of: rows.length, names: quiet.length <= names ? quiet : [] };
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
        prisma.$queryRaw<Array<{ id: string }>>`
          SELECT a.id FROM ${FROM_LINES}
          WHERE ${linesWhere(from, to, scope)} AND (${Prisma.join(found.map((f) => Prisma.sql`(a.taskId = ${f.taskId} AND a.createdAt = ${f.latestAt})`), ' OR ')})`.then((ids) =>
          prisma.activity.findMany({ where: { id: { in: ids.map((l) => l.id) } }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], include: withContext }),
        ),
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
        SELECT DISTINCT a.userId FROM ${FROM_LINES}
        WHERE ${linesWhere(from, null, scope)} AND ${NOT_A_RULE}`;
      if (rows.length === 0) return [];
      const users = await prisma.user.findMany({ where: { id: { in: rows.map((r) => r.userId) } }, select: withContext.user.select });
      return users.map((u) => ({ id: u.id, name: actorName(u) })).sort((a, b) => a.name.localeCompare(b.name, 'en'));
    },
  };
}
