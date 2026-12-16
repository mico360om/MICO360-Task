import type { DateFrom, FieldOp, NotifyGroup, RuleAction, RuleConditions, RulePriority, RuleStatus, RuleTrigger } from './automation-rule-sentence';
import { currentLang, msg, plural, t } from './i18n';
import type { RuleScopeNames } from './automation-rule-sentence';

/**
 * Arabic version (Dec 2026): a rule's sentence in the language in force. lib/automation-rule-sentence.ts stays the
 * server's word-for-word English copy (no imports; a test keeps the two the same); this builds the same sentence
 * with t()/plural(), so each part reads in the reader's word order. In English it gives exactly the shared
 * sentence (automation-rule-text.test checks).
 */

const PRIORITY: Record<RulePriority, string> = { LOW: msg('Low'), NORMAL: msg('Normal'), HIGH: msg('High'), URGENT: msg('Urgent'), SUPER_URGENT: msg('Super Urgent') };
const STATUS: Record<RuleStatus, string> = { BACKLOG: msg('Backlog'), TODO: msg('To do'), IN_PROGRESS: msg('In progress'), BLOCKED: msg('Blocked'), REVIEW: msg('Review'), DONE: msg('Done') };
const GROUP: Record<NotifyGroup, string> = {
  PROJECT_MANAGERS: msg('the project’s managers'),
  ASSIGNEES: msg('the assignees'),
  CREATOR: msg('whoever created the task'),
  WATCHERS: msg('the people watching it'),
  ADMINS: msg('the administrators'),
};
const WEEKDAY = [msg('Sunday'), msg('Monday'), msg('Tuesday'), msg('Wednesday'), msg('Thursday'), msg('Friday'), msg('Saturday')];
const OP: Record<FieldOp, string> = { EQUALS: msg('is'), CONTAINS: msg('contains'), GT: msg('is more than'), LT: msg('is less than'), EMPTY: msg('is empty'), NOT_EMPTY: msg('is filled in') };

const priority = (p: RulePriority) => t(PRIORITY[p]);
const status = (s: RuleStatus) => t(STATUS[s]);
const sep = () => t(', ', undefined, 'list separator');
/** "a, b or c" ("أ، ب أو ج"). */
export const orText = (items: string[]) => (items.length < 2 ? items.join('') : t('{items} or {last}', { items: items.slice(0, -1).join(sep()), last: items[items.length - 1] }));
/** "a, b and c" ("أ، ب وج"). */
export const andText = (items: string[]) => (items.length < 2 ? items.join('') : t('{items} and {last}', { items: items.slice(0, -1).join(sep()), last: items[items.length - 1] }));
const quoted = (s: string) => t('“{text}”', { text: s }, 'quoted');
const ordinal = (n: number) => `${n}${n % 10 === 1 && n !== 11 ? 'st' : n % 10 === 2 && n !== 12 ? 'nd' : n % 10 === 3 && n !== 13 ? 'rd' : 'th'}`;

const days = (n: number) => plural(n, { one: '{count} day', other: '{count} days' });
const workingDays = (n: number) => plural(n, { one: '{count} working day', other: '{count} working days' });

/** "2 hours", "1 day and 3 hours", "45 minutes". */
export function delayText(minutes: number): string {
  const d = Math.floor(minutes / 1440);
  const h = Math.floor((minutes % 1440) / 60);
  const m = minutes % 60;
  return andText(
    [d ? days(d) : '', h ? plural(h, { one: '{count} hour', other: '{count} hours' }) : '', m ? plural(m, { one: '{count} minute', other: '{count} minutes' }) : ''].filter(Boolean),
  );
}

/** "When a task is overdue by 3 working days" — the trigger in words. */
export function triggerText(tr: RuleTrigger): string {
  switch (tr.type) {
    case 'TASK_CREATED':
      return t('When a task is created');
    case 'TASK_DONE':
      return t('When a task is marked Done');
    case 'REOPENED':
      return t('When a done task is reopened');
    case 'STATUS_CHANGED':
      return t('When a task is moved to {status}', { status: status(tr.status) });
    case 'OVERDUE':
      return t('When a task is overdue by {time}', { time: tr.workingDays ? workingDays(tr.days) : days(tr.days) });
    case 'DUE_SOON':
      return tr.days === 0 ? t('When a task is due today') : t('When a task is due in {time}', { time: days(tr.days) });
    case 'START_REACHED':
      return t('When a task’s start date comes');
    case 'STALE':
      return t('When a task has had no update for {time}', { time: days(tr.days) });
    case 'ASSIGNED':
      return t('When someone is assigned to a task');
    case 'UNASSIGNED':
      return t('When someone is taken off a task');
    case 'COMMENT_ADDED':
      return t('When a comment is added');
    case 'MENTIONED':
      return t('When someone is @mentioned in a comment');
    case 'FILE_ADDED':
      return t('When a file is added to a task');
    case 'CHECKLIST_DONE':
      return t('When every checklist item of a task is ticked');
    case 'PRIORITY_CHANGED':
      return tr.to ? t('When a task’s priority changes to {priority}', { priority: priority(tr.to) }) : t('When a task’s priority changes');
    case 'APPROVAL':
      return tr.step === 'REQUESTED' ? t('When a task is sent for approval') : tr.step === 'APPROVED' ? t('When a task is approved') : t('When a task is sent back (not approved)');
    case 'APPROVAL_WAITING':
      return t('When a task has waited {time} for approval', { time: days(tr.days) });
    case 'FIELD_CHANGED':
      return tr.value ? t('When {field} changes to {value}', { field: quoted(tr.field), value: quoted(tr.value) }) : t('When {field} changes', { field: quoted(tr.field) });
    case 'PROJECT_MOVED':
      return t('When a task is moved to another project');
    case 'SCHEDULE':
      if (tr.every === 'DAY') return t('Every day at {time}, for each open task', { time: tr.time });
      if (tr.every === 'WEEK') return t('Every {weekday} at {time}, for each open task', { weekday: t(WEEKDAY[tr.weekday] ?? ''), time: tr.time });
      // English says "the 1st"; other languages write the day's number.
      return t('On the {day} of every month at {time}, for each open task', { day: currentLang() === 'en' ? ordinal(tr.monthDay) : String(tr.monthDay), time: tr.time });
  }
}

const shiftText = (a: { from: DateFrom; days: number; workingDays: boolean }) => {
  const base = a.from === 'TODAY' ? t('today') : a.from === 'START' ? t('its start date') : t('its due date');
  if (a.days === 0) return base;
  const time = a.workingDays ? workingDays(Math.abs(a.days)) : days(Math.abs(a.days));
  return a.days > 0 ? t('{time} after {date}', { time, date: base }) : t('{time} before {date}', { time, date: base });
};

/** One action in words; `names` turns people's ids into names, `projects` projects' ids into names. */
export function actionText(a: RuleAction, names: (id: string) => string = (x) => x, projects: (id: string) => string = (x) => x): string {
  switch (a.type) {
    case 'NOTIFY':
      return t('notify {people}', { people: andText([...a.groups.map((g) => t(GROUP[g])), ...a.userIds.map(names)]) });
    case 'SET_PRIORITY':
      return t('set the priority to {priority}', { priority: priority(a.priority) });
    case 'MOVE_TO_STATUS':
      return t('move it to {status}', { status: status(a.status) });
    case 'SET_DUE_DATE':
      return t('set the due date to {date}', { date: shiftText(a) });
    case 'SET_START_DATE':
      return t('set the start date to {date}', { date: shiftText(a) });
    case 'ADD_ASSIGNEE':
      return t('assign {name}', { name: names(a.userId) });
    case 'UNASSIGN':
      return a.userId ? t('take {name} off it', { name: names(a.userId) }) : t('take everyone off it');
    case 'REPLACE_ASSIGNEES':
      return t('give it to {name} instead', { name: names(a.userId) });
    case 'ROUND_ROBIN':
      return t('assign {people} in turn', { people: orText(a.userIds.map(names)) });
    case 'ADD_WATCHER':
      return t('add {name} as a watcher', { name: names(a.userId) });
    case 'ADD_TAG':
      return t('add the tag {tag}', { tag: quoted(a.tag) });
    case 'REMOVE_TAG':
      return t('remove the tag {tag}', { tag: quoted(a.tag) });
    case 'ADD_CATEGORY':
      return t('add the category {category}', { category: quoted(a.category) });
    case 'SET_FIELD':
      return a.value ? t('set {field} to {value}', { field: quoted(a.field), value: quoted(a.value) }) : t('clear {field}', { field: quoted(a.field) });
    case 'ADD_CHECKLIST':
      return a.list
        ? plural(a.items.length, { one: 'add {count} checklist item to {list}', other: 'add {count} checklist items to {list}' }, { list: quoted(a.list) })
        : plural(a.items.length, { one: 'add {count} checklist item', other: 'add {count} checklist items' });
    case 'ADD_COMMENT':
      return t('add a comment');
    case 'CREATE_TASK':
      return a.projectId
        ? t('create the follow-up task {title} in {project}', { title: quoted(a.title), project: projects(a.projectId) })
        : t('create the follow-up task {title}', { title: quoted(a.title) });
    case 'REQUIRE_APPROVAL':
      return t('make it need approval');
    case 'EMAIL_CONTACTS':
      return t('email its external contacts');
    case 'SEND_TEXT':
      return t('send a text (SMS or WhatsApp) to {people}', { people: andText([...(a.assignees ? [t('the assignees')] : []), ...a.userIds.map(names)]) });
    case 'ARCHIVE':
      return t('archive it');
  }
}

const dueText = (d: NonNullable<RuleConditions['due']>) =>
  d.is === 'NONE'
    ? t('it has no due date')
    : d.is === 'SET'
      ? t('it has a due date')
      : d.is === 'PAST'
        ? t('its due date has passed')
        : d.days === 0
          ? t('it is due today')
          : t('it is due within {time}', { time: days(d.days) });

/** The conditions in words ("" when there are none); tags left out are said apart (ruleText's "unless …"). */
export function conditionText(c: RuleConditions, names: (id: string) => string = (x) => x): string {
  const parts: string[] = [];
  if (c.priorities.length) parts.push(t('the priority is {priority}', { priority: orText(c.priorities.map(priority)) }));
  if (c.statuses.length) parts.push(t('it is in {status}', { status: orText(c.statuses.map(status)) }));
  if (c.tags.length) parts.push(t('it has the tag {tag}', { tag: orText(c.tags.map(quoted)) }));
  if (c.categories.length) parts.push(t('it has the category {category}', { category: orText(c.categories.map(quoted)) }));
  if (c.assigneeIds.length) parts.push(t('it is assigned to {people}', { people: orText(c.assigneeIds.map(names)) }));
  if (c.noAssignee) parts.push(t('nobody is assigned'));
  if (c.createdByIds.length) parts.push(t('it was created by {people}', { people: orText(c.createdByIds.map(names)) }));
  if (c.due) parts.push(dueText(c.due));
  if (c.text) parts.push(t('its title or description has {text}', { text: quoted(c.text) }));
  for (const f of c.fields)
    parts.push(
      f.op === 'EMPTY' || f.op === 'NOT_EMPTY'
        ? t('{field} {check}', { field: quoted(f.field), check: t(OP[f.op]) }, 'field condition')
        : t('{field} {check} {value}', { field: quoted(f.field), check: t(OP[f.op]), value: quoted(f.value) }, 'field condition'),
    );
  return c.match === 'ANY' ? orText(parts) : andText(parts);
}

function scopeText(projectIds: string[] | null | undefined, scope?: RuleScopeNames): string {
  if (!scope) return '';
  if (projectIds && projectIds.length && scope.projects?.length) return t(' in {projects}', { projects: orText(scope.projects) }, 'rule scope');
  return scope.company ? t(' in any {company} project', { company: scope.company }) : '';
}

/**
 * "When a task is overdue by 3 days in any Contoso project, if the priority is High, set the priority to Urgent and
 * notify the project’s managers." — the whole rule in one sentence, in the language in force.
 */
export function ruleText(
  r: { trigger: RuleTrigger; conditions: RuleConditions; actions: RuleAction[]; projectIds?: string[] | null; delayMinutes?: number | null },
  names?: (id: string) => string,
  scope?: RuleScopeNames,
  projects?: (id: string) => string,
): string {
  const cond = conditionText(r.conditions, names);
  return t('{when}{scope}{conditions}{unless}, {wait}{actions}.', {
    when: triggerText(r.trigger),
    scope: scopeText(r.projectIds, scope),
    conditions: cond ? t(', if {conditions}', { conditions: cond }) : '',
    unless: r.conditions.excludeTags.length ? t(', unless it has the tag {tag}', { tag: orText(r.conditions.excludeTags.map(quoted)) }) : '',
    wait: r.delayMinutes ? t('wait {time}, then ', { time: delayText(r.delayMinutes) }) : '',
    actions: andText(r.actions.map((a) => actionText(a, names, projects))),
  }, 'rule sentence');
}
