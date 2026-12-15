import type { ActionType, NotifyGroup, RuleAction, RuleInput, RulePriority, RuleStatus, RuleTrigger, RunResult, TriggerType } from '../api/automation-rules';

/** Automatic rules (15 Dec 2026): the rule form's choices and words, and the checks it makes before saving. */

export const MAX_ACTIONS = 5;

export const PRIORITY_CHOICES: { value: RulePriority; label: string }[] = [
  { value: 'LOW', label: 'Low' },
  { value: 'NORMAL', label: 'Normal' },
  { value: 'HIGH', label: 'High' },
  { value: 'URGENT', label: 'Urgent' },
  { value: 'SUPER_URGENT', label: 'Super Urgent' },
];
export const STATUS_CHOICES: { value: RuleStatus; label: string }[] = [
  { value: 'BACKLOG', label: 'Backlog' },
  { value: 'TODO', label: 'To do' },
  { value: 'IN_PROGRESS', label: 'In progress' },
  { value: 'BLOCKED', label: 'Blocked' },
  { value: 'REVIEW', label: 'Review' },
  { value: 'DONE', label: 'Done' },
];
export const TRIGGER_CHOICES: { value: TriggerType; label: string }[] = [
  { value: 'TASK_CREATED', label: 'A task is created' },
  { value: 'TASK_DONE', label: 'A task is marked Done' },
  { value: 'STATUS_CHANGED', label: 'A task is moved to a status' },
  { value: 'OVERDUE', label: 'A task is overdue' },
  { value: 'DUE_SOON', label: 'A task is due soon' },
  { value: 'ASSIGNED', label: 'Someone is assigned' },
  { value: 'UNASSIGNED', label: 'Someone is taken off a task' },
  { value: 'COMMENT_ADDED', label: 'A comment is added' },
  { value: 'PRIORITY_CHANGED', label: 'The priority changes' },
];
export const ACTION_CHOICES: { value: ActionType; label: string }[] = [
  { value: 'NOTIFY', label: 'Notify people' },
  { value: 'SET_PRIORITY', label: 'Set the priority' },
  { value: 'MOVE_TO_STATUS', label: 'Move to a status' },
  { value: 'ADD_ASSIGNEE', label: 'Assign someone' },
  { value: 'ADD_WATCHER', label: 'Add a watcher' },
  { value: 'ADD_TAG', label: 'Add a tag' },
  { value: 'ADD_CATEGORY', label: 'Add a category' },
  { value: 'ADD_COMMENT', label: 'Add a comment' },
];
export const GROUP_CHOICES: { value: NotifyGroup; label: string }[] = [
  { value: 'PROJECT_MANAGERS', label: 'Project managers' },
  { value: 'ASSIGNEES', label: 'Assignees' },
  { value: 'CREATOR', label: 'Who created the task' },
  { value: 'WATCHERS', label: 'Watchers' },
  { value: 'ADMINS', label: 'Administrators' },
];
export const RUN_RESULT_WORDS: Record<RunResult, { label: string; tone: string }> = {
  DONE: { label: 'Done', tone: 'text-success' },
  PARTLY: { label: 'Partly done', tone: 'text-warning' },
  NOTHING: { label: 'Nothing to do', tone: 'text-ink-2' },
  FAILED: { label: 'Failed', tone: 'text-danger' },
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
    case 'PRIORITY_CHANGED':
      return { type, to: null };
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
    case 'ADD_ASSIGNEE':
    case 'ADD_WATCHER':
      return { type, userId: '' };
    case 'ADD_TAG':
      return { type, tag: '' };
    case 'ADD_CATEGORY':
      return { type, category: '' };
    case 'ADD_COMMENT':
      return { type, text: '' };
  }
}

export function blankRule(companyId: string): RuleInput {
  return {
    companyId,
    name: '',
    enabled: true,
    projectIds: null,
    trigger: { type: 'TASK_DONE' },
    conditions: { priorities: [], tags: [], categories: [], assigneeIds: [], createdByIds: [] },
    actions: [newAction('NOTIFY')],
  };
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

/** The first thing to fix before the rule can be saved or tested, in words; null when it is ready. */
export function ruleProblem(r: RuleInput): string | null {
  if (!r.companyId) return 'Pick a company.';
  if (!r.name.trim()) return 'Give the rule a name.';
  if (r.projectIds && r.projectIds.length === 0) return 'Pick at least one project, or choose all projects.';
  if ((r.trigger.type === 'OVERDUE' && (!Number.isInteger(r.trigger.days) || r.trigger.days < 1 || r.trigger.days > 365))) return 'Overdue by: 1 to 365 days.';
  if (r.trigger.type === 'DUE_SOON' && (!Number.isInteger(r.trigger.days) || r.trigger.days < 0 || r.trigger.days > 365)) return 'Due in: 0 to 365 days.';
  if (r.actions.length === 0) return 'Add at least one action.';
  if (r.actions.length > MAX_ACTIONS) return `Up to ${MAX_ACTIONS} actions.`;
  for (const [i, a] of r.actions.entries()) {
    const n = r.actions.length > 1 ? ` (action ${i + 1})` : '';
    if (a.type === 'NOTIFY' && a.groups.length === 0 && a.userIds.length === 0) return `Choose who to notify${n}.`;
    if ((a.type === 'ADD_ASSIGNEE' || a.type === 'ADD_WATCHER') && !a.userId) return `Pick a person${n}.`;
    if (a.type === 'ADD_TAG' && !a.tag.trim()) return `Type the tag${n}.`;
    if (a.type === 'ADD_CATEGORY' && !a.category.trim()) return `Type the category${n}.`;
    if (a.type === 'ADD_COMMENT' && !a.text.trim()) return `Type the comment${n}.`;
  }
  return null;
}
