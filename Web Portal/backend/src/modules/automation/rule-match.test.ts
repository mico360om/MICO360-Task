import { describe, it, expect } from 'vitest';
import { conditionsHold, covers, ruleApplies, triggerFires, type TaskFacts } from './rule-match';
import { checkTime } from './rule-time';
import { conditionsSchema } from './rule-definition';

const task = (over: Partial<TaskFacts> = {}): TaskFacts => ({
  id: 't1',
  key: 'ACME-12',
  title: 'Fix the gate',
  projectId: 'p1',
  projectName: 'Contoso tower',
  projectClosed: false,
  companyIds: ['c1'],
  priority: 'NORMAL',
  category: 'IN_PROGRESS',
  done: false,
  dueDate: null,
  tags: ['Site'],
  categories: ['Electrical'],
  assigneeIds: ['u1'],
  watcherIds: [],
  createdById: 'u2',
  ...over,
});
const none = conditionsSchema.parse({});

describe('which events start a trigger', () => {
  const moved = (from: string | null, to: string | null) => ({ type: 'MOVED' as const, taskId: 't1', fromCategory: from, toCategory: to });
  it('marked Done: into Done from anything else, never Done to Done', () => {
    expect(triggerFires({ type: 'TASK_DONE' }, moved('REVIEW', 'DONE'))).toBe(true);
    expect(triggerFires({ type: 'TASK_DONE' }, moved('DONE', 'DONE'))).toBe(false);
    expect(triggerFires({ type: 'TASK_DONE' }, moved('DONE', 'TODO'))).toBe(false);
  });
  it('moved to a status: only into that stage', () => {
    expect(triggerFires({ type: 'STATUS_CHANGED', status: 'BLOCKED' }, moved('TODO', 'BLOCKED'))).toBe(true);
    expect(triggerFires({ type: 'STATUS_CHANGED', status: 'BLOCKED' }, moved('BLOCKED', 'BLOCKED'))).toBe(false);
    expect(triggerFires({ type: 'STATUS_CHANGED', status: 'BLOCKED' }, moved('TODO', 'REVIEW'))).toBe(false);
  });
  it('priority changed: any change, or to the chosen priority', () => {
    const ev = { type: 'PRIORITY_CHANGED' as const, taskId: 't1', from: 'NORMAL', to: 'HIGH' };
    expect(triggerFires({ type: 'PRIORITY_CHANGED', to: null }, ev)).toBe(true);
    expect(triggerFires({ type: 'PRIORITY_CHANGED', to: 'HIGH' }, ev)).toBe(true);
    expect(triggerFires({ type: 'PRIORITY_CHANGED', to: 'URGENT' }, ev)).toBe(false);
  });
  it('the others follow their own event, and a time trigger never follows one', () => {
    expect(triggerFires({ type: 'TASK_CREATED' }, { type: 'TASK_CREATED', taskId: 't1' })).toBe(true);
    expect(triggerFires({ type: 'ASSIGNED' }, { type: 'ASSIGNED', taskId: 't1', userIds: ['u1'] })).toBe(true);
    expect(triggerFires({ type: 'UNASSIGNED' }, { type: 'UNASSIGNED', taskId: 't1', userId: 'u1' })).toBe(true);
    expect(triggerFires({ type: 'COMMENT_ADDED' }, { type: 'COMMENT_ADDED', taskId: 't1' })).toBe(true);
    expect(triggerFires({ type: 'COMMENT_ADDED' }, { type: 'TASK_CREATED', taskId: 't1' })).toBe(false);
    expect(triggerFires({ type: 'OVERDUE', days: 1, workingDays: false }, { type: 'TASK_CREATED', taskId: 't1' })).toBe(false);
  });
});

describe('which tasks a rule covers', () => {
  it('its company, then all or the chosen projects', () => {
    expect(covers({ companyId: 'c1', projectIds: null }, task())).toBe(true);
    expect(covers({ companyId: 'c2', projectIds: null }, task())).toBe(false);
    expect(covers({ companyId: 'c1', projectIds: ['p2'] }, task())).toBe(false);
    expect(covers({ companyId: 'c2', projectIds: null }, task({ companyIds: ['c1', 'c2'] }))).toBe(true);
  });
});

describe('Only if', () => {
  it('every condition must hold; names ignore case', () => {
    expect(conditionsHold({ ...none, tags: ['site'], categories: ['ELECTRICAL'] }, task())).toEqual({ match: true });
    expect(conditionsHold({ ...none, priorities: ['HIGH'] }, task())).toEqual({ match: false, reason: 'Its priority is Normal.' });
    expect(conditionsHold({ ...none, tags: ['Office'] }, task()).match).toBe(false);
    expect(conditionsHold({ ...none, assigneeIds: ['u9'] }, task()).match).toBe(false);
    expect(conditionsHold({ ...none, createdByIds: ['u2'] }, task()).match).toBe(true);
  });
});

describe('tasks rules leave alone', () => {
  const rule = { enabled: true, companyId: 'c1', projectIds: null, conditions: none };
  it('a task in an archived project', () => {
    expect(ruleApplies({ ...rule, trigger: { type: 'TASK_CREATED' } }, task({ projectClosed: true }))).toEqual({ match: false, reason: 'Its project is archived.' });
  });
  it('a done task, unless the rule is about finishing', () => {
    expect(ruleApplies({ ...rule, trigger: { type: 'COMMENT_ADDED' } }, task({ done: true })).match).toBe(false);
    expect(ruleApplies({ ...rule, trigger: { type: 'TASK_DONE' } }, task({ done: true })).match).toBe(true);
    expect(ruleApplies({ ...rule, trigger: { type: 'STATUS_CHANGED', status: 'DONE' } }, task({ done: true })).match).toBe(true);
  });
});

describe('time triggers', () => {
  const tz = 'Asia/Muscat';
  const due = (day: string) => new Date(`${day}T00:00:00.000Z`);
  // A Sunday-to-Thursday week with a holiday on Monday 14 December 2026.
  const cal = { workingDays: [0, 1, 2, 3, 4], holidays: [{ day: '2026-12-14', name: 'Holiday' }] };

  it('overdue by N calendar days: once it reaches N, keyed by its due day', () => {
    const od = { type: 'OVERDUE' as const, days: 3, workingDays: false };
    expect(checkTime(od, due('2026-12-12'), '2026-12-15', tz, cal)).toEqual({ fires: true, days: 3, fireKey: 'od:2026-12-12', reason: null });
    expect(checkTime(od, due('2026-12-13'), '2026-12-15', tz, cal)).toMatchObject({ fires: false, days: 2, reason: 'It is overdue by 2 days, not 3 days yet.' });
    expect(checkTime(od, due('2026-12-15'), '2026-12-15', tz, cal)).toMatchObject({ fires: false, reason: 'It isn’t overdue.' });
    expect(checkTime(od, null, '2026-12-15', tz, cal)).toMatchObject({ fires: false, fireKey: null, reason: 'It has no due date.' });
  });

  it('overdue by N working days skips weekends and holidays', () => {
    const od = { type: 'OVERDUE' as const, days: 2, workingDays: true };
    // Due Thu 10 Dec; Fri+Sat off, Sun 13 = 1, Mon 14 holiday, Tue 15 = 2.
    expect(checkTime(od, due('2026-12-10'), '2026-12-14', tz, cal)).toMatchObject({ fires: false, days: 1 });
    expect(checkTime(od, due('2026-12-10'), '2026-12-15', tz, cal)).toMatchObject({ fires: true, days: 2 });
  });

  it('due in N days: from N days before to the due day itself', () => {
    const ds = { type: 'DUE_SOON' as const, days: 2 };
    expect(checkTime(ds, due('2026-12-17'), '2026-12-15', tz, cal)).toMatchObject({ fires: true, days: 2, fireKey: 'ds:2026-12-17' });
    expect(checkTime(ds, due('2026-12-15'), '2026-12-15', tz, cal)).toMatchObject({ fires: true, days: 0 });
    expect(checkTime(ds, due('2026-12-18'), '2026-12-15', tz, cal)).toMatchObject({ fires: false, reason: 'It is due in 3 days.' });
    expect(checkTime(ds, due('2026-12-14'), '2026-12-15', tz, cal)).toMatchObject({ fires: false, reason: 'It is already overdue.' });
  });
});
