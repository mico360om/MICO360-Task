import { z } from 'zod';
import { PRIORITY_LABEL } from '../../lib/export-format';

/**
 * Automatic rules (owner, 15 Dec 2026): "when this happens, do that", made by administrators for one company
 * (docs/superpowers/specs/2026-12-15-automatic-rules-design.md). This file is a rule's shape — its trigger, its
 * conditions and its actions — the checks a saved rule passes, and its plain-English summary.
 */

export const RULE_PRIORITIES = ['LOW', 'NORMAL', 'HIGH', 'URGENT', 'SUPER_URGENT'] as const;
export type RulePriority = (typeof RULE_PRIORITIES)[number];
/** The shared column stages a status is named by (every project's columns have one). */
export const RULE_STATUSES = ['BACKLOG', 'TODO', 'IN_PROGRESS', 'BLOCKED', 'REVIEW', 'DONE'] as const;
export type RuleStatus = (typeof RULE_STATUSES)[number];

export const STATUS_LABEL: Record<RuleStatus, string> = {
  BACKLOG: 'Backlog',
  TODO: 'To do',
  IN_PROGRESS: 'In progress',
  BLOCKED: 'Blocked',
  REVIEW: 'Review',
  DONE: 'Done',
};

/** The most rules one company may have, and the most actions in one rule. */
export const MAX_RULES_PER_COMPANY = 50;
export const MAX_ACTIONS = 5;
/** The runs kept per rule (older ones are removed as new ones are written). */
export const RUNS_KEPT = 50;
export const NAME_MAX = 120;
export const TEXT_MAX = 1000;

export const RULE_WORDS = {
  tooMany: `A company can have up to ${MAX_RULES_PER_COMPANY} automatic rules. Delete one you no longer need first.`,
  noCompany: 'Pick a company that is still active.',
  projectNotInCompany: 'Some of the chosen projects aren’t in this company. Pick them again.',
  personGone: 'Some of the chosen people aren’t active any more. Pick them again.',
  notFound: 'This rule was deleted.',
  notYourCompany: 'You can manage automatic rules only for your own companies.',
  personNotInCompany: 'Some of the chosen people aren’t in this company. Pick them again.',
  taskNotFound: 'No task with that number. Type a task number such as ACME-12.',
  taskNotCovered: 'That task isn’t in a project this rule covers.',
} as const;

const id = z.string().min(1).max(191);
const ids = (max: number) => z.array(id).max(max);
const priority = z.enum(RULE_PRIORITIES);
const status = z.enum(RULE_STATUSES);
const days = z.number().int().min(1).max(365);
const text = (max = TEXT_MAX) => z.string().trim().min(1).max(max);

export const triggerSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('TASK_CREATED') }).strict(),
  z.object({ type: z.literal('TASK_DONE') }).strict(),
  z.object({ type: z.literal('STATUS_CHANGED'), status }).strict(),
  z.object({ type: z.literal('OVERDUE'), days, workingDays: z.boolean().default(false) }).strict(),
  z.object({ type: z.literal('DUE_SOON'), days: z.number().int().min(0).max(365) }).strict(),
  z.object({ type: z.literal('ASSIGNED') }).strict(),
  z.object({ type: z.literal('UNASSIGNED') }).strict(),
  z.object({ type: z.literal('COMMENT_ADDED') }).strict(),
  z.object({ type: z.literal('PRIORITY_CHANGED'), to: priority.nullable().default(null) }).strict(),
]);
export type RuleTrigger = z.infer<typeof triggerSchema>;
export type TriggerType = RuleTrigger['type'];
/** Triggers the hourly sweep checks; the rest follow a change someone makes. */
export const TIME_TRIGGERS: readonly TriggerType[] = ['OVERDUE', 'DUE_SOON'];
export const isTimeTrigger = (t: RuleTrigger): t is Extract<RuleTrigger, { type: 'OVERDUE' | 'DUE_SOON' }> => TIME_TRIGGERS.includes(t.type);

export const conditionsSchema = z
  .object({
    priorities: z.array(priority).max(RULE_PRIORITIES.length).default([]),
    /** Tag names (any of them). */
    tags: z.array(text(40)).max(20).default([]),
    /** Category names (any of them; categories are each project's own). */
    categories: z.array(text(60)).max(20).default([]),
    assigneeIds: ids(50).default([]),
    createdByIds: ids(50).default([]),
  })
  .strict();
export type RuleConditions = z.infer<typeof conditionsSchema>;

export const NOTIFY_GROUPS = ['PROJECT_MANAGERS', 'ASSIGNEES', 'CREATOR', 'WATCHERS', 'ADMINS'] as const;
export type NotifyGroup = (typeof NOTIFY_GROUPS)[number];
export const GROUP_LABEL: Record<NotifyGroup, string> = {
  PROJECT_MANAGERS: 'the project’s managers',
  ASSIGNEES: 'the assignees',
  CREATOR: 'whoever created the task',
  WATCHERS: 'the people watching it',
  ADMINS: 'the administrators',
};

export const actionSchema = z.discriminatedUnion('type', [
  z
    .object({
      type: z.literal('NOTIFY'),
      groups: z.array(z.enum(NOTIFY_GROUPS)).max(NOTIFY_GROUPS.length).default([]),
      userIds: ids(50).default([]),
      /** The notice's title; left out: "Automatic rule: <name>". */
      message: z.string().trim().max(200).nullable().default(null),
    })
    .strict()
    .refine((a) => a.groups.length > 0 || a.userIds.length > 0, { message: 'Choose who to notify.' }),
  z.object({ type: z.literal('SET_PRIORITY'), priority }).strict(),
  z.object({ type: z.literal('MOVE_TO_STATUS'), status }).strict(),
  z.object({ type: z.literal('ADD_ASSIGNEE'), userId: id }).strict(),
  z.object({ type: z.literal('ADD_WATCHER'), userId: id }).strict(),
  z.object({ type: z.literal('ADD_TAG'), tag: text(40) }).strict(),
  z.object({ type: z.literal('ADD_CATEGORY'), category: text(60) }).strict(),
  z.object({ type: z.literal('ADD_COMMENT'), text: text() }).strict(),
]);
export type RuleAction = z.infer<typeof actionSchema>;

const actionsSchema = z.array(actionSchema).min(1, 'Add at least one action.').max(MAX_ACTIONS, `Up to ${MAX_ACTIONS} actions.`);

export const ruleInputSchema = z
  .object({
    companyId: id,
    name: text(NAME_MAX),
    enabled: z.boolean().default(true),
    /** null or left out: all the company's projects. */
    projectIds: ids(200).nullable().default(null),
    trigger: triggerSchema,
    conditions: conditionsSchema.default({ priorities: [], tags: [], categories: [], assigneeIds: [], createdByIds: [] }),
    actions: actionsSchema,
  })
  .strict();
export type RuleInput = z.infer<typeof ruleInputSchema>;
/** A change: any part, nothing filled in (the company never changes). */
export const rulePatchSchema = z
  .object({
    name: text(NAME_MAX).optional(),
    enabled: z.boolean().optional(),
    projectIds: ids(200).nullable().optional(),
    trigger: triggerSchema.optional(),
    conditions: conditionsSchema.optional(),
    actions: actionsSchema.optional(),
  })
  .strict();
export type RulePatch = z.infer<typeof rulePatchSchema>;

/** A saved rule. */
export interface Rule {
  id: string;
  companyId: string;
  name: string;
  enabled: boolean;
  projectIds: string[] | null;
  trigger: RuleTrigger;
  conditions: RuleConditions;
  actions: RuleAction[];
  createdById: string;
  updatedById: string | null;
  lastRunAt: Date | null;
  runCount: number;
  createdAt: Date;
  updatedAt: Date;
}

/** Everyone a rule names (they must be active people when it is saved). */
export function peopleOf(r: Pick<RuleInput, 'conditions' | 'actions'>): string[] {
  const out = new Set<string>([...r.conditions.assigneeIds, ...r.conditions.createdByIds]);
  for (const a of r.actions) {
    if (a.type === 'NOTIFY') a.userIds.forEach((u) => out.add(u));
    if (a.type === 'ADD_ASSIGNEE' || a.type === 'ADD_WATCHER') out.add(a.userId);
  }
  return [...out];
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const orList = (items: string[]) => (items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} or ${items[items.length - 1]}`);
const andList = (items: string[]) => (items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`);

/** "When a task is overdue by 3 working days" — the trigger in words. */
export function triggerWords(t: RuleTrigger): string {
  switch (t.type) {
    case 'TASK_CREATED':
      return 'When a task is created';
    case 'TASK_DONE':
      return 'When a task is marked Done';
    case 'STATUS_CHANGED':
      return `When a task is moved to ${STATUS_LABEL[t.status]}`;
    case 'OVERDUE':
      return `When a task is overdue by ${plural(t.days, t.workingDays ? 'working day' : 'day')}`;
    case 'DUE_SOON':
      return t.days === 0 ? 'When a task is due today' : `When a task is due in ${plural(t.days, 'day')}`;
    case 'ASSIGNED':
      return 'When someone is assigned to a task';
    case 'UNASSIGNED':
      return 'When someone is taken off a task';
    case 'COMMENT_ADDED':
      return 'When a comment is added';
    case 'PRIORITY_CHANGED':
      return t.to ? `When a task’s priority changes to ${PRIORITY_LABEL[t.to]}` : 'When a task’s priority changes';
  }
}

/** One action in words; `names` turns people's ids into names. */
export function actionWords(a: RuleAction, names: (id: string) => string = (x) => x): string {
  switch (a.type) {
    case 'NOTIFY': {
      const who = [...a.groups.map((g) => GROUP_LABEL[g]), ...a.userIds.map(names)];
      return `notify ${andList(who)}`;
    }
    case 'SET_PRIORITY':
      return `set the priority to ${PRIORITY_LABEL[a.priority]}`;
    case 'MOVE_TO_STATUS':
      return `move it to ${STATUS_LABEL[a.status]}`;
    case 'ADD_ASSIGNEE':
      return `assign ${names(a.userId)}`;
    case 'ADD_WATCHER':
      return `add ${names(a.userId)} as a watcher`;
    case 'ADD_TAG':
      return `add the tag “${a.tag}”`;
    case 'ADD_CATEGORY':
      return `add the category “${a.category}”`;
    case 'ADD_COMMENT':
      return 'add a comment';
  }
}

/** The conditions in words ("" when there are none). */
export function conditionWords(c: RuleConditions, names: (id: string) => string = (x) => x): string {
  const parts: string[] = [];
  if (c.priorities.length) parts.push(`the priority is ${orList(c.priorities.map((p) => PRIORITY_LABEL[p]!))}`);
  if (c.tags.length) parts.push(`it has the tag ${orList(c.tags.map((t) => `“${t}”`))}`);
  if (c.categories.length) parts.push(`it has the category ${orList(c.categories.map((t) => `“${t}”`))}`);
  if (c.assigneeIds.length) parts.push(`it is assigned to ${orList(c.assigneeIds.map(names))}`);
  if (c.createdByIds.length) parts.push(`it was created by ${orList(c.createdByIds.map(names))}`);
  return parts.join(' and ');
}

/** "When a task is marked Done, if the priority is High: notify the project’s managers." */
export function ruleSummary(r: Pick<RuleInput, 'trigger' | 'conditions' | 'actions'>, names?: (id: string) => string): string {
  const cond = conditionWords(r.conditions, names);
  const did = r.actions.map((a) => actionWords(a, names));
  return `${triggerWords(r.trigger)}${cond ? `, if ${cond}` : ''}: ${andList(did)}.`;
}

/** The words a message or comment may use: {task}, {project}, {days}, {rule}. */
export interface PlaceholderValues {
  task: string;
  project: string;
  days: number | null;
  rule: string;
}

/** Fills {task}, {project}, {days} and {rule} in; an unknown {word} stays as typed. */
export function fillPlaceholders(textIn: string, v: PlaceholderValues): string {
  return textIn.replace(/\{(task|project|days|rule)\}/gi, (_m, key: string) => {
    switch (key.toLowerCase()) {
      case 'task':
        return v.task;
      case 'project':
        return v.project;
      case 'days':
        return v.days === null ? '' : String(v.days);
      default:
        return v.rule;
    }
  });
}
