import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { buildApp, type AppDeps } from '../../app';
import { createTokenService } from '../auth/token-service';
import { createAuthService } from '../auth/auth-service';
import { translateText } from '../../lib/server-i18n';
import { createSetupService } from './setup-service';
import { createMemoryReportStore } from './memory-report-store';
import { createMemoryReportFileStore } from './report-files';
import { createReportService } from './report-service';
import type { FiguresSource } from './report-figures';
import type { TemplateSection } from './template-rules';

const tokenService = createTokenService({
  accessSecret: 'mr5-access',
  refreshSecret: 'mr5-refresh',
  accessTtl: 900,
  refreshTtl: 1000,
  refreshStore: { async save() {}, async findValid() { return null; }, async revoke() {}, async revokeAllForUser() {} },
});
const authService = createAuthService({
  users: { async findByIdentifier() { return null; }, async findById() { return null; }, async applyFailedAttempt() {}, async resetFailedAttempts() {} },
  maxAttempts: 5,
});
const bearer = async (id: string, roles: string[] = ['EMPLOYEE']) => ({ authorization: `Bearer ${(await tokenService.issueTokens({ id, roles })).accessToken}` });

const SECTIONS: TemplateSection[] = [
  {
    id: 's_main',
    title: 'Progress',
    fields: [
      { id: 'f_done', type: 'LONG_TEXT', label: 'What was achieved', required: true },
      { id: 'f_files', type: 'FILE', label: 'Photos', required: false },
    ],
  },
];
const PDF = '%PDF-1.7\n%demo report\n';
const multipart = (fieldId: string | null, name = 'site.pdf', type = 'application/pdf', content = PDF) => {
  const boundary = '----mr5test';
  const parts = [
    ...(fieldId !== null ? [`--${boundary}\r\nContent-Disposition: form-data; name="fieldId"\r\n\r\n${fieldId}\r\n`] : []),
    `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\nContent-Type: ${type}\r\n\r\n${content}\r\n`,
    `--${boundary}--\r\n`,
  ];
  return { payload: parts.join(''), headers: { 'content-type': `multipart/form-data; boundary=${boundary}` } };
};

const figures: FiguresSource = {
  async projectMonth() {
    return { tasks: { opened: 1, finished: 1, overdue: 0, onTimePct: 100 }, milestones: { due: 0, finished: 0 }, health: { rag: 'GREEN', reasons: [] }, risks: [], meetings: { held: 0, openActions: 0 }, inspections: { done: 0, failedItems: 0 }, kpis: [], projectKpis: [] };
  },
  async departmentMonth() {
    return null;
  },
};

let app: Awaited<ReturnType<typeof buildApp>>;
let files: ReturnType<typeof createMemoryReportFileStore>;
let mem: ReturnType<typeof createMemoryReportStore>;
beforeEach(async () => {
  mem = createMemoryReportStore({
    companies: [{ id: 'co-c', name: 'Contoso', active: true }],
    projects: [{ id: 'p1', code: 'CHQ', name: 'Contoso HQ', live: true, companyIds: ['co-c'], managerIds: ['sub'] }],
    people: [
      { id: 'sub', name: 'Amal Haddad', active: true, client: false },
      { id: 'sub2', name: 'Sara Nasser', active: true, client: false },
      { id: 'rev', name: 'Omar Said', active: true, client: false },
      { id: 'member', name: 'Ali Member', active: true, client: false },
    ],
    managers: { 'co-c': ['mgr'] },
    templates: [{ id: 'tpl', name: 'Contoso monthly', sections: SECTIONS }],
    reports: [{ id: 'mar', templateId: 'tpl', assignmentId: '', targetKey: 'project:p1', kind: 'PROJECT', projectId: 'p1', month: '2027-03', structure: SECTIONS, openedOn: '2027-03-20', dueOn: '2027-04-05' }],
  });
  const a = await mem.store.createAssignment(
    { templateId: 'tpl', openDay: 20, dueDay: 5, startMonth: '2027-01', active: true, reviewManagers: false, targets: [{ kind: 'PROJECT', id: 'p1', targetKey: 'project:p1' }], submitterIds: ['sub', 'sub2'], reviewerIds: ['rev'] },
    'admin',
  );
  mem.patchReport('mar', { assignmentId: a.id });
  files = createMemoryReportFileStore();
  const now = () => new Date('2027-03-25T06:00:00Z');
  const setup = createSetupService({ store: mem.store, zone: 'Asia/Muscat', now });
  const reports = createReportService({ store: mem.store, figures, files, zone: 'Asia/Muscat', now });
  app = await buildApp({ authService, tokenService, monthlyReports: { setup, reports } } as unknown as AppDeps);
});
afterEach(() => app.close());

const url = (path: string) => `/api/v1/monthly-reports${path}`;

describe('monthly report routes', () => {
  it('a writer saves, uploads a file and reads it back through the route (private headers)', async () => {
    const h = await bearer('sub');
    const view = await app.inject({ method: 'GET', url: url('/mar'), headers: h });
    expect(view.statusCode).toBe(200);
    expect(view.json().data).toMatchObject({ report: { id: 'mar', status: 'PENDING', name: 'Contoso HQ' }, can: { edit: true, submit: true }, figuresNote: { kind: 'running', upTo: '2027-03-25' } });

    const up = await app.inject({ method: 'POST', url: url('/mar/files'), headers: { ...h, ...multipart('f_files').headers }, payload: multipart('f_files').payload });
    expect(up.statusCode).toBe(201);
    const fileId = up.json().data.id as string;
    expect([...files.files.keys()][0]).toMatch(/^reports\//);

    const got = await app.inject({ method: 'GET', url: url(`/mar/files/${fileId}`), headers: await bearer('rev') });
    expect(got.statusCode).toBe(200);
    expect(got.body).toBe(PDF);
    expect(got.headers['content-type']).toBe('application/pdf');
    expect(got.headers['x-content-type-options']).toBe('nosniff');
    expect(got.headers['cache-control']).toBe('no-store');

    const saved = await app.inject({ method: 'PUT', url: url('/mar/answers'), headers: h, payload: { answers: { f_done: '<p>Done</p>', f_files: [fileId] }, version: 0 } });
    expect(saved.statusCode).toBe(200);
    expect(saved.json().data).toMatchObject({ version: 1, status: 'DRAFT' });
    const stale = await app.inject({ method: 'PUT', url: url('/mar/answers'), headers: h, payload: { answers: {}, version: 0 } });
    expect(stale.statusCode).toBe(409);
    expect(stale.json().error.code).toBe('REPORT_VERSION');

    const del = await app.inject({ method: 'DELETE', url: url(`/mar/files/${fileId}`), headers: h });
    expect(del.statusCode).toBe(204);
    expect(files.files.size).toBe(0);

    // The field may also come in the query string.
    const byQuery = await app.inject({ method: 'POST', url: url('/mar/files?fieldId=f_files'), headers: { ...h, ...multipart(null).headers }, payload: multipart(null).payload });
    expect(byQuery.statusCode).toBe(201);
    expect(byQuery.json().data.fieldId).toBe('f_files');
  });

  it('a second writer gets 409 with the holder, and can take the lock over', async () => {
    await app.inject({ method: 'POST', url: url('/mar/lock'), headers: await bearer('sub'), payload: {} });
    const h2 = await bearer('sub2');
    const res = await app.inject({ method: 'POST', url: url('/mar/lock'), headers: h2, payload: {} });
    expect(res.statusCode).toBe(409);
    expect(res.json().error).toMatchObject({ code: 'REPORT_LOCKED', message: 'Amal Haddad is editing this report right now.', details: { holder: { id: 'sub', name: 'Amal Haddad' }, until: '2027-03-25T06:05:00.000Z' } });
    const took = await app.inject({ method: 'POST', url: url('/mar/lock'), headers: h2, payload: { takeOver: true } });
    expect(took.statusCode).toBe(200);
    expect(took.json().data.holder).toEqual({ id: 'sub2', name: 'Sara Nasser' });
  });

  it('submit names the missing fields; a reviewer comments (201) and the history lists it', async () => {
    const h = await bearer('sub');
    const sub = await app.inject({ method: 'POST', url: url('/mar/submit'), headers: h, payload: { version: 0 } });
    expect(sub.statusCode).toBe(400);
    expect(sub.json().error).toMatchObject({ message: 'Fill in these fields before you submit: What was achieved.', details: { missing: ['What was achieved'] } });
    const c = await app.inject({ method: 'POST', url: url('/mar/comments'), headers: await bearer('rev'), payload: { fieldId: 'f_done', body: 'Which floor?' } });
    expect(c.statusCode).toBe(201);
    const hist = await app.inject({ method: 'GET', url: url('/mar/history'), headers: h });
    expect(hist.json().data.map((e: { type: string; actorName: string }) => [e.type, e.actorName])).toEqual([['COMMENT', 'Omar Said']]);
    const approve = await app.inject({ method: 'POST', url: url('/mar/approve'), headers: await bearer('rev'), payload: { version: 0 } });
    expect(approve.statusCode).toBe(409);
  });

  it('approve and return carry the version the reviewer saw: missing → 400, older → 409 REPORT_VERSION', async () => {
    mem.patchReport('mar', { status: 'SUBMITTED', submittedById: 'sub', answers: { f_done: '<p>Done</p>' }, version: 3 });
    const h = await bearer('rev');
    expect((await app.inject({ method: 'POST', url: url('/mar/approve'), headers: h, payload: {} })).statusCode).toBe(400);
    expect((await app.inject({ method: 'POST', url: url('/mar/approve'), headers: h, payload: { version: 'x' } })).statusCode).toBe(400);
    const stale = await app.inject({ method: 'POST', url: url('/mar/return'), headers: h, payload: { reason: 'Please add the photos.', version: 2 } });
    expect(stale.statusCode).toBe(409);
    expect(stale.json().error).toMatchObject({ code: 'REPORT_VERSION', message: 'This report changed since you opened it. Reload it to read the latest copy, then try again.' });
    const ok = await app.inject({ method: 'POST', url: url('/mar/return'), headers: h, payload: { reason: 'Please add the photos.', version: 3 } });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().data.report.status).toBe('RETURNED');
  });

  it('a project member who is not on the assignment gets 404 everywhere; so does a company Manager not on it', async () => {
    const up = await app.inject({ method: 'POST', url: url('/mar/files'), headers: { ...(await bearer('sub')), ...multipart('f_files').headers }, payload: multipart('f_files').payload });
    const fileId = up.json().data.id as string;
    const routes: Array<[string, string, unknown?]> = [
      ['GET', '/mar'],
      ['GET', '/mar/history'],
      ['GET', `/mar/files/${fileId}`],
      ['DELETE', `/mar/files/${fileId}`],
      ['GET', '/trends?target=project:p1&key=f_done'],
      ['PUT', '/mar/answers', { answers: {}, version: 0 }],
      ['POST', '/mar/lock', {}],
      ['POST', '/mar/submit', {}],
      ['POST', '/mar/recall', {}],
      ['POST', '/mar/start-review', {}],
      ['POST', '/mar/return', { reason: 'Not good' }],
      ['POST', '/mar/approve', {}],
      ['POST', '/mar/reopen', { reason: 'Again please' }],
      ['POST', '/mar/comments', { body: 'Hello' }],
    ];
    for (const [who, roles] of [
      ['member', ['EMPLOYEE']],
      ['mgr', ['MANAGER']],
    ] as const) {
      const h = await bearer(who, [...roles]);
      for (const [method, path, payload] of routes) {
        const res = await app.inject({ method: method as 'GET', url: url(path), headers: h, ...(payload !== undefined ? { payload: payload as object } : {}) });
        expect(res.statusCode, `${who} ${method} ${path}`).toBe(404);
      }
      const upload = await app.inject({ method: 'POST', url: url('/mar/files'), headers: { ...h, ...multipart('f_files').headers }, payload: multipart('f_files').payload });
      expect(upload.statusCode, `${who} upload`).toBe(404);
      expect((await app.inject({ method: 'GET', url: url(''), headers: h })).json().data).toEqual([]);
      expect((await app.inject({ method: 'GET', url: url('/access'), headers: h })).json().data).toEqual({ submitter: false, reviewer: false, distribution: false, admin: false, manages: who === 'mgr' ? [{ id: expect.any(String), name: expect.any(String) }] : [] });
    }
    expect(files.files.size).toBe(1);
  });

  it('clients are refused on every report route', async () => {
    const h = await bearer('cl', ['CLIENT']);
    for (const path of ['/access', '', '/mar', '/mar/history', '/trends?target=project:p1&key=f_done']) {
      const res = await app.inject({ method: 'GET', url: url(path), headers: h });
      expect([403, 404], path).toContain(res.statusCode);
    }
  });

  it('the refusals read in Arabic too', () => {
    expect(translateText('Amal Haddad is editing this report right now.', 'ar')).toBe('يقوم Amal Haddad بتعديل هذا التقرير الآن.');
    expect(translateText('Approval opens on 2027-04-02.', 'ar')).toBe('يبدأ الاعتماد في 2027-04-02.');
    expect(translateText('Fill in these fields before you submit: Cost, Photos.', 'ar')).toBe('املأ هذه الحقول قبل التقديم: Cost, Photos.');
    expect(translateText('“Cost” must be a number.', 'ar')).toBe('يجب أن يكون «Cost» رقمًا.');
    expect(translateText('Someone saved a newer copy of this report. Open it again to see the changes.', 'ar')).not.toMatch(/[A-Za-z]/);
    expect(translateText('This report changed since you opened it. Reload it to read the latest copy, then try again.', 'ar')).not.toMatch(/[A-Za-z]/);
    expect(translateText('Reload the report and try again.', 'ar')).not.toMatch(/[A-Za-z]/);
  });
});
