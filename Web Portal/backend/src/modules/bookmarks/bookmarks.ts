import { Prisma, type PrismaClient } from '@prisma/client';
import { ConflictError, NotFoundError, ValidationError } from '../../lib/http-errors';
import { matchesNormalized, normalizeForSearch } from '../search/text-normalize';

/**
 * 1.25.0 Bookmarks: a person's own list of tasks and comments to come back to, each with an optional private
 * note. Only ever read for its owner. A bookmark on something the person can't see now (no project access, a
 * task in the Recycle Bin or merged away, a deleted comment) is hidden, not deleted: it comes back with its
 * note when the thing does. The list follows the picked company, like every other list.
 */

export const NOTE_MAX = 300;
export const BOOKMARK_LIMIT = 1000;
const PAGE = 50;
const SNIPPET = 160;

export interface BookmarkViewer {
  id: string;
  roles: string[];
}

export interface BookmarkRow {
  id: string;
  kind: 'task' | 'comment';
  note: string | null;
  createdAt: string;
  task: {
    id: string;
    key: string;
    title: string;
    dueDate: string | null;
    done: boolean;
    project: { id: string; name: string; code: string; icon: string | null };
  };
  comment?: { id: string; snippet: string; authorName: string; createdAt: string };
}

export interface BookmarkListQuery {
  q?: string;
  type?: 'task' | 'comment';
  projectId?: string;
  status?: 'open' | 'done';
  sort?: 'newest' | 'due';
  cursor?: string;
  pick?: string | null;
}

export interface BookmarkPage {
  items: BookmarkRow[];
  nextCursor: string | null;
  /** Bookmarks the person can see in companies other than the picked one (0 without a pick). */
  otherCompanies: number;
}

export interface BookmarkDeps {
  prisma: PrismaClient;
  /** The projects a person's lists show (with a pick, that company's); null = every one (an administrator). */
  accessibleProjectIds(userId: string, roles: string[], pick?: string | null): Promise<string[] | null>;
  canViewTask(userId: string, roles: string[], taskId: string): Promise<boolean>;
}

const TASK = {
  select: {
    id: true,
    key: true,
    title: true,
    dueDate: true,
    completedAt: true,
    deletedAt: true,
    // 1.34.1 (review 7 Dec 2026, row 51): a task merged into another — its bookmark shows the main task.
    mergedIntoId: true,
    projectId: true,
    column: { select: { category: true } },
    project: { select: { id: true, name: true, code: true, icon: true } },
  },
} as const;
const SELECT = {
  id: true,
  taskId: true,
  commentId: true,
  note: true,
  createdAt: true,
  task: TASK,
  comment: {
    select: {
      id: true,
      body: true,
      createdAt: true,
      deletedAt: true,
      user: { select: { firstName: true, lastName: true, username: true } },
      // Review I1: a merge moves a comment to the main task — its bookmark follows the comment.
      task: TASK,
    },
  },
} as const;
type Raw = Prisma.BookmarkGetPayload<{ select: typeof SELECT }>;
type TaskRow = Raw['task'];
/** The task a bookmark shows and is checked by: a comment's current task (it moves on a merge), else its own. */
const taskOf = (r: Raw) => r.comment?.task ?? r.task;
/** 1.34.1 (row 51): how many merges a task bookmark follows (a main task may be merged again later). */
const MERGE_HOPS = 5;
/** A merged task: hidden like a deleted one, its record pointing at the task it was merged into. */
const mergedAway = (t: Pick<TaskRow, 'deletedAt' | 'mergedIntoId'>) => t.deletedAt !== null && t.mergedIntoId !== null;

/**
 * 1.34.1 (review 7 Dec 2026, row 51): a task bookmark whose task was merged into another, with the main task one
 * listed once — the person's own bookmark of the main task, else the newest that leads there.
 */
function onePerTask(rows: Raw[]): Raw[] {
  const own = new Set(rows.filter((r) => !r.commentId && r.taskId === r.task.id).map((r) => r.task.id));
  const seen = new Set<string>();
  return rows.filter((r) => {
    if (r.commentId) return true;
    if (r.taskId !== r.task.id && own.has(r.task.id)) return false;
    if (seen.has(r.task.id)) return false;
    seen.add(r.task.id);
    return true;
  });
}

const taskTarget = (taskId: string) => `task:${taskId}`;
const notAvailable = (what: 'task' | 'comment') => new NotFoundError(`That ${what} is not available.`);
const gone = () => new NotFoundError('That bookmark no longer exists.');

/** Trimmed; blank → null; over 300 characters → refused. */
export function cleanNote(note: string | null | undefined): string | null {
  if (note == null) return null;
  const t = note.trim();
  if (!t) return null;
  if (t.length > NOTE_MAX) throw new ValidationError(`A note can be at most ${NOTE_MAX} characters.`);
  return t;
}

function snippetOf(body: string): string {
  const flat = body.replace(/\s+/g, ' ').trim();
  if (flat.length <= SNIPPET) return flat;
  // Never end on half an emoji.
  let end = SNIPPET - 1;
  if (/[\uD800-\uDBFF]/.test(flat[end - 1]!)) end -= 1;
  return `${flat.slice(0, end).trimEnd()}…`;
}

const nameOf = (u: { firstName: string; lastName: string; username: string }) =>
  `${u.firstName ?? ''} ${u.lastName ?? ''}`.trim() || u.username;

function view(r: Raw): BookmarkRow {
  const t = taskOf(r);
  const row: BookmarkRow = {
    id: r.id,
    kind: r.commentId ? 'comment' : 'task',
    note: r.note,
    createdAt: r.createdAt.toISOString(),
    task: {
      id: t.id,
      key: t.key,
      title: t.title,
      dueDate: t.dueDate ? t.dueDate.toISOString() : null,
      done: t.column?.category === 'DONE' || t.completedAt !== null,
      project: { id: t.project.id, name: t.project.name, code: t.project.code, icon: t.project.icon ?? null },
    },
  };
  if (r.comment) {
    row.comment = { id: r.comment.id, snippet: snippetOf(r.comment.body), authorName: nameOf(r.comment.user), createdAt: r.comment.createdAt.toISOString() };
  }
  return row;
}

/** Visible now: its task is live and in an allowed project; a comment bookmark's comment is live. */
const visible = (r: Raw, allowed: Set<string> | null) => {
  const t = taskOf(r);
  return t.deletedAt === null && (!allowed || allowed.has(t.projectId)) && (r.commentId === null || (r.comment !== null && r.comment.deletedAt === null));
};

export function createBookmarks(deps: BookmarkDeps) {
  const { prisma } = deps;

  /**
   * 1.34.1 (review 7 Dec 2026, row 51): a task bookmark whose task was merged into another shows (and is checked
   * by) the main task, as a comment bookmark follows its comment. Read, not written: "Undo merge" brings the
   * task back and the bookmark is its own again.
   */
  async function followMerges(rows: Raw[]): Promise<Raw[]> {
    const away = rows.filter((r) => !r.commentId && mergedAway(r.task));
    if (away.length === 0) return rows;
    const mains = new Map<string, TaskRow>();
    let ids = [...new Set(away.map((r) => r.task.mergedIntoId!))];
    for (let hop = 0; hop < MERGE_HOPS && ids.length; hop++) {
      const found = await prisma.task.findMany({ where: { id: { in: ids } }, select: TASK.select });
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
    return rows.map((r) => (r.commentId || !mergedAway(r.task) ? r : { ...r, task: mainOf(r.task) }));
  }

  async function rowsOf(userId: string): Promise<Raw[]> {
    return onePerTask(await followMerges(await prisma.bookmark.findMany({ where: { userId }, select: SELECT, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] })));
  }

  /** 1.34.1 (row 51): the tasks merged into this one (and into those), a few merges deep. */
  async function mergedInto(taskId: string): Promise<string[]> {
    const all: string[] = [];
    let frontier = [taskId];
    for (let hop = 0; hop < MERGE_HOPS && frontier.length; hop++) {
      frontier = (await prisma.task.findMany({ where: { mergedIntoId: { in: frontier }, deletedAt: { not: null } }, select: { id: true } })).map((t) => t.id).filter((id) => !all.includes(id));
      all.push(...frontier);
    }
    return all;
  }

  const allowedSet = (ids: string[] | null) => (ids ? new Set(ids) : null);

  async function list(v: BookmarkViewer, query: BookmarkListQuery): Promise<BookmarkPage> {
    const pick = query.pick ?? null;
    const [rows, picked, everywhere] = await Promise.all([
      rowsOf(v.id),
      deps.accessibleProjectIds(v.id, v.roles, pick),
      pick ? deps.accessibleProjectIds(v.id, v.roles, null) : Promise.resolve(null),
    ]);
    const inPick = allowedSet(picked);
    let shown = rows.filter((r) => visible(r, inPick));
    const otherCompanies = pick ? rows.filter((r) => visible(r, allowedSet(everywhere))).length - shown.length : 0;

    if (query.type) shown = shown.filter((r) => (query.type === 'comment' ? r.commentId !== null : r.commentId === null));
    if (query.projectId) shown = shown.filter((r) => taskOf(r).projectId === query.projectId);
    if (query.status) {
      const wantDone = query.status === 'done';
      shown = shown.filter((r) => (taskOf(r).column?.category === 'DONE' || taskOf(r).completedAt !== null) === wantDone);
    }
    const q = normalizeForSearch(query.q);
    if (q) shown = shown.filter((r) => matchesNormalized(q, taskOf(r).key, taskOf(r).title, r.comment?.body ?? '', r.note ?? ''));

    if (query.sort === 'due') {
      // No due date last; ties newest bookmarked first (the rows already are newest first, and sort is stable).
      shown = [...shown].sort((a, b) => {
        const da = taskOf(a).dueDate?.getTime() ?? Number.POSITIVE_INFINITY;
        const db = taskOf(b).dueDate?.getTime() ?? Number.POSITIVE_INFINITY;
        return da === db ? 0 : da < db ? -1 : 1;
      });
    }

    const start = Math.max(0, Number.parseInt(query.cursor ?? '0', 10) || 0);
    const page = shown.slice(start, start + PAGE);
    const next = start + PAGE < shown.length ? String(start + PAGE) : null;
    return { items: page.map(view), nextCursor: next, otherCompanies: Math.max(0, otherCompanies) };
  }

  async function idsForTask(v: BookmarkViewer, taskId: string): Promise<{ task: string | null; comments: Record<string, string> }> {
    const none = { task: null, comments: {} };
    const task = await prisma.task.findUnique({ where: { id: taskId }, select: { deletedAt: true } });
    if (!task || task.deletedAt || !(await deps.canViewTask(v.id, v.roles, taskId))) return none;
    // 1.34.1 (review 7 Dec 2026, row 51): a bookmark of a task merged into this one counts as this task's
    // (its own bookmark first). Newest first, as the list.
    const merged = await mergedInto(taskId);
    const rows = await prisma.bookmark.findMany({
      // The task's own bookmark, and bookmarks on the comments it has now (some may have come with a merge).
      where: { userId: v.id, OR: [{ taskId: { in: [taskId, ...merged] }, commentId: null }, { comment: { taskId } }] },
      select: { id: true, taskId: true, commentId: true, comment: { select: { deletedAt: true } } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
    const out: { task: string | null; comments: Record<string, string> } = { task: null, comments: {} };
    for (const r of rows) {
      if (!r.commentId) {
        if (r.taskId === taskId) out.task = r.id;
        else out.task ??= r.id;
      } else if (r.comment && !r.comment.deletedAt) out.comments[r.commentId] = r.id;
    }
    return out;
  }

  async function create(
    v: BookmarkViewer,
    input: { taskId: string; note?: string | null } | { commentId: string; note?: string | null },
  ): Promise<{ row: BookmarkRow; created: boolean }> {
    const note = cleanNote(input.note);
    let taskId: string;
    let commentId: string | null = null;
    if ('commentId' in input) {
      const c = await prisma.comment.findUnique({ where: { id: input.commentId }, select: { taskId: true, deletedAt: true, task: { select: { deletedAt: true } } } });
      if (!c || c.deletedAt || c.task.deletedAt || !(await deps.canViewTask(v.id, v.roles, c.taskId))) throw notAvailable('comment');
      taskId = c.taskId;
      commentId = input.commentId;
    } else {
      const t = await prisma.task.findUnique({ where: { id: input.taskId }, select: { deletedAt: true } });
      if (!t || t.deletedAt || !(await deps.canViewTask(v.id, v.roles, input.taskId))) throw notAvailable('task');
      taskId = input.taskId;
    }
    const target = commentId ?? taskTarget(taskId);
    const existing = () => prisma.bookmark.findUnique({ where: { userId_target: { userId: v.id, target } }, select: SELECT });

    const had = await existing();
    if (had) {
      // A comment that moved with a merge: its bookmark's task follows it.
      if (had.taskId !== taskId) await prisma.bookmark.update({ where: { id: had.id }, data: { taskId } });
      return { row: view(had), created: false };
    }
    if ((await prisma.bookmark.count({ where: { userId: v.id } })) >= BOOKMARK_LIMIT) {
      throw new ConflictError(`You have ${BOOKMARK_LIMIT.toLocaleString('en-GB')} bookmarks, the most you can keep. Remove some to add more.`, 'BOOKMARK_LIMIT');
    }
    try {
      const made = await prisma.bookmark.create({ data: { userId: v.id, taskId, commentId, target, note }, select: SELECT });
      return { row: view(made), created: true };
    } catch (e) {
      // Two taps at once: the other request made it first — answer with that one.
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        const won = await existing();
        if (won) return { row: view(won), created: false };
      }
      throw e;
    }
  }

  async function own(v: BookmarkViewer, id: string) {
    const r = await prisma.bookmark.findFirst({ where: { id, userId: v.id }, select: { id: true } });
    if (!r) throw gone();
    return r;
  }

  async function setNote(v: BookmarkViewer, id: string, note: string | null): Promise<BookmarkRow> {
    const clean = cleanNote(note);
    await own(v, id);
    // 1.34.1 (review 7 Dec 2026, row 54): the answer carries the task's details — only for a bookmark the list
    // would show now (the same check, every company the person is in); a hidden one is left as it is.
    const [before] = await followMerges([await prisma.bookmark.findUniqueOrThrow({ where: { id }, select: SELECT })]);
    if (!visible(before!, allowedSet(await deps.accessibleProjectIds(v.id, v.roles, null)))) throw notAvailable(before!.commentId ? 'comment' : 'task');
    const [after] = await followMerges([await prisma.bookmark.update({ where: { id }, data: { note: clean }, select: SELECT })]);
    return view(after!);
  }

  async function remove(v: BookmarkViewer, id: string): Promise<void> {
    await own(v, id);
    await prisma.bookmark.delete({ where: { id } });
  }

  return { list, idsForTask, create, setNote, remove };
}

export type Bookmarks = ReturnType<typeof createBookmarks>;
