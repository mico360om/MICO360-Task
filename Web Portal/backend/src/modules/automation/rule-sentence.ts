/**
 * Automatic rules (16 Dec 2026): a rule's shape as plain types and its plain-English sentence ("When a task is overdue
 * by 3 days in any Contoso project, if the priority is High, set the priority to Urgent and notify the project’s
 * managers."). Shared word for word by the server (modules/automation/rule-sentence.ts, for the rule list and the
 * audit log) and the web app (src/lib/automation-rule-sentence.ts, for the sentence under the rule form as it is
 * typed); a test fails when the two copies differ. No imports, so both sides can keep it as it is.
 */

export type RulePriority = 'LOW' | 'NORMAL' | 'HIGH' | 'URGENT' | 'SUPER_URGENT';
export type RuleStatus = 'BACKLOG' | 'TODO' | 'IN_PROGRESS' | 'BLOCKED' | 'REVIEW' | 'DONE';
export type NotifyGroup = 'PROJECT_MANAGERS' | 'ASSIGNEES' | 'CREATOR' | 'WATCHERS' | 'ADMINS';
export type ApprovalStep = 'REQUESTED' | 'APPROVED' | 'SENT_BACK';
export type ScheduleEvery = 'DAY' | 'WEEK' | 'MONTH';
export type DueIs = 'NONE' | 'SET' | 'PAST' | 'WITHIN';
export type FieldOp = 'EQUALS' | 'CONTAINS' | 'GT' | 'LT' | 'EMPTY' | 'NOT_EMPTY';
export type DateFrom = 'TODAY' | 'START' | 'DUE';

export type RuleTrigger =
  | { type: 'TASK_CREATED' }
  | { type: 'TASK_DONE' }
  | { type: 'REOPENED' }
  | { type: 'STATUS_CHANGED'; status: RuleStatus }
  | { type: 'OVERDUE'; days: number; workingDays: boolean }
  | { type: 'DUE_SOON'; days: number }
  | { type: 'START_REACHED' }
  | { type: 'STALE'; days: number }
  | { type: 'ASSIGNED' }
  | { type: 'UNASSIGNED' }
  | { type: 'COMMENT_ADDED' }
  | { type: 'MENTIONED' }
  | { type: 'FILE_ADDED' }
  | { type: 'CHECKLIST_DONE' }
  | { type: 'PRIORITY_CHANGED'; to: RulePriority | null }
  | { type: 'APPROVAL'; step: ApprovalStep }
  | { type: 'APPROVAL_WAITING'; days: number }
  | { type: 'FIELD_CHANGED'; field: string; value: string | null }
  | { type: 'PROJECT_MOVED' }
  | { type: 'SCHEDULE'; every: ScheduleEvery; weekday: number; monthDay: number; time: string };
export type TriggerType = RuleTrigger['type'];

export interface FieldCondition {
  field: string;
  op: FieldOp;
  value: string;
}

export interface RuleConditions {
  match: 'ALL' | 'ANY';
  priorities: RulePriority[];
  statuses: RuleStatus[];
  tags: string[];
  excludeTags: string[];
  categories: string[];
  assigneeIds: string[];
  noAssignee: boolean;
  createdByIds: string[];
  due: { is: DueIs; days: number } | null;
  text: string;
  fields: FieldCondition[];
}

export type RuleAction =
  | { type: 'NOTIFY'; groups: NotifyGroup[]; userIds: string[]; message: string | null }
  | { type: 'SET_PRIORITY'; priority: RulePriority }
  | { type: 'MOVE_TO_STATUS'; status: RuleStatus }
  | { type: 'SET_DUE_DATE'; from: DateFrom; days: number; workingDays: boolean }
  | { type: 'SET_START_DATE'; from: DateFrom; days: number; workingDays: boolean }
  | { type: 'ADD_ASSIGNEE'; userId: string }
  | { type: 'UNASSIGN'; userId: string | null }
  | { type: 'REPLACE_ASSIGNEES'; userId: string }
  | { type: 'ROUND_ROBIN'; userIds: string[] }
  | { type: 'ADD_WATCHER'; userId: string }
  | { type: 'ADD_TAG'; tag: string }
  | { type: 'REMOVE_TAG'; tag: string }
  | { type: 'ADD_CATEGORY'; category: string }
  | { type: 'SET_FIELD'; field: string; value: string | null }
  | { type: 'ADD_CHECKLIST'; list: string | null; items: string[] }
  | { type: 'ADD_COMMENT'; text: string }
  | { type: 'CREATE_TASK'; title: string; projectId: string | null; assign: 'SAME' | 'NONE' | 'PERSON'; userId: string | null; dueDays: number | null }
  | { type: 'REQUIRE_APPROVAL' }
  | { type: 'EMAIL_CONTACTS'; subject: string | null; message: string }
  | { type: 'SEND_TEXT'; assignees: boolean; userIds: string[]; message: string }
  | { type: 'ARCHIVE' };
export type ActionType = RuleAction['type'];

export const PRIORITY_WORDS: Record<RulePriority, string> = { LOW: 'Low', NORMAL: 'Normal', HIGH: 'High', URGENT: 'Urgent', SUPER_URGENT: 'Super Urgent' };
export const STATUS_WORDS: Record<RuleStatus, string> = {
  BACKLOG: 'Backlog',
  TODO: 'To do',
  IN_PROGRESS: 'In progress',
  BLOCKED: 'Blocked',
  REVIEW: 'Review',
  DONE: 'Done',
};
export const GROUP_WORDS: Record<NotifyGroup, string> = {
  PROJECT_MANAGERS: 'the project’s managers',
  ASSIGNEES: 'the assignees',
  CREATOR: 'whoever created the task',
  WATCHERS: 'the people watching it',
  ADMINS: 'the administrators',
};
export const WEEKDAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const;
/** Triggers the timed check looks at; the rest follow a change someone makes. */
export const TIME_TRIGGERS: readonly TriggerType[] = ['OVERDUE', 'DUE_SOON', 'START_REACHED', 'STALE', 'APPROVAL_WAITING', 'SCHEDULE'];

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
export const orList = (items: string[]) => (items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} or ${items[items.length - 1]}`);
export const andList = (items: string[]) => (items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`);
const quoted = (s: string) => `“${s}”`;
const ordinal = (n: number) => `${n}${n % 10 === 1 && n !== 11 ? 'st' : n % 10 === 2 && n !== 12 ? 'nd' : n % 10 === 3 && n !== 13 ? 'rd' : 'th'}`;

/** "2 hours", "1 day and 3 hours", "45 minutes". */
export function delayWords(minutes: number): string {
  const d = Math.floor(minutes / 1440);
  const h = Math.floor((minutes % 1440) / 60);
  const m = minutes % 60;
  return andList([d ? plural(d, 'day') : '', h ? plural(h, 'hour') : '', m ? plural(m, 'minute') : ''].filter(Boolean));
}

/** "When a task is overdue by 3 working days" — the trigger in words. */
export function triggerWords(t: RuleTrigger): string {
  switch (t.type) {
    case 'TASK_CREATED':
      return 'When a task is created';
    case 'TASK_DONE':
      return 'When a task is marked Done';
    case 'REOPENED':
      return 'When a done task is reopened';
    case 'STATUS_CHANGED':
      return `When a task is moved to ${STATUS_WORDS[t.status]}`;
    case 'OVERDUE':
      return `When a task is overdue by ${plural(t.days, t.workingDays ? 'working day' : 'day')}`;
    case 'DUE_SOON':
      return t.days === 0 ? 'When a task is due today' : `When a task is due in ${plural(t.days, 'day')}`;
    case 'START_REACHED':
      return 'When a task’s start date comes';
    case 'STALE':
      return `When a task has had no update for ${plural(t.days, 'day')}`;
    case 'ASSIGNED':
      return 'When someone is assigned to a task';
    case 'UNASSIGNED':
      return 'When someone is taken off a task';
    case 'COMMENT_ADDED':
      return 'When a comment is added';
    case 'MENTIONED':
      return 'When someone is @mentioned in a comment';
    case 'FILE_ADDED':
      return 'When a file is added to a task';
    case 'CHECKLIST_DONE':
      return 'When every checklist item of a task is ticked';
    case 'PRIORITY_CHANGED':
      return t.to ? `When a task’s priority changes to ${PRIORITY_WORDS[t.to]}` : 'When a task’s priority changes';
    case 'APPROVAL':
      return t.step === 'REQUESTED' ? 'When a task is sent for approval' : t.step === 'APPROVED' ? 'When a task is approved' : 'When a task is sent back (not approved)';
    case 'APPROVAL_WAITING':
      return `When a task has waited ${plural(t.days, 'day')} for approval`;
    case 'FIELD_CHANGED':
      return t.value ? `When ${quoted(t.field)} changes to ${quoted(t.value)}` : `When ${quoted(t.field)} changes`;
    case 'PROJECT_MOVED':
      return 'When a task is moved to another project';
    case 'SCHEDULE': {
      const at = `at ${t.time}`;
      if (t.every === 'DAY') return `Every day ${at}, for each open task`;
      if (t.every === 'WEEK') return `Every ${WEEKDAY_NAMES[t.weekday]} ${at}, for each open task`;
      return `On the ${ordinal(t.monthDay)} of every month ${at}, for each open task`;
    }
  }
}

const shiftWords = (a: { from: DateFrom; days: number; workingDays: boolean }) => {
  const unit = a.workingDays ? 'working day' : 'day';
  const base = a.from === 'TODAY' ? 'today' : a.from === 'START' ? 'its start date' : 'its due date';
  if (a.days === 0) return base;
  return `${plural(Math.abs(a.days), unit)} ${a.days > 0 ? 'after' : 'before'} ${base}`;
};

/** One action in words; `names` turns people's ids into names, `projects` projects' ids into names. */
export function actionWords(a: RuleAction, names: (id: string) => string = (x) => x, projects: (id: string) => string = (x) => x): string {
  switch (a.type) {
    case 'NOTIFY': {
      const who = [...a.groups.map((g) => GROUP_WORDS[g]), ...a.userIds.map(names)];
      return `notify ${andList(who)}`;
    }
    case 'SET_PRIORITY':
      return `set the priority to ${PRIORITY_WORDS[a.priority]}`;
    case 'MOVE_TO_STATUS':
      return `move it to ${STATUS_WORDS[a.status]}`;
    case 'SET_DUE_DATE':
      return `set the due date to ${shiftWords(a)}`;
    case 'SET_START_DATE':
      return `set the start date to ${shiftWords(a)}`;
    case 'ADD_ASSIGNEE':
      return `assign ${names(a.userId)}`;
    case 'UNASSIGN':
      return a.userId ? `take ${names(a.userId)} off it` : 'take everyone off it';
    case 'REPLACE_ASSIGNEES':
      return `give it to ${names(a.userId)} instead`;
    case 'ROUND_ROBIN':
      return `assign ${orList(a.userIds.map(names))} in turn`;
    case 'ADD_WATCHER':
      return `add ${names(a.userId)} as a watcher`;
    case 'ADD_TAG':
      return `add the tag ${quoted(a.tag)}`;
    case 'REMOVE_TAG':
      return `remove the tag ${quoted(a.tag)}`;
    case 'ADD_CATEGORY':
      return `add the category ${quoted(a.category)}`;
    case 'SET_FIELD':
      return a.value ? `set ${quoted(a.field)} to ${quoted(a.value)}` : `clear ${quoted(a.field)}`;
    case 'ADD_CHECKLIST':
      return `add ${plural(a.items.length, 'checklist item')}${a.list ? ` to ${quoted(a.list)}` : ''}`;
    case 'ADD_COMMENT':
      return 'add a comment';
    case 'CREATE_TASK':
      return `create the follow-up task ${quoted(a.title)}${a.projectId ? ` in ${projects(a.projectId)}` : ''}`;
    case 'REQUIRE_APPROVAL':
      return 'make it need approval';
    case 'EMAIL_CONTACTS':
      return 'email its external contacts';
    case 'SEND_TEXT': {
      const who = [...(a.assignees ? ['the assignees'] : []), ...a.userIds.map(names)];
      return `send a text (SMS or WhatsApp) to ${andList(who)}`;
    }
    case 'ARCHIVE':
      return 'archive it';
  }
}

const dueWords = (d: NonNullable<RuleConditions['due']>) =>
  d.is === 'NONE' ? 'it has no due date' : d.is === 'SET' ? 'it has a due date' : d.is === 'PAST' ? 'its due date has passed' : d.days === 0 ? 'it is due today' : `it is due within ${plural(d.days, 'day')}`;
const OP_WORDS: Record<FieldOp, string> = { EQUALS: 'is', CONTAINS: 'contains', GT: 'is more than', LT: 'is less than', EMPTY: 'is empty', NOT_EMPTY: 'is filled in' };

/** The conditions in words ("" when there are none); tags left out are said apart (ruleSummary's "unless …"). */
export function conditionWords(c: RuleConditions, names: (id: string) => string = (x) => x): string {
  const parts: string[] = [];
  if (c.priorities.length) parts.push(`the priority is ${orList(c.priorities.map((p) => PRIORITY_WORDS[p]))}`);
  if (c.statuses.length) parts.push(`it is in ${orList(c.statuses.map((s) => STATUS_WORDS[s]))}`);
  if (c.tags.length) parts.push(`it has the tag ${orList(c.tags.map(quoted))}`);
  if (c.categories.length) parts.push(`it has the category ${orList(c.categories.map(quoted))}`);
  if (c.assigneeIds.length) parts.push(`it is assigned to ${orList(c.assigneeIds.map(names))}`);
  if (c.noAssignee) parts.push('nobody is assigned');
  if (c.createdByIds.length) parts.push(`it was created by ${orList(c.createdByIds.map(names))}`);
  if (c.due) parts.push(dueWords(c.due));
  if (c.text) parts.push(`its title or description has ${quoted(c.text)}`);
  for (const f of c.fields) parts.push(`${quoted(f.field)} ${OP_WORDS[f.op]}${f.op === 'EMPTY' || f.op === 'NOT_EMPTY' ? '' : ` ${quoted(f.value)}`}`);
  return c.match === 'ANY' ? orList(parts) : andList(parts);
}

/** What a rule covers, for its sentence: the company's name, or the chosen projects' names. */
export interface RuleScopeNames {
  company?: string | null;
  projects?: string[] | null;
}

function scopeWords(projectIds: string[] | null | undefined, scope?: RuleScopeNames): string {
  if (!scope) return '';
  if (projectIds && projectIds.length && scope.projects?.length) return ` in ${orList(scope.projects)}`;
  return scope.company ? ` in any ${scope.company} project` : '';
}

/**
 * "When a task is overdue by 3 days in any Contoso project, if the priority is High, set the priority to Urgent and
 * notify the project’s managers." — the whole rule in one sentence.
 */
export function ruleSummary(
  r: { trigger: RuleTrigger; conditions: RuleConditions; actions: RuleAction[]; projectIds?: string[] | null; delayMinutes?: number | null },
  names?: (id: string) => string,
  scope?: RuleScopeNames,
  projects?: (id: string) => string,
): string {
  const cond = conditionWords(r.conditions, names);
  const unless = r.conditions.excludeTags.length ? `, unless it has the tag ${orList(r.conditions.excludeTags.map(quoted))}` : '';
  const did = andList(r.actions.map((a) => actionWords(a, names, projects)));
  const wait = r.delayMinutes ? `wait ${delayWords(r.delayMinutes)}, then ` : '';
  return `${triggerWords(r.trigger)}${scopeWords(r.projectIds, scope)}${cond ? `, if ${cond}` : ''}${unless}, ${wait}${did}.`;
}
