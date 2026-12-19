import { beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../../app';
import { createTokenService } from '../auth/token-service';
import { createAuthService } from '../auth/auth-service';
import type { ProjectAccess } from '../projects/project-access';
import { createTaskRemindService, type RemindPerson } from './task-remind-service';
import { REMIND_CODES } from './task-remind';

/** Send reminder (20 Dec 2026): GET/POST /tasks/:id/remind as the server registers them (sign-in, client accounts, codes). */

const tokenService = createTokenService({
  accessSecret: 'remind-access',
  refreshSecret: 'remind-refresh',
  accessTtl: 900,
  refreshTtl: 1000,
  refreshStore: { async save() {}, async findValid() { return null; }, async revoke() {}, async revokeAllForUser() {} },
});
const authService = createAuthService({
  users: { async findByIdentifier() { return null; }, async findById() { return null; }, async applyFailedAttempt() {}, async resetFailedAttempts() {} },
  maxAttempts: 5,
});
const bearer = async (id: string, roles = ['EMPLOYEE']) => ({ authorization: `Bearer ${(await tokenService.issueTokens({ id, roles })).accessToken}` });

const person = (id: string, name: string): RemindPerson => ({ id, name, email: `${id}@acme.test`, phone: '+96890000000', active: true, avatarUrl: null });
let sent: string[] = [];

async function makeApp(perMinute?: number) {
  sent = [];
  const service = createTaskRemindService({
    task: async (id) =>
      id === 't1' || id === 'secret'
        ? { id, key: 'ACME-1', title: 'Pour', projectId: 'p1', projectName: 'Acme', dueDate: null, createdById: 'sara', assigneeIds: ['omar'], watcherIds: [], deleted: false, merged: false, archived: false, projectArchived: false }
        : null,
    canView: async (_v, id) => id !== 'secret',
    runsProject: async () => false,
    people: async (ids) => new Map(ids.map((i) => [i, person(i, i === 'sara' ? 'Sara Ali' : 'Omar Said')])),
    email: {
      isConfigured: () => true,
      async send(to) {
        sent.push(to);
        return 'sent';
      },
    },
    sms: { isOn: async () => false, allowedCountries: async () => ['OM'], send: async () => ({ status: 'sent', reason: null }) },
    langOf: async () => 'en',
    timeZone: async () => 'Asia/Muscat',
    notify: async () => null,
    recordActivity: async () => {},
    recentlySent: async () => [],
    appUrl: 'https://task.example.com',
  });
  const projectAccess = {
    async canViewTask(_u: string, _r: string[], taskId: string) {
      return taskId !== 'secret';
    },
    async canViewProject() {
      return true;
    },
    async canViewColumn() {
      return true;
    },
    async accessibleProjectIds() {
      return ['p1'];
    },
  } as unknown as ProjectAccess;
  return buildApp({ authService, tokenService, projectAccess, taskRemindService: service, ...(perMinute ? { remindersPerMinute: perMinute } : {}) });
}

let app: Awaited<ReturnType<typeof makeApp>>;
beforeEach(async () => {
  app = await makeApp();
});

describe('GET /tasks/:id/remind', () => {
  it('answers the dialog’s choices', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/v1/tasks/t1/remind', headers: await bearer('sara') });
    expect(res.statusCode).toBe(200);
    expect(res.json().data).toMatchObject({ canSend: true, recipients: [{ id: 'omar', name: 'Omar Said' }], channels: { email: { available: true }, sms: { available: false } } });
  });

  it('a task the person can’t open: 404; signed out: 401; a client account: 403', async () => {
    expect((await app.inject({ method: 'GET', url: '/api/v1/tasks/secret/remind', headers: await bearer('sara') })).statusCode).toBe(404);
    expect((await app.inject({ method: 'GET', url: '/api/v1/tasks/t1/remind' })).statusCode).toBe(401);
    expect((await app.inject({ method: 'GET', url: '/api/v1/tasks/t1/remind', headers: await bearer('client-1', ['CLIENT']) })).statusCode).toBe(403);
  });
});

describe('POST /tasks/:id/remind', () => {
  const payload = { channels: ['email'], userIds: ['omar'], note: 'Please send the photos.' };

  it('sends and answers each person’s result; a second click within 10 s is 409 REMINDER_JUST_SENT', async () => {
    const res = await app.inject({ method: 'POST', url: '/api/v1/tasks/t1/remind', headers: await bearer('sara'), payload });
    expect(res.statusCode).toBe(200);
    expect(res.json().data.results).toEqual([{ userId: 'omar', name: 'Omar Said', email: { status: 'sent', text: 'Sent' } }]);
    expect(sent).toEqual(['omar@acme.test']);
    const again = await app.inject({ method: 'POST', url: '/api/v1/tasks/t1/remind', headers: await bearer('sara'), payload });
    expect(again.statusCode).toBe(409);
    expect(again.json().error.code).toBe(REMIND_CODES.justSent);
  });

  it('a bad body is 400; SMS while SMS is off is 400; someone not on the task 403; a client account 403', async () => {
    expect((await app.inject({ method: 'POST', url: '/api/v1/tasks/t1/remind', headers: await bearer('sara'), payload: { channels: [], userIds: ['omar'] } })).statusCode).toBe(400);
    expect((await app.inject({ method: 'POST', url: '/api/v1/tasks/t1/remind', headers: await bearer('sara'), payload: { channels: ['sms'], userIds: ['omar'] } })).statusCode).toBe(400);
    expect((await app.inject({ method: 'POST', url: '/api/v1/tasks/t1/remind', headers: await bearer('hana'), payload })).statusCode).toBe(403);
    expect((await app.inject({ method: 'POST', url: '/api/v1/tasks/t1/remind', headers: await bearer('client-1', ['CLIENT']), payload })).statusCode).toBe(403);
    expect(sent).toEqual([]);
  });

  it('a person’s reminders are limited per minute', async () => {
    const limited = await makeApp(2);
    const send = async (ch: string[]) => (await limited.inject({ method: 'POST', url: '/api/v1/tasks/t1/remind', headers: await bearer('sara'), payload: { ...payload, channels: ch } })).statusCode;
    expect([await send(['email']), await send(['email', 'sms']), await send(['sms'])]).toEqual([200, 400, 429]);
    await limited.close();
  });
});
