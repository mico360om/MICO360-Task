import type { Prisma, PrismaClient } from '@prisma/client';
import { archivedOf, ARCHIVE_SELECT } from '../../companies/project-archive';
import { COMPANY_MANAGER_ROLE } from '../../auth/company-manager';
import { DEFAULT_PERSON_KINDS } from '../../sms/sms-kinds';
import type { MicoAiDataPort, Viewer } from '../mico-ai-data';
import { createPrismaEarlierTasks } from '../../tasks/prisma-earlier-tasks';
import { visibleEarlier } from '../../tasks/start-early';
import type { MicoAiRulesPort, RuleHealth, RulePerson, RulePersonPolicy, RulePriorityRow, RuleSettingValue, TaskOrigin } from './rules-port';

/**
 * The rule lookups' port on the database (17 Dec 2026). Every answer comes from the app's own rule
 * code — the project-access rule, `canManageProject`, the notification policy wiring, the health service,
 * My Priorities — passed in by server.ts, so MICO AI explains exactly what the screens do. Read-only.
 */
export interface PrismaRulesPortDeps {
  prisma: PrismaClient;
  data: Pick<MicoAiDataPort, 'findTask'>;
  projectAccess: {
    accessibleProjectIds(userId: string, roles: string[], pick?: string | null): Promise<string[] | null>;
    canViewTask(userId: string, roles: string[], taskId: string): Promise<boolean>;
  };
  projectAuthz: {
    canManageProject(userId: string, roles: string[], projectId: string): Promise<boolean>;
    manageableProjectIds(userId: string, roles: string[], projectIds: string[]): Promise<Set<string>>;
  };
  activeCompanyIds(userId: string): Promise<string[]>;
  personPolicy(userId: string): Promise<RulePersonPolicy>;
  /** The person's company's notification rules (Settings → Notifications for administrators). */
  companyPolicy(userId: string): Promise<Record<string, unknown>>;
  projectHealth(projectId: string): Promise<RuleHealth | null>;
  priorities?(viewer: { id: string; roles: string[] }, pick: string | null): Promise<{ items: Array<{ task?: { id: string } | undefined; group: number; reason: { code: string }; also: Array<{ code: string }> }> }>;
  carryForward(): Promise<{ enabled: boolean; statuses: string[] }>;
  /** System Settings → SMS: on, and what sends a text (no addresses, keys or numbers). */
  smsSetup(): Promise<Record<string, unknown>>;
  /** AI Management: whether AI answers are ready (no keys, no addresses). */
  aiSetup(): Promise<Record<string, unknown>>;
}

const nameOf = (u: { firstName: string; lastName: string; username: string }) => [u.firstName, u.lastName].filter(Boolean).join(' ').trim() || u.username;
const PERSON = { id: true, firstName: true, lastName: true, username: true } as const;
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function createPrismaRulesPort(deps: PrismaRulesPortDeps): MicoAiRulesPort {
  const earlier = createPrismaEarlierTasks(deps.prisma);
  const { prisma } = deps;

  async function people(where: Prisma.UserWhereInput): Promise<RulePerson[]> {
    const rows = await prisma.user.findMany({ where: { status: 'ACTIVE', ...where }, select: PERSON, orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }], take: 12 });
    return rows.map((u) => ({ id: u.id, name: nameOf(u) }));
  }

  /** The automatic rule that made this task (its follow-up step names the task's key). */
  async function ruleThatMade(key: string, createdAt: Date) {
    const runs = await prisma.automationRuleRun.findMany({
      where: { summary: { contains: `follow-up task ${key}` }, createdAt: { gte: new Date(createdAt.getTime() - 60_000) } },
      select: { summary: true, rule: { select: { id: true, name: true, companyId: true } } },
      orderBy: { createdAt: 'asc' },
      take: 5,
    });
    const exact = new RegExp(`follow-up task ${escapeRe(key)}(?![A-Za-z0-9_-])`);
    return runs.find((r) => exact.test(r.summary))?.rule ?? null;
  }

  /** The automatic rule whose run on this task sent a notice (within a few minutes before it). */
  async function ruleThatSent(taskId: string | null, at: Date) {
    if (!taskId) return null;
    const run = await prisma.automationRuleRun.findFirst({
      where: { taskId, result: { not: 'FAILED' }, createdAt: { gte: new Date(at.getTime() - 10 * 60_000), lte: new Date(at.getTime() + 60_000) } },
      select: { rule: { select: { id: true, name: true, companyId: true } } },
      orderBy: { createdAt: 'desc' },
    });
    return run?.rule ?? null;
  }

  return {
    async viewerFacts(v: Viewer) {
      const [companyIds, visible] = await Promise.all([deps.activeCompanyIds(v.userId), deps.projectAccess.accessibleProjectIds(v.userId, v.roles, v.pick ?? null)]);
      const companies = companyIds.length ? await prisma.company.findMany({ where: { id: { in: companyIds } }, select: { id: true, name: true }, orderBy: { name: 'asc' } }) : [];
      const runs = visible === null ? [] : [...(await deps.projectAuthz.manageableProjectIds(v.userId, v.roles, visible))];
      return { companies, visibleProjectIds: visible, runsProjectIds: runs };
    },
    canViewTask: (v, taskId) => deps.projectAccess.canViewTask(v.userId, v.roles, taskId),
    canManageProject: (v, projectId) => deps.projectAuthz.canManageProject(v.userId, v.roles, projectId),
    async findTaskId(said) {
      return (await deps.data.findTask(null, said))?.id ?? null;
    },

    async taskFacts(taskId) {
      const t = await prisma.task.findFirst({
        where: { id: taskId, deletedAt: null },
        select: {
          id: true, key: true, title: true, projectId: true, createdById: true, priority: true, dueDate: true, completedAt: true, archivedAt: true, boardDate: true,
          needsApproval: true, approvalRequestedAt: true, approvedAt: true, recurrenceRule: true, recurrenceParentId: true, recurrenceSourceId: true,
          meetingId: true, duplicatedFromId: true, inspectionFormId: true, createdAt: true,
          assignees: { select: { userId: true } },
          column: { select: { name: true, category: true, enabled: true } },
          project: { select: { name: true, carryForward: true, ...ARCHIVE_SELECT } },
        },
      });
      if (!t) return null;
      const created = await prisma.activity.findFirst({ where: { taskId, action: 'CREATED' }, select: { meta: true }, orderBy: { createdAt: 'asc' } });
      const meta = (created?.meta && typeof created.meta === 'object' && !Array.isArray(created.meta) ? created.meta : {}) as Record<string, unknown>;
      const byId = t.createdById;
      let origin: TaskOrigin = { kind: 'person', byId };
      const rule = await ruleThatMade(t.key, t.createdAt);
      if (rule) origin = { kind: 'rule', byId, ruleId: rule.id, ruleName: rule.name, companyId: rule.companyId };
      else if (t.recurrenceSourceId || t.recurrenceParentId || meta.recurring) {
        const src = t.recurrenceSourceId ? await prisma.task.findUnique({ where: { id: t.recurrenceSourceId }, select: { key: true } }) : null;
        origin = { kind: 'repeat', byId, sourceKey: src?.key ?? (typeof meta.sourceKey === 'string' ? meta.sourceKey : null) };
      } else if (t.inspectionFormId) origin = { kind: 'inspection', byId };
      else if (t.duplicatedFromId) origin = { kind: 'duplicate', byId, fromTaskId: t.duplicatedFromId };
      else if (t.meetingId) origin = { kind: 'meeting', byId, meetingId: t.meetingId };
      else if (typeof meta.template === 'string') origin = { kind: 'template', byId, template: meta.template };
      else if (await prisma.importBatchItem.findFirst({ where: { entityId: taskId }, select: { batchId: true } })) origin = { kind: 'import', byId };
      return {
        id: t.id,
        key: t.key,
        title: t.title,
        projectId: t.projectId,
        projectName: t.project.name,
        projectStatus: t.project.status,
        projectArchived: archivedOf(t.project),
        projectCarryForward: t.project.carryForward,
        createdById: t.createdById,
        assigneeIds: t.assignees.map((a) => a.userId),
        column: { name: t.column.name, category: t.column.category, enabled: t.column.enabled },
        priority: t.priority,
        dueDate: t.dueDate,
        completedAt: t.completedAt,
        archivedAt: t.archivedAt,
        boardDate: t.boardDate,
        needsApproval: t.needsApproval,
        approvalRequestedAt: t.approvalRequestedAt,
        approvedAt: t.approvedAt,
        repeating: t.recurrenceRule != null || t.recurrenceParentId != null,
        origin,
      };
    },

    async carryForwardOn() {
      return (await deps.carryForward()).enabled;
    },

    async ownNotice(v, q) {
      // Only the asker's own rows: every query is held to their user id (their email address for emails).
      const text = q.text?.trim().slice(0, 100);
      type Found = { channel: 'bell' | 'sms' | 'email'; id: string; type: string; title: string; at: Date; taskId: string | null; projectId: string | null };
      const found: Found[] = [];
      const want = (c: Found['channel']) => !q.channel || q.channel === c;
      if (want('bell')) {
        const n = await prisma.notification.findFirst({
          where: { userId: v.userId, ...(q.id ? { id: q.id } : {}), ...(text ? { OR: [{ title: { contains: text } }, { body: { contains: text } }] } : {}) },
          select: { id: true, type: true, title: true, createdAt: true, entityType: true, entityId: true, projectId: true },
          orderBy: { createdAt: 'desc' },
        });
        if (n) found.push({ channel: 'bell', id: n.id, type: n.type, title: n.title, at: n.createdAt, taskId: n.entityType === 'task' || n.entityType === 'TASK' ? n.entityId : null, projectId: n.projectId });
      }
      if (want('sms')) {
        const s = await prisma.smsMessage.findFirst({
          where: { userId: v.userId, ...(q.id ? { id: q.id } : {}), ...(text ? { text: { contains: text } } : {}) },
          select: { id: true, kind: true, text: true, createdAt: true, taskId: true },
          orderBy: { createdAt: 'desc' },
        });
        if (s) found.push({ channel: 'sms', id: s.id, type: s.kind, title: s.text.slice(0, 120), at: s.createdAt, taskId: s.taskId, projectId: null });
      }
      if (want('email')) {
        const me = await prisma.user.findUnique({ where: { id: v.userId }, select: { email: true } });
        const e = me
          ? await prisma.emailLog.findFirst({
              where: { toAddress: me.email, ...(q.id ? { id: q.id } : {}), ...(text ? { subject: { contains: text } } : {}) },
              select: { id: true, template: true, subject: true, createdAt: true },
              orderBy: { createdAt: 'desc' },
            })
          : null;
        if (e) found.push({ channel: 'email', id: e.id, type: e.template, title: e.subject, at: e.createdAt, taskId: null, projectId: null });
      }
      const hit = found.sort((a, b) => b.at.getTime() - a.at.getTime())[0];
      if (!hit) return null;
      const fromRule = hit.type === 'TASK_RULE' || hit.type === 'RULE';
      return { ...hit, rule: fromRule ? await ruleThatSent(hit.taskId, hit.at) : null };
    },

    personPolicy: (userId) => deps.personPolicy(userId),

    async smsSwitches(userId) {
      const u = await prisma.user.findUnique({ where: { id: userId }, select: { smsUrgent: true, smsMeeting: true, smsApproval: true, smsUrgentOverdue: true, smsSystem: true, smsRule: true } });
      if (!u) return null;
      const { smsUrgent, ...kinds } = u;
      return { on: smsUrgent, kinds: { ...DEFAULT_PERSON_KINDS, ...kinds } };
    },

    projectHealth: (projectId) => deps.projectHealth(projectId),

    async earlierOf(v, taskId) {
      const seen = await visibleEarlier(await earlier.unfinished(taskId), (id) => deps.projectAccess.canViewTask(v.userId, v.roles, id));
      return { keys: seen.tasks.map((t) => t.key), hidden: seen.hidden };
    },

    async priorityOf(v, taskId): Promise<RulePriorityRow | null> {
      if (!deps.priorities) return null;
      const items = (await deps.priorities({ id: v.userId, roles: v.roles }, v.pick ?? null)).items;
      const i = items.findIndex((r) => r.task?.id === taskId);
      if (i < 0) return null;
      const r = items[i]!;
      return { taskId, position: i + 1, group: r.group, reason: r.reason as RulePriorityRow['reason'], also: r.also as RulePriorityRow['also'] };
    },

    async projectManagers(projectId) {
      const p = await prisma.project.findUnique({ where: { id: projectId }, select: { ownerId: true, managerId: true, members: { where: { role: 'MANAGER' }, select: { userId: true } } } });
      if (!p) return [];
      const ids = [...new Set([p.ownerId, p.managerId, ...p.members.map((m) => m.userId)].filter((x): x is string => !!x))];
      return ids.length ? people({ id: { in: ids } }) : [];
    },

    async companyLeads(companyIds) {
      const inThem = companyIds.length ? { companies: { some: { companyId: { in: companyIds } } } } : {};
      const admins = await people({ roles: { some: { role: { name: 'ADMIN' } } }, ...inThem });
      return {
        // Administrators of these companies (else every administrator: someone always answers).
        admins: admins.length ? admins : await people({ roles: { some: { role: { name: 'ADMIN' } } } }),
        managers: companyIds.length ? await people({ roles: { some: { role: { name: COMPANY_MANAGER_ROLE } } }, NOT: { roles: { some: { role: { name: 'ADMIN' } } } }, ...inThem }) : [],
      };
    },

    async settingValue(key, v): Promise<RuleSettingValue> {
      if (key === 'company-notifications') return deps.companyPolicy(v.userId);
      if (key === 'sms-setup') return deps.smsSetup();
      if (key === 'ai-features') return deps.aiSetup();
      if (key === 'carry-forward') return deps.carryForward();
      if (key.startsWith('project-carry-forward:')) {
        const p = await prisma.project.findUnique({ where: { id: key.slice('project-carry-forward:'.length) }, select: { carryForward: true } });
        return p ? { on: p.carryForward } : null;
      }
      if (key === 'automatic-rules') {
        // An administrator: every company's; a Manager: their own companies' only.
        const admin = v.roles.includes('ADMIN');
        const companyIds = admin ? null : await deps.activeCompanyIds(v.userId);
        const rules = await prisma.automationRule.findMany({
          where: companyIds ? { companyId: { in: companyIds } } : {},
          select: { name: true, enabled: true, companyId: true },
          orderBy: [{ companyId: 'asc' }, { position: 'asc' }],
          take: 60,
        });
        const names = new Map((await prisma.company.findMany({ where: { id: { in: [...new Set(rules.map((r) => r.companyId))] } }, select: { id: true, name: true } })).map((c) => [c.id, c.name]));
        return { rules: rules.map((r) => ({ name: r.name, on: r.enabled, company: names.get(r.companyId) ?? '' })) };
      }
      return null;
    },

    async names(ids) {
      const rows = ids.length ? await prisma.user.findMany({ where: { id: { in: [...new Set(ids)] } }, select: PERSON }) : [];
      return new Map(rows.map((u) => [u.id, nameOf(u)]));
    },
  };
}
