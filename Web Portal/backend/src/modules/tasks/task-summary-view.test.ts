import { describe, it, expect } from 'vitest';
import { buildApp } from '../../app';
import { createTaskService } from './task-service';
import { createTokenService } from '../auth/token-service';
import { createAuthService } from '../auth/auth-service';
import type { TaskRecord, TaskRepository, ProjectLookup } from './task-repository';
import { CALENDAR_FIELDS, SUMMARY_FIELDS, calendarRows, summaryRows } from './task-summary-view';

const FULL: TaskRecord = {
  id: 't1', key: 'ACME-1', title: 'Pour slab', description: 'A long description that the overview never shows',
  projectId: 'p1', columnId: 'c1', columnCategory: 'TODO', columnHidden: false, position: 0, priority: 'HIGH',
  startDate: null, dueDate: new Date('2026-12-20T00:00:00Z'), estimatedHours: 3, actualHours: null, progress: 0,
  isMilestone: true, weight: 5, createdById: 'u1', completedAt: null, boardDate: new Date('2026-12-18T12:00:00Z'),
  recurrenceRule: null, recurrenceParentId: null, meetingId: null, inspectionFormId: null, inspectionPlace: null,
  version: 0, createdAt: new Date(), updatedAt: new Date(),
  approvalRequestedAt: null, archivedAt: null,
  assignees: [{ id: 'u2', name: 'Sam Lee', avatarUrl: null }],
  counts: { comments: 3, attachments: 1, checklistDone: 1, checklistTotal: 2 },
} as TaskRecord;

describe('Project page overview rows (view=summary)', () => {
  it('keeps only what the overview reads', () => {
    const [row] = summaryRows([FULL]);
    for (const k of Object.keys(row!)) expect(SUMMARY_FIELDS).toContain(k);
    expect(row).toMatchObject({ id: 't1', key: 'ACME-1', title: 'Pour slab', columnCategory: 'TODO', priority: 'HIGH', isMilestone: true, weight: 5, assignees: [{ id: 'u2', name: 'Sam Lee', avatarUrl: null }] });
    expect(row).not.toHaveProperty('description');
    expect(row).not.toHaveProperty('counts');
  });

  it('GET /tasks?projectId=…&view=summary answers slim rows; without it, full rows as before', async () => {
    const tasks = {
      async list() { return [FULL]; },
      async findColumn() { return null; },
    } as unknown as TaskRepository;
    const projects = { async getCodeById() { return 'ACME'; }, async getTaskSettings() { return { defaultDueToday: false }; } } as ProjectLookup;
    const tokenService = createTokenService({
      accessSecret: 'sum-access', refreshSecret: 'sum-refresh', accessTtl: 900, refreshTtl: 1000,
      refreshStore: { async save() {}, async findValid() { return null; }, async revoke() {}, async revokeAllForUser() {} },
    });
    const authService = createAuthService({
      users: { async findByIdentifier() { return null; }, async findById() { return null; }, async applyFailedAttempt() {}, async resetFailedAttempts() {} },
      maxAttempts: 5,
    });
    const app = await buildApp({ authService, tokenService, taskService: createTaskService({ tasks, projects }) });
    const headers = { authorization: `Bearer ${(await tokenService.issueTokens({ id: 'u1', roles: ['EMPLOYEE'] })).accessToken}` };
    const slim = await app.inject({ method: 'GET', url: '/api/v1/tasks?projectId=p1&view=summary', headers });
    expect(slim.statusCode).toBe(200);
    expect(slim.json().data[0].description).toBeUndefined();
    expect(slim.json().data[0].title).toBe('Pour slab');
    const full = await app.inject({ method: 'GET', url: '/api/v1/tasks?projectId=p1', headers });
    expect(full.json().data[0].description).toBe(FULL.description);
    expect((await app.inject({ method: 'GET', url: '/api/v1/tasks?projectId=p1&view=nope', headers })).statusCode).toBe(400);
    await app.close();
  });
});

// Speed (Dec 2026, audit fix 3): the Calendar's rows — only what the calendar reads (its overdue list and its range).
describe('Calendar rows (view=calendar on /tasks, view=slim on /calendar)', () => {
  const DUE = { ...FULL, recurrenceRule: { freq: 'WEEKLY', interval: 1 }, version: 4, dueDate: new Date('2020-01-02T00:00:00Z') } as TaskRecord;
  async function build() {
    const tasks = {
      async list() { return [DUE]; },
      async findColumn() { return null; },
    } as unknown as TaskRepository;
    const projects = { async getCodeById() { return 'ACME'; }, async getTaskSettings() { return { defaultDueToday: false }; } } as ProjectLookup;
    const tokenService = createTokenService({
      accessSecret: 'cal-access', refreshSecret: 'cal-refresh', accessTtl: 900, refreshTtl: 1000,
      refreshStore: { async save() {}, async findValid() { return null; }, async revoke() {}, async revokeAllForUser() {} },
    });
    const authService = createAuthService({
      users: { async findByIdentifier() { return null; }, async findById() { return null; }, async applyFailedAttempt() {}, async resetFailedAttempts() {} },
      maxAttempts: 5,
    });
    const app = await buildApp({ authService, tokenService, taskService: createTaskService({ tasks, projects }) });
    const headers = { authorization: `Bearer ${(await tokenService.issueTokens({ id: 'u1', roles: ['EMPLOYEE'] })).accessToken}` };
    return { app, headers };
  }

  it('keeps what the calendar reads (dates, status, people, repeat rule, version) and drops the rest', () => {
    const [row] = calendarRows([DUE]);
    for (const k of Object.keys(row!)) expect(CALENDAR_FIELDS).toContain(k);
    expect(row).toMatchObject({ id: 't1', key: 'ACME-1', title: 'Pour slab', priority: 'HIGH', version: 4, recurrenceRule: { freq: 'WEEKLY', interval: 1 } });
    expect(row).not.toHaveProperty('description');
    expect(row).not.toHaveProperty('counts');
  });

  it('GET /tasks?overdue=true&view=calendar answers slim rows, with the total when a page is asked for', async () => {
    const { app, headers } = await build();
    const res = await app.inject({ method: 'GET', url: '/api/v1/tasks?overdue=true&view=calendar&sort=priority&order=desc&limit=200', headers });
    expect(res.statusCode).toBe(200);
    expect(res.json().data[0].description).toBeUndefined();
    expect(res.json().data[0].version).toBe(4);
    expect(res.json().meta.total).toBe(1);
    await app.close();
  });

  it('GET /calendar?view=slim answers slim task rows; without it, full rows as before', async () => {
    const { app, headers } = await build();
    const range = '/api/v1/calendar?from=2019-12-30&to=2020-01-05';
    const slim = (await app.inject({ method: 'GET', url: `${range}&view=slim`, headers })).json().data;
    expect(slim.tasks[0].title).toBe('Pour slab');
    expect(slim.tasks[0].description).toBeUndefined();
    for (const head of slim.series) expect(head.description).toBeUndefined();
    const full = (await app.inject({ method: 'GET', url: range, headers })).json().data;
    expect(full.tasks[0].description).toBe(FULL.description);
    await app.close();
  });
});
