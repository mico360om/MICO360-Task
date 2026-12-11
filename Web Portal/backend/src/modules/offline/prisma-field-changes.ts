import type { PrismaClient } from '@prisma/client';
import type { Clash } from './clash';

/** A task field → how its history line names it (task-changes.ts: an UPDATED line's `changes[].field`). */
const HISTORY_FIELD: Record<string, string> = {
  title: 'title',
  description: 'description',
  priority: 'priority',
  dueDate: 'dueDate',
  recurrenceRule: 'repeat',
  inspectionFormId: 'inspectionForm',
  inspectionPlace: 'inspectionPlace',
  needsApproval: 'needsApproval',
};
/** A column change is a move: its own history lines (task-status-effects.ts). */
const MOVE_ACTIONS = ['MOVED', 'COMPLETED', 'REOPENED'];
/** How far back the history is read for one clash check (newest first). */
const LOOK_BACK = 200;

const nameOf = (u: { firstName: string | null; lastName: string | null; username: string }) =>
  [u.firstName, u.lastName].filter(Boolean).join(' ').trim() || u.username;

/**
 * Offline app: who last changed these fields of a task and when — the newest history line that touched each.
 * A field the history doesn't record (start date, hours, progress…) is left out: the clash then says only
 * when the task last changed.
 */
export function createPrismaTaskFieldChanges(prisma: PrismaClient) {
  return async (taskId: string, fields: string[]): Promise<Record<string, Pick<Clash, 'changedBy' | 'changedAt'>>> => {
    const wanted = fields.filter((f) => HISTORY_FIELD[f] || f === 'columnId');
    if (!wanted.length) return {};
    const rows = await prisma.activity.findMany({
      where: { taskId, action: { in: ['UPDATED', ...(wanted.includes('columnId') ? MOVE_ACTIONS : [])] } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: LOOK_BACK,
      select: { action: true, meta: true, createdAt: true, user: { select: { id: true, firstName: true, lastName: true, username: true } } },
    });
    const out: Record<string, Pick<Clash, 'changedBy' | 'changedAt'>> = {};
    for (const field of wanted) {
      const row = rows.find((r) => {
        if (field === 'columnId') return MOVE_ACTIONS.includes(r.action);
        if (r.action !== 'UPDATED') return false;
        const changes = (r.meta as { changes?: { field?: string }[] } | null)?.changes;
        return Array.isArray(changes) && changes.some((c) => c?.field === HISTORY_FIELD[field]);
      });
      if (row) out[field] = { changedBy: row.user ? { id: row.user.id, name: nameOf(row.user) } : null, changedAt: row.createdAt.toISOString() };
    }
    return out;
  };
}
