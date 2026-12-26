import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { buildApp, type AppDeps } from '../../app';
import { createTokenService } from '../auth/token-service';
import { createAuthService } from '../auth/auth-service';
import { translateText } from '../../lib/server-i18n';
import { createSetupService } from './setup-service';
import { createMemoryReportStore } from './memory-report-store';
import { createManagementService } from './management-service';
import type { TemplateSection } from './template-rules';
import { createMemoryReportFileStore } from './report-files';

const tokenService = createTokenService({
  accessSecret: 'mr7-access',
  refreshSecret: 'mr7-refresh',
  accessTtl: 900,
  refreshTtl: 1000,
  refreshStore: { async save() {}, async findValid() { return null; }, async revoke() {}, async revokeAllForUser() {} },
});
const authService = createAuthService({
  users: { async findByIdentifier() { return null; }, async findById() { return null; }, async applyFailedAttempt() {}, async resetFailedAttempts() {} },
  maxAttempts: 5,
});
const bearer = async (id: string, roles: string[] = ['EMPLOYEE']) => ({ authorization: `Bearer ${(await tokenService.issueTokens({ id, roles })).accessToken}` });
const SECTIONS: TemplateSection[] = [{ id: 's1', title: 'Progress', fields: [{ id: 'f_done', type: 'LONG_TEXT', label: 'What was achieved', required: true }] }];

let app: Awaited<ReturnType<typeof buildApp>>;
let mails: string[];
let saveList: (rows: Array<{ kind: 'ADMINS' | 'MANAGERS' | 'USER'; userId: string | null }>) => Promise<void>;
beforeEach(async () => {
  mails = [];
  const mem = createMemoryReportStore({
    companies: [{ id: 'co-c', name: 'Contoso', active: true }],
    projects: [{ id: 'p1', code: 'CHQ', name: 'Contoso HQ', live: true, companyIds: ['co-c'], managerIds: [] }],
    people: ['admin', 'reader', 'member', 'mgr', 'mgrF'].map((id) => ({ id, name: `Acme ${id}`, active: true, client: false })),
    managers: { 'co-c': ['mgr'] },
    admins: ['admin'],
    templates: [{ id: 'tpl', name: 'Monthly', sections: SECTIONS }],
    reports: [
      {
        id: 'mar',
        templateId: 'tpl',
        structure: SECTIONS,
        assignmentId: 'a1',
        targetKey: 'project:p1',
        kind: 'PROJECT',
        projectId: 'p1',
        month: '2027-03',
        status: 'APPROVED',
        dueOn: '2027-04-05',
        answers: { f_done: '<p>Level 3 handed over.</p>' },
        figures: { tasks: { opened: 1, finished: 2, overdue: 0, onTimePct: 100 }, milestones: { due: 0, finished: 0 }, health: { rag: 'GREEN', reasons: [] }, risks: [], meetings: { held: 0, openActions: 0 }, inspections: { done: 0, failedItems: 0 }, kpis: [], projectKpis: [] },
      },
    ],
  });
  await mem.store.saveSettings({ scopeKey: 'company:co-c', consolidationDay: 10, autoBuild: true, autoSend: false, autoById: null }, [{ kind: 'USER', userId: 'reader' }]);
  const now = () => new Date('2027-04-03T06:00:00Z');
  const setup = createSetupService({ store: mem.store, zone: 'Asia/Muscat', now });
  saveList = (rows) => mem.store.saveSettings({ scopeKey: 'company:co-c', consolidationDay: 10, autoBuild: true, autoSend: false, autoById: null }, rows);
  const management = createManagementService({
    store: mem.store,
    zone: 'Asia/Muscat',
    now,
    appUrl: 'https://tasks.contoso.test',
    mail: async (to) => void mails.push(to),
    notify: async () => undefined,
    files: createMemoryReportFileStore(),
  });
  app = await buildApp({ authService, tokenService, monthlyReports: { setup, management } } as unknown as AppDeps);
});
afterEach(() => app.close());

const url = (path: string) => `/api/v1/management-reports${path}`;

describe('management report routes', () => {
  it('an administrator builds; a person on the list reads it; everyone else gets 404', async () => {
    const admin = await bearer('admin', ['ADMIN']);
    const built = await app.inject({ method: 'POST', url: url('/build'), headers: admin, payload: { scopeKey: 'company:co-c', month: '2027-03' } });
    expect(built.statusCode).toBe(201);
    const id = built.json().data.id as string;
    expect(built.json().data).toMatchObject({ version: 1, summarySource: 'plain', state: 'DRAFT', can: { edit: true, approve: true, send: false } });

    const reader = await bearer('reader');
    // A draft is for administrators; once approved, the list reads it.
    expect((await app.inject({ method: 'GET', url: url(''), headers: reader })).json().data).toEqual([]);
    expect((await app.inject({ method: 'GET', url: url('/' + id), headers: reader })).statusCode).toBe(404);
    expect((await app.inject({ method: 'POST', url: url('/' + id + '/approve'), headers: reader, payload: { rev: 0 } })).statusCode).toBe(403);
    const approved = await app.inject({ method: 'POST', url: url('/' + id + '/approve'), headers: admin, payload: { rev: built.json().data.rev } });
    expect(approved.json().data).toMatchObject({ state: 'APPROVED', approvedBy: 'Acme admin', can: { edit: false, approve: false, send: true } });
    const cards = await app.inject({ method: 'GET', url: url('/overview?scopeKey=company:co-c&month=2027-03'), headers: admin });
    expect(cards.json().data).toMatchObject({ expected: 1, projects: 1, departments: 0, submitted: 1, pending: 0, overdue: 0, approved: 1, percent: 100 });
    expect((await app.inject({ method: 'GET', url: url('/overview?scopeKey=company:co-c&month=2027-03'), headers: reader })).statusCode).toBe(403);
    expect((await app.inject({ method: 'GET', url: url(''), headers: reader })).json().data.map((r: { id: string }) => r.id)).toEqual([id]);
    expect((await app.inject({ method: 'GET', url: url(`/${id}`), headers: reader })).json().data.content.projects[0].name).toBe('Contoso HQ');
    expect((await app.inject({ method: 'GET', url: url(`/${id}/versions`), headers: reader })).json().data).toHaveLength(1);

    for (const [who, roles] of [
      ['member', ['EMPLOYEE']],
      ['mgrF', ['MANAGER']],
    ] as const) {
      const h = await bearer(who, [...roles]);
      // Another company's Manager passes the role guard, and the report doesn't exist for them.
      const hidden = who === 'mgrF' ? 404 : 403;
      for (const path of [`/${id}`, `/${id}/versions`]) expect((await app.inject({ method: 'GET', url: url(path), headers: h })).statusCode, `${who} ${path}`).toBe(404);
      expect((await app.inject({ method: 'GET', url: url(''), headers: h })).json().data).toEqual([]);
      // Administrators' writes: refused (the admin class) before anything is read.
      expect((await app.inject({ method: 'POST', url: url('/build'), headers: h, payload: { scopeKey: 'company:co-c', month: '2027-03' } })).statusCode).toBe(403);
      expect((await app.inject({ method: 'PUT', url: url(`/${id}/summary`), headers: h, payload: { summary: {} } })).statusCode).toBe(hidden);
      expect((await app.inject({ method: 'POST', url: url(`/${id}/summary/regenerate`), headers: h, payload: { lang: 'ar' } })).statusCode).toBe(hidden);
    }
    const client = await bearer('cl', ['CLIENT']);
    for (const path of ['', `/${id}`]) expect([403, 404]).toContain((await app.inject({ method: 'GET', url: url(path), headers: client })).statusCode);
  });

  it('the summary is edited and regenerated by an administrator', async () => {
    const admin = await bearer('admin', ['ADMIN']);
    const id = (await app.inject({ method: 'POST', url: url('/build'), headers: admin, payload: { scopeKey: 'company:co-c', month: '2027-03' } })).json().data.id as string;
    const edit = await app.inject({ method: 'PUT', url: url(`/${id}/summary`), headers: admin, payload: { summary: { highlights: [{ text: 'A good month.', source: { kind: 'project', id: 'p1' } }] } } });
    expect(edit.statusCode).toBe(200);
    expect(edit.json().data.summarySource).toBe('edited');
    const regen = await app.inject({ method: 'POST', url: url(`/${id}/summary/regenerate`), headers: admin, payload: { lang: 'ar' } });
    expect(regen.statusCode).toBe(200);
    expect(regen.json().data).toMatchObject({ summarySource: 'plain', summaryLang: 'ar' });
    expect((await app.inject({ method: 'POST', url: url(`/${id}/summary/regenerate`), headers: admin, payload: { lang: 'fr' } })).statusCode).toBe(400);
  });

  it('nothing to put together is a 409 with words; a foreign company is 404', async () => {
    const admin = await bearer('admin', ['ADMIN']);
    const none = await app.inject({ method: 'POST', url: url('/build'), headers: admin, payload: { scopeKey: 'company:co-c', month: '2027-02' } });
    expect(none.statusCode).toBe(409);
    expect(translateText(none.json().error.message, 'ar')).not.toMatch(/[A-Za-z]/);
    expect((await app.inject({ method: 'POST', url: url('/build'), headers: admin, payload: { scopeKey: 'company:nope', month: '2027-03' } })).statusCode).toBe(404);
  });

  it('the PDF: a person on the list downloads it; everyone else gets 404', async () => {
    const admin = await bearer('admin', ['ADMIN']);
    const id = (await app.inject({ method: 'POST', url: url('/build'), headers: admin, payload: { scopeKey: 'company:co-c', month: '2027-03' } })).json().data.id as string;
    await app.inject({ method: 'POST', url: url(`/${id}/approve`), headers: admin, payload: { rev: 0 } });
    for (const h of [admin, await bearer('reader')]) {
      const res = await app.inject({ method: 'GET', url: url(`/${id}/pdf`), headers: h });
      expect(res.statusCode).toBe(200);
      expect(res.headers['content-type']).toBe('application/pdf');
      expect(res.headers['content-disposition']).toMatch(/^attachment; filename=".+\.pdf"$/);
      expect(res.headers['cache-control']).toBe('no-store');
      expect(res.rawPayload.subarray(0, 5).toString()).toBe('%PDF-');
    }
    for (const [who, roles] of [
      ['member', ['EMPLOYEE']],
      ['mgrF', ['MANAGER']],
    ] as const)
      expect((await app.inject({ method: 'GET', url: url(`/${id}/pdf`), headers: await bearer(who, [...roles]) })).statusCode, who).toBe(404);
    expect([403, 404]).toContain((await app.inject({ method: 'GET', url: url(`/${id}/pdf`), headers: await bearer('cl', ['CLIENT']) })).statusCode);
    expect((await app.inject({ method: 'GET', url: url('/nope/pdf'), headers: admin })).statusCode).toBe(404);
  });

  it('a company Manager: builds, edits, asks for the approval and sends their company’s; never approves or builds All companies', async () => {
    const mgr = await bearer('mgr', ['MANAGER']);
    const admin = await bearer('admin', ['ADMIN']);
    const post = (path: string, headers: Record<string, string>, payload?: object) => app.inject({ method: 'POST', url: url(path), headers, ...(payload ? { payload } : {}) });
    expect((await app.inject({ method: 'GET', url: url('/overview?scopeKey=company:co-c&month=2027-03'), headers: mgr })).statusCode).toBe(200);
    expect((await post('/build', mgr, { scopeKey: 'all', month: '2027-03' })).statusCode).toBe(403);
    const built = await post('/build', mgr, { scopeKey: 'company:co-c', month: '2027-03' });
    expect(built.statusCode).toBeLessThan(300);
    const { id, rev } = built.json().data as { id: string; rev: number };
    const noted = await app.inject({ method: 'PUT', url: url(`/${id}/notes`), headers: mgr, payload: { note: 'Read page 4.', rev } });
    expect(noted.statusCode).toBe(200);
    expect((await post(`/${id}/approve`, mgr, { rev: noted.json().data.rev })).statusCode).toBe(403);
    expect((await post(`/${id}/ask-approval`, mgr)).statusCode).toBe(200);
    const again = await post(`/${id}/ask-approval`, mgr);
    expect([again.statusCode, again.json().error.code]).toEqual([409, 'ALREADY_ASKED']);
    expect(translateText(again.json().error.message, 'ar')).not.toMatch(/[A-Za-z]/);
    expect((await post(`/${id}/ask-approval`, await bearer('reader'))).statusCode).toBe(403);
    await post(`/${id}/approve`, admin, { rev: noted.json().data.rev });
    expect((await app.inject({ method: 'GET', url: url(`/${id}/distribution`), headers: mgr })).json().data.people).toHaveLength(1);
    expect((await post(`/${id}/send`, mgr)).json().data).toMatchObject({ recipients: 1 });
  });

  it('Send to management: nobody who only reads it; nobody on the list is a 409 with words', async () => {
    const admin = await bearer('admin', ['ADMIN']);
    const id = (await app.inject({ method: 'POST', url: url('/build'), headers: admin, payload: { scopeKey: 'company:co-c', month: '2027-03' } })).json().data.id as string;
    expect((await app.inject({ method: 'POST', url: url(`/${id}/send`), headers: await bearer('reader') })).statusCode).toBe(403);
    const early = await app.inject({ method: 'POST', url: url(`/${id}/send`), headers: admin });
    expect([early.statusCode, early.json().error.code]).toEqual([409, 'NOT_APPROVED']);
    expect(translateText(early.json().error.message, 'ar')).not.toMatch(/[A-Za-z]/);
    await app.inject({ method: 'POST', url: url(`/${id}/approve`), headers: admin, payload: { rev: 0 } });
    const preview = await app.inject({ method: 'GET', url: url(`/${id}/distribution`), headers: admin });
    expect(preview.json().data).toMatchObject({ version: 1, people: [{ email: 'reader@contoso.test', role: 'TO', via: 'LINK' }], skipped: [] });
    expect((await app.inject({ method: 'GET', url: url(`/${id}/distribution`), headers: await bearer('reader') })).statusCode).toBe(403);
    // The Send confirm's count: administrators only, the same list Send uses.
    expect((await app.inject({ method: 'GET', url: url(`/${id}`), headers: admin })).json().data.recipientCount).toBe(1);
    expect((await app.inject({ method: 'GET', url: url(`/${id}`), headers: await bearer('reader') })).json().data).not.toHaveProperty('recipientCount');
    const sent = await app.inject({ method: 'POST', url: url(`/${id}/send`), headers: admin });
    expect(sent.statusCode).toBe(200);
    expect(sent.json().data).toMatchObject({ version: 1, recipients: 1, emailed: 1, failed: 0 });
    expect(mails).toEqual(['reader@contoso.test']);
    await saveList([]);
    const none = await app.inject({ method: 'POST', url: url(`/${id}/send`), headers: admin });
    expect(none.statusCode).toBe(409);
    expect(none.json().error.code).toBe('NO_RECIPIENTS');
    expect(translateText(none.json().error.message, 'ar')).not.toMatch(/[A-Za-z]/);
    expect(mails).toHaveLength(1);
  });
});
