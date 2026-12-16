import { describe, it, expect } from 'vitest';
import { buildApp } from '../../app';
import { createTokenService } from '../auth/token-service';
import { createAuthService } from '../auth/auth-service';
import { inspectPdf } from '../../lib/pdf-inspect';
import type { HealthExtras } from '../project-health/health-extras';
import type { HealthExtrasLoader } from '../project-health/health-extras-loader';
import { solidPng } from '../../lib/test-images';
import { createManagementService } from './management-service';
import { parseManagementFilters } from './management-routes';
import { fakeManagementSource, fakeWorkloadFor, type FakeManagementData } from './management-source.fixture';

const NOW = new Date('2026-10-27T06:00:00.000Z');
const DATA: FakeManagementData = {
  users: [
    { id: 'sara', name: 'Sara Ahmed' },
    { id: 'omar', name: 'Omar Ahmed' },
    { id: 'zara', name: 'Zara Ahmed' },
  ],
  projects: [
    { id: 'rig', name: 'Rig Inspection Portal', status: 'ACTIVE', managerId: 'sara', members: ['zara'] },
    { id: 'mico', name: 'MICO360 Platform', status: 'ACTIVE', ownerId: 'omar' },
    { id: 'arab', name: 'مشروع الحفر', status: 'PLANNING', ownerId: 'omar' },
  ],
  tasks: [
    { id: 'r1', projectId: 'rig', title: 'Handover', due: '2026-10-24', milestone: true, assignees: ['zara'] },
    { id: 'c1', projectId: 'rig', formId: 'F1', due: '2026-10-22', assignees: ['zara'] },
    { id: 'c2', projectId: 'rig', formId: 'F1', due: '2026-10-23', assignees: ['zara'] },
    { id: 'c3', projectId: 'rig', formId: 'F1', due: '2026-10-26', assignees: ['zara'] },
    { id: 'm1', projectId: 'mico', due: '2026-10-26', assignees: ['omar'], createdAt: '2026-10-20T08:00:00.000Z' },
  ],
  inspections: [
    {
      id: 'in1',
      projectId: 'rig',
      formId: 'F1',
      title: 'Rig daily check',
      finishedAt: '2026-10-20T08:00:00.000Z',
      passed: 8,
      failed: 2,
      failedItems: ['valve'],
      structure: { sections: [{ id: 's', title: 'S', items: [{ id: 'valve', kind: 'CHECK', label: 'Valve sealed' }] }] },
    },
  ],
  actions: [{ id: 'a1', projectId: 'rig', assigneeId: 'zara', due: '2026-10-20', meetingId: 'mt1', description: 'Order hoses' }],
};

const tokenService = createTokenService({
  accessSecret: 'mgmt-access',
  refreshSecret: 'mgmt-refresh',
  accessTtl: 900,
  refreshTtl: 1000,
  refreshStore: { async save() {}, async findValid() { return null; }, async revoke() {}, async revokeAllForUser() {} },
});
const auth = async (id: string, roles: string[]) => ({ authorization: `Bearer ${(await tokenService.issueTokens({ id, roles })).accessToken}` });

async function makeApp(opts: { pdfsPerMinute?: number; readsPerMinute?: number } = {}, data: FakeManagementData = DATA, extra: Record<string, unknown> = {}, healthExtras?: HealthExtrasLoader) {
  const authService = createAuthService({
    users: { async findByIdentifier() { return null; }, async findById() { return null; }, async applyFailedAttempt() {}, async resetFailedAttempts() {} },
    maxAttempts: 5,
  });
  const service = createManagementService({
    source: fakeManagementSource(data),
    workload: fakeWorkloadFor(data),
    settings: { companyWeekStart: async () => 0, workingHours: async () => ({ days: [0, 1, 2, 3, 4] }), dailyLimit: async () => 5 },
    timeZone: 'Asia/Muscat',
    now: () => NOW,
    ...(healthExtras ? { healthExtras } : {}),
  });
  return buildApp({
    authService,
    tokenService,
    management: { service, timeZone: 'Asia/Muscat', userName: async (id) => ({ admin: 'Aisha Khan', sara: 'Sara Ahmed' } as Record<string, string>)[id] ?? null, ...opts },
    ...extra,
  });
}

describe('parseManagementFilters: the filters as the page puts them in the address', () => {
  it('reads projects, owner, statuses and weeks, with the defaults', () => {
    expect(parseManagementFilters({})).toEqual({ projectIds: [], ownerId: null, statuses: ['PLANNING', 'ACTIVE', 'ON_HOLD'], weeks: 12 });
    expect(parseManagementFilters({ projectIds: 'a,b,a', ownerId: 'u1', status: 'ACTIVE,ARCHIVED', weeks: '26' })).toEqual({ projectIds: ['a', 'b'], ownerId: 'u1', statuses: ['ACTIVE', 'ARCHIVED'], weeks: 26 });
    expect(parseManagementFilters({ status: '' }).statuses).toEqual(['PLANNING', 'ACTIVE', 'ON_HOLD']);
  });

  it('refuses anything else in plain words (400)', () => {
    for (const q of [{ weeks: '13' }, { status: 'ACTIVE,DONE' }, { projectIds: 'a b' }, { ownerId: '<x>' }, { projectIds: Array.from({ length: 101 }, (_, i) => `p${i}`).join(',') }]) {
      expect(() => parseManagementFilters(q), JSON.stringify(q).slice(0, 40)).toThrow(expect.objectContaining({ status: 400 }));
    }
  });
});

describe('Management routes', () => {
  it('signed out: 401 everywhere', async () => {
    const app = await makeApp();
    for (const url of ['/api/v1/management/access', '/api/v1/management/overview', '/api/v1/management/items?metric=late-tasks', '/api/v1/management/overview.pdf']) {
      expect((await app.inject({ method: 'GET', url })).statusCode, url).toBe(401);
    }
  });

  it('access: an admin sees everything, a runner theirs, anyone else is told no (and gets 403 from the rest)', async () => {
    const app = await makeApp();
    const get = async (url: string, who: Record<string, string>) => app.inject({ method: 'GET', url, headers: who });
    expect((await get('/api/v1/management/access', await auth('admin', ['ADMIN']))).json().data).toEqual({ allowed: true, scope: 'ALL' });
    expect((await get('/api/v1/management/access', await auth('sara', ['EMPLOYEE']))).json().data).toEqual({ allowed: true, scope: 'RUN' });
    const zara = await auth('zara', ['EMPLOYEE']);
    expect((await get('/api/v1/management/access', zara)).json().data).toEqual({ allowed: false, scope: null });
    for (const url of ['/api/v1/management/overview', '/api/v1/management/items?metric=late-tasks', '/api/v1/management/overview.pdf']) {
      expect((await get(url, zara)).statusCode, url).toBe(403);
    }
  });

  it('overview: an admin gets every project; a runner only theirs — another project’s id is left out of the filters', async () => {
    const app = await makeApp();
    const admin = await app.inject({ method: 'GET', url: '/api/v1/management/overview?weeks=4', headers: await auth('admin', ['ADMIN']) });
    expect(admin.statusCode).toBe(200);
    expect(admin.json().data.projects.map((p: { id: string }) => p.id)).toEqual(['rig', 'mico', 'arab']);
    expect(admin.json().data.trends).toHaveLength(4);
    const sara = await auth('sara', ['EMPLOYEE']);
    const mine = await app.inject({ method: 'GET', url: '/api/v1/management/overview', headers: sara });
    expect(mine.json().data.projects.map((p: { id: string }) => p.id)).toEqual(['rig']);
    const theirs = await app.inject({ method: 'GET', url: '/api/v1/management/overview?projectIds=rig,mico', headers: sara });
    expect(theirs.statusCode).toBe(200);
    expect(theirs.json().data.filters.projectIds).toEqual(['rig']);
    expect(theirs.json().data.projects.map((p: { id: string }) => p.id)).toEqual(['rig']);
    expect(theirs.body).not.toContain('MICO360 Platform');
    // The PDF follows the same filters (the project left out isn't named in it either).
    expect((await app.inject({ method: 'GET', url: '/api/v1/management/overview.pdf?projectIds=rig,mico', headers: sara })).statusCode).toBe(200);
    expect((await app.inject({ method: 'GET', url: '/api/v1/management/overview?weeks=5', headers: sara })).statusCode).toBe(400);
  });

  it('Arabic version: the health reasons in the reader’s language (X-Lang); English untouched', async () => {
    const app = await makeApp();
    const headers = await auth('admin', ['ADMIN']);
    const en = (await app.inject({ method: 'GET', url: '/api/v1/management/overview', headers })).json().data.projects;
    const ar = (await app.inject({ method: 'GET', url: '/api/v1/management/overview', headers: { ...headers, 'x-lang': 'ar' } })).json().data.projects;
    const enTexts = en.flatMap((p: { reasons: { text: string }[] }) => p.reasons.map((r) => r.text));
    const arTexts = ar.flatMap((p: { reasons: { text: string }[] }) => p.reasons.map((r) => r.text));
    expect(arTexts).toHaveLength(enTexts.length);
    expect(arTexts.some((x: string, i: number) => x !== enTexts[i] && /[\u0600-\u06FF]/.test(x))).toBe(true);
    const list = (await app.inject({ method: 'GET', url: '/api/v1/management/items?metric=projects', headers: { ...headers, 'x-lang': 'ar' } })).json().data.rows;
    expect(list.some((r: { detail?: string }) => /[\u0600-\u06FF]/.test(r.detail ?? ''))).toBe(true);
  });

  it('items: the list behind a number, only inside the caller’s scope', async () => {
    const app = await makeApp();
    const sara = await auth('sara', ['EMPLOYEE']);
    const missing = await app.inject({ method: 'GET', url: '/api/v1/management/items?metric=missing-checks&projectId=rig', headers: sara });
    expect(missing.statusCode).toBe(200);
    expect(missing.json().data).toMatchObject({ metric: 'missing-checks', total: 3, title: 'Missing checks · Rig Inspection Portal' });
    // Omar's late task is in MICO, which Sara doesn't run: asked for by its project it is a 404,
    // and asked for as Omar's late work it is simply not there.
    expect((await app.inject({ method: 'GET', url: '/api/v1/management/items?metric=late-tasks&projectId=mico', headers: sara })).statusCode).toBe(404);
    expect((await app.inject({ method: 'GET', url: '/api/v1/management/items?metric=late-tasks&personId=omar', headers: sara })).json().data.rows).toEqual([]);
    // In the page's filters it is left out (the list is of their own projects), never shown.
    const filtered = await app.inject({ method: 'GET', url: '/api/v1/management/items?metric=late-tasks&projectIds=mico', headers: sara });
    expect(filtered.statusCode).toBe(200);
    expect(filtered.body).not.toContain('"mico"');
    expect((await app.inject({ method: 'GET', url: '/api/v1/management/items?metric=nope', headers: sara })).statusCode).toBe(400);
    expect((await app.inject({ method: 'GET', url: '/api/v1/management/items', headers: sara })).statusCode).toBe(400);
  });

  it('PDF: a branded download named by the server, with the filters in words, the marks as words, and page numbers', async () => {
    const app = await makeApp();
    const res = await app.inject({ method: 'GET', url: '/api/v1/management/overview.pdf?weeks=4', headers: await auth('admin', ['ADMIN']) });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('application/pdf');
    expect(res.headers['content-disposition']).toBe('attachment; filename="management-overview-2026-10-27.pdf"');
    expect(res.headers['cache-control']).toBe('no-store');
    const text = inspectPdf(res.rawPayload).pages.flat().join('\n');
    // Each mark is one whole line, "•\u00A0Red" (a no-break space keeps the dot with its word; never "• Ambe" / "r").
    const lines = inspectPdf(res.rawPayload).pages.flat();
    for (const mark of ['•\u00A0Red', '•\u00A0Amber', '•\u00A0Green']) expect(lines, mark).toContain(mark);
    for (const s of [
      'Management overview',
      'All projects',
      'Projects: All · Owner: Anyone · Status: Planning, Active, On hold · Period: last 4 weeks (4 Oct – 27 Oct 2026)',
      'Printed 27 Oct 2026, 10:00 by Aisha Khan', // tpdf: 1.23.11 footer words (was "Generated … (zone) by …")
      'Project health',
      'Rig Inspection Portal',
      'Milestone “Handover” is 3 days late',
      'R1 · Handover', // 1.22.3: the next milestone by its number
      'مشروع الحفر',
      'Inspections',
      'Valve sealed',
      'People and workload',
      'Zara Ahmed',
      'Trends',
      'Page 1 of',
    ]) {
      // tpdf: 1.23.11 — the portrait page wraps long names inside their cells, so line breaks are ignored here.
      expect(text.replace(/\s+/g, ''), s).toContain(s.replace(/\s+/g, ''));
    }
  });

  it('1.23.5 PDF: the one rule’s new reasons, and completion “by weight” for a project that counts so', async () => {
    const extras: HealthExtrasLoader = async (ids) =>
      new Map(
        ids
          .filter((id) => id === 'rig')
          .map((id) => [id, { projectId: id, completion: { mode: 'WEIGHT', pct: 44, countPct: 38, weightPct: 44 }, ragFacts: { blockedLong: 2, workload: { name: 'Bilal Ahmed', count: 9, openTotal: 12, pct: 75 } } } as unknown as HealthExtras]),
      );
    const app = await makeApp({}, DATA, {}, extras);
    const res = await app.inject({ method: 'GET', url: '/api/v1/management/overview.pdf', headers: await auth('admin', ['ADMIN']) });
    const text = inspectPdf(res.rawPayload).pages.flat().join(' ');
    for (const s of ['44% by weight', '2 tasks blocked for over 7 days', 'Bilal Ahmed holds 9 of 12 open tasks (75%)']) expect(text, s).toContain(s);
  });

  it('PDF: tasks waiting for approval, in all and per project, as on the page (owner, 30 Oct)', async () => {
    const waiting: FakeManagementData = { ...DATA, tasks: DATA.tasks.map((t) => (t.id === 'r1' || t.id === 'c1' ? { ...t, waitingSince: '2026-10-26T08:00:00.000Z' } : t.id === 'm1' ? { ...t, waitingSince: '2026-10-25T08:00:00.000Z' } : t)) };
    const app = await makeApp({}, waiting);
    const res = await app.inject({ method: 'GET', url: '/api/v1/management/overview.pdf', headers: await auth('admin', ['ADMIN']) });
    const lines = inspectPdf(res.rawPayload).pages.flat();
    const text = lines.join('\n');
    for (const s of ['Waiting for approval', 'In all: 3 tasks', 'Tasks finished but not approved yet by whoever runs the project. They don’t count as done until then.', 'Rig Inspection Portal (RIG)', 'MICO360 Platform (MICO)']) expect(text, s).toContain(s);
    // Most first: Rig (2) before MICO (1); after Project health, before Inspections.
    expect(text.indexOf('Rig Inspection Portal (RIG)', text.indexOf('In all: 3 tasks'))).toBeLessThan(text.indexOf('MICO360 Platform (MICO)', text.indexOf('In all: 3 tasks')));
    expect(text.indexOf('Project health')).toBeLessThan(text.indexOf('In all: 3 tasks'));
    expect(text.indexOf('In all: 3 tasks')).toBeLessThan(text.indexOf('Inspections'));
    // The waiting milestone isn't late (ruling 45): no "late" reason, and its line says it waits.
    expect(text).not.toContain('Milestone “Handover” is 3 days late');
    expect(text).toContain('(waiting for approval)');
    expect(text).not.toMatch(/Handover[^\n]*days late/);
    // None waiting: the section says so.
    const calm = await (await makeApp()).inject({ method: 'GET', url: '/api/v1/management/overview.pdf', headers: await auth('admin', ['ADMIN']) });
    expect(inspectPdf(calm.rawPayload).pages.flat().join('\n')).toContain('Nothing is waiting for approval.');
  });

  it('PDF: one project chosen is in the file name; a runner’s copy says it is their projects', async () => {
    const app = await makeApp();
    const res = await app.inject({ method: 'GET', url: '/api/v1/management/overview.pdf?projectIds=rig', headers: await auth('sara', ['EMPLOYEE']) });
    expect(res.headers['content-disposition']).toBe('attachment; filename="management-overview-rig-inspection-portal-2026-10-27.pdf"');
    const text = inspectPdf(res.rawPayload).pages.flat().join('\n');
    expect(text).toContain('Projects you run');
    expect(text).toContain('Projects: Rig Inspection Portal');
    expect(text).not.toContain('MICO360 Platform');
  });

  it('lists take the flags the page sends (a form’s inspections with a failure)', async () => {
    const app = await makeApp();
    const res = await app.inject({ method: 'GET', url: '/api/v1/management/items?metric=inspections&formId=F1&failed=1', headers: await auth('admin', ['ADMIN']) });
    expect(res.statusCode).toBe(200);
    expect(res.json().data.title).toBe('Inspections with a failure · Rig daily check');
    expect((await app.inject({ method: 'GET', url: '/api/v1/management/items?metric=inspections&failed=maybe', headers: await auth('admin', ['ADMIN']) })).statusCode).toBe(400);
  });

  it('the overview and its lists are limited per person a minute, generously (M-15)', async () => {
    const app = await makeApp({ readsPerMinute: 3 });
    const admin = await auth('admin', ['ADMIN']);
    const get = (url: string, who = admin) => app.inject({ method: 'GET', url, headers: who });
    expect((await get('/api/v1/management/overview')).statusCode).toBe(200);
    expect((await get('/api/v1/management/items?metric=late-tasks')).statusCode).toBe(200);
    expect((await get('/api/v1/management/overview')).statusCode).toBe(200);
    const fourth = await get('/api/v1/management/overview');
    expect(fourth.statusCode).toBe(429);
    expect(fourth.json().error.message).toMatch(/wait a moment/i);
    expect((await get('/api/v1/management/overview', await auth('sara', ['EMPLOYEE']))).statusCode).toBe(200);
    // The access check (the sidebar link) is never limited here.
    expect((await get('/api/v1/management/access')).statusCode).toBe(200);
  });

  it('PDF: limited per person a minute', async () => {
    const app = await makeApp({ pdfsPerMinute: 2 });
    const admin = await auth('admin', ['ADMIN']);
    const pdf = () => app.inject({ method: 'GET', url: '/api/v1/management/overview.pdf', headers: admin });
    expect((await pdf()).statusCode).toBe(200);
    expect((await pdf()).statusCode).toBe(200);
    const third = await pdf();
    expect(third.statusCode).toBe(429);
    expect(third.json().error.message).toMatch(/wait a moment/i);
    // Someone else still can.
    expect((await app.inject({ method: 'GET', url: '/api/v1/management/overview.pdf', headers: await auth('sara', ['EMPLOYEE']) })).statusCode).toBe(200);
  });
});

describe('Management PDF: the company (companies)', () => {
  it('one chosen project: its company; otherwise the picked (else the reader’s) company', async () => {
    const asked: unknown[] = [];
    const pdfBranding = {
      project: async (id: string) => { asked.push(['project', id]); return { companyName: 'Rig Co', logo: solidPng(215, 60) }; },
      scope: async (viewer: { id: string }, pick: string | null) => { asked.push(['scope', viewer.id, pick]); return { companyName: 'Alpha LLC', logo: null }; },
    };
    const app = await makeApp({}, DATA, { pdfBranding });
    const headers = await auth('admin', ['ADMIN']);
    const all = await app.inject({ method: 'GET', url: '/api/v1/management/overview.pdf', headers });
    // tpdf: 1.23.11 — the footer names the company on its own (was "Alpha LLC · MICO360 Tasks · …").
    const footer = (pdf: Buffer) => inspectPdf(pdf).lines.flat().filter((l) => l.artifact).map((l) => l.text);
    expect(footer(all.rawPayload)).toContain('Alpha LLC');
    const one = await app.inject({ method: 'GET', url: '/api/v1/management/overview.pdf?projectIds=rig', headers });
    expect(footer(one.rawPayload)).toContain('Rig Co');
    expect([...inspectPdf(one.rawPayload).objects.values()].some((d) => /\/Subtype \/Image/.test(d) && /\/Width 215\b/.test(d))).toBe(true);
    expect(asked).toEqual([['scope', 'admin', null], ['project', 'rig']]);
  });
});
