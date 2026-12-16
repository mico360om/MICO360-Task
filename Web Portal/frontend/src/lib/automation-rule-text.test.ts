import { describe, it, expect } from 'vitest';
import { ruleSummary, type RuleAction, type RuleTrigger } from './automation-rule-sentence';
import { NO_CONDITIONS, RULE_TEMPLATES, fromTemplate, newAction, newTrigger, ACTION_CHOICES, TRIGGER_CHOICES } from './automation-rule-words';
import { ruleText } from './automation-rule-text';

// Arabic version (Dec 2026): the translatable sentence reads exactly as the shared English one (the server's copy).
const names = (id: string) => ({ u1: 'Sara Ali', u2: 'Omar Said', u3: 'Noor Khan' })[id] ?? id;
const projects = (id: string) => ({ p1: 'Contoso tower' })[id] ?? id;
const same = (r: Parameters<typeof ruleSummary>[0], scope?: Parameters<typeof ruleSummary>[2]) =>
  expect(ruleText(r, names, scope, projects)).toBe(ruleSummary(r, names, scope, projects));

describe('a rule’s sentence through t()', () => {
  it('every ready-made rule, with and without a scope', () => {
    for (const tpl of RULE_TEMPLATES) {
      const r = fromTemplate(tpl, 'c1');
      same(r);
      same(r, { company: 'Contoso' });
      same({ ...r, projectIds: ['p1', 'p2'] }, { company: 'Contoso', projects: ['Tower', 'Mall', 'Port'] });
    }
  });

  it('every trigger and action, in their usual and other settings', () => {
    const triggers: RuleTrigger[] = [
      ...TRIGGER_CHOICES.map((c) => newTrigger(c.value)),
      { type: 'OVERDUE', days: 1, workingDays: true },
      { type: 'DUE_SOON', days: 0 },
      { type: 'PRIORITY_CHANGED', to: 'SUPER_URGENT' },
      { type: 'APPROVAL', step: 'REQUESTED' },
      { type: 'APPROVAL', step: 'SENT_BACK' },
      { type: 'FIELD_CHANGED', field: 'Stage', value: 'Final' },
      { type: 'SCHEDULE', every: 'DAY', weekday: 0, monthDay: 1, time: '07:30' },
      ...[1, 2, 3, 4, 11, 12, 13, 21, 22, 23, 31].map((d): RuleTrigger => ({ type: 'SCHEDULE', every: 'MONTH', weekday: 0, monthDay: d, time: '09:00' })),
    ];
    const actions: RuleAction[] = [
      ...ACTION_CHOICES.map((c) => newAction(c.value)),
      { type: 'NOTIFY', groups: ['ASSIGNEES', 'ADMINS', 'WATCHERS'], userIds: ['u1', 'u2'], message: null },
      { type: 'SET_DUE_DATE', from: 'DUE', days: -1, workingDays: true },
      { type: 'SET_START_DATE', from: 'START', days: 4, workingDays: false },
      { type: 'UNASSIGN', userId: 'u1' },
      { type: 'ROUND_ROBIN', userIds: ['u1', 'u2', 'u3'] },
      { type: 'SET_FIELD', field: 'Stage', value: 'Done' },
      { type: 'ADD_CHECKLIST', list: 'Handover', items: ['a'] },
      { type: 'ADD_CHECKLIST', list: null, items: ['a', 'b'] },
      { type: 'CREATE_TASK', title: 'Check {task}', projectId: 'p1', assign: 'SAME', userId: null, dueDays: 3 },
      { type: 'SEND_TEXT', assignees: false, userIds: ['u1'], message: 'x' },
    ];
    for (const trigger of triggers) same({ trigger, conditions: NO_CONDITIONS, actions: [newAction('NOTIFY')] });
    for (const action of actions) same({ trigger: { type: 'TASK_DONE' }, conditions: NO_CONDITIONS, actions: [action] });
    same({ trigger: { type: 'TASK_DONE' }, conditions: NO_CONDITIONS, actions });
  });

  it('every condition, all or any, and a delay', () => {
    const conditions = {
      ...NO_CONDITIONS,
      priorities: ['HIGH', 'URGENT'] as const,
      statuses: ['BLOCKED'] as const,
      tags: ['Site', 'Office'],
      excludeTags: ['Hold'],
      categories: ['Civil'],
      assigneeIds: ['u1', 'u2', 'u3'],
      noAssignee: true,
      createdByIds: ['u2'],
      due: { is: 'WITHIN' as const, days: 3 },
      text: 'pump',
      fields: [
        { field: 'Stage', op: 'EQUALS' as const, value: 'A' },
        { field: 'Cost', op: 'GT' as const, value: '5' },
        { field: 'Notes', op: 'EMPTY' as const, value: '' },
      ],
    };
    const c = { ...conditions, priorities: [...conditions.priorities], statuses: [...conditions.statuses] };
    same({ trigger: { type: 'TASK_CREATED' }, conditions: c, actions: [newAction('NOTIFY')] }, { company: 'Contoso' });
    same({ trigger: { type: 'TASK_CREATED' }, conditions: { ...c, match: 'ANY' }, actions: [newAction('NOTIFY')] });
    for (const due of [{ is: 'NONE', days: 0 }, { is: 'SET', days: 0 }, { is: 'PAST', days: 0 }, { is: 'WITHIN', days: 0 }, { is: 'WITHIN', days: 1 }] as const)
      same({ trigger: { type: 'TASK_CREATED' }, conditions: { ...NO_CONDITIONS, due }, actions: [newAction('ARCHIVE')] });
    for (const delayMinutes of [1, 45, 60, 61, 120, 1440, 1501, 2 * 1440 + 3 * 60 + 5])
      same({ trigger: { type: 'TASK_DONE' }, conditions: NO_CONDITIONS, actions: [newAction('ARCHIVE')], delayMinutes });
  });
});
