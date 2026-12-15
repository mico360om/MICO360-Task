import { describe, it, expect } from 'vitest';
import { fillPlaceholders, peopleOf, ruleInputSchema, rulePatchSchema, ruleSummary, triggerWords } from './rule-definition';

const base = { companyId: 'c1', name: 'Tell the manager', trigger: { type: 'TASK_DONE' }, actions: [{ type: 'NOTIFY', groups: ['PROJECT_MANAGERS'] }] };

describe('a rule’s shape', () => {
  it('fills in the defaults: on, all projects, no conditions', () => {
    const r = ruleInputSchema.parse(base);
    expect(r.enabled).toBe(true);
    expect(r.projectIds).toBeNull();
    expect(r.conditions).toEqual({ priorities: [], tags: [], categories: [], assigneeIds: [], createdByIds: [] });
    expect(r.actions[0]).toEqual({ type: 'NOTIFY', groups: ['PROJECT_MANAGERS'], userIds: [], message: null });
  });

  it('needs at least one action, and at most five', () => {
    expect(() => ruleInputSchema.parse({ ...base, actions: [] })).toThrow(/at least one action/);
    expect(() => ruleInputSchema.parse({ ...base, actions: Array(6).fill({ type: 'ADD_TAG', tag: 'x' }) })).toThrow(/Up to 5/);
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
      'When a task is marked Done, if the priority is High or Urgent and it has the tag “Site”: notify the project’s managers and Sara Ali and set the priority to Urgent.',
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
    expect(fillPlaceholders('{who} {days}', { ...v, days: null })).toBe('{who} ');
  });
});
