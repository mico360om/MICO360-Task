import type { PrismaClient } from '@prisma/client';
import { STAFF_ONLY_WHERE } from '../clients/client-kind';
import { LIVE_PROJECT_WHERE } from '../companies/company-access';
import { NOT_ARCHIVED } from '../tasks/task-archive-where';
import { isTaskDone } from '../tasks/task-status';
import { deadlineOf, type PlanTask } from './sms-plan';
import type { SmsFacts, SmsPersonFacts, SmsTaskFacts } from './sms-service';

/** A due date is stored as the day's UTC midnight: its key is the ISO date. */
export const dueDayOf = (d: Date | null): string | null => (d ? d.toISOString().slice(0, 10) : null);

/** A task created with its people: who created it assigned them (no ASSIGNED line is written then). */
const CREATED_WITH_MS = 10_000;

export interface PrismaSmsFactsDeps {
  prisma: PrismaClient;
  timeZone: string;
  /** The end of the working day ("17:00") of the task's project's company. */
  workdayEnd(projectId: string): Promise<string>;
}

/**
 * Assigned when the task was made. Offline app: a task made offline keeps when it was made (createdAt, maybe hours
 * ago) while its people are dated on arrival — so for one its maker made Super Urgent, the stamp's time (arrival) counts too.
 */
function createdWith(t: { createdAt: Date; createdById: string; superUrgentAt: Date | null; superUrgentById: string | null }, assignedAt: Date): boolean {
  const near = (d: Date | null) => d !== null && Math.abs(assignedAt.getTime() - d.getTime()) <= CREATED_WITH_MS;
  return near(t.createdAt) || (t.superUrgentById === t.createdById && near(t.superUrgentAt));
}

/** What the SMS sweep reads: Super Urgent tasks, their people, and the facts that stop a message. */
export function createPrismaSmsFacts(deps: PrismaSmsFactsDeps): SmsFacts {
  const { prisma } = deps;
  const ends = new Map<string, Promise<string>>();
  const endOf = (projectId: string) => {
    if (!ends.has(projectId)) ends.set(projectId, deps.workdayEnd(projectId).catch(() => '17:00'));
    return ends.get(projectId)!;
  };
  const deadline = async (projectId: string, dueDay: string | null) => (dueDay ? deadlineOf(dueDay, await endOf(projectId), deps.timeZone) : null);

  return {
    async stampSuperUrgent(now) {
      ends.clear(); // working hours may have changed since the last run
      await prisma.task.updateMany({ where: { priority: 'SUPER_URGENT', superUrgentAt: null }, data: { superUrgentAt: now } });
      await prisma.task.updateMany({ where: { priority: { not: 'SUPER_URGENT' }, superUrgentAt: { not: null } }, data: { superUrgentAt: null, superUrgentById: null } });
    },

    async superUrgentTasks(): Promise<PlanTask[]> {
      const rows = await prisma.task.findMany({
        where: { priority: 'SUPER_URGENT', superUrgentAt: { not: null }, deletedAt: null, mergedIntoId: null, completedAt: null, ...NOT_ARCHIVED, project: { is: { deletedAt: null, ...LIVE_PROJECT_WHERE } } },
        select: {
          id: true,
          projectId: true,
          dueDate: true,
          createdAt: true,
          createdById: true,
          completedAt: true,
          superUrgentAt: true,
          superUrgentById: true,
          column: { select: { category: true } },
          assignees: { select: { userId: true, assignedAt: true } },
        },
      });
      const open = rows.filter((t) => !isTaskDone({ columnCategory: t.column?.category ?? null, completedAt: t.completedAt }) && t.assignees.length > 0);
      if (open.length === 0) return [];
      // Who assigned each person: the latest ASSIGNED line naming them.
      const lines = await prisma.activity.findMany({ where: { taskId: { in: open.map((t) => t.id) }, action: 'ASSIGNED' }, select: { taskId: true, userId: true, meta: true, createdAt: true }, orderBy: { createdAt: 'asc' } });
      const by = new Map<string, string | null>();
      for (const l of lines) {
        const who = (l.meta as { assigneeId?: unknown } | null)?.assigneeId;
        if (l.taskId && typeof who === 'string') by.set(`${l.taskId}|${who}`, l.userId ?? null);
      }
      const out: PlanTask[] = [];
      for (const t of open) {
        const dueDay = dueDayOf(t.dueDate);
        out.push({
          id: t.id,
          dueDay,
          deadline: await deadline(t.projectId, dueDay),
          superUrgentAt: t.superUrgentAt!,
          superUrgentById: t.superUrgentById,
          assignees: t.assignees.map((a) => ({
            userId: a.userId,
            assignedAt: a.assignedAt,
            assignedById: by.get(`${t.id}|${a.userId}`) ?? (createdWith(t, a.assignedAt) ? t.createdById : null),
          })),
        });
      }
      return out;
    },

    async tasks(ids) {
      const out = new Map<string, SmsTaskFacts>();
      if (ids.length === 0) return out;
      const rows = await prisma.task.findMany({
        where: { id: { in: ids } },
        select: {
          id: true,
          key: true,
          title: true,
          projectId: true,
          priority: true,
          dueDate: true,
          deletedAt: true,
          mergedIntoId: true,
          archivedAt: true,
          completedAt: true,
          column: { select: { category: true } },
          project: { select: { status: true, deletedAt: true, companies: { select: { company: { select: { status: true } } } } } },
          assignees: { select: { userId: true } },
        },
      });
      for (const t of rows) {
        const dueDay = dueDayOf(t.dueDate);
        const companies = t.project?.companies ?? [];
        out.set(t.id, {
          key: t.key,
          title: t.title,
          deleted: !!t.deletedAt,
          merged: !!t.mergedIntoId,
          archived: !!t.archivedAt,
          projectArchived: !t.project || t.project.status === 'ARCHIVED' || !!t.project.deletedAt || (companies.length > 0 && companies.every((c) => c.company.status !== 'ACTIVE')),
          done: isTaskDone({ columnCategory: t.column?.category ?? null, completedAt: t.completedAt }),
          superUrgent: t.priority === 'SUPER_URGENT',
          urgent: t.priority === 'URGENT',
          dueDay,
          deadline: await deadline(t.projectId, dueDay),
          assigneeIds: t.assignees.map((a) => a.userId),
        });
      }
      return out;
    },

    async people(ids) {
      const out = new Map<string, SmsPersonFacts>();
      if (ids.length === 0) return out;
      const rows = await prisma.user.findMany({
        where: { id: { in: ids } },
        select: { id: true, status: true, deletedAt: true, smsPhone: true, smsUrgent: true, smsMeeting: true, smsApproval: true, smsUrgentOverdue: true, smsSystem: true, smsRule: true, urgentChannel: true, whatsappFallback: true },
      });
      const staff = new Set((await prisma.user.findMany({ where: { id: { in: ids }, ...STAFF_ONLY_WHERE }, select: { id: true } })).map((u) => u.id));
      // More SMS: system alerts go to administrators only.
      const admins = new Set((await prisma.user.findMany({ where: { id: { in: ids }, roles: { some: { role: { name: 'ADMIN' } } } }, select: { id: true } })).map((u) => u.id));
      for (const u of rows) {
        out.set(u.id, {
          active: !u.deletedAt && u.status === 'ACTIVE' && staff.has(u.id),
          smsUrgent: u.smsUrgent,
          phone: u.smsPhone,
          kinds: { smsMeeting: u.smsMeeting, smsApproval: u.smsApproval, smsUrgentOverdue: u.smsUrgentOverdue, smsSystem: u.smsSystem, smsRule: u.smsRule },
          admin: admins.has(u.id),
          channel: u.urgentChannel === 'WHATSAPP' || u.urgentChannel === 'BOTH' ? u.urgentChannel : 'SMS',
          waFallback: u.whatsappFallback,
        });
      }
      return out;
    },
  };
}
