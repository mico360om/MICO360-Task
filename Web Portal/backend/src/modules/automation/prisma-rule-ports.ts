import { Prisma, type PrismaClient } from '@prisma/client';
import { managerCompanyIds } from '../auth/company-manager';
import { PRIORITY_LABEL } from '../../lib/export-format';
import { dueDayKey, todayKey, zonedStartOfDay } from '../../lib/due-date';
import { addWorkingDays, shiftDay, zonedInstant } from '../../lib/working-days';
import { taskNoticeBody } from '../notifications/task-notice';
import { archivedOf, ARCHIVE_SELECT, liveProjectWhere } from '../companies/project-archive';
import { STAFF_ONLY_WHERE } from '../clients/client-kind';
import { categoryNameKey } from '../tasks/task-categories';
import { fieldNameKey, formatFieldValue, parseFieldValue, TASK_FIELD_TYPES, type TaskFieldDef, type TaskFieldOption, type TaskFieldType } from '../tasks/task-fields';
import { fieldsOfProject, toFieldRecord } from '../task-fields/task-field-service';
import { fillPlaceholders, STATUS_LABEL, type RuleAction } from './rule-definition';
import { placeholderDays, type ActionContext, type CandidateNeed, type EngineFacts, type RuleActions, type Step } from './rule-engine';
import type { TaskFacts } from './rule-match';
import type { RuleLookups } from './rule-service';
import type { RuleOptions } from './rule-routes';
import { runSendText, type RuleTextsPort } from './rule-texts';
import type { ReachFacts } from './rule-reach';

/**
 * Automatic rules on the database: the facts a rule reads about a task, the lookups the rule form needs, and the
 * actions — made through the app's own services (so each change has its usual history line, notices, search
 * refresh and live board update), as the rule's owner, inside the rule (lib/rule-marks).
 */

const TASK_SELECT = {
  id: true,
  key: true,
  title: true,
  description: true,
  projectId: true,
  priority: true,
  dueDate: true,
  startDate: true,
  completedAt: true,
  createdById: true,
  archivedAt: true,
  updatedAt: true,
  needsApproval: true,
  approvalRequestedAt: true,
  approvedAt: true,
  column: { select: { category: true } },
  project: { select: { name: true, deletedAt: true, ...ARCHIVE_SELECT, companies: { select: { companyId: true, company: { select: { status: true } } } } } },
  tags: { select: { tag: { select: { name: true } } } },
  categories: { select: { category: { select: { name: true } } } },
  assignees: { select: { userId: true } },
  watchers: { select: { userId: true } },
  fieldValues: { where: { field: { archivedAt: null } }, select: { value: true, field: true } },
} as const;

type TaskRow = Prisma.TaskGetPayload<{ select: typeof TASK_SELECT }>;

function toFacts(t: TaskRow, lastChange: Date | null = null): TaskFacts {
  const category = t.column?.category ?? null;
  const p = t.project as unknown as { name: string; deletedAt: Date | null; status: string; companies: { companyId: string }[] };
  return {
    id: t.id,
    key: t.key,
    title: t.title,
    description: t.description,
    projectId: t.projectId,
    projectName: p.name,
    projectClosed: !!p.deletedAt || archivedOf(p as never),
    archived: !!t.archivedAt,
    companyIds: p.companies.map((c) => c.companyId),
    priority: t.priority,
    category,
    done: category === 'DONE' || !!t.completedAt,
    dueDate: t.dueDate,
    startDate: t.startDate,
    lastActivityAt: lastChange && lastChange > t.updatedAt ? lastChange : t.updatedAt,
    needsApproval: t.needsApproval,
    approvalRequestedAt: t.approvalRequestedAt,
    approvedAt: t.approvedAt,
    tags: t.tags.map((x) => x.tag.name),
    categories: t.categories.map((x) => x.category.name),
    assigneeIds: t.assignees.map((a) => a.userId),
    watcherIds: t.watchers.map((w) => w.userId),
    createdById: t.createdById,
    fields: t.fieldValues.map((v) => ({ def: toFieldRecord(v.field), value: v.value })),
  };
}

/** Each task's newest history line. */
async function lastChanges(prisma: PrismaClient, taskIds: string[]): Promise<Map<string, Date>> {
  const out = new Map<string, Date>();
  for (let i = 0; i < taskIds.length; i += 1000) {
    const rows = await prisma.activity.groupBy({ by: ['taskId'], where: { taskId: { in: taskIds.slice(i, i + 1000) } }, _max: { createdAt: true } });
    for (const r of rows) if (r.taskId && r._max.createdAt) out.set(r.taskId, r._max.createdAt);
  }
  return out;
}

const NEED_WHERE: Record<CandidateNeed, Prisma.TaskWhereInput> = {
  due: { dueDate: { not: null } },
  start: { startDate: { not: null } },
  approval: { approvalRequestedAt: { not: null } },
  activity: {},
  open: {},
};

export function createPrismaRuleFacts(prisma: PrismaClient): EngineFacts {
  return {
    async task(taskId) {
      const t = await prisma.task.findFirst({ where: { id: taskId, deletedAt: null }, select: TASK_SELECT });
      if (!t) return null;
      return toFacts(t, (await lastChanges(prisma, [t.id])).get(t.id) ?? null);
    },
    async timeCandidates(companyId, projectIds, need) {
      const rows = await prisma.task.findMany({
        where: {
          deletedAt: null,
          archivedAt: null,
          completedAt: null,
          ...NEED_WHERE[need],
          column: { category: { not: 'DONE' } },
          projectId: projectIds ? { in: projectIds } : undefined,
          project: { is: liveProjectWhere({ deletedAt: null, companies: { some: { companyId } } }) },
        },
        select: TASK_SELECT,
        orderBy: [{ dueDate: 'asc' }, { createdAt: 'asc' }],
        take: 5000,
      });
      const last = need === 'activity' ? await lastChanges(prisma, rows.map((r) => r.id)) : new Map<string, Date>();
      return rows.map((t) => toFacts(t, last.get(t.id) ?? null));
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
    async scopeNames(companyIds, projectIds) {
      const [companies, projects] = await Promise.all([
        companyIds.length ? prisma.company.findMany({ where: { id: { in: companyIds } }, select: { id: true, name: true } }) : [],
        projectIds.length ? prisma.project.findMany({ where: { id: { in: projectIds } }, select: { id: true, name: true } }) : [],
      ]);
      return { companies: new Map(companies.map((c) => [c.id, c.name])), projects: new Map(projects.map((p) => [p.id, p.name])) };
    },
    async companiesLedBy(viewer) {
      if (viewer.roles.includes('ADMIN')) return null;
      return managerCompanyIds(prisma, viewer);
    },
    async peopleInCompany(companyId, userIds) {
      const rows = await prisma.companyMember.findMany({ where: { companyId, userId: { in: userIds } }, select: { userId: true } });
      return rows.map((r) => r.userId);
    },
    /**
     * The form's choices; a company Manager's are limited to their companies (their projects and people, and the custom
     * fields and categories of those projects).
     */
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
      const projectIds = projects.map((p) => p.id);
      const [fieldRows, categoryRows] = projectIds.length
        ? await Promise.all([
            prisma.projectTaskField.findMany({ where: { projectId: { in: projectIds }, archivedAt: null }, orderBy: [{ position: 'asc' }] }),
            prisma.projectCategory.findMany({ where: { projectId: { in: projectIds }, retiredAt: null }, select: { name: true, projectId: true } }),
          ])
        : [[], []];
      // The same field name in several projects is one choice (a rule names fields by name).
      const fields = new Map<string, { name: string; type: TaskFieldType; options: string[]; projectIds: string[] }>();
      for (const f of fieldRows) {
        const key = fieldNameKey(f.name);
        const def = toFieldRecord(f);
        const had = fields.get(key);
        if (had) {
          had.projectIds.push(f.projectId);
          for (const o of def.options ?? []) if (!had.options.includes(o.label)) had.options.push(o.label);
        } else if ((TASK_FIELD_TYPES as readonly string[]).includes(f.type)) {
          fields.set(key, { name: f.name, type: def.type, options: (def.options ?? []).map((o: TaskFieldOption) => o.label), projectIds: [f.projectId] });
        }
      }
      const categories = new Map<string, { name: string; projectIds: string[] }>();
      for (const c of categoryRows) {
        const key = categoryNameKey(c.name);
        const had = categories.get(key);
        if (had) had.projectIds.push(c.projectId);
        else categories.set(key, { name: c.name, projectIds: [c.projectId] });
      }
      return {
        companies,
        projects: projects.map((p) => ({ id: p.id, name: p.name, code: p.code, companyIds: p.companies.map((c) => c.companyId) })),
        people: people.map((u) => ({ id: u.id, name: displayName(u), companyIds: u.companies.map((c) => c.companyId) })),
        tags: tags.map((t) => t.name),
        fields: [...fields.values()],
        categories: [...categories.values()],
      };
    },
  };
}

/** A follow-up task as a rule makes it. */
export interface FollowUpTask {
  title: string;
  description: string | null;
  projectId: string;
  columnId: string;
  dueDate: Date | null;
  createdById: string;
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
  /** A task's dates (only those given change). */
  setDates(taskId: string, dates: { dueDate?: Date | null; startDate?: Date | null }, actorId: string): Promise<unknown>;
  assign(taskId: string, userId: string, actorId: string): Promise<unknown>;
  unassign(taskId: string, userId: string, actorId: string): Promise<unknown>;
  /** Of these people, those who may be assigned in the project. */
  assignable(projectId: string, userIds: string[]): Promise<string[]>;
  watch(taskId: string, userId: string): Promise<unknown>;
  setTags(taskId: string, names: string[]): Promise<unknown>;
  setCategories(taskId: string, categoryIds: string[], actorId: string): Promise<unknown>;
  /** Custom field values by field id (the field service checks each). */
  setFields(taskId: string, values: Record<string, unknown>, actorId: string): Promise<unknown>;
  /** Checklist items, in the named checklist (made when the task hasn't one), or its first. */
  addChecklist(taskId: string, actorId: string, list: string | null, items: string[]): Promise<{ listTitle: string }>;
  comment(taskId: string, actorId: string, body: string): Promise<unknown>;
  createTask(input: FollowUpTask, assigneeIds: string[]): Promise<{ id: string; key: string }>;
  requireApproval(taskId: string, actorId: string): Promise<unknown>;
  /** Email is set up on this server. */
  emailReady(): boolean;
  /** An email to one external contact (no app link: they don't sign in). */
  email(to: string, content: { heading: string; message: string }, taskId: string): Promise<unknown>;
  archive(taskId: string, actorId: string): Promise<boolean>;
  /** Send SMS / WhatsApp (16 Dec 2026): the SMS outbox (left out: texts are off on this server). */
  texts?: RuleTextsPort;
  history(entry: { taskId: string; projectId: string; userId: string; action: string; meta: Record<string, unknown> }): Promise<unknown>;
  /** Open boards show the change. */
  changed(taskId: string): Promise<void>;
}

const NOTICE_TYPE = 'TASK_RULE';
const andList = (items: string[]) => (items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`);
const people = (names: string[]) => (names.length <= 3 ? andList(names) : `${names.slice(0, 3).join(', ')} and ${names.length - 3} more`);
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const dayText = (key: string) => `${Number(key.slice(8, 10))} ${MONTHS[Number(key.slice(5, 7)) - 1]} ${key.slice(0, 4)}`;
const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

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

  /** The day a date action lands on ('YYYY-MM-DD'), or why there is none. */
  async function shiftedDay(a: Extract<RuleAction, { type: 'SET_DUE_DATE' | 'SET_START_DATE' }>, ctx: ActionContext): Promise<{ day: string } | { none: string }> {
    const t = ctx.task;
    const base = a.from === 'TODAY' ? ctx.today : a.from === 'START' ? (t.startDate ? dueDayKey(t.startDate, ctx.timeZone) : null) : t.dueDate ? dueDayKey(t.dueDate, ctx.timeZone) : null;
    if (!base) return { none: a.from === 'START' ? 'It has no start date to count from.' : 'It has no due date to count from.' };
    const cal = a.workingDays ? await ctx.calendar() : null;
    return { day: cal ? addWorkingDays(base, a.days, cal) : shiftDay(base, a.days) };
  }

  /** The project's live custom field of this name. */
  async function fieldNamed(projectId: string, name: string): Promise<TaskFieldDef | null> {
    const key = fieldNameKey(name);
    return (await fieldsOfProject(prisma, projectId)).find((f) => !f.archived && fieldNameKey(f.name) === key) ?? null;
  }

  /** Round robin: the next of these people after the one this rule gave a task to last (kept on the rule). */
  async function nextInTurn(ctx: ActionContext, userIds: string[], eligible: string[]): Promise<string | null> {
    const key = userIds.join('|');
    const pick = (last: string | null) => {
      const start = last ? userIds.indexOf(last) + 1 : 0;
      for (let i = 0; i < userIds.length; i++) {
        const u = userIds[(start + i) % userIds.length]!;
        if (eligible.includes(u)) return u;
      }
      return null;
    };
    const lastOf = (state: unknown): string | null => {
      const s = typeof state === 'string' ? (JSON.parse(state) as unknown) : state;
      const rr = s && typeof s === 'object' ? (s as { rr?: Record<string, string> }).rr : undefined;
      return rr?.[key] ?? null;
    };
    if (ctx.dry) return pick(lastOf((await prisma.automationRule.findUnique({ where: { id: ctx.rule.id }, select: { state: true } }))?.state ?? null));
    // Held while choosing, so two tasks at once don't go to the same person.
    return prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<{ state: unknown }[]>`SELECT state FROM automation_rules WHERE id = ${ctx.rule.id} FOR UPDATE`;
      const raw = rows[0]?.state ?? null;
      const chosen = pick(lastOf(raw));
      if (chosen) {
        const s = (typeof raw === 'string' ? JSON.parse(raw) : raw) as { rr?: Record<string, string> } | null;
        const next = { ...(s && typeof s === 'object' ? s : {}), rr: { ...(s?.rr ?? {}), [key]: chosen } };
        await tx.automationRule.update({ where: { id: ctx.rule.id }, data: { state: next as Prisma.InputJsonValue } });
      }
      return chosen;
    });
  }

  /** A follow-up task's board column: the project's first To do column (else Backlog, else its first open one). */
  async function openColumn(projectId: string): Promise<string | null> {
    const cols = await prisma.kanbanColumn.findMany({ where: { projectId, enabled: true }, orderBy: { position: 'asc' }, select: { id: true, category: true } });
    return (cols.find((c) => c.category === 'TODO') ?? cols.find((c) => c.category === 'BACKLOG') ?? cols.find((c) => c.category !== 'DONE'))?.id ?? null;
  }

  async function run(action: RuleAction, ctx: ActionContext): Promise<Step> {
    const t = ctx.task;
    const values = { task: `${t.key} · ${t.title}`, project: t.projectName, days: placeholderDays(ctx), rule: ctx.rule.name };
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
      case 'SET_DUE_DATE':
      case 'SET_START_DATE': {
        const due = action.type === 'SET_DUE_DATE';
        const what = due ? 'due date' : 'start date';
        const r = await shiftedDay(action, ctx);
        if ('none' in r) return nothing(r.none);
        const current = due ? t.dueDate : t.startDate;
        if (current && dueDayKey(current, ctx.timeZone) === r.day) return nothing(`The ${what} is already ${dayText(r.day)}.`);
        if (!ctx.dry) {
          // A due date is a day (noon, company time); a start date starts at the beginning of its day.
          const at = due ? zonedInstant(r.day, '12:00', ctx.timeZone) : zonedStartOfDay(r.day, ctx.timeZone);
          await ports.setDates(t.id, due ? { dueDate: at } : { startDate: at }, await actorOf(ctx));
        }
        return step(ctx, `Set the ${what} to ${dayText(r.day)}.`, `Would set the ${what} to ${dayText(r.day)}.`, true);
      }
      case 'ADD_ASSIGNEE': {
        const [name] = await namesOf([action.userId]);
        if (t.assigneeIds.includes(action.userId)) return nothing(`${name} is already assigned.`);
        if ((await ports.assignable(t.projectId, [action.userId])).length === 0) return failed(`${name} can’t be assigned in this project.`);
        if (!ctx.dry) await ports.assign(t.id, action.userId, await actorOf(ctx));
        return step(ctx, `Assigned ${name}.`, `Would assign ${name}.`, true);
      }
      case 'UNASSIGN': {
        const off = action.userId ? t.assigneeIds.filter((u) => u === action.userId) : t.assigneeIds;
        if (off.length === 0) return nothing(action.userId ? `${(await namesOf([action.userId]))[0]} isn’t assigned.` : 'Nobody is assigned.');
        const names = await namesOf(off);
        if (!ctx.dry) {
          const actor = await actorOf(ctx);
          for (const u of off) await ports.unassign(t.id, u, actor);
        }
        return step(ctx, `Took ${people(names)} off it.`, `Would take ${people(names)} off it.`, true);
      }
      case 'REPLACE_ASSIGNEES': {
        const [name] = await namesOf([action.userId]);
        const others = t.assigneeIds.filter((u) => u !== action.userId);
        if (others.length === 0 && t.assigneeIds.includes(action.userId)) return nothing(`It is already only ${name}’s.`);
        if ((await ports.assignable(t.projectId, [action.userId])).length === 0) return failed(`${name} can’t be assigned in this project.`);
        if (!ctx.dry) {
          const actor = await actorOf(ctx);
          if (!t.assigneeIds.includes(action.userId)) await ports.assign(t.id, action.userId, actor);
          for (const u of others) await ports.unassign(t.id, u, actor);
        }
        return step(ctx, `Gave it to ${name} instead.`, `Would give it to ${name} instead${others.length ? ` (now ${people(await namesOf(others))})` : ''}.`, true);
      }
      case 'ROUND_ROBIN': {
        const eligible = await ports.assignable(t.projectId, action.userIds);
        if (eligible.length === 0) return failed('None of the people taking turns can be assigned in this project.');
        const next = await nextInTurn(ctx, action.userIds, eligible);
        if (!next) return failed('None of the people taking turns can be assigned in this project.');
        const [name] = await namesOf([next]);
        if (t.assigneeIds.includes(next)) return nothing(`${name} (whose turn it is) is already assigned.`);
        if (!ctx.dry) await ports.assign(t.id, next, await actorOf(ctx));
        return step(ctx, `Assigned ${name} (their turn).`, `Would assign ${name} (their turn).`, true);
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
      case 'REMOVE_TAG': {
        const had = t.tags.find((x) => x.toLowerCase() === action.tag.toLowerCase());
        if (!had) return nothing(`It hasn’t the tag “${action.tag}”.`);
        if (!ctx.dry) await ports.setTags(t.id, t.tags.filter((x) => x !== had));
        return step(ctx, `Removed the tag “${had}”.`, `Would remove the tag “${had}”.`);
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
      case 'SET_FIELD': {
        const field = await fieldNamed(t.projectId, action.field);
        if (!field) return nothing(`Its project has no field “${action.field}”.`);
        const parsed = parseFieldValue(field, action.value);
        if (!parsed.ok) return failed(parsed.problem);
        const current = t.fields?.find((f) => f.def.id === field.id)?.value ?? null;
        if (current === parsed.value) return nothing(parsed.value === null ? `${field.name} is already empty.` : `${field.name} is already ${formatFieldValue(field, parsed.value)}.`);
        if (!ctx.dry) await ports.setFields(t.id, { [field.id]: parsed.value }, await actorOf(ctx));
        const shown = parsed.value === null ? null : formatFieldValue(field, parsed.value);
        return step(ctx, shown ? `Set ${field.name} to ${shown}.` : `Cleared ${field.name}.`, shown ? `Would set ${field.name} to ${shown}.` : `Would clear ${field.name}.`, true);
      }
      case 'ADD_CHECKLIST': {
        const items = action.items.map((i) => fillPlaceholders(i, values).slice(0, 500));
        const where = action.list ? ` to “${action.list}”` : '';
        if (!ctx.dry) {
          const made = await ports.addChecklist(t.id, await actorOf(ctx), action.list, items);
          return step(ctx, `Added ${plural(items.length, 'checklist item')} to “${made.listTitle}”.`, '', true);
        }
        return step(ctx, '', `Would add ${plural(items.length, 'checklist item')}${where}.`, true);
      }
      case 'ADD_COMMENT': {
        const body = fillPlaceholders(action.text, values);
        if (!ctx.dry) await ports.comment(t.id, await actorOf(ctx), body);
        return step(ctx, 'Added a comment.', `Would add the comment “${body.length > 80 ? `${body.slice(0, 79)}…` : body}”.`, true);
      }
      case 'CREATE_TASK': {
        const projectId = action.projectId ?? t.projectId;
        const project = await prisma.project.findFirst({ where: liveProjectWhere({ id: projectId, deletedAt: null }), select: { id: true, name: true } });
        if (!project) return failed('The follow-up task’s project is archived or deleted.');
        const columnId = await openColumn(projectId);
        if (!columnId) return failed(`${project.name} has no open column for a new task.`);
        const title = fillPlaceholders(action.title, values).slice(0, 200).trim() || `Follow-up of ${t.key}`;
        const wanted = action.assign === 'SAME' ? t.assigneeIds : action.assign === 'PERSON' && action.userId ? [action.userId] : [];
        const assignees = wanted.length ? await ports.assignable(projectId, wanted) : [];
        const dueDay = action.dueDays === null ? null : shiftDay(ctx.today, action.dueDays);
        const where = projectId === t.projectId ? '' : ` in ${project.name}`;
        const forWhom = assignees.length ? ` for ${people(await namesOf(assignees))}` : '';
        const due = dueDay ? `, due ${dayText(dueDay)}` : '';
        if (ctx.dry) return step(ctx, '', `Would create the follow-up task “${title}”${where}${forWhom}${due}.`);
        const made = await ports.createTask(
          {
            title,
            description: `<p>Follow-up of ${escapeHtml(`${t.key} · ${t.title}`)}.</p>`,
            projectId,
            columnId,
            dueDate: dueDay ? zonedInstant(dueDay, '12:00', ctx.timeZone) : null,
            createdById: await actorOf(ctx),
          },
          assignees,
        );
        return step(ctx, `Created the follow-up task ${made.key}${forWhom}.`, '');
      }
      case 'REQUIRE_APPROVAL': {
        if (t.needsApproval) return nothing('It already needs approval.');
        if (!ctx.dry) await ports.requireApproval(t.id, await actorOf(ctx));
        return step(ctx, 'Made it need approval before it counts as done.', 'Would make it need approval before it counts as done.', true);
      }
      case 'EMAIL_CONTACTS': {
        const contacts = (await prisma.taskExternalContact.findMany({ where: { taskId: t.id }, select: { name: true, email: true }, orderBy: { position: 'asc' } })).filter(
          (c): c is { name: string; email: string } => !!c.email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(c.email),
        );
        if (contacts.length === 0) return nothing('It has no external contact with an email address.');
        if (!ports.emailReady()) return failed('Email isn’t set up on this server.');
        const names = contacts.map((c) => c.name);
        if (!ctx.dry) {
          const heading = action.subject ? fillPlaceholders(action.subject, values).slice(0, 150) : `${t.key} · ${t.title}`.slice(0, 150);
          const message = fillPlaceholders(action.message, values);
          for (const c of contacts) await ports.email(c.email, { heading, message }, t.id);
        }
        return step(ctx, `Emailed ${people(names)}.`, `Would email ${people(names)}.`);
      }
      case 'SEND_TEXT':
        return runSendText(action, ctx, {
          texts: ports.texts ?? { on: async () => false, queue: async () => ({ queued: [], notQueued: [] }), appUrl: '' },
          canOpen: (taskId, ids) => ports.canOpen(taskId, ids),
          names: namesOf,
        });
      case 'ARCHIVE': {
        if (!t.done) return nothing('It isn’t done, so it was left where it is.');
        if (!ctx.dry && !(await ports.archive(t.id, await actorOf(ctx)))) return nothing('It was already archived.');
        return step(ctx, 'Archived it (it can be unarchived).', 'Would archive it (it can be unarchived).', true);
      }
    }
  }

  return {
    async run(action, ctx) {
      const out = await run(action, ctx);
      if (!ctx.dry && out.status === 'done' && action.type !== 'ARCHIVE') await ports.changed(ctx.task.id).catch(() => undefined);
      return out;
    },
    async historyLine(ctx, words) {
      await ports.history({ taskId: ctx.task.id, projectId: ctx.task.projectId, userId: await actorOf(ctx), action: 'RULE_RAN', meta: { did: words } });
    },
  };
}

/** An open task: not deleted, archived, finished or in a Done column (the tasks a time rule looks at). */
const openTaskWhere = (projectIds: string[]): Prisma.TaskWhereInput => ({ deletedAt: null, archivedAt: null, completedAt: null, column: { category: { not: 'DONE' } }, projectId: { in: projectIds } });
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const ADMIN_WHERE: Prisma.UserWhereInput = { deletedAt: null, status: 'ACTIVE', roles: { some: { role: { name: 'ADMIN' } } } };

/**
 * A rule's reach (17 Dec 2026, rule-reach.ts) on the database. "Project managers" are found as a notice finds them
 * (approvers: the active owner, named manager and MANAGER members who share one of the project's active companies —
 * else the active administrators), for many projects in two reads.
 */
export function createPrismaRuleReachFacts(prisma: PrismaClient, opts: { timeZone: string; now?: () => Date }): ReachFacts {
  const admins = async () => (await prisma.user.findMany({ where: ADMIN_WHERE, select: { id: true } })).map((u) => u.id);
  return {
    today: () => todayKey(opts.timeZone, opts.now?.() ?? new Date()),
    async projects(companyId, projectIds) {
      const rows = await prisma.project.findMany({
        where: liveProjectWhere({ deletedAt: null, companies: { some: { companyId } }, ...(projectIds ? { id: { in: projectIds } } : {}) }),
        select: { id: true },
        orderBy: { name: 'asc' },
      });
      return rows.map((p) => p.id);
    },
    async runners(projectIds) {
      const rows = await prisma.project.findMany({
        where: { id: { in: projectIds }, deletedAt: null },
        select: { id: true, ownerId: true, managerId: true, members: { where: { role: 'MANAGER' }, select: { userId: true } }, companies: { select: { companyId: true } } },
      });
      const wanted = [...new Set(rows.flatMap((p) => [p.ownerId, p.managerId, ...p.members.map((m) => m.userId)]).filter((x): x is string => !!x))];
      const users = wanted.length
        ? await prisma.user.findMany({ where: { id: { in: wanted }, deletedAt: null, status: 'ACTIVE' }, select: { id: true, companies: { where: { company: { status: 'ACTIVE' } }, select: { companyId: true } } } })
        : [];
      const companiesOf = new Map(users.map((u) => [u.id, u.companies.map((c) => c.companyId)]));
      const out = new Set<string>();
      let noOne = false;
      for (const p of rows) {
        const theirs = new Set(p.companies.map((c) => c.companyId));
        const run = [p.ownerId, p.managerId, ...p.members.map((m) => m.userId)].filter((u): u is string => !!u && (companiesOf.get(u) ?? []).some((c) => theirs.has(c)));
        if (run.length) run.forEach((u) => out.add(u));
        else noOne = true;
      }
      if (noOne) (await admins()).forEach((u) => out.add(u));
      return [...out];
    },
    admins,
    async openTaskPeople(projectIds, want) {
      const where = openTaskWhere(projectIds);
      const [assignees, creators, watchers] = await Promise.all([
        want.assignees ? prisma.taskAssignee.findMany({ where: { task: where }, select: { userId: true }, distinct: ['userId'] }) : [],
        want.creators ? prisma.task.findMany({ where, select: { createdById: true }, distinct: ['createdById'] }) : [],
        want.watchers ? prisma.taskWatcher.findMany({ where: { task: where }, select: { userId: true }, distinct: ['userId'] }) : [],
      ]);
      return { assignees: assignees.map((a) => a.userId), creators: creators.map((c) => c.createdById), watchers: watchers.map((w) => w.userId) };
    },
    async activeStaff(userIds) {
      const rows = await prisma.user.findMany({ where: { id: { in: userIds }, deletedAt: null, status: 'ACTIVE', ...STAFF_ONLY_WHERE }, select: { id: true } });
      return rows.map((r) => r.id);
    },
    async contactEmails(projectIds) {
      const rows = await prisma.taskExternalContact.findMany({ where: { task: openTaskWhere(projectIds), email: { not: null } }, select: { email: true } });
      return new Set(rows.map((r) => (r.email ?? '').trim().toLowerCase()).filter((e) => EMAIL.test(e))).size;
    },
    async sample(projectIds) {
      const select = { key: true, title: true, dueDate: true, project: { select: { name: true } } } as const;
      const t =
        (await prisma.task.findFirst({ where: { ...openTaskWhere(projectIds), dueDate: { not: null } }, select, orderBy: [{ updatedAt: 'desc' }] })) ??
        (await prisma.task.findFirst({ where: openTaskWhere(projectIds), select, orderBy: [{ updatedAt: 'desc' }] }));
      return t ? { key: t.key, title: t.title, project: t.project.name, dueDay: t.dueDate ? dueDayKey(t.dueDate, opts.timeZone) : null } : null;
    },
  };
}
