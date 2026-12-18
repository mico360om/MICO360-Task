import { describe, it, expect } from 'vitest';
import { buildApp } from '../../app';
import { createTaskService } from './task-service';
import { createTokenService } from '../auth/token-service';
import { createAuthService } from '../auth/auth-service';
import type { TaskRecord, TaskRepository, ProjectLookup } from './task-repository';
import { SUMMARY_FIELDS, summaryRows } from './task-summary-view';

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
