import { describe, it, expect } from 'vitest';
import { actionWords, delayWords, fillPlaceholders, NO_CONDITIONS, peopleOf, projectsOf, ruleInputSchema, rulePatchSchema, ruleSummary, triggerWords } from './rule-definition';

const base = { companyId: 'c1', name: 'Tell the manager', trigger: { type: 'TASK_DONE' }, actions: [{ type: 'NOTIFY', groups: ['PROJECT_MANAGERS'] }] };

describe('a rule’s shape', () => {
  it('fills in the defaults: on, all projects, no conditions', () => {
    const r = ruleInputSchema.parse(base);
    expect(r.enabled).toBe(true);
    expect(r.projectIds).toBeNull();
    expect(r.conditions).toEqual(NO_CONDITIONS);
    expect(r.conditions).toMatchObject({ match: 'ALL', priorities: [], statuses: [], tags: [], excludeTags: [], noAssignee: false, due: null, text: '', fields: [] });
    expect(r.delayMinutes).toBeNull();
    expect(r.actions[0]).toEqual({ type: 'NOTIFY', groups: ['PROJECT_MANAGERS'], userIds: [], message: null });
  });

  it('needs at least one action, and at most eight', () => {
    expect(() => ruleInputSchema.parse({ ...base, actions: [] })).toThrow(/at least one action/);
    expect(() => ruleInputSchema.parse({ ...base, actions: Array(9).fill({ type: 'ADD_TAG', tag: 'x' }) })).toThrow(/Up to 8/);
  });

  it('a notice needs someone to tell', () => {
    expect(() => ruleInputSchema.parse({ ...base, actions: [{ type: 'NOTIFY' }] })).toThrow(/Choose who to notify/);
  });

  it('checks the trigger’s numbers', () => {
    expect(ruleInputSchema.parse({ ...base, trigger: { type: 'OVERDUE', days: 3 } }).trigger).toEqual({ type: 'OVERDUE', days: 3, workingDays: false });
    expect(() => ruleInputSchema.parse({ ...base, trigger: { type: 'OVERDUE', days: 0 } })).toThrow();
    expect(ruleInputSchema.parse({ ...base, trigger: { type: 'DUE_SOON', days: 0 } }).trigger.type).toBe('DUE_SOON');
    expect(() => ruleInputSchema.parse({ ...base, trigger: { type: 'STATUS_CHANGED', status: 'NOPE' } })).toThrow();
  });

  it('refuses unknown fields and a blank name', () => {
    expect(() => ruleInputSchema.parse({ ...base, extra: 1 })).toThrow();
    expect(() => ruleInputSchema.parse({ ...base, name: '   ' })).toThrow();
  });

  it('a change never moves a rule to another company', () => {
    expect(() => rulePatchSchema.parse({ companyId: 'c2' })).toThrow();
    expect(rulePatchSchema.parse({ enabled: false })).toEqual({ enabled: false });
  });

  it('lists everyone it names', () => {
    const r = ruleInputSchema.parse({
      ...base,
      conditions: { assigneeIds: ['a'], createdByIds: ['b'] },
      actions: [{ type: 'NOTIFY', userIds: ['c', 'a'] }, { type: 'ADD_WATCHER', userId: 'd' }, { type: 'ADD_ASSIGNEE', userId: 'e' }],
    });
    expect(peopleOf(r).sort()).toEqual(['a', 'b', 'c', 'd', 'e']);
  });
});

describe('a rule in words', () => {
  it('reads as one sentence', () => {
    const r = ruleInputSchema.parse({
      ...base,
      conditions: { priorities: ['HIGH', 'URGENT'], tags: ['Site'] },
      actions: [{ type: 'NOTIFY', groups: ['PROJECT_MANAGERS'], userIds: ['u1'] }, { type: 'SET_PRIORITY', priority: 'URGENT' }],
    });
    expect(ruleSummary(r, (id) => (id === 'u1' ? 'Sara Ali' : id))).toBe(
      'When a task is marked Done, if the priority is High or Urgent and it has the tag “Site”, notify the project’s managers and Sara Ali and set the priority to Urgent.',
    );
  });

  it('names each trigger plainly', () => {
    expect(triggerWords({ type: 'OVERDUE', days: 1, workingDays: true })).toBe('When a task is overdue by 1 working day');
    expect(triggerWords({ type: 'OVERDUE', days: 3, workingDays: false })).toBe('When a task is overdue by 3 days');
    expect(triggerWords({ type: 'DUE_SOON', days: 0 })).toBe('When a task is due today');
    expect(triggerWords({ type: 'STATUS_CHANGED', status: 'IN_PROGRESS' })).toBe('When a task is moved to In progress');
    expect(triggerWords({ type: 'PRIORITY_CHANGED', to: 'SUPER_URGENT' })).toBe('When a task’s priority changes to Super Urgent');
  });
});

describe('placeholders', () => {
  const v = { task: 'ACME-12 · Fix the gate', project: 'Contoso tower', days: 3, rule: 'Late work' };
  it('fills {task}, {project}, {days} and {rule}, any case', () => {
    expect(fillPlaceholders('{Task} in {project} is {days} days late ({rule})', v)).toBe('ACME-12 · Fix the gate in Contoso tower is 3 days late (Late work)');
  });
  it('leaves other braces alone, and an unknown number empty', () => {
    expect(fillPlaceholders('{who} {days}', { ...v, days: null })).toBe('{who} no due date');
  });
});

describe('more options (16 Dec 2026)', () => {
  it('reads the new triggers plainly', () => {
    expect(triggerWords({ type: 'REOPENED' })).toBe('When a done task is reopened');
    expect(triggerWords({ type: 'STALE', days: 7 })).toBe('When a task has had no update for 7 days');
    expect(triggerWords({ type: 'START_REACHED' })).toBe('When a task’s start date comes');
    expect(triggerWords({ type: 'CHECKLIST_DONE' })).toBe('When every checklist item of a task is ticked');
    expect(triggerWords({ type: 'APPROVAL', step: 'SENT_BACK' })).toBe('When a task is sent back (not approved)');
    expect(triggerWords({ type: 'APPROVAL_WAITING', days: 2 })).toBe('When a task has waited 2 days for approval');
    expect(triggerWords({ type: 'FIELD_CHANGED', field: 'Site', value: 'Rig 3' })).toBe('When “Site” changes to “Rig 3”');
    expect(triggerWords({ type: 'FIELD_CHANGED', field: 'Site', value: null })).toBe('When “Site” changes');
    expect(triggerWords({ type: 'SCHEDULE', every: 'WEEK', weekday: 1, monthDay: 1, time: '08:00' })).toBe('Every Monday at 08:00, for each open task');
    expect(triggerWords({ type: 'SCHEDULE', every: 'MONTH', weekday: 1, monthDay: 22, time: '07:30' })).toBe('On the 22nd of every month at 07:30, for each open task');
    expect(triggerWords({ type: 'SCHEDULE', every: 'DAY', weekday: 1, monthDay: 1, time: '17:00' })).toBe('Every day at 17:00, for each open task');
  });

  it('fills in a schedule’s defaults and checks its time', () => {
    expect(ruleInputSchema.parse({ ...base, trigger: { type: 'SCHEDULE', every: 'WEEK' } }).trigger).toEqual({ type: 'SCHEDULE', every: 'WEEK', weekday: 1, monthDay: 1, time: '08:00' });
    expect(() => ruleInputSchema.parse({ ...base, trigger: { type: 'SCHEDULE', every: 'DAY', time: '25:00' } })).toThrow(/08:00/);
  });

  it('a delay: 1 minute to 7 days, and only for a “When” that follows a change', () => {
    expect(ruleInputSchema.parse({ ...base, delayMinutes: 120 }).delayMinutes).toBe(120);
    expect(() => ruleInputSchema.parse({ ...base, delayMinutes: 0 })).toThrow(/at least 1 minute/);
    expect(() => ruleInputSchema.parse({ ...base, delayMinutes: 7 * 1440 + 1 })).toThrow(/at most 7 days/);
    expect(() => ruleInputSchema.parse({ ...base, trigger: { type: 'OVERDUE', days: 3 }, delayMinutes: 60 })).toThrow(/delay can be used only/);
    expect(delayWords(90)).toBe('1 hour and 30 minutes');
    expect(delayWords(1440 + 180)).toBe('1 day and 3 hours');
  });

  it('checks the new actions', () => {
    expect(() => ruleInputSchema.parse({ ...base, actions: [{ type: 'ROUND_ROBIN', userIds: ['a'] }] })).toThrow(/at least two people/);
    expect(() => ruleInputSchema.parse({ ...base, actions: [{ type: 'CREATE_TASK', title: 'Inspect', assign: 'PERSON' }] })).toThrow(/Pick who/);
    expect(() => ruleInputSchema.parse({ ...base, actions: [{ type: 'ADD_CHECKLIST', items: [] }] })).toThrow(/at least one checklist item/);
    expect(() => ruleInputSchema.parse({ ...base, conditions: { fields: [{ field: 'Cost', op: 'GT' }] } })).toThrow(/Type the value/);
    expect(ruleInputSchema.parse({ ...base, conditions: { fields: [{ field: 'Cost', op: 'EMPTY' }] } }).conditions.fields[0]).toEqual({ field: 'Cost', op: 'EMPTY', value: '' });
    expect(ruleInputSchema.parse({ ...base, actions: [{ type: 'SET_DUE_DATE', days: 3 }] }).actions[0]).toEqual({ type: 'SET_DUE_DATE', from: 'TODAY', days: 3, workingDays: false });
  });

  it('names every person and project the actions use', () => {
    const r = ruleInputSchema.parse({
      ...base,
      actions: [
        { type: 'ROUND_ROBIN', userIds: ['a', 'b'] },
        { type: 'REPLACE_ASSIGNEES', userId: 'c' },
        { type: 'UNASSIGN', userId: 'd' },
        { type: 'UNASSIGN' },
        { type: 'CREATE_TASK', title: 'Check', projectId: 'p9', assign: 'PERSON', userId: 'e' },
      ],
    });
    expect(peopleOf(r).sort()).toEqual(['a', 'b', 'c', 'd', 'e']);
    expect(projectsOf(r)).toEqual(['p9']);
  });

  it('says the new actions in words', () => {
    const names = (id: string) => ({ a: 'Sara', b: 'Omar' })[id] ?? id;
    expect(actionWords({ type: 'SET_DUE_DATE', from: 'DUE', days: 2, workingDays: true })).toBe('set the due date to 2 working days after its due date');
    expect(actionWords({ type: 'SET_START_DATE', from: 'TODAY', days: 0, workingDays: false })).toBe('set the start date to today');
    expect(actionWords({ type: 'ROUND_ROBIN', userIds: ['a', 'b'] }, names)).toBe('assign Sara or Omar in turn');
    expect(actionWords({ type: 'UNASSIGN', userId: null })).toBe('take everyone off it');
    expect(actionWords({ type: 'SET_FIELD', field: 'Site', value: null })).toBe('clear “Site”');
    expect(actionWords({ type: 'ADD_CHECKLIST', list: 'Handover', items: ['Keys', 'Manuals'] })).toBe('add 2 checklist items to “Handover”');
    expect(actionWords({ type: 'CREATE_TASK', title: 'Follow up {task}', projectId: 'p1', assign: 'SAME', userId: null, dueDays: 2 }, undefined, () => 'Contoso tower')).toBe('create the follow-up task “Follow up {task}” in Contoso tower');
    expect(actionWords({ type: 'ARCHIVE' })).toBe('archive it');
  });

  it('the whole rule in one sentence: where, any of, unless and a delay', () => {
    const r = ruleInputSchema.parse({
      ...base,
      trigger: { type: 'OVERDUE', days: 3 },
      conditions: { match: 'ANY', statuses: ['BLOCKED'], noAssignee: true, excludeTags: ['On hold'], due: { is: 'PAST' }, text: 'pump', fields: [{ field: 'Cost', op: 'GT', value: '500' }] },
      actions: [{ type: 'SET_PRIORITY', priority: 'HIGH' }, { type: 'NOTIFY', groups: ['PROJECT_MANAGERS'] }],
    });
    expect(ruleSummary(r, undefined, { company: 'Contoso' })).toBe(
      'When a task is overdue by 3 days in any Contoso project, if it is in Blocked, nobody is assigned, its due date has passed, its title or description has “pump” or “Cost” is more than “500”, unless it has the tag “On hold”, set the priority to High and notify the project’s managers.',
    );
    const later = ruleInputSchema.parse({ ...base, projectIds: ['p1'], delayMinutes: 120 });
    expect(ruleSummary(later, undefined, { company: 'Contoso', projects: ['Contoso tower'] })).toBe('When a task is marked Done in Contoso tower, wait 2 hours, then notify the project’s managers.');
  });
});
