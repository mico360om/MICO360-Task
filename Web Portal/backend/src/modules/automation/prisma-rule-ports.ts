import type { PrismaClient } from '@prisma/client';
import { managerCompanyIds } from '../auth/company-manager';
import { PRIORITY_LABEL } from '../../lib/export-format';
import { taskNoticeBody } from '../notifications/task-notice';
import { archivedOf, ARCHIVE_SELECT, liveProjectWhere } from '../companies/project-archive';
import { STAFF_ONLY_WHERE } from '../clients/client-kind';
import { categoryNameKey } from '../tasks/task-categories';
import { fillPlaceholders, STATUS_LABEL, type RuleAction } from './rule-definition';
import type { ActionContext, EngineFacts, RuleActions, Step } from './rule-engine';
import type { TaskFacts } from './rule-match';
import type { RuleLookups } from './rule-service';
import type { RuleOptions } from './rule-routes';

/**
 * Automatic rules on the database: the facts a rule reads about a task, the lookups the rule form needs, and the
 * actions — made through the app's own services (so each change has its usual history line, notices, search
 * refresh and live board update), as the rule's owner, inside the rule (lib/rule-marks).
 */

const TASK_SELECT = {
  id: true,
  key: true,
  title: true,
  projectId: true,
  priority: true,
  dueDate: true,
  completedAt: true,
  createdById: true,
  archivedAt: true,
  column: { select: { category: true } },
  project: { select: { name: true, deletedAt: true, ...ARCHIVE_SELECT, companies: { select: { companyId: true, company: { select: { status: true } } } } } },
  tags: { select: { tag: { select: { name: true } } } },
  categories: { select: { category: { select: { name: true } } } },
  assignees: { select: { userId: true } },
  watchers: { select: { userId: true } },
} as const;

type TaskRow = {
  id: string;
  key: string;
  title: string;
  projectId: string;
  priority: string;
  dueDate: Date | null;
  completedAt: Date | null;
  createdById: string;
  archivedAt: Date | null;
  column: { category: string } | null;
  project: { name: string; deletedAt: Date | null; status: string; companies: { companyId: string; company: { status: 'ACTIVE' | 'ARCHIVED' } }[] };
  tags: { tag: { name: string } }[];
  categories: { category: { name: string } }[];
  assignees: { userId: string }[];
  watchers: { userId: string }[];
};

function toFacts(t: TaskRow): TaskFacts {
  const category = t.column?.category ?? null;
  return {
    id: t.id,
    key: t.key,
    title: t.title,
    projectId: t.projectId,
    projectName: t.project.name,
    projectClosed: !!t.project.deletedAt || !!t.archivedAt || archivedOf(t.project),
    companyIds: t.project.companies.map((c) => c.companyId),
    priority: t.priority,
    category,
    done: category === 'DONE' || !!t.completedAt,
    dueDate: t.dueDate,
    tags: t.tags.map((x) => x.tag.name),
    categories: t.categories.map((x) => x.category.name),
    assigneeIds: t.assignees.map((a) => a.userId),
    watcherIds: t.watchers.map((w) => w.userId),
    createdById: t.createdById,
  };
}

export function createPrismaRuleFacts(prisma: PrismaClient): EngineFacts {
  return {
    async task(taskId) {
      const t = await prisma.task.findFirst({ where: { id: taskId, deletedAt: null }, select: TASK_SELECT });
      return t ? toFacts(t as unknown as TaskRow) : null;
    },
    async timeCandidates(companyId, projectIds) {
      const rows = await prisma.task.findMany({
        where: {
          deletedAt: null,
          archivedAt: null,
          completedAt: null,
          dueDate: { not: null },
          column: { category: { not: 'DONE' } },
          projectId: projectIds ? { in: projectIds } : undefined,
          project: { is: liveProjectWhere({ deletedAt: null, companies: { some: { companyId } } }) },
        },
        select: TASK_SELECT,
        take: 5000,
      });
      return rows.map((t) => toFacts(t as unknown as TaskRow));
    },
  };
}

const displayName = (u: { firstName: string | null; lastName: string | null; username: string }) => [u.firstName, u.lastName].filter(Boolean).join(' ') || u.username;

export function createPrismaRuleLookups(prisma: PrismaClient): RuleLookups & { options(companyIds?: string[] | null): Promise<RuleOptions> } {
  const names = async (ids: string[]) => {
    const users = ids.length ? await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, firstName: true, lastName: true, username: true } }) : [];
    return new Map(users.map((u) => [u.id, displayName(u)]));
  };
  return {
    async companyActive(companyId) {
      return (await prisma.company.count({ where: { id: companyId, status: 'ACTIVE' } })) > 0;
    },
    async projectsInCompany(companyId, projectIds) {
      const rows = await prisma.projectCompany.findMany({ where: { companyId, projectId: { in: projectIds }, project: { deletedAt: null } }, select: { projectId: true } });
      return rows.map((r) => r.projectId);
    },
    async activePeople(userIds) {
      const rows = await prisma.user.findMany({ where: { id: { in: userIds }, deletedAt: null, status: 'ACTIVE', ...STAFF_ONLY_WHERE }, select: { id: true } });
      return rows.map((r) => r.id);
    },
    async taskIdByKey(key) {
      const t = await prisma.task.findFirst({ where: { key, deletedAt: null }, select: { id: true } });
      if (t) return t.id;
      // A task that moved to another project is still found by its old number.
      const alias = await prisma.taskKeyAlias.findFirst({ where: { key }, select: { taskId: true } }).catch(() => null);
      return alias?.taskId ?? null;
    },
    names,
    async companiesLedBy(viewer) {
      if (viewer.roles.includes('ADMIN')) return null;
      return managerCompanyIds(prisma, viewer);
    },
    async peopleInCompany(companyId, userIds) {
      const rows = await prisma.companyMember.findMany({ where: { companyId, userId: { in: userIds } }, select: { userId: true } });
      return rows.map((r) => r.userId);
    },
    /** The form's choices; a company Manager's are limited to their companies (their projects and people). */
    async options(companyIds: string[] | null = null) {
      const inCo = companyIds ? { companies: { some: { companyId: { in: companyIds } } } } : {};
      const [companies, projects, people, tags] = await Promise.all([
        prisma.company.findMany({ where: { status: 'ACTIVE', ...(companyIds ? { id: { in: companyIds } } : {}) }, select: { id: true, name: true }, orderBy: { name: 'asc' } }),
        prisma.project.findMany({ where: liveProjectWhere({ deletedAt: null, ...inCo }), select: { id: true, name: true, code: true, companies: { select: { companyId: true } } }, orderBy: { name: 'asc' } }),
        prisma.user.findMany({
          where: { deletedAt: null, status: 'ACTIVE', ...STAFF_ONLY_WHERE, ...inCo },
          select: { id: true, firstName: true, lastName: true, username: true, companies: { select: { companyId: true } } },
          orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }],
        }),
        prisma.tag.findMany({ select: { name: true }, orderBy: { name: 'asc' }, take: 500 }),
      ]);
      return {
        companies,
        projects: projects.map((p) => ({ id: p.id, name: p.name, code: p.code, companyIds: p.companies.map((c) => c.companyId) })),
        people: people.map((u) => ({ id: u.id, name: displayName(u), companyIds: u.companies.map((c) => c.companyId) })),
        tags: tags.map((t) => t.name),
      };
    },
  };
}

/** What the actions need from the rest of the server (server.ts binds them). */
export interface RuleActionPorts {
  prisma: PrismaClient;
  /** The people who run the project (else the admins). */
  projectRunners(projectId: string): Promise<string[]>;
  /** Of these people, those who can open the task now (active, in its project's audience). */
  canOpen(taskId: string, userIds: string[]): Promise<string[]>;
  notify(n: { userId: string; type: string; title: string; body: string | null; entityType: string; entityId: string }): Promise<unknown>;
  setPriority(taskId: string, priority: string, actorId: string): Promise<unknown>;
  moveTo(taskId: string, columnId: string, actorId: string): Promise<unknown>;
  assign(taskId: string, userId: string, actorId: string): Promise<unknown>;
  /** Of these people, those who may be assigned in the project. */
  assignable(projectId: string, userIds: string[]): Promise<string[]>;
  watch(taskId: string, userId: string): Promise<unknown>;
  setTags(taskId: string, names: string[]): Promise<unknown>;
  setCategories(taskId: string, categoryIds: string[], actorId: string): Promise<unknown>;
  comment(taskId: string, actorId: string, body: string): Promise<unknown>;
  history(entry: { taskId: string; projectId: string; userId: string; action: string; meta: Record<string, unknown> }): Promise<unknown>;
  /** Open boards show the change. */
  changed(taskId: string): Promise<void>;
}

const NOTICE_TYPE = 'TASK_RULE';
const andList = (items: string[]) => (items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`);
const people = (names: string[]) => (names.length <= 3 ? andList(names) : `${names.slice(0, 3).join(', ')} and ${names.length - 3} more`);

export function createPrismaRuleActions(ports: RuleActionPorts): RuleActions {
  const { prisma } = ports;
  const namesOf = async (ids: string[]) => {
    const users = ids.length ? await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, firstName: true, lastName: true, username: true } }) : [];
    const m = new Map(users.map((u) => [u.id, displayName(u)]));
    return ids.map((id) => m.get(id) ?? 'someone');
  };

  /** Who the rule acts as: whoever last saved it, else who made it, else any administrator — an active administrator. */
  async function actorOf(ctx: ActionContext): Promise<string> {
    const wanted = [ctx.rule.updatedById, ctx.rule.createdById].filter((x): x is string => !!x);
    const admins = await prisma.user.findMany({
      where: { deletedAt: null, status: 'ACTIVE', roles: { some: { role: { name: 'ADMIN' } } } },
      select: { id: true },
      orderBy: { createdAt: 'asc' },
    });
    const ids = admins.map((a) => a.id);
    const pick = wanted.find((w) => ids.includes(w)) ?? ids[0];
    if (!pick) throw new Error('no active administrator to act as');
    return pick;
  }

  const step = (ctx: ActionContext, did: string, would: string, ownLine = false): Step => ({ status: 'done', words: ctx.dry ? would : did, ownLine });
  const nothing = (words: string): Step => ({ status: 'nothing', words });
  const failed = (words: string): Step => ({ status: 'failed', words });

  async function recipients(a: Extract<RuleAction, { type: 'NOTIFY' }>, ctx: ActionContext): Promise<string[]> {
    const t = ctx.task;
    const ids = new Set<string>(a.userIds);
    for (const g of a.groups) {
      if (g === 'ASSIGNEES') t.assigneeIds.forEach((u) => ids.add(u));
      if (g === 'WATCHERS') t.watcherIds.forEach((u) => ids.add(u));
      if (g === 'CREATOR') ids.add(t.createdById);
      if (g === 'PROJECT_MANAGERS') (await ports.projectRunners(t.projectId)).forEach((u) => ids.add(u));
      if (g === 'ADMINS') {
        const admins = await prisma.user.findMany({ where: { deletedAt: null, status: 'ACTIVE', roles: { some: { role: { name: 'ADMIN' } } } }, select: { id: true } });
        admins.forEach((u) => ids.add(u.id));
      }
    }
    // Never the person who just did it; only people who can open the task.
    if (ctx.eventActorId) ids.delete(ctx.eventActorId);
    return ids.size ? ports.canOpen(t.id, [...ids]) : [];
  }

  async function run(action: RuleAction, ctx: ActionContext): Promise<Step> {
    const t = ctx.task;
    const values = { task: `${t.key} · ${t.title}`, project: t.projectName, days: ctx.days, rule: ctx.rule.name };
    switch (action.type) {
      case 'NOTIFY': {
        const to = await recipients(action, ctx);
        if (to.length === 0) return nothing('No one to notify.');
        const names = await namesOf(to);
        if (!ctx.dry) {
          const title = action.message ? fillPlaceholders(action.message, values).slice(0, 200) : `Automatic rule: ${ctx.rule.name}`.slice(0, 200);
          for (const userId of to) await ports.notify({ userId, type: NOTICE_TYPE, title, body: taskNoticeBody(t), entityType: 'task', entityId: t.id });
        }
        return step(ctx, `Notified ${people(names)}.`, `Would notify ${people(names)}.`);
      }
      case 'SET_PRIORITY': {
        const label = PRIORITY_LABEL[action.priority];
        if (t.priority === action.priority) return nothing(`The priority is already ${label}.`);
        if (!ctx.dry) await ports.setPriority(t.id, action.priority, await actorOf(ctx));
        return step(ctx, `Set the priority to ${label}.`, `Would set the priority to ${label} (now ${PRIORITY_LABEL[t.priority] ?? t.priority}).`, true);
      }
      case 'MOVE_TO_STATUS': {
        const label = STATUS_LABEL[action.status];
        if (t.category === action.status) return nothing(`It is already in ${label}.`);
        const column = await prisma.kanbanColumn.findFirst({ where: { projectId: t.projectId, category: action.status, enabled: true }, orderBy: { position: 'asc' }, select: { id: true, name: true } });
        if (!column) return failed(`Its project has no ${label} column.`);
        if (!ctx.dry) await ports.moveTo(t.id, column.id, await actorOf(ctx));
        return step(ctx, `Moved it to ${column.name}.`, `Would move it to ${column.name}.`, true);
      }
      case 'ADD_ASSIGNEE': {
        const [name] = await namesOf([action.userId]);
        if (t.assigneeIds.includes(action.userId)) return nothing(`${name} is already assigned.`);
        if ((await ports.assignable(t.projectId, [action.userId])).length === 0) return failed(`${name} can’t be assigned in this project.`);
        if (!ctx.dry) await ports.assign(t.id, action.userId, await actorOf(ctx));
        return step(ctx, `Assigned ${name}.`, `Would assign ${name}.`, true);
      }
      case 'ADD_WATCHER': {
        const [name] = await namesOf([action.userId]);
        if (t.watcherIds.includes(action.userId)) return nothing(`${name} is already watching it.`);
        if ((await ports.canOpen(t.id, [action.userId])).length === 0) return failed(`${name} can’t open this task.`);
        if (!ctx.dry) await ports.watch(t.id, action.userId);
        return step(ctx, `Added ${name} as a watcher.`, `Would add ${name} as a watcher.`);
      }
      case 'ADD_TAG': {
        if (t.tags.some((x) => x.toLowerCase() === action.tag.toLowerCase())) return nothing(`It already has the tag “${action.tag}”.`);
        if (!ctx.dry) await ports.setTags(t.id, [...t.tags, action.tag]);
        return step(ctx, `Added the tag “${action.tag}”.`, `Would add the tag “${action.tag}”.`);
      }
      case 'ADD_CATEGORY': {
        if (t.categories.some((x) => categoryNameKey(x) === categoryNameKey(action.category))) return nothing(`It already has the category “${action.category}”.`);
        const cats = await prisma.projectCategory.findMany({ where: { projectId: t.projectId, retiredAt: null }, select: { id: true, name: true } });
        const cat = cats.find((c) => categoryNameKey(c.name) === categoryNameKey(action.category));
        if (!cat) return nothing(`Its project has no category “${action.category}”.`);
        if (!ctx.dry) {
          const current = await prisma.taskCategory.findMany({ where: { taskId: t.id }, select: { categoryId: true } });
          await ports.setCategories(t.id, [...current.map((c) => c.categoryId), cat.id], await actorOf(ctx));
        }
        return step(ctx, `Added the category “${cat.name}”.`, `Would add the category “${cat.name}”.`, true);
      }
      case 'ADD_COMMENT': {
        const body = fillPlaceholders(action.text, values);
        if (!ctx.dry) await ports.comment(t.id, await actorOf(ctx), body);
        return step(ctx, 'Added a comment.', `Would add the comment “${body.length > 80 ? `${body.slice(0, 79)}…` : body}”.`, true);
      }
    }
  }

  return {
    async run(action, ctx) {
      const out = await run(action, ctx);
      if (!ctx.dry && out.status === 'done') await ports.changed(ctx.task.id).catch(() => undefined);
      return out;
    },
    async historyLine(ctx, words) {
      await ports.history({ taskId: ctx.task.id, projectId: ctx.task.projectId, userId: await actorOf(ctx), action: 'RULE_RAN', meta: { did: words } });
    },
  };
}
