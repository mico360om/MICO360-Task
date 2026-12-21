import { describe, it, expect } from 'vitest';
import { buildApp } from '../../app';
import { createActivityService, NO_OVERVIEW } from './activity-service';
import { NO_ACTIVITY, type ActivityRecord, type ActivityRepository, type ActivityScope, type ActivityTaskRow } from './activity-repository';
import { createTokenService } from '../auth/token-service';
import { createAuthService } from '../auth/auth-service';

// Activity page (21 Dec 2026): the figures, the Tasks view, the list's older pages and the people to filter by. What
// is asked of the database is checked here (scope, days, filters); the counting itself in tests/integration.
const line = (id: string, over: Partial<ActivityRecord> = {}): ActivityRecord => ({ id, taskId: 't1', projectId: 'p1', userId: 'u1', action: 'MOVED', meta: null, createdAt: new Date(Date.UTC(2026, 11, 20, 8)), actedById: 'adm', ...over });
const taskRow = (i: number): ActivityTaskRow => ({
  task: {
    id: `t${i}`, key: `OPS-${i}`, title: `Task ${i}`, priority: 'NORMAL', dueDate: null, completedAt: null, approvalRequestedAt: null, archived: false,
    status: { name: 'To Do', category: 'TODO' }, assignees: [], project: { id: 'p1', name: 'Contoso', code: 'OPS', icon: null, color: '#123456', imageUrl: null },
  },
  changes: 2,
  latest: line(`l${i}`, { taskId: `t${i}`, action: 'BLOCKER_ADDED', meta: { dependsOnTaskId: 'hidden-task', key: 'FIN-12', title: 'Payroll' }, createdAt: new Date(Date.UTC(2026, 11, 20, 8) - i * 1000) }),
});

let asked: { what: string; from?: Date | null; to?: Date | null; scope: ActivityScope; page?: unknown }[] = [];
let taskRows: ActivityTaskRow[] = [];
let lines: ActivityRecord[] = [];
const activities: ActivityRepository = {
  async create() { throw new Error('not used'); },
  async listForTask() { return []; },
  async listRecent() { return []; },
  async timesBetween(from, to, scope) { asked.push({ what: 'times', from, to, scope }); return []; },
  async listBetween(from, to, scope, page) { asked.push({ what: 'list', from, to, scope, page }); return lines.slice(0, page.limit); },
  async summarize(from, to, scope) { asked.push({ what: 'summary', from, to, scope }); return { ...NO_ACTIVITY, changes: 7, tasks: 3, overdue: 1 }; },
  async breakdown(from, to, scope) { asked.push({ what: 'breakdown', from, to, scope }); return { statuses: [{ category: 'TODO', tasks: 3 }], projects: [{ project: null, changes: 7 }] }; },
  async quartersBetween(from, to, scope) { asked.push({ what: 'quarters', from, to, scope }); return [{ at: new Date('2026-12-19T19:45:00Z'), count: 2 }, { at: new Date('2026-12-19T20:00:00Z'), count: 5 }]; },
  async quietProjects(from, to, scope) { asked.push({ what: 'quiet', from, to, scope }); return { count: 1, of: 2, names: ['Fabrikam'] }; },
  async tasksBetween(from, to, scope, page) { asked.push({ what: 'tasks', from, to, scope, page }); return { rows: taskRows.slice(0, page.limit), total: taskRows.length }; },
  async peopleSince(_from, scope) { asked.push({ what: 'people', scope }); return [{ id: 'u1', name: 'Omar Ahmed' }]; },
};
const tokenService = createTokenService({
  accessSecret: 'actp-access', refreshSecret: 'actp-refresh', accessTtl: 900, refreshTtl: 1000,
  refreshStore: { async save() {}, async findValid() { return null; }, async revoke() {}, async revokeAllForUser() {} },
});
const app = () =>
  buildApp({
    authService: createAuthService({ users: { async findByIdentifier() { return null; }, async findById() { return null; }, async applyFailedAttempt() {}, async resetFailedAttempts() {} }, maxAttempts: 5 }),
    tokenService,
    activityService: createActivityService({ activities }),
    projectAccess: {
      async canViewProject() { return true; },
      async canViewTask(_u: string, roles: string[], taskId: string) { return roles.includes('ADMIN') || taskId !== 'hidden-task'; },
      async canViewColumn() { return true; },
      async accessibleProjectIds(userId: string, roles: string[]) { return roles.includes('ADMIN') ? null : userId === 'u1' ? ['p1', 'p3'] : []; },
    },
    appConfig: { timeZone: 'Asia/Muscat', productName: 'MICO360 Tasks', companyName: 'MICO360' } as never,
  });
const get = async (url: string, who: [string, string[]] = ['u1', ['EMPLOYEE']]) => {
  asked = [];
  const { accessToken } = await tokenService.issueTokens({ id: who[0], roles: who[1] });
  return (await app()).inject({ method: 'GET', url: `/api/v1${url}`, headers: { authorization: `Bearer ${accessToken}` } });
};
const ADMIN: [string, string[]] = ['admin', ['ADMIN']];
const LONER: [string, string[]] = ['loner', ['EMPLOYEE']];
const PERIOD = 'from=2026-12-15&to=2026-12-21';

describe('GET /activity/summary', () => {
  it('asks for the company’s days, in the person’s projects', async () => {
    const res = await get(`/activity/summary?${PERIOD}`);
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const { overdue: _now, ...before } = { ...NO_ACTIVITY, changes: 7, tasks: 3 };
    expect(res.json()).toEqual({
      data: {
        figures: { ...before, overdue: 1 },
        previous: before,
        // 19:45 UTC on the 19th is still the 19th in Muscat; 20:00 is the 20th.
        days: [{ day: '2026-12-19', count: 2 }, { day: '2026-12-20', count: 5 }],
        statuses: [{ category: 'TODO', tasks: 3 }],
        projects: [{ project: null, changes: 7 }],
        insights: [{ code: 'OVERDUE', count: 1, of: 3 }, { code: 'QUIET_PROJECTS', count: 1, of: 2, names: ['Fabrikam'] }, { code: 'BUSIEST_DAY', day: '2026-12-20', count: 5 }],
      },
    });
    // The seven days just before, for the comparison.
    expect(asked.filter((a) => a.what === 'summary').map((a) => [a.from!.toISOString(), a.to!.toISOString()])).toEqual([
      ['2026-12-14T20:00:00.000Z', '2026-12-21T20:00:00.000Z'],
      ['2026-12-07T20:00:00.000Z', '2026-12-14T20:00:00.000Z'],
    ]);
    expect(asked[0]!.from!.toISOString()).toBe('2026-12-14T20:00:00.000Z');
    expect(asked[0]!.to!.toISOString()).toBe('2026-12-21T20:00:00.000Z');
    expect(asked[0]!.scope).toMatchObject({ projectIds: ['p1', 'p3'], actions: null, userId: null });
  });
  it('narrows to one of their projects and to a person; an administrator’s is every project', async () => {
    await get(`/activity/summary?${PERIOD}&projectId=p3&userId=u9`);
    expect(asked[0]!.scope).toMatchObject({ projectIds: ['p1', 'p3'], projectId: 'p3', userId: 'u9' });
    expect(asked.map((a) => a.what)).not.toContain('quiet'); // a filter would make a busy project look quiet
    await get(`/activity/summary?${PERIOD}`, ADMIN);
    expect(asked[0]!.scope.projectIds).toBeNull();
  });
  it('departments, a status (or overdue) and search words, read as the site’s search reads them', async () => {
    await get(`/activity/summary?${PERIOD}&departmentIds=d1,none&status=OVERDUE&q=${encodeURIComponent(' Kitchen 100%  "أحمد علي" ')}`);
    expect(asked[0]!.scope).toMatchObject({ departments: { ids: ['d1'], none: true }, status: 'OVERDUE', terms: ['kitchen', '100%', 'احمد علي'] });
    expect(asked[0]!.scope.today!.zonedStart).toBeInstanceOf(Date);
  });
});

describe('GET /activity/tasks', () => {
  it('25 at a time, with where the next page starts and how many there are; a hidden blocker is not named', async () => {
    taskRows = Array.from({ length: 27 }, (_, i) => taskRow(i));
    const body = (await get(`/activity/tasks?${PERIOD}&kind=COMPLETED`)).json();
    expect(body.data).toHaveLength(25);
    expect(body.total).toBe(27);
    expect(body.next).toBe(`${taskRows[24]!.latest.createdAt.getTime()}_t24`);
    expect(asked[0]).toMatchObject({ scope: { actions: ['COMPLETED', 'REOPENED', 'APPROVED'] }, page: { limit: 26, after: null } });
    expect(body.data[0].latest.meta).toEqual({});
    expect(body.data[0].latest).not.toHaveProperty('actedById');
    await get(`/activity/tasks?${PERIOD}&cursor=${body.next}`);
    expect(asked[0]!.page).toEqual({ limit: 26, after: { at: taskRows[24]!.latest.createdAt, taskId: 't24' } });
  });
  it('an administrator sees the hidden blocker, and who really made the change', async () => {
    taskRows = [taskRow(1)];
    const body = (await get(`/activity/tasks?${PERIOD}`, ADMIN)).json();
    expect(body.data[0].latest).toMatchObject({ actedById: 'adm', meta: { key: 'FIN-12' } });
    expect(body.next).toBeNull();
  });
});

describe('GET /activity/feed', () => {
  it('the whole list, 50 at a time', async () => {
    lines = Array.from({ length: 51 }, (_, i) => line(`a${i}`));
    const body = (await get('/activity/feed?before=zz')).json();
    expect(body.data).toHaveLength(50);
    expect(body.next).toBe('a49');
    expect(body.data[0]).not.toHaveProperty('actedById');
    expect(asked[0]).toMatchObject({ from: null, to: null, page: { limit: 51, before: 'zz' } });
  });
  it('one task’s changes in a period', async () => {
    await get(`/activity/feed?${PERIOD}&taskId=t1&kind=MOVED`);
    expect(asked[0]).toMatchObject({ scope: { taskId: 't1', actions: ['MOVED'], projectIds: ['p1', 'p3'] } });
    expect(asked[0]!.to!.toISOString()).toBe('2026-12-21T20:00:00.000Z');
  });
});

describe('Activity page access and questions', () => {
  const URLS = [`/activity/summary?${PERIOD}`, `/activity/tasks?${PERIOD}`, '/activity/feed', '/activity/people'];
  it('someone on no project, or asking for a project they can’t see: nothing, and nothing is read', async () => {
    for (const [url, empty] of [[URLS[0], { data: NO_OVERVIEW }], [URLS[1], { data: [], next: null, total: 0 }], [URLS[2], { data: [], next: null }], [URLS[3], { data: [] }]] as const) {
      expect((await get(url!, LONER)).json(), url).toEqual(empty);
      expect(asked, url).toEqual([]);
      if (url === URLS[3]) continue;
      expect((await get(`${url}${url!.includes('?') ? '&' : '?'}projectId=p2`)).json(), url).toEqual(empty);
      expect(asked, url).toEqual([]);
    }
  });
  it('the calendar takes the same project and person filters', async () => {
    await get(`/activity?${PERIOD}&projectId=p3&userId=u9`);
    expect(asked[0]).toMatchObject({ what: 'times', scope: { projectId: 'p3', userId: 'u9' } });
    expect((await get('/activity?day=2026-12-20&projectId=p2')).json()).toEqual({ data: [], next: null });
  });
  it('refuses a question it can’t answer (400), and anyone not signed in (401)', async () => {
    for (const url of [
      '/activity/summary',
      '/activity/summary?from=2026-12-21&to=2026-12-15',
      '/activity/summary?from=2025-01-01&to=2026-12-21',
      '/activity/tasks?from=2026-02-30&to=2026-03-01',
      `/activity/tasks?${PERIOD}&cursor=nonsense`,
      `/activity/tasks?${PERIOD}&kind=EVERYTHING`,
      '/activity/feed?from=2026-12-01',
      `/activity/summary?${PERIOD}&status=LATE`,
      `/activity/summary?${PERIOD}&departmentIds=a%20b`,
      `/activity/feed?q=${'x'.repeat(201)}`,
    ]) expect((await get(url)).statusCode, url).toBe(400);
    expect((await get('/activity/summary?from=2025-12-21&to=2026-12-21')).statusCode).toBe(200); // 366 days
    const a = await app();
    for (const url of URLS) expect((await a.inject({ method: 'GET', url: `/api/v1${url}` })).statusCode, url).toBe(401);
  });
});
