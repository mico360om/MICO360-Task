import type { Rule, RuleConditions, RuleTrigger } from './rule-definition';
import { STATUS_LABEL } from './rule-definition';
import { PRIORITY_LABEL } from '../../lib/export-format';

/**
 * Automatic rules: does a rule apply to what just happened to a task? Pure — the engine (rule-engine.ts) reads the
 * facts and runs the actions. Each "no" carries a plain reason, so "Test on a task" can say why nothing would happen.
 */

/** What happened to a task. `actorId`: who did it (absent: the system). */
export type RuleEvent =
  | { type: 'TASK_CREATED'; taskId: string; actorId?: string | null }
  | { type: 'MOVED'; taskId: string; actorId?: string | null; fromCategory: string | null; toCategory: string | null }
  | { type: 'ASSIGNED'; taskId: string; actorId?: string | null; userIds: string[] }
  | { type: 'UNASSIGNED'; taskId: string; actorId?: string | null; userId: string }
  | { type: 'COMMENT_ADDED'; taskId: string; actorId?: string | null }
  | { type: 'PRIORITY_CHANGED'; taskId: string; actorId?: string | null; from: string; to: string };

/** What a rule needs to know about a task. */
export interface TaskFacts {
  id: string;
  key: string;
  title: string;
  projectId: string;
  projectName: string;
  /** The project is archived (or deleted): rules leave its tasks alone. */
  projectClosed: boolean;
  /** The companies its project is in. */
  companyIds: string[];
  priority: string;
  /** Its column's stage (BACKLOG … DONE). */
  category: string | null;
  done: boolean;
  dueDate: Date | null;
  tags: string[];
  categories: string[];
  assigneeIds: string[];
  watcherIds: string[];
  createdById: string;
}

export type Verdict = { match: true } | { match: false; reason: string };

const NO = (reason: string): Verdict => ({ match: false, reason });
const YES: Verdict = { match: true };

/** Did this event start this trigger? (Time triggers are the sweep's: never an event's.) */
export function triggerFires(trigger: RuleTrigger, event: RuleEvent): boolean {
  switch (trigger.type) {
    case 'TASK_CREATED':
      return event.type === 'TASK_CREATED';
    case 'TASK_DONE':
      return event.type === 'MOVED' && event.toCategory === 'DONE' && event.fromCategory !== 'DONE';
    case 'STATUS_CHANGED':
      return event.type === 'MOVED' && event.toCategory === trigger.status && event.fromCategory !== trigger.status;
    case 'ASSIGNED':
      return event.type === 'ASSIGNED' && event.userIds.length > 0;
    case 'UNASSIGNED':
      return event.type === 'UNASSIGNED';
    case 'COMMENT_ADDED':
      return event.type === 'COMMENT_ADDED';
    case 'PRIORITY_CHANGED':
      return event.type === 'PRIORITY_CHANGED' && event.from !== event.to && (!trigger.to || trigger.to === event.to);
    default:
      return false;
  }
}

/** The rule's company and projects take in this task's project. */
export function covers(rule: Pick<Rule, 'companyId' | 'projectIds'>, task: Pick<TaskFacts, 'companyIds' | 'projectId'>): boolean {
  if (!task.companyIds.includes(rule.companyId)) return false;
  return !rule.projectIds || rule.projectIds.includes(task.projectId);
}

const lower = (s: string) => s.trim().toLowerCase();
const anyName = (wanted: string[], has: string[]) => {
  const set = new Set(has.map(lower));
  return wanted.some((w) => set.has(lower(w)));
};

/** The rule's "Only if" conditions, every one (an empty list asks nothing). */
export function conditionsHold(c: RuleConditions, task: TaskFacts): Verdict {
  if (c.priorities.length && !c.priorities.includes(task.priority as never)) return NO(`Its priority is ${PRIORITY_LABEL[task.priority] ?? task.priority}.`);
  if (c.tags.length && !anyName(c.tags, task.tags)) return NO('It doesn’t have any of the tags.');
  if (c.categories.length && !anyName(c.categories, task.categories)) return NO('It doesn’t have any of the categories.');
  if (c.assigneeIds.length && !c.assigneeIds.some((u) => task.assigneeIds.includes(u))) return NO('It isn’t assigned to any of the people chosen.');
  if (c.createdByIds.length && !c.createdByIds.includes(task.createdById)) return NO('It wasn’t created by any of the people chosen.');
  return YES;
}

/** Rules leave a task alone in a closed project, and a done one unless the rule is about finishing it. */
export function leftAlone(trigger: RuleTrigger, task: TaskFacts): string | null {
  if (task.projectClosed) return 'Its project is archived.';
  const aboutDone = trigger.type === 'TASK_DONE' || (trigger.type === 'STATUS_CHANGED' && trigger.status === 'DONE');
  if (task.done && !aboutDone) return 'It is done.';
  return null;
}

/** Everything but the trigger: the rule is on, covers the task, leaves it alone or not, and its conditions. */
export function ruleApplies(rule: Pick<Rule, 'enabled' | 'companyId' | 'projectIds' | 'trigger' | 'conditions'>, task: TaskFacts): Verdict {
  if (!covers(rule, task)) return NO('It isn’t in a project this rule covers.');
  const alone = leftAlone(rule.trigger, task);
  if (alone) return NO(alone);
  return conditionsHold(rule.conditions, task);
}

/** The status a task is in, in words ("In progress"). */
export const statusWords = (category: string | null): string => (category && category in STATUS_LABEL ? STATUS_LABEL[category as keyof typeof STATUS_LABEL] : 'no status');
