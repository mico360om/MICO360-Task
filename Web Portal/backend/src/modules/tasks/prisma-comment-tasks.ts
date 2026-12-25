import type { PrismaClient } from '@prisma/client';
import { liveTaskWhere } from './prisma-task-repository';
import type { CommentTaskLinks, TaskRef } from './comment-tasks';

/** How far a chain of merges is followed (a merged task's main task may have been merged later too). */
const MAX_MERGE_HOPS = 20;
const taskSelect = { id: true, key: true, deletedAt: true, mergedIntoId: true, project: { select: { deletedAt: true } } } as const;
type Row = { id: string; key: string; deletedAt: Date | null; mergedIntoId: string | null; project: { deletedAt: Date | null } };

export function createPrismaCommentTaskLinks(prisma: PrismaClient): CommentTaskLinks {
  /** Each task as it can be opened now: itself, the main task it was merged into, or nothing (deleted). */
  async function openable(rows: Row[]): Promise<Map<string, TaskRef>> {
    const known = new Map(rows.map((r) => [r.id, r]));
    for (let hop = 0; hop < MAX_MERGE_HOPS; hop++) {
      const missing = [...new Set([...known.values()].map((r) => r.mergedIntoId).filter((id): id is string => id !== null && !known.has(id)))];
      if (!missing.length) break;
      for (const r of await prisma.task.findMany({ where: { id: { in: missing } }, select: taskSelect })) known.set(r.id, r);
    }
    const out = new Map<string, TaskRef>();
    for (const r of rows) {
      let at: Row | undefined = r;
      for (let hop = 0; at?.mergedIntoId && hop < MAX_MERGE_HOPS; hop++) at = known.get(at.mergedIntoId);
      if (at && !at.mergedIntoId && !at.deletedAt && !at.project.deletedAt) out.set(r.id, { id: at.id, key: at.key });
    }
    return out;
  }

  return {
    async source(commentId) {
      const c = await prisma.comment.findFirst({ where: { id: commentId, deletedAt: null, task: { is: liveTaskWhere } }, select: { id: true, taskId: true, task: { select: { key: true, projectId: true } } } });
      return c ? { id: c.id, taskId: c.taskId, taskKey: c.task.key, projectId: c.task.projectId } : null;
    },
    async origin(taskId) {
      const t = await prisma.task.findUnique({ where: { id: taskId }, select: { sourceComment: { select: { id: true, deletedAt: true, task: { select: taskSelect } } } } });
      const c = t?.sourceComment;
      if (!c) return null;
      const on = (await openable([c.task])).get(c.task.id);
      // Merged together since: the comment is on this very task — nothing to link to.
      return on && on.id !== taskId ? { ...on, commentId: c.deletedAt ? null : c.id } : null;
    },
    async made(taskId) {
      const rows = await prisma.task.findMany({ where: { sourceComment: { is: { taskId, deletedAt: null } } }, select: { ...taskSelect, sourceCommentId: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
      if (!rows.length) return [];
      const now = await openable(rows);
      const seen = new Set<string>();
      return rows.flatMap((r) => {
        const task = now.get(r.id);
        const pair = `${r.sourceCommentId} ${task?.id}`;
        if (!task || task.id === taskId || seen.has(pair)) return [];
        seen.add(pair);
        return [{ commentId: r.sourceCommentId!, ...task }];
      });
    },
  };
}
