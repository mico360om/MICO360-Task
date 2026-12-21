import { Prisma, type PrismaClient } from '@prisma/client';
import { ConflictError, NotFoundError } from '../../lib/http-errors';
import { ARCHIVE_SELECT, archivedOf } from '../companies/project-archive';
import { matchesNormalized, normalizeForSearch } from '../search/text-normalize';
import { PERSON_SUMMARY_SELECT, personSummary, type PersonSummary } from '../../lib/person-summary';

/**
 * Starred items (21 Dec 2026): the projects and tasks a person starred. Theirs alone — only ever read for them, and
 * never part of a project's or task's own answer, its activity, an export or a notice. Kept apart from Bookmarks.
 *
 * - Starring needs the same access as opening the item; something that isn't there and something the person can't
 *   open get the same answer.
 * - A star on something they can't see now (no access, archived, in the Recycle Bin) is hidden and not counted, not
 *   deleted: it returns with the item. An archived COMPANY's items stay in sight, but can't be changed (the archive
 *   guard refuses it).
 * - A task merged into another: its star counts as the main task's. Read, not written, so Undo merge gives it back.
 */

export type StarKind = 'project' | 'task';
/** The most starred projects, and the most starred tasks, one person can keep. */
export const STAR_LIMIT = 1000;
const PAGE = 50;
/** How many merges a star follows (a main task may be merged again later), as bookmarks. */
const MERGE_HOPS = 5;

export interface StarViewer {
  id: string;
  roles: string[];
}

export interface StarIds {
  projects: string[];
  tasks: string[];
}

export interface StarredTask {
  kind: 'task';
  id: string;
  starredAt: string;
  /** An archived company's: its star can be seen, not changed. */
  locked: boolean;
  key: string;
  title: string;
  priority: string;
  dueDate: string | null;
  done: boolean;
  status: { name: string; category: string };
  assignees: PersonSummary[];
  project: { id: string; name: string; code: string; icon: string | null; color: string; imageUrl: string | null };
}

export interface StarredProject {
  kind: 'project';
  id: string;
  starredAt: string;
  locked: boolean;
  name: string;
  code: string;
  icon: string | null;
  color: string;
  imageUrl: string | null;
  status: string;
  openTasks: number;
}

export interface StarPage {
  items: (StarredTask | StarredProject)[];
  /** How many match the search (all of them, not the page). */
  total: number;
  nextCursor: string | null;
  /** Both tabs, in the picked company, whatever the search. */
  counts: { projects: number; tasks: number };
  /** Starred items of this kind the person can see in companies other than the picked one (0 without a pick). */
  otherCompanies: number;
}

export interface StarListQuery {
  type: StarKind;
  q?: string;
  cursor?: string;
  pick?: string | null;
}

export interface StarDeps {
  prisma: PrismaClient;
  /** As every list: with `pick` (null = all my companies) a list's projects; without it, all the person may open. */
  accessibleProjectIds(userId: string, roles: string[], pick?: string | null): Promise<string[] | null>;
  /** The projects a list of the person's own things reaches ("Show my projects only" never hides their stars). */
  ownProjectIds(userId: string, roles: string[], pick: string | null): Promise<string[] | null>;
  canViewProject(userId: string, roles: string[], projectId: string): Promise<boolean>;
  canViewTask(userId: string, roles: string[], taskId: string): Promise<boolean>;
  /** The person's own open pages read their stars again (never anyone else's). */
  onChanged?(userId: string, change: { kind: StarKind; id: string; starred: boolean }): void;
}

const PROJECT = { select: { id: true, name: true, code: true, icon: true, color: true, imageUrl: true, deletedAt: true, ...ARCHIVE_SELECT } } as const;
const TASK = { select: { id: true, key: true, title: true, deletedAt: true, archivedAt: true, mergedIntoId: true, projectId: true, project: PROJECT } } as const;
type ProjectRow = Prisma.ProjectGetPayload<typeof PROJECT>;
type TaskRow = Prisma.TaskGetPayload<typeof TASK>;
type Starred<T> = { at: Date; item: T };

/** In sight: not in the Recycle Bin and not archived itself (an archived company's project stays in sight). */
const projectInSight = (p: ProjectRow) => p.deletedAt === null && p.status !== 'ARCHIVED';
const taskInSight = (t: TaskRow) => t.deletedAt === null && t.archivedAt === null && projectInSight(t.project);
/** A merged task: hidden like a deleted one, its record pointing at the task it was merged into. */
const mergedAway = (t: TaskRow) => t.deletedAt !== null && t.mergedIntoId !== null;
const notAvailable = (kind: StarKind) => new NotFoundError(kind === 'task' ? 'That task is not available.' : 'That project is not available.');

/** Newest star first; the same moment: by id, so a page never splits a tie. */
const newestFirst = <T extends { id: string }>(a: Starred<T>, b: Starred<T>) => b.at.getTime() - a.at.getTime() || (a.item.id < b.item.id ? 1 : a.item.id > b.item.id ? -1 : 0);
const cursorOf = (r: Starred<{ id: string }>) => `${r.at.getTime()}_${r.item.id}`;
/** What comes after the cursor (the last row shown): a star taken off meanwhile never makes a page skip a row. */
function after<T extends { id: string }>(rows: Starred<T>[], cursor: string | undefined): Starred<T>[] {
  const m = /^(\d{1,15})_(.+)$/.exec(cursor ?? '');
  if (!m) return rows;
  const at = Number(m[1]);
  return rows.filter((r) => r.at.getTime() < at || (r.at.getTime() === at && r.item.id < m[2]!));
}

export function createStars(deps: StarDeps) {
  const { prisma } = deps;

  /** The person's starred projects in sight, newest star first (access is judged by the caller). */
  async function projectsOf(userId: string): Promise<Starred<ProjectRow>[]> {
    const rows = await prisma.projectStar.findMany({ where: { userId }, select: { createdAt: true, project: PROJECT } });
    return rows.filter((r) => projectInSight(r.project)).map((r) => ({ at: r.createdAt, item: r.project })).sort(newestFirst);
  }

  /** The person's starred tasks in sight, each once (a merged task as its main task), newest star first. */
  async function tasksOf(userId: string): Promise<Starred<TaskRow>[]> {
    const rows = await prisma.taskStar.findMany({ where: { userId }, select: { createdAt: true, task: TASK } });
    const mains = new Map<string, TaskRow>();
    let ids = [...new Set(rows.filter((r) => mergedAway(r.task)).map((r) => r.task.mergedIntoId!))];
    for (let hop = 0; hop < MERGE_HOPS && ids.length; hop++) {
      const found = await prisma.task.findMany({ where: { id: { in: ids } }, ...TASK });
      for (const t of found) mains.set(t.id, t);
      ids = [...new Set(found.filter((t) => mergedAway(t) && !mains.has(t.mergedIntoId!)).map((t) => t.mergedIntoId!))];
    }
    const mainOf = (t: TaskRow): TaskRow => {
      let at = t;
      for (let hop = 0; hop < MERGE_HOPS && mergedAway(at); hop++) {
        const next = mains.get(at.mergedIntoId!);
        if (!next) break;
        at = next;
      }
      return at;
    };
    const byTask = new Map<string, Starred<TaskRow>>();
    // The main task's own star first, else the newest that leads to it.
    const ordered = rows.map((r) => ({ own: !mergedAway(r.task), row: { at: r.createdAt, item: mainOf(r.task) } })).sort((a, b) => Number(b.own) - Number(a.own) || newestFirst(a.row, b.row));
    for (const { row } of ordered) if (taskInSight(row.item) && !byTask.has(row.item.id)) byTask.set(row.item.id, row);
    return [...byTask.values()].sort(newestFirst);
  }

  const allowed = (ids: string[] | null) => {
    const set = ids ? new Set(ids) : null;
    return (projectId: string) => !set || set.has(projectId);
  };

  /** Every starred thing the person can open now — one read for a page's stars, whatever company is picked. */
  async function ids(v: StarViewer): Promise<StarIds> {
    const [projects, tasks, open] = await Promise.all([projectsOf(v.id), tasksOf(v.id), deps.accessibleProjectIds(v.id, v.roles).then(allowed)]);
    return { projects: projects.filter((r) => open(r.item.id)).map((r) => r.item.id), tasks: tasks.filter((r) => open(r.item.projectId)).map((r) => r.item.id) };
  }

  /** The person's starred tasks they can open now (the task list's "Starred" filter). */
  async function taskIds(v: StarViewer): Promise<string[]> {
    const [tasks, open] = await Promise.all([tasksOf(v.id), deps.accessibleProjectIds(v.id, v.roles).then(allowed)]);
    return tasks.filter((r) => open(r.item.projectId)).map((r) => r.item.id);
  }

  async function taskDetails(rows: Starred<TaskRow>[]): Promise<StarredTask[]> {
    const more = await prisma.task.findMany({
      where: { id: { in: rows.map((r) => r.item.id) } },
      select: { id: true, priority: true, dueDate: true, completedAt: true, column: { select: { name: true, category: true } }, assignees: { select: { user: { select: PERSON_SUMMARY_SELECT } } } },
    });
    const byId = new Map(more.map((m) => [m.id, m]));
    return rows.flatMap(({ at, item: t }) => {
      const m = byId.get(t.id);
      if (!m) return [];
      return [{
        kind: 'task' as const,
        id: t.id,
        starredAt: at.toISOString(),
        locked: archivedOf(t.project),
        key: t.key,
        title: t.title,
        priority: m.priority,
        dueDate: m.dueDate?.toISOString() ?? null,
        done: m.column.category === 'DONE' || m.completedAt !== null,
        status: { name: m.column.name, category: m.column.category },
        assignees: m.assignees.map((a) => personSummary(a.user)),
        project: { id: t.project.id, name: t.project.name, code: t.project.code, icon: t.project.icon ?? null, color: t.project.color, imageUrl: t.project.imageUrl },
      }];
    });
  }

  async function projectDetails(rows: Starred<ProjectRow>[]): Promise<StarredProject[]> {
    const open = await prisma.task.groupBy({
      by: ['projectId'],
      where: { projectId: { in: rows.map((r) => r.item.id) }, deletedAt: null, archivedAt: null, completedAt: null, column: { category: { not: 'DONE' } } },
      _count: { _all: true },
    });
    const count = new Map(open.map((o) => [o.projectId, o._count._all]));
    return rows.map(({ at, item: p }) => ({
      kind: 'project' as const,
      id: p.id,
      starredAt: at.toISOString(),
      locked: archivedOf(p),
      name: p.name,
      code: p.code,
      icon: p.icon ?? null,
      color: p.color,
      imageUrl: p.imageUrl,
      status: p.status,
      openTasks: count.get(p.id) ?? 0,
    }));
  }

  /** The Starred page: one tab's page of 50, both tabs' counts. Follows the picked company, like every list. */
  async function list(v: StarViewer, query: StarListQuery): Promise<StarPage> {
    const pick = query.pick ?? null;
    const [projects, tasks, inPick, everywhere] = await Promise.all([
      projectsOf(v.id),
      tasksOf(v.id),
      deps.ownProjectIds(v.id, v.roles, pick).then(allowed),
      pick ? deps.ownProjectIds(v.id, v.roles, null).then(allowed) : null,
    ]);
    const myProjects = projects.filter((r) => inPick(r.item.id));
    const myTasks = tasks.filter((r) => inPick(r.item.projectId));
    const counts = { projects: myProjects.length, tasks: myTasks.length };
    const q = normalizeForSearch(query.q);
    if (query.type === 'project') {
      const others = everywhere ? projects.filter((r) => everywhere(r.item.id)).length - counts.projects : 0;
      const found = q ? myProjects.filter(({ item: p }) => matchesNormalized(q, p.code, p.name)) : myProjects;
      const rest = after(found, query.cursor);
      const page = rest.slice(0, PAGE);
      return { items: await projectDetails(page), total: found.length, nextCursor: rest.length > PAGE ? cursorOf(page.at(-1)!) : null, counts, otherCompanies: Math.max(0, others) };
    }
    const others = everywhere ? tasks.filter((r) => everywhere(r.item.projectId)).length - counts.tasks : 0;
    const found = q ? myTasks.filter(({ item: t }) => matchesNormalized(q, t.key, t.title, t.project.name, t.project.code)) : myTasks;
    const rest = after(found, query.cursor);
    const page = rest.slice(0, PAGE);
    return { items: await taskDetails(page), total: found.length, nextCursor: rest.length > PAGE ? cursorOf(page.at(-1)!) : null, counts, otherCompanies: Math.max(0, others) };
  }

  /** The tasks merged into this one (and into those), a few merges deep. */
  async function mergedInto(taskId: string): Promise<string[]> {
    const all: string[] = [];
    let frontier = [taskId];
    for (let hop = 0; hop < MERGE_HOPS && frontier.length; hop++) {
      frontier = (await prisma.task.findMany({ where: { mergedIntoId: { in: frontier }, deletedAt: { not: null } }, select: { id: true } })).map((t) => t.id).filter((id) => !all.includes(id));
      all.push(...frontier);
    }
    return all;
  }

  /** Star it (again: nothing changes). */
  async function star(v: StarViewer, kind: StarKind, id: string): Promise<void> {
    const userId = v.id;
    if (kind === 'project') {
      const p = await prisma.project.findUnique({ where: { id }, ...PROJECT });
      if (!p || !projectInSight(p) || !(await deps.canViewProject(userId, v.roles, id))) throw notAvailable(kind);
      if (await prisma.projectStar.findUnique({ where: { userId_projectId: { userId, projectId: id } }, select: { userId: true } })) return;
      underLimit(kind, await prisma.projectStar.count({ where: { userId } }));
      await onlyOnce(kind, () => prisma.projectStar.create({ data: { userId, projectId: id } }));
    } else {
      const t = await prisma.task.findUnique({ where: { id }, ...TASK });
      if (!t || !taskInSight(t) || !(await deps.canViewTask(userId, v.roles, id))) throw notAvailable(kind);
      // Starred already, itself or through a task merged into it.
      if (await prisma.taskStar.findFirst({ where: { userId, taskId: { in: [id, ...(await mergedInto(id))] } }, select: { userId: true } })) return;
      underLimit(kind, await prisma.taskStar.count({ where: { userId } }));
      await onlyOnce(kind, () => prisma.taskStar.create({ data: { userId, taskId: id } }));
    }
    deps.onChanged?.(userId, { kind, id, starred: true });
  }

  function underLimit(kind: StarKind, count: number): void {
    if (count < STAR_LIMIT) return;
    throw new ConflictError(
      kind === 'task'
        ? 'You have 1,000 starred tasks, the most you can keep. Remove some stars to add more.'
        : 'You have 1,000 starred projects, the most you can keep. Remove some stars to add more.',
      'STAR_LIMIT',
    );
  }

  /** Two taps at once: the other request made it first, or the item was erased meanwhile. */
  async function onlyOnce(kind: StarKind, create: () => Promise<unknown>): Promise<void> {
    try {
      await create();
    } catch (e) {
      const code = e instanceof Prisma.PrismaClientKnownRequestError ? e.code : null;
      if (code === 'P2003') throw notAvailable(kind);
      if (code !== 'P2002') throw e;
    }
  }

  /**
   * Take the person's star off (their own row only; nothing there: the same answer, so it never tells whether an
   * item exists). A main task's takes off those that came to it with a merge too.
   */
  async function unstar(v: StarViewer, kind: StarKind, id: string): Promise<void> {
    const { count } =
      kind === 'project'
        ? await prisma.projectStar.deleteMany({ where: { userId: v.id, projectId: id } })
        : await prisma.taskStar.deleteMany({ where: { userId: v.id, taskId: { in: [id, ...(await mergedInto(id))] } } });
    if (count) deps.onChanged?.(v.id, { kind, id, starred: false });
  }

  return { ids, taskIds, list, star, unstar };
}

export type Stars = ReturnType<typeof createStars>;
