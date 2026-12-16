import { z } from 'zod';

/**
 * Automatic rules (owner, 15 Dec 2026): "when this happens, do that", made by administrators for one company
 * (docs/superpowers/specs/2026-12-15-automatic-rules-design.md). This file is a rule's shape — its trigger, its
 * conditions and its actions — the checks a saved rule passes, and its plain-English summary.
 *
 * More options (owner, 16 Dec 2026, docs/superpowers/specs/2026-12-16-automatic-rules-more-design.md): more "When"s
 * (reopened, start date, no update for N days, checklist finished, approvals, files, mentions, custom fields, moved to
 * another project, on a schedule), more "Only if"s (status, due date, no assignee, words, custom fields, tags left out,
 * all or any), more "Do"s (dates, custom fields, tags, assignees, round robin, checklists, a follow-up task, approval,
 * email the external contacts, archive) and a delay.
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
export const MAX_ACTIONS = 8;
/** The runs kept per rule (older ones are removed as new ones are written): enough for the 30-day counts. */
export const RUNS_KEPT = 1000;
/** The runs the Run history shows at once (newest first, after its filters). */
export const RUNS_SHOWN = 200;
export const NAME_MAX = 120;
export const TEXT_MAX = 1000;
/** A delay: up to 7 days, in minutes. */
export const DELAY_MAX_MINUTES = 7 * 24 * 60;
/** A scheduled rule acts on at most this many tasks each time (the first ones by due date). */
export const SCHEDULE_MAX_TASKS = 200;
/** "Start date reached" catches up this many days after a server stop (never on long-past starts). */
export const START_CATCH_UP_DAYS = 2;
export const MAX_CHECKLIST_ITEMS = 20;
export const MAX_FIELD_CONDITIONS = 5;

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
  orderMismatch: 'The rules changed while you were moving them. Please try again.',
  delayOnTime: 'A delay can be used only with a “When” that follows a change (not with times or schedules).',
  textsOff: 'Texts are off on this site, so a rule can’t send an SMS or WhatsApp message. Turn SMS or WhatsApp on, and “Automatic rules” under “What sends an SMS”, first.',
} as const;

/** The most characters a rule's text message may have as typed (SMS-sized; a link to the task is added). */
export const TEXT_MESSAGE_MAX = 300;

const id = z.string().min(1).max(191);
const ids = (max: number) => z.array(id).max(max);
const priority = z.enum(RULE_PRIORITIES);
const status = z.enum(RULE_STATUSES);
const days = z.number().int().min(1).max(365);
const text = (max = TEXT_MAX) => z.string().trim().min(1).max(max);
const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use a time such as 08:00.');

export const APPROVAL_STEPS = ['REQUESTED', 'APPROVED', 'SENT_BACK'] as const;
export type ApprovalStep = (typeof APPROVAL_STEPS)[number];
export const SCHEDULE_EVERY = ['DAY', 'WEEK', 'MONTH'] as const;
export { WEEKDAY_NAMES } from './rule-sentence';

export const triggerSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('TASK_CREATED') }).strict(),
  z.object({ type: z.literal('TASK_DONE') }).strict(),
  z.object({ type: z.literal('REOPENED') }).strict(),
  z.object({ type: z.literal('STATUS_CHANGED'), status }).strict(),
  z.object({ type: z.literal('OVERDUE'), days, workingDays: z.boolean().default(false) }).strict(),
  z.object({ type: z.literal('DUE_SOON'), days: z.number().int().min(0).max(365) }).strict(),
  z.object({ type: z.literal('START_REACHED') }).strict(),
  z.object({ type: z.literal('STALE'), days }).strict(),
  z.object({ type: z.literal('ASSIGNED') }).strict(),
  z.object({ type: z.literal('UNASSIGNED') }).strict(),
  z.object({ type: z.literal('COMMENT_ADDED') }).strict(),
  z.object({ type: z.literal('MENTIONED') }).strict(),
  z.object({ type: z.literal('FILE_ADDED') }).strict(),
  z.object({ type: z.literal('CHECKLIST_DONE') }).strict(),
  z.object({ type: z.literal('PRIORITY_CHANGED'), to: priority.nullable().default(null) }).strict(),
  z.object({ type: z.literal('APPROVAL'), step: z.enum(APPROVAL_STEPS) }).strict(),
  z.object({ type: z.literal('APPROVAL_WAITING'), days: z.number().int().min(1).max(90) }).strict(),
  /** A custom task field changed (by its name; any value, or to this value). */
  z.object({ type: z.literal('FIELD_CHANGED'), field: text(60), value: z.string().trim().max(200).nullable().default(null) }).strict(),
  z.object({ type: z.literal('PROJECT_MOVED') }).strict(),
  /** Every day / week / month at a time (company time): acts on the open tasks that match the conditions. */
  z
    .object({
      type: z.literal('SCHEDULE'),
      every: z.enum(SCHEDULE_EVERY),
      /** WEEK: 0 = Sunday … 6 = Saturday. */
      weekday: z.number().int().min(0).max(6).default(1),
      /** MONTH: the day of the month (past the month's end: its last day). */
      monthDay: z.number().int().min(1).max(31).default(1),
      time: hhmm.default('08:00'),
    })
    .strict(),
]);
export type RuleTrigger = z.infer<typeof triggerSchema>;
export type TriggerType = RuleTrigger['type'];
/** Triggers the timed check looks at; the rest follow a change someone makes. */
export const TIME_TRIGGERS: readonly TriggerType[] = ['OVERDUE', 'DUE_SOON', 'START_REACHED', 'STALE', 'APPROVAL_WAITING', 'SCHEDULE'];
export type TimeTrigger = Extract<RuleTrigger, { type: 'OVERDUE' | 'DUE_SOON' | 'START_REACHED' | 'STALE' | 'APPROVAL_WAITING' | 'SCHEDULE' }>;
export const isTimeTrigger = (t: RuleTrigger): t is TimeTrigger => TIME_TRIGGERS.includes(t.type);

export const DUE_IS = ['NONE', 'SET', 'PAST', 'WITHIN'] as const;
export const FIELD_OPS = ['EQUALS', 'CONTAINS', 'GT', 'LT', 'EMPTY', 'NOT_EMPTY'] as const;
export type FieldOp = (typeof FIELD_OPS)[number];

const fieldCondition = z
  .object({ field: text(60), op: z.enum(FIELD_OPS), value: z.string().trim().max(200).default('') })
  .strict()
  .refine((c) => c.op === 'EMPTY' || c.op === 'NOT_EMPTY' || c.value.length > 0, { message: 'Type the value the custom field is compared with.' });
export type FieldCondition = z.infer<typeof fieldCondition>;

export const conditionsSchema = z
  .object({
    /** ALL: every condition set must hold; ANY: one is enough (tags left out always apply). */
    match: z.enum(['ALL', 'ANY']).default('ALL'),
    priorities: z.array(priority).max(RULE_PRIORITIES.length).default([]),
    /** Its status is one of these stages. */
    statuses: z.array(status).max(RULE_STATUSES.length).default([]),
    /** Tag names (any of them). */
    tags: z.array(text(40)).max(20).default([]),
    /** Tasks with any of these tags are left alone. */
    excludeTags: z.array(text(40)).max(20).default([]),
    /** Category names (any of them; categories are each project's own). */
    categories: z.array(text(60)).max(20).default([]),
    assigneeIds: ids(50).default([]),
    /** Nobody is assigned. */
    noAssignee: z.boolean().default(false),
    createdByIds: ids(50).default([]),
    /** The due date: none, set, in the past, or within N days (0 = today). */
    due: z.object({ is: z.enum(DUE_IS), days: z.number().int().min(0).max(365).default(7) }).strict().nullable().default(null),
    /** The title or description contains these words (any case). */
    text: z.string().trim().max(100).default(''),
    /** Custom task fields (by name). */
    fields: z.array(fieldCondition).max(MAX_FIELD_CONDITIONS).default([]),
  })
  .strict();
export type RuleConditions = z.infer<typeof conditionsSchema>;
export const NO_CONDITIONS: RuleConditions = conditionsSchema.parse({});

export const NOTIFY_GROUPS = ['PROJECT_MANAGERS', 'ASSIGNEES', 'CREATOR', 'WATCHERS', 'ADMINS'] as const;
export type NotifyGroup = (typeof NOTIFY_GROUPS)[number];
export { GROUP_WORDS as GROUP_LABEL } from './rule-sentence';

/** Where a date action counts from. */
export const DATE_FROM = ['TODAY', 'START', 'DUE'] as const;
const dateShift = { from: z.enum(DATE_FROM).default('TODAY'), days: z.number().int().min(-365).max(365), workingDays: z.boolean().default(false) };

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
  z.object({ type: z.literal('SET_DUE_DATE'), ...dateShift }).strict(),
  z.object({ type: z.literal('SET_START_DATE'), ...dateShift }).strict(),
  z.object({ type: z.literal('ADD_ASSIGNEE'), userId: id }).strict(),
  /** Take one person off (null: everyone assigned). */
  z.object({ type: z.literal('UNASSIGN'), userId: id.nullable().default(null) }).strict(),
  /** Everyone assigned is replaced by this person. */
  z.object({ type: z.literal('REPLACE_ASSIGNEES'), userId: id }).strict(),
  /** Assign the next of these people in turn. */
  z.object({ type: z.literal('ROUND_ROBIN'), userIds: z.array(id).min(2, 'Pick at least two people to take turns.').max(20) }).strict(),
  z.object({ type: z.literal('ADD_WATCHER'), userId: id }).strict(),
  z.object({ type: z.literal('ADD_TAG'), tag: text(40) }).strict(),
  z.object({ type: z.literal('REMOVE_TAG'), tag: text(40) }).strict(),
  z.object({ type: z.literal('ADD_CATEGORY'), category: text(60) }).strict(),
  /** A custom task field (by name) set to a value (null: cleared). */
  z.object({ type: z.literal('SET_FIELD'), field: text(60), value: z.string().trim().max(1000).nullable().default(null) }).strict(),
  /** Checklist items, in a checklist of this name (made if the task hasn’t one; null: its first checklist). */
  z
    .object({ type: z.literal('ADD_CHECKLIST'), list: z.string().trim().max(120).nullable().default(null), items: z.array(text(500)).min(1, 'Type at least one checklist item.').max(MAX_CHECKLIST_ITEMS) })
    .strict(),
  z.object({ type: z.literal('ADD_COMMENT'), text: text() }).strict(),
  /** A follow-up task: its title (placeholders allowed), project (null: the same one), who is assigned and its due date. */
  z
    .object({
      type: z.literal('CREATE_TASK'),
      title: text(200),
      projectId: id.nullable().default(null),
      assign: z.enum(['SAME', 'NONE', 'PERSON']).default('SAME'),
      userId: id.nullable().default(null),
      dueDays: z.number().int().min(0).max(365).nullable().default(null),
    })
    .strict()
    .refine((a) => a.assign !== 'PERSON' || !!a.userId, { message: 'Pick who the follow-up task is for.' }),
  /** It must be approved before it counts as done. */
  z.object({ type: z.literal('REQUIRE_APPROVAL') }).strict(),
  /** Email the task's external contacts that have an email address. */
  z.object({ type: z.literal('EMAIL_CONTACTS'), subject: z.string().trim().max(150).nullable().default(null), message: text() }).strict(),
  /**
   * Send SMS / WhatsApp (16 Dec 2026): a short text to the assignees and/or these people, through the SMS outbox (each
   * person's own number, switches and channel; quiet hours; the site's switches). Placeholders allowed; a link is added.
   */
  z
    .object({
      type: z.literal('SEND_TEXT'),
      assignees: z.boolean().default(true),
      userIds: ids(50).default([]),
      message: z.string().trim().min(1, 'Type the text message.').max(TEXT_MESSAGE_MAX, `A text message is at most ${TEXT_MESSAGE_MAX} characters.`),
    })
    .strict()
    .refine((a) => a.assignees || a.userIds.length > 0, { message: 'Choose who gets the text.' }),
  /** Archive it (Done tasks only; it can be unarchived). Rules never delete. */
  z.object({ type: z.literal('ARCHIVE') }).strict(),
]);
export type RuleAction = z.infer<typeof actionSchema>;
export type ActionType = RuleAction['type'];

const actionsSchema = z.array(actionSchema).min(1, 'Add at least one action.').max(MAX_ACTIONS, `Up to ${MAX_ACTIONS} actions.`);
const delay = z.number().int().min(1, 'A delay is at least 1 minute.').max(DELAY_MAX_MINUTES, 'A delay is at most 7 days.').nullable();

export const ruleInputSchema = z
  .object({
    companyId: id,
    name: text(NAME_MAX),
    enabled: z.boolean().default(true),
    /** null or left out: all the company's projects. */
    projectIds: ids(200).nullable().default(null),
    trigger: triggerSchema,
    conditions: conditionsSchema.default(NO_CONDITIONS),
    actions: actionsSchema,
    /** Do it this many minutes later (event rules only); cancelled if the rule no longer matches then. */
    delayMinutes: delay.default(null),
  })
  .strict()
  .refine((r) => !r.delayMinutes || !isTimeTrigger(r.trigger), { message: RULE_WORDS.delayOnTime, path: ['delayMinutes'] });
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
    delayMinutes: delay.optional(),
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
  delayMinutes: number | null;
  /** Its place in the company's list (rules run in this order). */
  position: number;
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
    if (a.type === 'NOTIFY' || a.type === 'ROUND_ROBIN' || a.type === 'SEND_TEXT') a.userIds.forEach((u) => out.add(u));
    if (a.type === 'ADD_ASSIGNEE' || a.type === 'ADD_WATCHER' || a.type === 'REPLACE_ASSIGNEES') out.add(a.userId);
    if (a.type === 'UNASSIGN' && a.userId) out.add(a.userId);
    if (a.type === 'CREATE_TASK' && a.assign === 'PERSON' && a.userId) out.add(a.userId);
  }
  return [...out];
}

/** Every project a rule's actions name (a follow-up task's project must be in the rule's company). */
export function projectsOf(r: Pick<RuleInput, 'actions'>): string[] {
  return [...new Set(r.actions.flatMap((a) => (a.type === 'CREATE_TASK' && a.projectId ? [a.projectId] : [])))];
}

// The sentence (shared word for word with the web app's rule form: rule-sentence.ts).
export { actionWords, conditionWords, delayWords, ruleSummary, triggerWords, type RuleScopeNames } from './rule-sentence';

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
