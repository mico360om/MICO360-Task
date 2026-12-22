import { describe, expect, it } from 'vitest';
import { buildApp } from '../../app';
import { createTokenService } from '../auth/token-service';
import { createAuthService } from '../auth/auth-service';
import { createAiDailyService, type AiDailyDeps } from './ai-daily-service';

const tokenService = createTokenService({
  accessSecret: 'aid-access',
  refreshSecret: 'aid-refresh',
  accessTtl: 900,
  refreshTtl: 1000,
  refreshStore: { async save() {}, async findValid() { return null; }, async revoke() {}, async revokeAllForUser() {} },
});
const authService = createAuthService({
  users: { async findByIdentifier() { return null; }, async findById() { return null; }, async applyFailedAttempt() {}, async resetFailedAttempts() {} },
  maxAttempts: 5,
});

async function setup(switches = { morningBrief: true, inboxToTasks: true, smartReply: true, catchUp: true }) {
  const prompts: string[] = [];
  const deps: AiDailyDeps = {
    model: {
      ready: async () => true,
      photoReady: async () => true,
      readPhoto: async (doc) => `photo ${doc.mimeType}: Book the crane`,
      checkLimits: async () => {},
      ask: async (call) => {
        prompts.push(call.prompt);
        return JSON.stringify({ tasks: [{ title: 'Book the crane', description: null, assigneeIds: [], dueDate: null, priority: null, project: null, fields: [] }] });
      },
    },
    tools: { run: async (_v, name, args) => ({ tool: name, args, title: '', columns: [], rows: [], total: 0, error: 'none' }) },
    data: {
      accessibleProjectIds: async () => ['p1'],
      meetings: async () => ({ rows: [], total: 0 }),
      activity: async () => ({ rows: [], total: 0 }),
      memberships: async () => [],
      people: async () => [],
      findTask: async () => null,
    },
    switches: async () => switches,
    projectsFor: async () => [{ id: 'p1', code: 'ACME', number: null, name: 'Contoso Tower' }],
    firstColumn: async () => 'c1',
    createTask: async (_a, body) => ({ id: 't9', key: 'ACME-9', title: body.title, projectId: body.projectId }),
    canViewTask: async () => false,
    comments: async () => [],
    userNames: async () => new Map(),
    timeZone: 'Asia/Muscat',
  };
  const app = await buildApp({ authService, tokenService, aiDailyService: createAiDailyService(deps) });
  const as = async (roles = ['EMPLOYEE']) => ({ authorization: `Bearer ${(await tokenService.issueTokens({ id: 'u1', roles })).accessToken}` });
  return { app, as, prompts };
}

describe('AI for the working day — routes', () => {
  it('says which helpers are on, and gives the facts-only brief', async () => {
    const { app, as } = await setup();
    const s = await app.inject({ method: 'GET', url: '/api/v1/ai/daily/status', headers: await as() });
    expect(s.json().data).toMatchObject({ morningBrief: true, inboxToTasks: true, smartReply: true, catchUp: true, photos: true });
    const b = await app.inject({ method: 'GET', url: '/api/v1/ai/brief', headers: await as() });
    expect(b.statusCode).toBe(200);
    expect(b.json().data.state).toBe('empty');
    expect((await app.inject({ method: 'GET', url: '/api/v1/ai/brief' })).statusCode).toBe(401);
    await app.close();
  });

  it('proposes from pasted text and from a photo (multipart), then creates the ticked rows', async () => {
    const { app, as, prompts } = await setup();
    const t = await app.inject({ method: 'POST', url: '/api/v1/ai/inbox/propose', headers: await as(), payload: { text: 'Please book the crane' } });
    expect(t.json().data).toMatchObject({ source: 'ai', tasks: [{ title: 'Book the crane', projectId: null }] });
    const boundary = 'xx';
    const body = `--${boundary}\r\nContent-Disposition: form-data; name="projectId"\r\n\r\np1\r\n--${boundary}\r\nContent-Disposition: form-data; name="photo"; filename="n.jpg"\r\nContent-Type: image/jpeg\r\n\r\nJPEGDATA\r\n--${boundary}--\r\n`;
    const p = await app.inject({ method: 'POST', url: '/api/v1/ai/inbox/propose', headers: { ...(await as()), 'content-type': `multipart/form-data; boundary=${boundary}` }, payload: body });
    expect(p.statusCode).toBe(200);
    expect(p.json().data.tasks[0].projectId).toBe('p1');
    expect(prompts[1]).toContain('photo image/jpeg');
    const c = await app.inject({ method: 'POST', url: '/api/v1/ai/inbox/create', headers: await as(), payload: { source: 'text', tasks: [{ title: 'Book the crane', projectId: 'p1', assigneeIds: [] }] } });
    expect(c.statusCode).toBe(201);
    expect(c.json().data.created[0].key).toBe('ACME-9');
    const bad = await app.inject({ method: 'POST', url: '/api/v1/ai/inbox/create', headers: await as(), payload: { source: 'text', tasks: [{ title: 'x', projectId: 'p1', assigneeIds: [], priority: 'SUPER_URGENT' }] } });
    expect(bad.statusCode).toBe(400);
    await app.close();
  });

  it('answers 404 for a task the person can’t open, and 403 when a helper is switched off', async () => {
    const { app, as } = await setup();
    expect((await app.inject({ method: 'POST', url: '/api/v1/tasks/t1/ai/catch-up', headers: await as() })).statusCode).toBe(404);
    expect((await app.inject({ method: 'POST', url: '/api/v1/tasks/t1/ai/reply', headers: await as(), payload: { commentId: 'c1' } })).statusCode).toBe(404);
    await app.close();
    const off = await setup({ morningBrief: true, inboxToTasks: false, smartReply: false, catchUp: false });
    const r = await off.app.inject({ method: 'POST', url: '/api/v1/ai/inbox/propose', headers: await off.as(), payload: { text: 'x' } });
    expect(r.statusCode).toBe(403);
    expect(r.json().error.code).toBe('AI_FEATURE_OFF');
    await off.app.close();
  });

  it('refuses client accounts (staff only)', async () => {
    const { app, as } = await setup();
    const r = await app.inject({ method: 'GET', url: '/api/v1/ai/daily/status', headers: await as(['CLIENT']) });
    expect(r.statusCode).toBe(403);
    await app.close();
  });
  // Security audit 1.51.1: one upload request could carry ~1,000 text fields of 1 MB each, all held in memory.
  it('refuses an upload with too many or too long text fields, and still takes a normal one', async () => {
    const { app, as } = await setup();
    const b = 'yy';
    const field = (name: string, v: string) => `--${b}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${v}\r\n`;
    const photo = `--${b}\r\nContent-Disposition: form-data; name="photo"; filename="n.jpg"\r\nContent-Type: image/jpeg\r\n\r\nJPEGDATA\r\n--${b}--\r\n`;
    const send = async (body: string) => app.inject({ method: 'POST', url: '/api/v1/ai/inbox/propose', headers: { ...(await as()), 'content-type': `multipart/form-data; boundary=${b}` }, payload: body });
    const many = Array.from({ length: 40 }, (_, i) => field(`f${i}`, 'x')).join('') + photo;
    expect((await send(many)).statusCode).toBe(413);
    const long = field('text', 'x'.repeat(200 * 1024)) + photo;
    // The field is cut at 64 KB (never held whole), then refused as too long.
    expect([400, 413]).toContain((await send(long)).statusCode);
    const ok = field('projectId', 'p1') + field('text', 'Please book the crane '.repeat(300)) + photo;
    expect((await send(ok)).statusCode).toBe(200);
    await app.close();
  });
});

