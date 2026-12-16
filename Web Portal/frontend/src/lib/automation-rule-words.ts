import type {
  ActionType,
  AutomationRule,
  DateFrom,
  DueIs,
  FieldOp,
  NotifyGroup,
  RuleAction,
  RuleConditions,
  RuleInput,
  RulePriority,
  RuleStatus,
  RuleTrigger,
  RunResult,
  TriggerType,
} from '../api/automation-rules';
import { msg, t } from './i18n';
import { TIME_TRIGGERS } from './automation-rule-sentence';

/**
 * Automatic rules (15 Dec 2026; more options 16 Dec 2026): the rule form's choices and words, the ready-made rules
 * (templates), and the checks it makes before saving. Labels are English kept with msg(); the form shows them with t().
 */

export const MAX_ACTIONS = 8;
export const MAX_RULES = 50;
export const MAX_FIELD_CONDITIONS = 5;
export const MAX_CHECKLIST_ITEMS = 20;
/** A delay: up to 7 days. */
export const DELAY_MAX_MINUTES = 7 * 24 * 60;
/** Send SMS / WhatsApp (16 Dec 2026): the most characters a text's message may have as typed (a link is added). */
export const TEXT_MESSAGE_MAX = 300;

type Choice<T extends string> = { value: T; label: string };

export const PRIORITY_CHOICES: Choice<RulePriority>[] = [
  { value: 'LOW', label: msg('Low') },
  { value: 'NORMAL', label: msg('Normal') },
  { value: 'HIGH', label: msg('High') },
  { value: 'URGENT', label: msg('Urgent') },
  { value: 'SUPER_URGENT', label: msg('Super Urgent') },
];
export const STATUS_CHOICES: Choice<RuleStatus>[] = [
  { value: 'BACKLOG', label: msg('Backlog') },
  { value: 'TODO', label: msg('To do') },
  { value: 'IN_PROGRESS', label: msg('In progress') },
  { value: 'BLOCKED', label: msg('Blocked') },
  { value: 'REVIEW', label: msg('Review') },
  { value: 'DONE', label: msg('Done') },
];

/** The "When" menu, in groups: what someone does, and times (checked by the server on its own). */
export const TRIGGER_GROUPS: { label: string; choices: Choice<TriggerType>[] }[] = [
  {
    label: msg('When someone…'),
    choices: [
      { value: 'TASK_CREATED', label: msg('A task is created') },
      { value: 'TASK_DONE', label: msg('A task is marked Done') },
      { value: 'REOPENED', label: msg('A done task is reopened') },
      { value: 'STATUS_CHANGED', label: msg('A task is moved to a status') },
      { value: 'PRIORITY_CHANGED', label: msg('The priority changes') },
      { value: 'ASSIGNED', label: msg('Someone is assigned') },
      { value: 'UNASSIGNED', label: msg('Someone is taken off a task') },
      { value: 'COMMENT_ADDED', label: msg('A comment is added') },
      { value: 'MENTIONED', label: msg('Someone is @mentioned') },
      { value: 'FILE_ADDED', label: msg('A file is added') },
      { value: 'CHECKLIST_DONE', label: msg('Every checklist item is ticked') },
      { value: 'APPROVAL', label: msg('An approval step happens') },
      { value: 'FIELD_CHANGED', label: msg('A custom field changes') },
      { value: 'PROJECT_MOVED', label: msg('A task is moved to another project') },
    ],
  },
  {
    label: msg('At a time'),
    choices: [
      { value: 'OVERDUE', label: msg('A task is overdue') },
      { value: 'DUE_SOON', label: msg('A task is due soon') },
      { value: 'START_REACHED', label: msg('A task’s start date comes') },
      { value: 'STALE', label: msg('A task has had no update') },
      { value: 'APPROVAL_WAITING', label: msg('A task waits for approval') },
      { value: 'SCHEDULE', label: msg('On a schedule (every day, week or month)') },
    ],
  },
];
export const TRIGGER_CHOICES: Choice<TriggerType>[] = TRIGGER_GROUPS.flatMap((g) => g.choices);
export const isTimeTriggerType = (type: TriggerType) => TIME_TRIGGERS.includes(type);

export const ACTION_GROUPS: { label: string; choices: Choice<ActionType>[] }[] = [
  {
    label: msg('Tell people'),
    choices: [
      { value: 'NOTIFY', label: msg('Notify people') },
      { value: 'ADD_COMMENT', label: msg('Add a comment') },
      { value: 'EMAIL_CONTACTS', label: msg('Email the external contacts') },
      { value: 'SEND_TEXT', label: msg('Send SMS / WhatsApp') },
    ],
  },
  {
    label: msg('Change the task'),
    choices: [
      { value: 'SET_PRIORITY', label: msg('Set the priority') },
      { value: 'MOVE_TO_STATUS', label: msg('Move to a status') },
      { value: 'SET_DUE_DATE', label: msg('Set the due date') },
      { value: 'SET_START_DATE', label: msg('Set the start date') },
      { value: 'ADD_TAG', label: msg('Add a tag') },
      { value: 'REMOVE_TAG', label: msg('Remove a tag') },
      { value: 'ADD_CATEGORY', label: msg('Add a category') },
      { value: 'SET_FIELD', label: msg('Set a custom field') },
      { value: 'ADD_CHECKLIST', label: msg('Add checklist items') },
      { value: 'REQUIRE_APPROVAL', label: msg('Make it need approval') },
      { value: 'ARCHIVE', label: msg('Archive it (Done tasks only)') },
    ],
  },
  {
    label: msg('People'),
    choices: [
      { value: 'ADD_ASSIGNEE', label: msg('Assign someone') },
      { value: 'UNASSIGN', label: msg('Take someone off') },
      { value: 'REPLACE_ASSIGNEES', label: msg('Give it to someone else instead') },
      { value: 'ROUND_ROBIN', label: msg('Assign people in turn') },
      { value: 'ADD_WATCHER', label: msg('Add a watcher') },
    ],
  },
  {
    label: msg('More work'),
    choices: [{ value: 'CREATE_TASK', label: msg('Create a follow-up task') }],
  },
];
export const ACTION_CHOICES: Choice<ActionType>[] = ACTION_GROUPS.flatMap((g) => g.choices);

export const GROUP_CHOICES: Choice<NotifyGroup>[] = [
  { value: 'PROJECT_MANAGERS', label: msg('Project managers') },
  { value: 'ASSIGNEES', label: msg('Assignees') },
  { value: 'CREATOR', label: msg('Who created the task') },
  { value: 'WATCHERS', label: msg('Watchers') },
  { value: 'ADMINS', label: msg('Administrators') },
];
export const APPROVAL_STEP_CHOICES: Choice<'REQUESTED' | 'APPROVED' | 'SENT_BACK'>[] = [
  { value: 'REQUESTED', label: msg('Sent for approval') },
  { value: 'APPROVED', label: msg('Approved') },
  { value: 'SENT_BACK', label: msg('Sent back (not approved)') },
];
export const WEEKDAY_CHOICES: Choice<string>[] = [
  msg('Sunday'),
  msg('Monday'),
  msg('Tuesday'),
  msg('Wednesday'),
  msg('Thursday'),
  msg('Friday'),
  msg('Saturday'),
].map((d, i) => ({ value: String(i), label: d }));
export const DUE_CHOICES: Choice<DueIs>[] = [
  { value: 'NONE', label: msg('has no due date') },
  { value: 'SET', label: msg('has a due date') },
  { value: 'PAST', label: msg('has passed') },
  { value: 'WITHIN', label: msg('is within') },
];
export const FIELD_OP_CHOICES: Choice<FieldOp>[] = [
  { value: 'EQUALS', label: msg('is') },
  { value: 'CONTAINS', label: msg('contains') },
  { value: 'GT', label: msg('is more than') },
  { value: 'LT', label: msg('is less than') },
  { value: 'EMPTY', label: msg('is empty') },
  { value: 'NOT_EMPTY', label: msg('is filled in') },
];
export const DATE_FROM_CHOICES: Choice<DateFrom>[] = [
  { value: 'TODAY', label: msg('today') },
  { value: 'START', label: msg('its start date') },
  { value: 'DUE', label: msg('its due date') },
];

/** The "Only if" rows the form can add, each once (custom fields: up to five). */
export type ConditionKind = 'priorities' | 'statuses' | 'due' | 'tags' | 'excludeTags' | 'categories' | 'assigneeIds' | 'noAssignee' | 'createdByIds' | 'text' | 'fields';
export const CONDITION_CHOICES: Choice<ConditionKind>[] = [
  { value: 'priorities', label: msg('Priority') },
  { value: 'statuses', label: msg('Status') },
  { value: 'due', label: msg('Due date') },
  { value: 'tags', label: msg('Has a tag') },
  { value: 'excludeTags', label: msg('Leave out tasks with a tag') },
  { value: 'categories', label: msg('Category') },
  { value: 'assigneeIds', label: msg('Assigned to') },
  { value: 'noAssignee', label: msg('Nobody is assigned') },
  { value: 'createdByIds', label: msg('Created by') },
  { value: 'text', label: msg('Title or description has words') },
  { value: 'fields', label: msg('Custom field') },
];

/** The "Only if" rows a saved rule shows (the conditions it has). */
export function conditionKinds(c: RuleConditions): ConditionKind[] {
  return CONDITION_CHOICES.map((x) => x.value).filter((k) => {
    if (k === 'noAssignee') return c.noAssignee;
    if (k === 'due') return c.due !== null;
    if (k === 'text') return c.text !== '';
    return c[k].length > 0;
  });
}

/** A condition row's starting value (added from the menu). */
export function addCondition(c: RuleConditions, kind: ConditionKind): RuleConditions {
  switch (kind) {
    case 'priorities':
      return { ...c, priorities: ['HIGH'] };
    case 'statuses':
      return { ...c, statuses: ['IN_PROGRESS'] };
    case 'noAssignee':
      return { ...c, noAssignee: true };
    case 'due':
      return { ...c, due: { is: 'PAST', days: 7 } };
    case 'fields':
      return { ...c, fields: [...c.fields, { field: '', op: 'EQUALS', value: '' }] };
    default:
      return c;
  }
}

/** A condition row taken away. */
export function removeCondition(c: RuleConditions, kind: ConditionKind): RuleConditions {
  switch (kind) {
    case 'noAssignee':
      return { ...c, noAssignee: false };
    case 'due':
      return { ...c, due: null };
    case 'text':
      return { ...c, text: '' };
    default:
      return { ...c, [kind]: [] };
  }
}

export const NO_CONDITIONS: RuleConditions = {
  match: 'ALL',
  priorities: [],
  statuses: [],
  tags: [],
  excludeTags: [],
  categories: [],
  assigneeIds: [],
  noAssignee: false,
  createdByIds: [],
  due: null,
  text: '',
  fields: [],
};

export const RUN_RESULT_WORDS: Record<RunResult, { label: string; tone: string }> = {
  DONE: { label: msg('Done'), tone: 'text-success' },
  PARTLY: { label: msg('Partly done'), tone: 'text-warning' },
  NOTHING: { label: msg('Nothing to do'), tone: 'text-ink-2' },
  FAILED: { label: msg('Failed'), tone: 'text-danger' },
};

/** A trigger of this type with its usual settings. */
export function newTrigger(type: TriggerType): RuleTrigger {
  switch (type) {
    case 'STATUS_CHANGED':
      return { type, status: 'BLOCKED' };
    case 'OVERDUE':
      return { type, days: 3, workingDays: false };
    case 'DUE_SOON':
      return { type, days: 1 };
    case 'STALE':
      return { type, days: 7 };
    case 'APPROVAL_WAITING':
      return { type, days: 2 };
    case 'PRIORITY_CHANGED':
      return { type, to: null };
    case 'APPROVAL':
      return { type, step: 'APPROVED' };
    case 'FIELD_CHANGED':
      return { type, field: '', value: null };
    case 'SCHEDULE':
      return { type, every: 'WEEK', weekday: 0, monthDay: 1, time: '08:00' };
    default:
      return { type } as RuleTrigger;
  }
}

/** An action of this type with its usual settings (a person still to be picked is ''). */
export function newAction(type: ActionType): RuleAction {
  switch (type) {
    case 'NOTIFY':
      return { type, groups: ['PROJECT_MANAGERS'], userIds: [], message: null };
    case 'SET_PRIORITY':
      return { type, priority: 'HIGH' };
    case 'MOVE_TO_STATUS':
      return { type, status: 'IN_PROGRESS' };
    case 'SET_DUE_DATE':
      return { type, from: 'TODAY', days: 3, workingDays: true };
    case 'SET_START_DATE':
      return { type, from: 'TODAY', days: 0, workingDays: false };
    case 'ADD_ASSIGNEE':
    case 'ADD_WATCHER':
    case 'REPLACE_ASSIGNEES':
      return { type, userId: '' };
    case 'UNASSIGN':
      return { type, userId: null };
    case 'ROUND_ROBIN':
      return { type, userIds: [] };
    case 'ADD_TAG':
    case 'REMOVE_TAG':
      return { type, tag: '' };
    case 'ADD_CATEGORY':
      return { type, category: '' };
    case 'SET_FIELD':
      return { type, field: '', value: null };
    case 'ADD_CHECKLIST':
      return { type, list: null, items: [''] };
    case 'ADD_COMMENT':
      return { type, text: '' };
    case 'CREATE_TASK':
      return { type, title: t('Follow up: {task}'), projectId: null, assign: 'SAME', userId: null, dueDays: 3 };
    case 'REQUIRE_APPROVAL':
    case 'ARCHIVE':
      return { type };
    case 'EMAIL_CONTACTS':
      return { type, subject: null, message: '' };
    case 'SEND_TEXT':
      return { type, assignees: true, userIds: [], message: t('{task} needs your attention.') };
  }
}

export function blankRule(companyId: string): RuleInput {
  return { companyId, name: '', enabled: true, projectIds: null, trigger: { type: 'TASK_DONE' }, conditions: NO_CONDITIONS, actions: [newAction('NOTIFY')], delayMinutes: null };
}

/** A saved rule as the form edits it. */
export const toInput = (r: AutomationRule): RuleInput => ({
  companyId: r.companyId,
  name: r.name,
  enabled: r.enabled,
  projectIds: r.projectIds,
  trigger: r.trigger,
  conditions: { ...NO_CONDITIONS, ...r.conditions },
  actions: r.actions,
  delayMinutes: r.delayMinutes ?? null,
});

/** "Duplicate": the same rule as a new one, named "… (copy)" and starting switched off. */
export function copyOf(r: AutomationRule): RuleInput {
  const name = t('{name} (copy)', { name: r.name });
  return { ...toInput(r), name: name.length > 120 ? t('{name} (copy)', { name: r.name.slice(0, 113) }) : name, enabled: false };
}

/** "Site, Office" → ['Site', 'Office'] (no blanks, each once). */
export function splitNames(text: string): string[] {
  const out: string[] = [];
  for (const part of text.split(',')) {
    const n = part.trim();
    if (n && !out.some((o) => o.toLowerCase() === n.toLowerCase())) out.push(n);
  }
  return out;
}

/** A delay as the form shows it: an amount and a unit. */
export type DelayUnit = 'MINUTES' | 'HOURS' | 'DAYS';
export const DELAY_UNIT_CHOICES: Choice<DelayUnit>[] = [
  { value: 'MINUTES', label: msg('minutes') },
  { value: 'HOURS', label: msg('hours') },
  { value: 'DAYS', label: msg('days') },
];
const UNIT_MINUTES: Record<DelayUnit, number> = { MINUTES: 1, HOURS: 60, DAYS: 1440 };
export function delayParts(minutes: number): { amount: number; unit: DelayUnit } {
  if (minutes % 1440 === 0) return { amount: minutes / 1440, unit: 'DAYS' };
  if (minutes % 60 === 0) return { amount: minutes / 60, unit: 'HOURS' };
  return { amount: minutes, unit: 'MINUTES' };
}
export const delayMinutesOf = (amount: number, unit: DelayUnit) => Math.round(amount * UNIT_MINUTES[unit]);

const isTime = (s: string) => /^([01]\d|2[0-3]):[0-5]\d$/.test(s);
const whole = (n: number, min: number, max: number) => Number.isInteger(n) && n >= min && n <= max;

/** The first thing to fix before the rule can be saved or tested, in words (in the language in force); null when it is ready. */
export function ruleProblem(r: RuleInput): string | null {
  if (!r.companyId) return t('Pick a company.');
  if (!r.name.trim()) return t('Give the rule a name.');
  if (r.projectIds && r.projectIds.length === 0) return t('Pick at least one project, or choose all projects.');
  const tr = r.trigger;
  if (tr.type === 'OVERDUE' && !whole(tr.days, 1, 365)) return t('Overdue by: 1 to 365 days.');
  if (tr.type === 'DUE_SOON' && !whole(tr.days, 0, 365)) return t('Due in: 0 to 365 days.');
  if (tr.type === 'STALE' && !whole(tr.days, 1, 365)) return t('No update for: 1 to 365 days.');
  if (tr.type === 'APPROVAL_WAITING' && !whole(tr.days, 1, 90)) return t('Waiting for approval: 1 to 90 days.');
  if (tr.type === 'FIELD_CHANGED' && !tr.field.trim()) return t('Pick the custom field to watch.');
  if (tr.type === 'SCHEDULE' && !isTime(tr.time)) return t('Type the time, such as 08:00.');
  if (tr.type === 'SCHEDULE' && tr.every === 'MONTH' && !whole(tr.monthDay, 1, 31)) return t('Day of the month: 1 to 31.');
  if (r.delayMinutes !== null) {
    if (isTimeTriggerType(tr.type)) return t('A delay can be used only with a “When” that follows a change (not with times or schedules).');
    if (!whole(r.delayMinutes, 1, DELAY_MAX_MINUTES)) return t('Wait: 1 minute to 7 days.');
  }
  const c = r.conditions;
  if (c.due?.is === 'WITHIN' && !whole(c.due.days, 0, 365)) return t('Due within: 0 to 365 days.');
  if (c.fields.some((f) => !f.field.trim())) return t('Pick the custom field to check.');
  if (c.fields.some((f) => f.op !== 'EMPTY' && f.op !== 'NOT_EMPTY' && !f.value.trim())) return t('Type the value the custom field is compared with.');
  if (r.actions.length === 0) return t('Add at least one action.');
  if (r.actions.length > MAX_ACTIONS) return t('Up to {count} actions.', { count: MAX_ACTIONS });
  for (const [i, a] of r.actions.entries()) {
    const n = r.actions.length > 1 ? t(' (action {number})', { number: i + 1 }) : '';
    if (a.type === 'NOTIFY' && a.groups.length === 0 && a.userIds.length === 0) return t('Choose who to notify{n}.', { n });
    if ((a.type === 'ADD_ASSIGNEE' || a.type === 'ADD_WATCHER' || a.type === 'REPLACE_ASSIGNEES') && !a.userId) return t('Pick a person{n}.', { n });
    if (a.type === 'ROUND_ROBIN' && a.userIds.length < 2) return t('Pick at least two people to take turns{n}.', { n });
    if ((a.type === 'ADD_TAG' || a.type === 'REMOVE_TAG') && !a.tag.trim()) return t('Type the tag{n}.', { n });
    if (a.type === 'ADD_CATEGORY' && !a.category.trim()) return t('Type the category{n}.', { n });
    if (a.type === 'SET_FIELD' && !a.field.trim()) return t('Pick the custom field{n}.', { n });
    if (a.type === 'ADD_CHECKLIST' && a.items.filter((x) => x.trim()).length === 0) return t('Type at least one checklist item{n}.', { n });
    if (a.type === 'ADD_COMMENT' && !a.text.trim()) return t('Type the comment{n}.', { n });
    if (a.type === 'CREATE_TASK' && !a.title.trim()) return t('Type the follow-up task’s title{n}.', { n });
    if (a.type === 'CREATE_TASK' && a.assign === 'PERSON' && !a.userId) return t('Pick who the follow-up task is for{n}.', { n });
    if (a.type === 'EMAIL_CONTACTS' && !a.message.trim()) return t('Type the email’s message{n}.', { n });
    if (a.type === 'SEND_TEXT' && !a.assignees && a.userIds.length === 0) return t('Choose who gets the text{n}.', { n });
    if (a.type === 'SEND_TEXT' && !a.message.trim()) return t('Type the text message{n}.', { n });
    if (a.type === 'SEND_TEXT' && a.message.trim().length > TEXT_MESSAGE_MAX) return t('A text message is at most {max} characters{n}.', { max: TEXT_MESSAGE_MAX, n });
    if ((a.type === 'SET_DUE_DATE' || a.type === 'SET_START_DATE') && !whole(a.days, -365, 365)) return t('Days: −365 to 365{n}.', { n });
  }
  return null;
}

/** The rule as it is sent: blank rows dropped, words trimmed. */
export function cleanRule(r: RuleInput): RuleInput {
  const c = r.conditions;
  const names = (xs: string[]) => splitNames(xs.join(','));
  return {
    ...r,
    name: r.name.trim(),
    conditions: { ...c, tags: names(c.tags), excludeTags: names(c.excludeTags), categories: names(c.categories), text: c.text.trim(), fields: c.fields.map((f) => ({ ...f, field: f.field.trim(), value: f.value.trim() })) },
    actions: r.actions.map((a) => (a.type === 'ADD_CHECKLIST' ? { ...a, items: a.items.map((x) => x.trim()).filter(Boolean), list: a.list?.trim() || null } : a)),
  };
}

/** Ready-made rules: picked from the gallery, then changed like any rule (no one is picked for you). */
export interface RuleTemplate {
  id: string;
  title: string;
  description: string;
  rule: Omit<RuleInput, 'companyId' | 'enabled' | 'projectIds'>;
}
const C = NO_CONDITIONS;
export const RULE_TEMPLATES: RuleTemplate[] = [
  {
    id: 'overdue-priority',
    title: msg('Overdue 3 days → raise the priority'),
    description: msg('A task 3 days late becomes Urgent and its project managers are told.'),
    rule: {
      name: msg('Raise late work'),
      trigger: { type: 'OVERDUE', days: 3, workingDays: false },
      conditions: C,
      actions: [{ type: 'SET_PRIORITY', priority: 'URGENT' }, { type: 'NOTIFY', groups: ['PROJECT_MANAGERS'], userIds: [], message: msg('{task} is {days} days overdue') }],
      delayMinutes: null,
    },
  },
  {
    id: 'done-manager',
    title: msg('Done → tell the manager'),
    description: msg('When a task is marked Done, its project managers hear about it.'),
    rule: { name: msg('Tell the managers when done'), trigger: { type: 'TASK_DONE' }, conditions: C, actions: [{ type: 'NOTIFY', groups: ['PROJECT_MANAGERS'], userIds: [], message: msg('{task} is done') }], delayMinutes: null },
  },
  {
    id: 'stale-remind',
    title: msg('No update for 7 days → remind the assignee'),
    description: msg('A task nobody has touched for a week reminds the people assigned to it.'),
    rule: { name: msg('Remind about quiet tasks'), trigger: { type: 'STALE', days: 7 }, conditions: C, actions: [{ type: 'NOTIFY', groups: ['ASSIGNEES'], userIds: [], message: msg('{task} has had no update for {days} days') }], delayMinutes: null },
  },
  {
    id: 'super-urgent',
    title: msg('New Super Urgent task → tell the managers'),
    description: msg('A new Super Urgent task notifies its project managers (its assignees already get the Super Urgent alert, by text message where that is set up).'),
    rule: {
      name: msg('Super Urgent: tell the managers'),
      trigger: { type: 'TASK_CREATED' },
      conditions: { ...C, priorities: ['SUPER_URGENT'] },
      actions: [{ type: 'NOTIFY', groups: ['PROJECT_MANAGERS'], userIds: [], message: msg('Super Urgent: {task}') }],
      delayMinutes: null,
    },
  },
  {
    id: 'approval-waiting',
    title: msg('Waiting 2 days for approval → remind the approvers'),
    description: msg('A task sent for approval 2 days ago reminds the people who run its project.'),
    rule: { name: msg('Remind approvers'), trigger: { type: 'APPROVAL_WAITING', days: 2 }, conditions: C, actions: [{ type: 'NOTIFY', groups: ['PROJECT_MANAGERS'], userIds: [], message: msg('{task} is waiting for your approval') }], delayMinutes: null },
  },
  {
    id: 'unassigned-new',
    title: msg('New task with nobody assigned → tell the managers'),
    description: msg('Two hours after a task is created, if nobody is assigned yet, its project managers are told.'),
    rule: { name: msg('Nobody assigned'), trigger: { type: 'TASK_CREATED' }, conditions: { ...C, noAssignee: true }, actions: [{ type: 'NOTIFY', groups: ['PROJECT_MANAGERS'], userIds: [], message: msg('Nobody is assigned to {task}') }], delayMinutes: 120 },
  },
  {
    id: 'weekly-overdue',
    title: msg('Every Sunday → remind about overdue work'),
    description: msg('Each Sunday at 08:00, every open overdue task reminds its assignees.'),
    rule: {
      name: msg('Weekly overdue reminder'),
      trigger: { type: 'SCHEDULE', every: 'WEEK', weekday: 0, monthDay: 1, time: '08:00' },
      conditions: { ...C, due: { is: 'PAST', days: 7 } },
      actions: [{ type: 'NOTIFY', groups: ['ASSIGNEES'], userIds: [], message: msg('{task} is overdue') }],
      delayMinutes: null,
    },
  },
  {
    id: 'done-archive',
    title: msg('Done → archive after 7 days'),
    description: msg('Seven days after a task is marked Done, it is archived (it can be unarchived; rules never delete).'),
    rule: { name: msg('Archive finished work'), trigger: { type: 'TASK_DONE' }, conditions: C, actions: [{ type: 'ARCHIVE' }], delayMinutes: 7 * 1440 },
  },
];

/** A template as a new rule of this company. */
export function fromTemplate(tpl: RuleTemplate, companyId: string): RuleInput {
  const rule = JSON.parse(JSON.stringify(tpl.rule)) as RuleTemplate['rule'];
  // The ready-made name and messages in the language in force (then the rule's own words, kept as typed).
  rule.name = t(rule.name);
  rule.actions = rule.actions.map((a) => (a.type === 'NOTIFY' && a.message ? { ...a, message: t(a.message) } : a));
  return { companyId, enabled: true, projectIds: null, ...rule };
}
