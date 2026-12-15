import type { ApprovalStep, FieldCondition, Rule, RuleConditions, RuleTrigger } from './rule-definition';
import { STATUS_LABEL } from './rule-definition';
import { PRIORITY_LABEL } from '../../lib/export-format';
import { dueDayKey } from '../../lib/due-date';
import { daysBetween } from '../../lib/working-days';
import { fieldNameKey, fieldNumber, parseFieldValue, type TaskFieldDef } from '../tasks/task-fields';

/**
 * Automatic rules: does a rule apply to what just happened to a task? Pure — the engine (rule-engine.ts) reads the
 * facts and runs the actions. Each "no" carries a plain reason, so "Test on a task" can say why nothing would happen.
 */

/** A custom field's change, as the field service reports it. */
export interface FieldChange {
  field: TaskFieldDef;
  from: string | null;
  to: string | null;
}

/** What happened to a task. `actorId`: who did it (absent: the system). */
export type RuleEvent =
  | { type: 'TASK_CREATED'; taskId: string; actorId?: string | null }
  | { type: 'MOVED'; taskId: string; actorId?: string | null; fromCategory: string | null; toCategory: string | null }
  | { type: 'ASSIGNED'; taskId: string; actorId?: string | null; userIds: string[] }
  | { type: 'UNASSIGNED'; taskId: string; actorId?: string | null; userId: string }
  | { type: 'COMMENT_ADDED'; taskId: string; actorId?: string | null }
  | { type: 'MENTIONED'; taskId: string; actorId?: string | null; userIds: string[] }
  | { type: 'FILE_ADDED'; taskId: string; actorId?: string | null }
  | { type: 'CHECKLIST_DONE'; taskId: string; actorId?: string | null }
  | { type: 'PRIORITY_CHANGED'; taskId: string; actorId?: string | null; from: string; to: string }
  | { type: 'APPROVAL'; taskId: string; actorId?: string | null; step: ApprovalStep }
  | { type: 'FIELDS_CHANGED'; taskId: string; actorId?: string | null; changes: FieldChange[] }
  | { type: 'PROJECT_MOVED'; taskId: string; actorId?: string | null };

/** A task's custom field value (its project's field, by name). */
export interface TaskFieldFact {
  def: TaskFieldDef;
  value: string | null;
}

/** What a rule needs to know about a task. */
export interface TaskFacts {
  id: string;
  key: string;
  title: string;
  description?: string | null;
  projectId: string;
  projectName: string;
  /** The project is archived (or deleted): rules leave its tasks alone. */
  projectClosed: boolean;
  /** The task itself is archived (Task archive): left alone too. */
  archived?: boolean;
  /** The companies its project is in. */
  companyIds: string[];
  priority: string;
  /** Its column's stage (BACKLOG … DONE). */
  category: string | null;
  done: boolean;
  dueDate: Date | null;
  startDate?: Date | null;
  /** The last change to it (its own row, or its newest history line). */
  lastActivityAt?: Date | null;
  /** It waits for approval since then (null: it doesn't). */
  approvalRequestedAt?: Date | null;
  approvedAt?: Date | null;
  needsApproval?: boolean;
  tags: string[];
  categories: string[];
  assigneeIds: string[];
  watcherIds: string[];
  createdById: string;
  /** Its custom fields that have a value (its project's live fields). */
  fields?: TaskFieldFact[];
}

export type Verdict = { match: true } | { match: false; reason: string };

const NO = (reason: string): Verdict => ({ match: false, reason });
const YES: Verdict = { match: true };

/** Does this field change start a "custom field changed" trigger (by the field's name; any value or the one asked)? */
export function fieldChangeFires(trigger: Extract<RuleTrigger, { type: 'FIELD_CHANGED' }>, changes: FieldChange[]): boolean {
  const key = fieldNameKey(trigger.field);
  return changes.some((c) => {
    if (fieldNameKey(c.field.name) !== key || c.from === c.to) return false;
    if (!trigger.value) return true;
    const wanted = parseFieldValue(c.field, trigger.value);
    return wanted.ok && wanted.value !== null && wanted.value === c.to;
  });
}

/** Did this event start this trigger? (Time triggers are the timed check's: never an event's.) */
export function triggerFires(trigger: RuleTrigger, event: RuleEvent): boolean {
  switch (trigger.type) {
    case 'TASK_CREATED':
      return event.type === 'TASK_CREATED';
    case 'TASK_DONE':
      return event.type === 'MOVED' && event.toCategory === 'DONE' && event.fromCategory !== 'DONE';
    case 'REOPENED':
      return event.type === 'MOVED' && event.fromCategory === 'DONE' && event.toCategory !== 'DONE';
    case 'STATUS_CHANGED':
      return event.type === 'MOVED' && event.toCategory === trigger.status && event.fromCategory !== trigger.status;
    case 'ASSIGNED':
      return event.type === 'ASSIGNED' && event.userIds.length > 0;
    case 'UNASSIGNED':
      return event.type === 'UNASSIGNED';
    case 'COMMENT_ADDED':
      return event.type === 'COMMENT_ADDED';
    case 'MENTIONED':
      return event.type === 'MENTIONED' && event.userIds.length > 0;
    case 'FILE_ADDED':
      return event.type === 'FILE_ADDED';
    case 'CHECKLIST_DONE':
      return event.type === 'CHECKLIST_DONE';
    case 'PRIORITY_CHANGED':
      return event.type === 'PRIORITY_CHANGED' && event.from !== event.to && (!trigger.to || trigger.to === event.to);
    case 'APPROVAL':
      return event.type === 'APPROVAL' && event.step === trigger.step;
    case 'FIELD_CHANGED':
      return event.type === 'FIELDS_CHANGED' && fieldChangeFires(trigger, event.changes);
    case 'PROJECT_MOVED':
      return event.type === 'PROJECT_MOVED';
    default:
      return false;
  }
}

const lower = (s: string) => s.trim().toLowerCase();
const anyName = (wanted: string[], has: string[]) => {
  const set = new Set(has.map(lower));
  return wanted.some((w) => set.has(lower(w)));
};
const fieldOf = (task: TaskFacts, name: string): TaskFieldFact | undefined => {
  const key = fieldNameKey(name);
  return (task.fields ?? []).find((f) => fieldNameKey(f.def.name) === key);
};

/**
 * A delayed rule, when its time comes: is what started it still so? (Moved back out of Done, the priority changed
 * again, the approval already decided…) A "no" cancels the delayed run.
 */
export function stillSo(trigger: RuleTrigger, task: TaskFacts): Verdict {
  switch (trigger.type) {
    case 'TASK_DONE':
      return task.done ? YES : NO('It isn’t done any more.');
    case 'REOPENED':
      return task.done ? NO('It is done again.') : YES;
    case 'STATUS_CHANGED':
      return task.category === trigger.status ? YES : NO(`It isn’t in ${STATUS_LABEL[trigger.status]} any more.`);
    case 'ASSIGNED':
      return task.assigneeIds.length ? YES : NO('Nobody is assigned any more.');
    case 'PRIORITY_CHANGED':
      return !trigger.to || task.priority === trigger.to ? YES : NO(`Its priority isn’t ${PRIORITY_LABEL[trigger.to]} any more.`);
    case 'APPROVAL':
      if (trigger.step === 'REQUESTED') return task.approvalRequestedAt ? YES : NO('It doesn’t wait for approval any more.');
      if (trigger.step === 'APPROVED') return task.approvedAt ? YES : NO('It isn’t approved any more.');
      return task.approvalRequestedAt || task.done ? NO('It was finished again since.') : YES;
    case 'FIELD_CHANGED': {
      if (!trigger.value) return YES;
      const f = fieldOf(task, trigger.field);
      if (!f) return NO(`“${trigger.field}” has no value any more.`);
      const wanted = parseFieldValue(f.def, trigger.value);
      return wanted.ok && wanted.value === f.value ? YES : NO(`“${trigger.field}” changed again.`);
    }
    default:
      return YES;
  }
}

/** The rule's company and projects take in this task's project. */
export function covers(rule: Pick<Rule, 'companyId' | 'projectIds'>, task: Pick<TaskFacts, 'companyIds' | 'projectId'>): boolean {
  if (!task.companyIds.includes(rule.companyId)) return false;
  return !rule.projectIds || rule.projectIds.includes(task.projectId);
}

/** One custom field condition (a field the project hasn't, or without a value, is empty). */
export function fieldHolds(c: FieldCondition, task: TaskFacts): boolean {
  const f = fieldOf(task, c.field);
  const value = f?.value ?? null;
  if (c.op === 'EMPTY') return value === null || value === '';
  if (c.op === 'NOT_EMPTY') return value !== null && value !== '';
  if (!f || value === null || value === '') return false;
  if (c.op === 'CONTAINS') return value.toLowerCase().includes(c.value.toLowerCase());
  const wanted = parseFieldValue(f.def, c.value);
  // Its own stored form ("750" is "750.000", "19/12/2026" is "2026-12-19"); words ignore case.
  if (c.op === 'EQUALS') return lower(value) === lower(wanted.ok && wanted.value !== null ? wanted.value : c.value);
  if (!wanted.ok || wanted.value === null) return false;
  if (f.def.type === 'DATE') return c.op === 'GT' ? value > wanted.value : value < wanted.value;
  const a = fieldNumber(f.def, value);
  const b = fieldNumber(f.def, wanted.value);
  if (a === null || b === null) return false;
  return c.op === 'GT' ? a > b : a < b;
}

/** Today, company time (the due-date condition reads it). */
export interface ConditionClock {
  today: string;
  timeZone: string;
}

const stripTags = (html: string) => html.replace(/<[^>]*>/g, ' ');

function dueHolds(d: NonNullable<RuleConditions['due']>, due: Date | null, clock: ConditionClock): Verdict {
  const day = due ? dueDayKey(due, clock.timeZone) : null;
  if (d.is === 'NONE') return day ? NO('It has a due date.') : YES;
  if (!day) return NO('It has no due date.');
  if (d.is === 'SET') return YES;
  const left = daysBetween(clock.today, day);
  if (d.is === 'PAST') return left < 0 ? YES : NO('Its due date hasn’t passed.');
  if (left >= 0 && left <= d.days) return YES;
  return NO(left < 0 ? 'It is already overdue.' : `It is due in ${left} days.`);
}

/**
 * The rule's "Only if" conditions: every one (ALL) or any one (ANY) of those set; none set asks nothing. Tags left out
 * always apply. Without a clock the due-date condition isn't checked (the engine always passes one).
 */
export function conditionsHold(c: RuleConditions, task: TaskFacts, clock?: ConditionClock): Verdict {
  if (c.excludeTags?.length && anyName(c.excludeTags, task.tags)) return NO('It has a tag the rule leaves out.');
  const checks: Verdict[] = [];
  if (c.priorities.length) checks.push(c.priorities.includes(task.priority as never) ? YES : NO(`Its priority is ${PRIORITY_LABEL[task.priority] ?? task.priority}.`));
  if (c.statuses?.length) checks.push(c.statuses.includes(task.category as never) ? YES : NO(`It is in ${statusWords(task.category)}.`));
  if (c.tags.length) checks.push(anyName(c.tags, task.tags) ? YES : NO('It doesn’t have any of the tags.'));
  if (c.categories.length) checks.push(anyName(c.categories, task.categories) ? YES : NO('It doesn’t have any of the categories.'));
  if (c.assigneeIds.length) checks.push(c.assigneeIds.some((u) => task.assigneeIds.includes(u)) ? YES : NO('It isn’t assigned to any of the people chosen.'));
  if (c.noAssignee) checks.push(task.assigneeIds.length === 0 ? YES : NO('Someone is assigned to it.'));
  if (c.createdByIds.length) checks.push(c.createdByIds.includes(task.createdById) ? YES : NO('It wasn’t created by any of the people chosen.'));
  if (c.due && clock) checks.push(dueHolds(c.due, task.dueDate, clock));
  if (c.text) {
    const hay = `${task.title}\n${stripTags(task.description ?? '')}`.toLowerCase();
    checks.push(hay.includes(c.text.toLowerCase()) ? YES : NO(`Its title and description don’t have “${c.text}”.`));
  }
  for (const f of c.fields ?? []) checks.push(fieldHolds(f, task) ? YES : NO(`“${f.field}” doesn’t match.`));
  if (checks.length === 0) return YES;
  if (c.match === 'ANY') return checks.some((v) => v.match) ? YES : NO('None of the conditions match.');
  return checks.find((v) => !v.match) ?? YES;
}

/** Rules leave a task alone in a closed project or the archive, and a done one unless the rule is about finishing it. */
export function leftAlone(trigger: RuleTrigger, task: TaskFacts): string | null {
  if (task.projectClosed) return 'Its project is archived.';
  if (task.archived) return 'It is archived.';
  const aboutDone =
    trigger.type === 'TASK_DONE' || (trigger.type === 'STATUS_CHANGED' && trigger.status === 'DONE') || (trigger.type === 'APPROVAL' && trigger.step === 'APPROVED');
  if (task.done && !aboutDone) return 'It is done.';
  return null;
}

/** Everything but the trigger: the rule covers the task, leaves it alone or not, and its conditions. */
export function ruleApplies(rule: Pick<Rule, 'companyId' | 'projectIds' | 'trigger' | 'conditions'>, task: TaskFacts, clock?: ConditionClock): Verdict {
  if (!covers(rule, task)) return NO('It isn’t in a project this rule covers.');
  const alone = leftAlone(rule.trigger, task);
  if (alone) return NO(alone);
  return conditionsHold(rule.conditions, task, clock);
}

/** The status a task is in, in words ("In progress"). */
export const statusWords = (category: string | null): string => (category && category in STATUS_LABEL ? STATUS_LABEL[category as keyof typeof STATUS_LABEL] : 'no status');
