import { describe, it, expect } from 'vitest';
import { buildWorkload, resolveWorkloadScope, workloadWindows, type Priority, type WorkloadRows, type WorkloadScope, type WorkloadTaskRow } from './workload';

// Wednesday 28 October 2026, 10:00 in Muscat. The week shown starts on Sunday 25 October.
const now = new Date('2026-10-28T06:00:00Z');
const WEEK = '2026-10-25';
const SUN_TO_THU = [0, 1, 2, 3, 4];

const person = (id: string, name: string) => ({ id, name, avatarUrl: null });
const OMAR = person('omar', 'Omar Said');
const SARA = person('sara', 'Sara Ahmed');
const HASSAN = person('hassan', 'Hassan Ahmed');
const RACHEL = person('rachel', 'Rachel Rea Dsouza');
const project = (id: string, name: string) => ({ id, code: id.toUpperCase(), name, color: '#2F6FAE', icon: null, imageUrl: null });
const PROJECTS = [project('rig', 'Rig Inspection Portal'), project('mob', 'Mobile App'), project('fcrm', 'Falcon CRM')];
const TEAMS = [
  { projectId: 'rig', userId: 'omar' },
  { projectId: 'rig', userId: 'hassan' },
  { projectId: 'rig', userId: 'sara' },
  { projectId: 'mob', userId: 'omar' },
  { projectId: 'mob', userId: 'rachel' },
  { projectId: 'fcrm', userId: 'omar' },
];

let seq = 0;
/** An open task due on `day`, assigned to `who`. */
function task(who: string | string[], day: string, extra: Partial<WorkloadTaskRow> = {}): WorkloadTaskRow {
  seq += 1;
  const projectId = extra.projectId ?? 'rig';
  return {
    id: `t${seq}`,
    key: `${projectId.toUpperCase()}-${seq}`,
    title: `Task ${seq}`,
    projectId,
    dueDate: new Date(`${day}T00:00:00.000Z`),
    priority: 'NORMAL',
    isMilestone: false,
    version: 1,
    assigneeIds: Array.isArray(who) ? who : [who],
    ...extra,
  };
}
const many = (n: number, who: string, day: string, extra: Partial<WorkloadTaskRow> = {}) => Array.from({ length: n }, () => task(who, day, extra));
/** Whole-load rows: open tasks due that day in any project (also ones the table doesn't show). */
const load = (n: number, userId: string, day: string) => Array.from({ length: n }, () => ({ userId, dueDate: new Date(`${day}T00:00:00.000Z`) }));
const loadsOf = (tasks: WorkloadTaskRow[]) => tasks.flatMap((t) => t.assigneeIds.map((userId) => ({ userId, dueDate: t.dueDate })));

const EVERYONE: WorkloadScope = { kind: 'everyone', projectIds: null };
const MANAGER: WorkloadScope = { kind: 'teams', projectIds: ['rig', 'mob', 'fcrm'], ownProjectIds: ['rig', 'mob', 'fcrm'] };
/** The rows as the service gives them: the shown tasks, and everyone's whole load (here: the shown tasks, plus `moreLoad`). */
function rows(tasks: WorkloadTaskRow[], extra: Partial<WorkloadRows> & { moreLoad?: WorkloadRows['loads'] } = {}): WorkloadRows {
  const { moreLoad = [], ...rest } = extra;
  return { people: [OMAR, SARA, HASSAN, RACHEL], projects: PROJECTS, tasks, overdue: [], teams: TEAMS, loads: [...loadsOf(tasks), ...moreLoad], ...rest };
}
const opts = { week: WEEK, timeZone: 'Asia/Muscat', now, limit: 5, workingDays: SUN_TO_THU, viewerId: 'sara', scope: EVERYONE, canChangeLimit: true };
const rowOf = (data: ReturnType<typeof buildWorkload>, id: string) => data.people.find((p) => p.id === id)!;
const cell = (data: ReturnType<typeof buildWorkload>, id: string, day: string) => rowOf(data, id).days.find((d) => d.date === day)!;

describe('resolveWorkloadScope', () => {
  it('lets an administrator see everyone', () => {
    expect(resolveWorkloadScope({ id: 'a', roles: ['ADMIN'] }, { managedProjectIds: ['p1'], visibleProjectIds: null })).toEqual({ kind: 'everyone', projectIds: null });
  });

  it('lets a project manager see the teams of the projects they manage, and their own tasks in every project they can see', () => {
    expect(resolveWorkloadScope({ id: 'm', roles: ['EMPLOYEE'] }, { managedProjectIds: ['p1', 'p2'], visibleProjectIds: ['p1', 'p2', 'p3'] })).toEqual({
      kind: 'teams',
      projectIds: ['p1', 'p2'],
      ownProjectIds: ['p1', 'p2', 'p3'],
    });
  });

  it('with a picked company an administrator’s “everyone” is that company’s projects and people (companies)', () => {
    expect(resolveWorkloadScope({ id: 'a', roles: ['ADMIN'] }, { managedProjectIds: [], visibleProjectIds: ['p1', 'p2'] }, { peopleIds: ['u1', 'u2'] })).toEqual({
      kind: 'everyone',
      projectIds: ['p1', 'p2'],
      peopleIds: ['u1', 'u2'],
    });
    // A pick doesn't change a manager's or anyone else's kind: their facts are already the pick's.
    expect(resolveWorkloadScope({ id: 'e', roles: ['EMPLOYEE'] }, { managedProjectIds: [], visibleProjectIds: ['p3'] }, { peopleIds: ['u1'] })).toEqual({ kind: 'self', projectIds: ['p3'] });
  });

  it('shows anyone else only themselves, in the projects they can see', () => {
    expect(resolveWorkloadScope({ id: 'e', roles: ['EMPLOYEE'] }, { managedProjectIds: [], visibleProjectIds: ['p3'] })).toEqual({ kind: 'self', projectIds: ['p3'] });
    expect(resolveWorkloadScope({ id: 'e', roles: [] }, { managedProjectIds: [], visibleProjectIds: null })).toEqual({ kind: 'self', projectIds: [] });
  });
});

describe('workloadWindows', () => {
  it('shows the week, and weighs it and the three weeks after it for "Move to"', () => {
    expect(workloadWindows('2026-10-25', '2026-10-28')).toEqual({ show: { from: '2026-10-25', to: '2026-10-31' }, load: [{ from: '2026-10-25', to: '2026-11-21' }], searchUntil: '2026-11-21' });
    expect(workloadWindows('2026-11-08', '2026-10-28')).toEqual({ show: { from: '2026-11-08', to: '2026-11-14' }, load: [{ from: '2026-11-08', to: '2026-12-05' }], searchUntil: '2026-12-05' });
  });

  it('for a past week, reads that week and the three weeks from today — not everything in between', () => {
    expect(workloadWindows('2026-10-04', '2026-10-28')).toEqual({
      show: { from: '2026-10-04', to: '2026-10-10' },
      load: [
        { from: '2026-10-04', to: '2026-10-10' },
        { from: '2026-10-28', to: '2026-11-18' },
      ],
      searchUntil: '2026-11-18',
    });
  });
});

describe('buildWorkload: the table', () => {
  it('gives the seven days, which are working days (company working hours), today and the limit', () => {
    const data = buildWorkload(rows([]), opts);
    expect(data.days).toEqual([
      { date: '2026-10-25', working: true },
      { date: '2026-10-26', working: true },
      { date: '2026-10-27', working: true },
      { date: '2026-10-28', working: true },
      { date: '2026-10-29', working: true },
      { date: '2026-10-30', working: false },
      { date: '2026-10-31', working: false },
    ]);
    expect(data).toMatchObject({ week: WEEK, today: '2026-10-28', limit: 5, canChangeLimit: true, scope: 'everyone', projectId: null, projects: PROJECTS });
  });

  it('counts each person’s open tasks due each day (company time), against the day’s limit', () => {
    const data = buildWorkload(
      rows([
        ...many(3, 'omar', '2026-10-25'),
        ...many(7, 'omar', '2026-10-26'),
        ...many(5, 'omar', '2026-10-27'),
        // 01:00 on Thursday 29 October in Muscat — still Wednesday in UTC.
        task('omar', '2026-10-28', { dueDate: new Date('2026-10-28T21:00:00Z') }),
        task('omar', '2026-11-03'), // next week: not in the table
        task(['omar', 'sara'], '2026-10-27'), // shared: counts for both
      ]),
      opts,
    );
    const omar = rowOf(data, 'omar');
    expect(omar.days.map((d) => [d.count, d.limit, d.over])).toEqual([
      [3, 5, 0],
      [7, 5, 2],
      [6, 5, 1],
      [0, 5, 0],
      [1, 5, 0],
      [0, 0, 0],
      [0, 0, 0],
    ]);
    expect(omar).toMatchObject({ total: 17, weekLimit: 25, me: false });
    expect(rowOf(data, 'sara')).toMatchObject({ total: 1, me: true });
    // Everyone is listed, with or without work.
    expect(data.people.map((p) => p.id)).toEqual(['hassan', 'omar', 'rachel', 'sara']);
    expect(rowOf(data, 'rachel').total).toBe(0);
  });

  it('shows a task only on the rows it is meant for', () => {
    // A manager's own task in a project they don't manage: on their row, never on a teammate's.
    const own = task(['sara', 'omar'], '2026-10-27', { projectId: 'other', rowsFor: ['sara'] });
    const data = buildWorkload(rows([own]), { ...opts, scope: MANAGER });
    expect(cell(data, 'sara', '2026-10-27').count).toBe(1);
    expect(cell(data, 'omar', '2026-10-27').count).toBe(0);
  });

  it('treats a task due on a day off as over the limit (the limit there is 0)', () => {
    const data = buildWorkload(rows(many(2, 'omar', '2026-10-30')), opts);
    expect(cell(data, 'omar', '2026-10-30')).toMatchObject({ count: 2, limit: 0, over: 2 });
  });

  it('gives each person their overdue count', () => {
    const data = buildWorkload(rows([], { overdue: [{ userId: 'omar', count: 2 }, { userId: 'sara', count: 1 }] }), opts);
    expect([rowOf(data, 'omar').overdue, rowOf(data, 'sara').overdue, rowOf(data, 'hassan').overdue]).toEqual([2, 1, 0]);
  });

  it('narrowed to a project: lists its team and whoever has its tasks', () => {
    const data = buildWorkload(rows([...many(4, 'omar', '2026-10-28', { projectId: 'mob' }), task('sara', '2026-10-28', { projectId: 'mob' })]), { ...opts, projectId: 'mob' });
    expect(data.projectId).toBe('mob');
    // Mobile App's team is Omar and Rachel; Sara has one of its tasks.
    expect(data.people.map((p) => p.id)).toEqual(['omar', 'rachel', 'sara']);
    expect(cell(data, 'omar', '2026-10-28').count).toBe(4);
  });

  it('ignores a project outside the asker’s scope', () => {
    expect(buildWorkload(rows([]), { ...opts, projectId: 'elsewhere' }).projectId).toBeNull();
  });
});

describe('buildWorkload: suggestions', () => {
  const titled = (who: string | string[], day: string, key: string, projectId: string, priority: Priority = 'NORMAL', extra: Partial<WorkloadTaskRow> = {}) =>
    task(who, day, { key, title: key, projectId, priority, ...extra });

  it('suggests as many tasks as the day is over: least-busy teammate on the task’s project, or the next lighter working day', () => {
    const data = buildWorkload(
      rows([
        titled('omar', '2026-10-28', 'RIG-14', 'rig', 'LOW'),
        titled('omar', '2026-10-28', 'MOB-8', 'mob', 'LOW'),
        titled('omar', '2026-10-28', 'FCRM-3', 'fcrm', 'LOW'),
        titled('omar', '2026-10-28', 'RIG-15', 'rig', 'NORMAL'),
        titled('omar', '2026-10-28', 'RIG-16', 'rig', 'HIGH'),
        titled('omar', '2026-10-28', 'MOB-9', 'mob', 'URGENT'),
        titled('omar', '2026-10-28', 'FCRM-4', 'fcrm', 'LOW', { isMilestone: true }),
        titled('omar', '2026-10-28', 'RIG-17', 'rig', 'NORMAL'),
        ...many(2, 'hassan', '2026-10-28'),
        ...many(5, 'sara', '2026-10-28'),
        ...many(3, 'omar', '2026-10-29'),
      ]),
      opts,
    );
    const wed = cell(data, 'omar', '2026-10-28');
    expect(wed).toMatchObject({ count: 8, limit: 5, over: 3 });
    // Lowest priority first, milestones last; Falcon CRM has nobody else, so its task moves.
    expect(wed.tasks.slice(0, 3).map((t) => [t.key, t.suggestion])).toEqual([
      ['FCRM-3', { kind: 'move', date: '2026-10-29' }],
      ['MOB-8', { kind: 'reassign', to: { id: 'rachel', name: 'Rachel Rea Dsouza' }, count: 0 }],
      // Hassan (2) has more room than Sara (5, at the limit).
      ['RIG-14', { kind: 'reassign', to: { id: 'hassan', name: 'Hassan Ahmed' }, count: 2 }],
    ]);
    // The rest, most urgent first, with no suggestion.
    expect(wed.tasks.slice(3).map((t) => [t.key, t.suggestion])).toEqual([
      ['MOB-9', null],
      ['RIG-16', null],
      ['RIG-15', null],
      ['RIG-17', null],
      ['FCRM-4', null],
    ]);
    // A day at or under the limit gets no suggestions.
    expect(cell(data, 'sara', '2026-10-28').tasks.every((t) => t.suggestion === null)).toBe(true);
  });

  it('counts the suggestions already made, so one teammate or day is not filled past the limit', () => {
    const data = buildWorkload(
      rows([
        ...many(7, 'omar', '2026-10-28', { priority: 'LOW' }),
        ...many(4, 'hassan', '2026-10-28'),
        ...many(5, 'sara', '2026-10-28'),
        ...many(4, 'omar', '2026-10-29'),
      ]),
      opts,
    );
    const suggestions = cell(data, 'omar', '2026-10-28').tasks.slice(0, 2).map((t) => t.suggestion);
    expect(suggestions).toEqual([
      { kind: 'reassign', to: { id: 'hassan', name: 'Hassan Ahmed' }, count: 4 },
      // Hassan is now at the limit, Thursday has room for one, Friday and Saturday are days off.
      { kind: 'move', date: '2026-10-29' },
    ]);
  });

  it('moves a shared task only to a day with room for everyone on it — also people the asker can’t see', () => {
    const shared = titled(['omar', 'sara'], '2026-10-28', 'RIG-70', 'rig', 'LOW');
    // Thursday: Omar has room, Sara is at the limit (four of them in a project not shown here).
    const data = buildWorkload(rows([...many(5, 'omar', '2026-10-28'), shared, task('sara', '2026-10-29')], { moreLoad: load(4, 'sara', '2026-10-29') }), {
      ...opts,
      scope: { kind: 'self', projectIds: ['rig'] },
      viewerId: 'omar',
    });
    const wed = cell(data, 'omar', '2026-10-28');
    expect(wed.tasks.find((t) => t.key === 'RIG-70')!.suggestion).toEqual({ kind: 'move', date: '2026-11-01' });
  });

  it('never gives someone who sees only their own row another person’s numbers', () => {
    const data = buildWorkload(rows([...many(5, 'omar', '2026-10-28'), titled(['omar', 'sara'], '2026-10-28', 'RIG-71', 'rig', 'LOW')], { people: [OMAR] }), {
      ...opts,
      scope: { kind: 'self', projectIds: ['rig'] },
      viewerId: 'omar',
    });
    expect(data.people.map((p) => p.id)).toEqual(['omar']);
    const s = cell(data, 'omar', '2026-10-28').tasks.find((t) => t.key === 'RIG-71')!.suggestion!;
    expect(s).toEqual({ kind: 'move', date: '2026-10-29' });
    expect(JSON.stringify(data)).not.toContain('"count":5');
  });

  it('chooses a manager’s teammate by their whole load that day, but names no number to a manager', () => {
    const data = buildWorkload(
      rows([...many(6, 'omar', '2026-10-28', { projectId: 'rig', priority: 'LOW' }), task('sara', '2026-10-28', { projectId: 'rig' })], {
        // Hassan has four tasks that day in a project the manager doesn't manage.
        moreLoad: load(4, 'hassan', '2026-10-28'),
      }),
      { ...opts, scope: MANAGER },
    );
    expect(cell(data, 'hassan', '2026-10-28').count).toBe(0);
    expect(cell(data, 'omar', '2026-10-28').tasks[0]!.suggestion).toEqual({ kind: 'reassign', to: { id: 'sara', name: 'Sara Ahmed' }, count: null });
  });

  it('names the teammate’s number to an administrator, who sees all their tasks', () => {
    const data = buildWorkload(rows([...many(6, 'omar', '2026-10-28', { priority: 'LOW' }), task('sara', '2026-10-28')], { moreLoad: load(4, 'hassan', '2026-10-28') }), opts);
    expect(cell(data, 'omar', '2026-10-28').tasks[0]!.suggestion).toEqual({ kind: 'reassign', to: { id: 'sara', name: 'Sara Ahmed' }, count: 1 });
  });

  it('never suggests someone already on the task, someone off the project’s team, or a person not shown', () => {
    const data = buildWorkload(
      rows(
        [
          ...many(5, 'omar', '2026-10-28'),
          task(['omar', 'hassan'], '2026-10-28', { key: 'RIG-50', title: 'RIG-50', priority: 'LOW' }),
          task('omar', '2026-10-28', { key: 'MOB-50', title: 'MOB-50', projectId: 'mob', priority: 'LOW' }),
        ],
        // Rachel is on Mobile App's team but no longer active, so she isn't among the people.
        { people: [OMAR, SARA, HASSAN] },
      ),
      opts,
    );
    const wed = cell(data, 'omar', '2026-10-28');
    expect(wed.over).toBe(2);
    const byKey = Object.fromEntries(wed.tasks.map((t) => [t.key, t.suggestion]));
    // Hassan is already on RIG-50: Sara (0) takes it.
    expect(byKey['RIG-50']).toEqual({ kind: 'reassign', to: { id: 'sara', name: 'Sara Ahmed' }, count: 0 });
    // Nobody else on Mobile App is shown: the task moves.
    expect(byKey['MOB-50']).toEqual({ kind: 'move', date: '2026-10-29' });
  });

  it('on a day off or a past day only moves tasks, to today or later', () => {
    const data = buildWorkload(
      rows([
        task('omar', '2026-10-30', { key: 'RIG-60', title: 'RIG-60' }),
        ...many(6, 'omar', '2026-10-26', { priority: 'LOW' }),
        ...many(5, 'omar', '2026-10-28'),
      ]),
      opts,
    );
    // Friday is a day off: to the next working day, Sunday 1 November (Thursday is closer but before it).
    expect(cell(data, 'omar', '2026-10-30').tasks[0]!.suggestion).toEqual({ kind: 'move', date: '2026-11-01' });
    // Monday has passed: not given to Hassan for a day that is over, but moved to the first day from today with room.
    expect(cell(data, 'omar', '2026-10-26').tasks[0]!.suggestion).toEqual({ kind: 'move', date: '2026-10-29' });
  });

  it('suggests only moves to someone who sees only their own row', () => {
    const data = buildWorkload(rows([...many(6, 'sara', '2026-10-28', { priority: 'LOW' })], { people: [SARA] }), {
      ...opts,
      scope: { kind: 'self', projectIds: ['rig', 'mob', 'fcrm'] },
    });
    expect(cell(data, 'sara', '2026-10-28').tasks[0]!.suggestion).toEqual({ kind: 'move', date: '2026-10-29' });
  });

  it('gives no suggestion when no teammate has room and no lighter day comes within three weeks', () => {
    const busy = ['2026-10-29', '2026-11-01', '2026-11-02', '2026-11-03', '2026-11-04', '2026-11-05', '2026-11-08', '2026-11-09', '2026-11-10', '2026-11-11', '2026-11-12', '2026-11-15', '2026-11-16', '2026-11-17', '2026-11-18', '2026-11-19'];
    const data = buildWorkload(rows([...many(6, 'omar', '2026-10-28', { projectId: 'fcrm' })], { moreLoad: busy.flatMap((d) => load(5, 'omar', d)) }), opts);
    expect(cell(data, 'omar', '2026-10-28').tasks.every((t) => t.suggestion === null)).toBe(true);
  });
});

describe('planned work time (calendar scheduling: work blocks)', () => {
  it('shows each person’s planned minutes on its day and for the week — a block over midnight split between its days', () => {
    const planned = [
      { userId: 'omar', startAt: new Date('2026-10-26T05:00:00Z'), endAt: new Date('2026-10-26T07:30:00Z') },
      { userId: 'omar', startAt: new Date('2026-10-27T19:00:00Z'), endAt: new Date('2026-10-27T21:00:00Z') }, // 23:00–01:00 Muscat
    ];
    const data = buildWorkload(rows([], { planned }), opts);
    expect(cell(data, 'omar', '2026-10-26').plannedMinutes).toBe(150);
    expect(cell(data, 'omar', '2026-10-27').plannedMinutes).toBe(60);
    expect(cell(data, 'omar', '2026-10-28').plannedMinutes).toBe(60);
    expect(rowOf(data, 'omar').plannedMinutes).toBe(270);
    expect(rowOf(data, 'sara').plannedMinutes).toBe(0);
  });
});

// 1.34.1 (review 7 Dec 2026, row 52): a company holiday is a day off on the Workload, as KPIs and reminders count it.
describe('buildWorkload: company holidays', () => {
  it('shows a holiday as a day off (no limit, every task over) and never moves a task onto one', () => {
    const holidays = [{ day: '2026-10-29', name: 'National Day' }];
    const data = buildWorkload(rows([...many(2, 'omar', '2026-10-29'), ...many(7, 'omar', '2026-10-28', { projectId: 'fcrm' })]), { ...opts, holidays });
    expect(data.days.find((d) => d.date === '2026-10-29')).toEqual({ date: '2026-10-29', working: false });
    expect(cell(data, 'omar', '2026-10-29')).toMatchObject({ count: 2, limit: 0, over: 2 });
    // Four working days in the week (Thursday 29 Oct is a holiday).
    expect(rowOf(data, 'omar').weekLimit).toBe(20);
    const moves = cell(data, 'omar', '2026-10-28').tasks.map((t) => t.suggestion).filter((s) => s?.kind === 'move');
    expect(moves.length).toBeGreaterThan(0);
    for (const m of moves) expect(m).not.toMatchObject({ date: '2026-10-29' });
  });
});
