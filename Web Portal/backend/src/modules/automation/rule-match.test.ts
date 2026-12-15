import { describe, it, expect } from 'vitest';
import { conditionsHold, covers, fieldHolds, ruleApplies, stillSo, triggerFires, type TaskFacts } from './rule-match';
import { checkTime, scheduleDue } from './rule-time';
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
    expect(checkTime(od, { dueDate: due('2026-12-12') }, '2026-12-15', tz, cal)).toEqual({ fires: true, days: 3, fireKey: 'od:2026-12-12', reason: null });
    expect(checkTime(od, { dueDate: due('2026-12-13') }, '2026-12-15', tz, cal)).toMatchObject({ fires: false, days: 2, reason: 'It is overdue by 2 days, not 3 days yet.' });
    expect(checkTime(od, { dueDate: due('2026-12-15') }, '2026-12-15', tz, cal)).toMatchObject({ fires: false, reason: 'It isn’t overdue.' });
    expect(checkTime(od, { dueDate: null }, '2026-12-15', tz, cal)).toMatchObject({ fires: false, fireKey: null, reason: 'It has no due date.' });
  });

  it('overdue by N working days skips weekends and holidays', () => {
    const od = { type: 'OVERDUE' as const, days: 2, workingDays: true };
    // Due Thu 10 Dec; Fri+Sat off, Sun 13 = 1, Mon 14 holiday, Tue 15 = 2.
    expect(checkTime(od, { dueDate: due('2026-12-10') }, '2026-12-14', tz, cal)).toMatchObject({ fires: false, days: 1 });
    expect(checkTime(od, { dueDate: due('2026-12-10') }, '2026-12-15', tz, cal)).toMatchObject({ fires: true, days: 2 });
  });

  it('due in N days: from N days before to the due day itself', () => {
    const ds = { type: 'DUE_SOON' as const, days: 2 };
    expect(checkTime(ds, { dueDate: due('2026-12-17') }, '2026-12-15', tz, cal)).toMatchObject({ fires: true, days: 2, fireKey: 'ds:2026-12-17' });
    expect(checkTime(ds, { dueDate: due('2026-12-15') }, '2026-12-15', tz, cal)).toMatchObject({ fires: true, days: 0 });
    expect(checkTime(ds, { dueDate: due('2026-12-18') }, '2026-12-15', tz, cal)).toMatchObject({ fires: false, reason: 'It is due in 3 days.' });
    expect(checkTime(ds, { dueDate: due('2026-12-14') }, '2026-12-15', tz, cal)).toMatchObject({ fires: false, reason: 'It is already overdue.' });
  });
});

describe('more options (16 Dec 2026)', () => {
  const tz = 'Asia/Muscat';
  const clock = { today: '2026-12-15', timeZone: tz };
  const site = { id: 'f1', name: 'Site', type: 'TEXT' as const };
  const cost = { id: 'f2', name: 'Cost', type: 'MONEY' as const, currency: 'OMR' };
  const when = { id: 'f3', name: 'Visit', type: 'DATE' as const };
  const kind = { id: 'f4', name: 'Kind', type: 'DROPDOWN' as const, options: [{ id: 'o1', label: 'Repair' }, { id: 'o2', label: 'Install' }] };
  const withFields = task({ fields: [{ def: site, value: 'Rig 3' }, { def: cost, value: '750.000' }, { def: when, value: '2026-12-20' }, { def: kind, value: 'Repair' }] });
  const moved = (from: string | null, to: string | null) => ({ type: 'MOVED' as const, taskId: 't1', fromCategory: from, toCategory: to });

  it('reopened: out of Done only', () => {
    expect(triggerFires({ type: 'REOPENED' }, moved('DONE', 'IN_PROGRESS'))).toBe(true);
    expect(triggerFires({ type: 'REOPENED' }, moved('TODO', 'IN_PROGRESS'))).toBe(false);
    expect(triggerFires({ type: 'REOPENED' }, moved('DONE', 'DONE'))).toBe(false);
  });

  it('approvals, files, mentions, checklists and project moves follow their events', () => {
    const ap = (step: 'REQUESTED' | 'APPROVED' | 'SENT_BACK') => ({ type: 'APPROVAL' as const, taskId: 't1', step });
    expect(triggerFires({ type: 'APPROVAL', step: 'APPROVED' }, ap('APPROVED'))).toBe(true);
    expect(triggerFires({ type: 'APPROVAL', step: 'APPROVED' }, ap('SENT_BACK'))).toBe(false);
    expect(triggerFires({ type: 'FILE_ADDED' }, { type: 'FILE_ADDED', taskId: 't1' })).toBe(true);
    expect(triggerFires({ type: 'MENTIONED' }, { type: 'MENTIONED', taskId: 't1', userIds: ['u1'] })).toBe(true);
    expect(triggerFires({ type: 'MENTIONED' }, { type: 'MENTIONED', taskId: 't1', userIds: [] })).toBe(false);
    expect(triggerFires({ type: 'CHECKLIST_DONE' }, { type: 'CHECKLIST_DONE', taskId: 't1' })).toBe(true);
    expect(triggerFires({ type: 'PROJECT_MOVED' }, { type: 'PROJECT_MOVED', taskId: 't1' })).toBe(true);
    expect(triggerFires({ type: 'STALE', days: 3 }, { type: 'FILE_ADDED', taskId: 't1' })).toBe(false);
  });

  it('a custom field change: by the field’s name, any value or the value asked (in its own form)', () => {
    const ev = (field: typeof site | typeof cost | typeof kind, from: string | null, to: string | null) => ({ type: 'FIELDS_CHANGED' as const, taskId: 't1', changes: [{ field, from, to }] });
    expect(triggerFires({ type: 'FIELD_CHANGED', field: 'site', value: null }, ev(site, null, 'Rig 3'))).toBe(true);
    expect(triggerFires({ type: 'FIELD_CHANGED', field: 'Cost', value: null }, ev(site, null, 'Rig 3'))).toBe(false);
    expect(triggerFires({ type: 'FIELD_CHANGED', field: 'Cost', value: '750' }, ev(cost, null, '750.000'))).toBe(true);
    expect(triggerFires({ type: 'FIELD_CHANGED', field: 'Kind', value: 'install' }, ev(kind, 'Repair', 'Install'))).toBe(true);
    expect(triggerFires({ type: 'FIELD_CHANGED', field: 'Kind', value: 'install' }, ev(kind, 'Install', 'Repair'))).toBe(false);
  });

  it('status, no assignee, words and the due date', () => {
    expect(conditionsHold({ ...none, statuses: ['IN_PROGRESS', 'BLOCKED'] }, task())).toEqual({ match: true });
    expect(conditionsHold({ ...none, statuses: ['BLOCKED'] }, task())).toEqual({ match: false, reason: 'It is in In progress.' });
    expect(conditionsHold({ ...none, noAssignee: true }, task()).match).toBe(false);
    expect(conditionsHold({ ...none, noAssignee: true }, task({ assigneeIds: [] })).match).toBe(true);
    expect(conditionsHold({ ...none, text: 'GATE' }, task()).match).toBe(true);
    expect(conditionsHold({ ...none, text: 'pump' }, task({ description: '<p>Check the <b>pump</b></p>' })).match).toBe(true);
    expect(conditionsHold({ ...none, text: 'valve' }, task()).match).toBe(false);
    const d = (day: string) => new Date(`${day}T00:00:00.000Z`);
    expect(conditionsHold({ ...none, due: { is: 'NONE', days: 7 } }, task(), clock).match).toBe(true);
    expect(conditionsHold({ ...none, due: { is: 'PAST', days: 7 } }, task({ dueDate: d('2026-12-14') }), clock).match).toBe(true);
    expect(conditionsHold({ ...none, due: { is: 'PAST', days: 7 } }, task({ dueDate: d('2026-12-15') }), clock).match).toBe(false);
    expect(conditionsHold({ ...none, due: { is: 'WITHIN', days: 3 } }, task({ dueDate: d('2026-12-18') }), clock).match).toBe(true);
    expect(conditionsHold({ ...none, due: { is: 'WITHIN', days: 3 } }, task({ dueDate: d('2026-12-19') }), clock)).toEqual({ match: false, reason: 'It is due in 4 days.' });
  });

  it('ALL or ANY; tags left out always win', () => {
    const c = { ...none, priorities: ['HIGH' as const], tags: ['Site'] };
    expect(conditionsHold(c, task()).match).toBe(false);
    expect(conditionsHold({ ...c, match: 'ANY' }, task()).match).toBe(true);
    expect(conditionsHold({ ...c, match: 'ANY', priorities: ['HIGH'], tags: ['Office'] }, task())).toEqual({ match: false, reason: 'None of the conditions match.' });
    expect(conditionsHold({ ...none, match: 'ANY', tags: ['Site'], excludeTags: ['site'] }, task())).toEqual({ match: false, reason: 'It has a tag the rule leaves out.' });
  });

  it('custom field conditions: equals, contains, more/less (numbers and dates), empty', () => {
    const f = (field: string, op: 'EQUALS' | 'CONTAINS' | 'GT' | 'LT' | 'EMPTY' | 'NOT_EMPTY', value = '') => fieldHolds({ field, op, value }, withFields);
    expect(f('site', 'EQUALS', 'rig 3')).toBe(true);
    expect(f('Site', 'CONTAINS', 'rig')).toBe(true);
    expect(f('Cost', 'GT', '500')).toBe(true);
    expect(f('Cost', 'LT', '500')).toBe(false);
    expect(f('Cost', 'EQUALS', '750')).toBe(true);
    expect(f('Visit', 'GT', '2026-12-19')).toBe(true);
    expect(f('Visit', 'LT', '19/12/2026')).toBe(false);
    expect(f('Kind', 'EQUALS', 'repair')).toBe(true);
    expect(f('PO number', 'EMPTY')).toBe(true);
    expect(f('PO number', 'NOT_EMPTY')).toBe(false);
    expect(f('Site', 'NOT_EMPTY')).toBe(true);
    expect(f('PO number', 'EQUALS', 'x')).toBe(false);
  });

  it('archived tasks are left alone; an approval rule may act on a done task', () => {
    const rule = { companyId: 'c1', projectIds: null, conditions: none };
    expect(ruleApplies({ ...rule, trigger: { type: 'TASK_CREATED' } }, task({ archived: true }))).toEqual({ match: false, reason: 'It is archived.' });
    expect(ruleApplies({ ...rule, trigger: { type: 'APPROVAL', step: 'APPROVED' } }, task({ done: true })).match).toBe(true);
  });

  it('a delayed rule checks again that what started it is still so', () => {
    expect(stillSo({ type: 'TASK_DONE' }, task({ done: false })).match).toBe(false);
    expect(stillSo({ type: 'STATUS_CHANGED', status: 'BLOCKED' }, task({ category: 'BLOCKED' })).match).toBe(true);
    expect(stillSo({ type: 'STATUS_CHANGED', status: 'BLOCKED' }, task())).toEqual({ match: false, reason: 'It isn’t in Blocked any more.' });
    expect(stillSo({ type: 'PRIORITY_CHANGED', to: 'HIGH' }, task()).match).toBe(false);
    expect(stillSo({ type: 'APPROVAL', step: 'REQUESTED' }, task({ approvalRequestedAt: new Date() })).match).toBe(true);
    expect(stillSo({ type: 'FIELD_CHANGED', field: 'Site', value: 'Rig 3' }, withFields).match).toBe(true);
    expect(stillSo({ type: 'FIELD_CHANGED', field: 'Site', value: 'Rig 4' }, withFields).match).toBe(false);
    expect(stillSo({ type: 'COMMENT_ADDED' }, task()).match).toBe(true);
  });

  it('start date comes: on the day, caught up for two days, never long-past starts', () => {
    const start = (day: string) => ({ startDate: new Date(`${day}T05:00:00.000Z`) });
    expect(checkTime({ type: 'START_REACHED' }, start('2026-12-15'), '2026-12-15', tz, null)).toEqual({ fires: true, days: null, fireKey: 'sd:2026-12-15', reason: null });
    expect(checkTime({ type: 'START_REACHED' }, start('2026-12-13'), '2026-12-15', tz, null).fires).toBe(true);
    expect(checkTime({ type: 'START_REACHED' }, start('2026-12-12'), '2026-12-15', tz, null).fires).toBe(false);
    expect(checkTime({ type: 'START_REACHED' }, start('2026-12-17'), '2026-12-15', tz, null)).toMatchObject({ fires: false, reason: 'It starts in 2 days.' });
  });

  it('no update for N days: counted from the last change, once per quiet spell', () => {
    const last = (day: string) => ({ lastActivityAt: new Date(`${day}T08:00:00.000Z`) });
    expect(checkTime({ type: 'STALE', days: 7 }, last('2026-12-08'), '2026-12-15', tz, null)).toEqual({ fires: true, days: 7, fireKey: 'st:2026-12-08', reason: null });
    expect(checkTime({ type: 'STALE', days: 7 }, last('2026-12-10'), '2026-12-15', tz, null)).toMatchObject({ fires: false, reason: 'Its last update was 5 days ago.' });
  });

  it('waiting N days for approval: once per request', () => {
    const asked = { approvalRequestedAt: new Date('2026-12-13T06:30:00.000Z') };
    expect(checkTime({ type: 'APPROVAL_WAITING', days: 2 }, asked, '2026-12-15', tz, null)).toEqual({ fires: true, days: 2, fireKey: 'aw:2026-12-13T06:30:00', reason: null });
    expect(checkTime({ type: 'APPROVAL_WAITING', days: 3 }, asked, '2026-12-15', tz, null).fires).toBe(false);
    expect(checkTime({ type: 'APPROVAL_WAITING', days: 1 }, {}, '2026-12-15', tz, null)).toMatchObject({ fires: false, reason: 'It isn’t waiting for approval.' });
  });

  it('schedules: the day and the time, company time; a month’s day past its end is its last day', () => {
    const wk = { type: 'SCHEDULE' as const, every: 'WEEK' as const, weekday: 1, monthDay: 1, time: '08:00' };
    // 14 Dec 2026 is a Monday.
    expect(scheduleDue(wk, { today: '2026-12-14', minutes: 8 * 60 })).toEqual({ fires: true, days: null, fireKey: 'sc:2026-12-14', reason: null });
    expect(scheduleDue(wk, { today: '2026-12-14', minutes: 7 * 60 + 59 })).toMatchObject({ fires: false, reason: 'It runs at 08:00.' });
    expect(scheduleDue(wk, { today: '2026-12-15', minutes: 9 * 60 }).fires).toBe(false);
    const mo = { ...wk, every: 'MONTH' as const, monthDay: 31 };
    expect(scheduleDue(mo, { today: '2027-02-28', minutes: 9 * 60 }).fires).toBe(true);
    expect(scheduleDue(mo, { today: '2027-02-27', minutes: 9 * 60 }).fires).toBe(false);
    expect(scheduleDue({ ...wk, every: 'DAY' }, { today: '2026-12-16', minutes: 8 * 60 }).fires).toBe(true);
  });
});
