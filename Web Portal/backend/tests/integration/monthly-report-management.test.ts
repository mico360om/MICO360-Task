import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { Prisma } from '@prisma/client';
import { testPrisma } from './test-prisma';
import { batch4aWorld } from './batch4a-helpers';
import { createPrismaReportStore } from '../../src/modules/monthly-reports/prisma-report-store';
import { createManagementService } from '../../src/modules/monthly-reports/management-service';
import { createSetupService } from '../../src/modules/monthly-reports/setup-service';
import type { NewManagement } from '../../src/modules/monthly-reports/report-store';
import type { ManagementContent } from '../../src/modules/monthly-reports/consolidate';
import type { TemplateSection } from '../../src/modules/monthly-reports/template-rules';

// Requires a running MySQL / MariaDB (TEST_DATABASE_URL) with migrations applied.
// Monthly reports, the consolidated management reports on the database (21 Dec 2026): builds racing for the same scope
// and month take distinct version numbers, "only if changed" makes none for the same inputs, an AI answer never
// overwrites an edit, the summary cache keeps its first entry, and the automatic build on real rows makes version 1
// once, then version 2 after a reopen and re-approval (version 1 kept).
const prisma = testPrisma();
const w = batch4aWorld(prisma, 'MRM');
const store = createPrismaReportStore(prisma);
const SECTIONS: TemplateSection[] = [
  {
    id: 's1',
    title: 'Progress',
    fields: [
      { id: 'f_rev', type: 'MONEY', label: 'Revenue', required: false, better: 'HIGHER' },
      { id: 'f_done', type: 'LONG_TEXT', label: 'What was achieved', required: true },
    ],
  },
];
const FIGURES = { tasks: { opened: 4, finished: 5, overdue: 1, onTimePct: 80 }, milestones: { due: 2, finished: 1 }, health: { rag: 'GREEN', reasons: [] }, risks: [], meetings: { held: 3, openActions: 2 }, inspections: { done: 2, failedItems: 1 }, kpis: [], projectKpis: [], workload: { openTasks: 7, people: 2 } };
const u = Date.now().toString(36);
const scopeA = () => `company:${companyA}`;
const scopeB = () => `company:${companyB}`;
const testScope = `mrm-test-${u}`;

let companyA = '';
let companyB = '';
let projectId = '';
let templateId = '';
let assignmentId = '';
let reportId = '';
let adminId = '';
let readerId = '';
const hashes: string[] = [];
const claimedKeys: string[] = [];

const row = (over: Partial<NewManagement> = {}): NewManagement => ({
  scopeKey: testScope,
  companyId: null,
  month: '2027-03',
  content: { cover: { scopeName: 'Contoso' } },
  summary: null,
  summarySource: 'plain',
  summaryLang: 'en',
  inputsHash: 'a'.repeat(64),
  builtById: null,
  builtAuto: false,
  needsApproval: false,
  note: null,
  decisions: null,
  ...over,
});

beforeAll(async () => {
  await w.clean();
  adminId = (await w.user(true)).id;
  readerId = (await w.user()).id;
  projectId = (await w.project(adminId)).p.id;
  companyA = (await prisma.company.create({ data: { name: `Contoso MRM ${u}`, code: `CA${u.slice(-6)}` } })).id;
  companyB = (await prisma.company.create({ data: { name: `Fabrikam MRM ${u}`, code: `FB${u.slice(-6)}` } })).id;
  await prisma.projectCompany.createMany({ data: [{ projectId, companyId: companyA }, { projectId, companyId: companyB }] });
  // The named reader belongs to company A (a named person reads a company's report only while they belong to it).
  await prisma.companyMember.create({ data: { companyId: companyA, userId: readerId } });
  templateId = (await prisma.reportTemplate.create({ data: { name: `MRM Contoso monthly ${u}`, sections: SECTIONS as object[] } })).id;
  assignmentId = (await prisma.reportAssignment.create({ data: { templateId, startMonth: '2027-03' } })).id;
  reportId = (
    await prisma.monthlyReport.create({
      data: {
        assignmentId,
        targetKey: `project:${projectId}`,
        kind: 'PROJECT',
        projectId,
        month: '2027-03',
        templateId,
        templateVersion: 1,
        structure: SECTIONS as object[],
        status: 'APPROVED',
        openedOn: '2027-03-20',
        dueOn: '2027-04-05',
        answers: { f_rev: 1200, f_done: '<p>Level 3 handed over.</p>' },
        figures: FIGURES,
        figuresFinal: true,
        version: 2,
      },
    })
  ).id;
  await store.saveSettings({ scopeKey: `company:${companyA}`, consolidationDay: 10, autoBuild: true, autoSend: false, autoById: null }, [{ kind: 'USER', userId: readerId }]);
});

afterAll(async () => {
  await prisma.managementReport.deleteMany({ where: { scopeKey: { in: [testScope, scopeA(), scopeB(), 'all'] } } });
  await prisma.monthlySummaryCache.deleteMany({ where: { hash: { in: hashes } } });
  await prisma.reminderLog.deleteMany({ where: { dedupeKey: { in: claimedKeys } } });
  await prisma.reportDistribution.deleteMany({ where: { scopeKey: scopeA() } });
  await prisma.reportScopeSettings.deleteMany({ where: { scopeKey: scopeA() } });
  await prisma.monthlyReport.deleteMany({ where: { assignmentId } });
  await prisma.reportAssignment.deleteMany({ where: { id: assignmentId } });
  await prisma.reportTemplate.deleteMany({ where: { id: templateId } });
  await prisma.projectCompany.deleteMany({ where: { projectId } });
  await prisma.companyMember.deleteMany({ where: { companyId: { in: [companyA, companyB] } } });
  await prisma.company.deleteMany({ where: { id: { in: [companyA, companyB] } } });
  await w.clean();
  await prisma.$disconnect();
});

describe('the consolidated reports on the database', () => {
  it('builds racing for one scope and month take distinct versions; "only if changed" makes none for the same inputs', async () => {
    const made = await Promise.all([store.createManagement(row()), store.createManagement(row()), store.createManagement(row())]);
    expect(made.map((m) => m!.version).sort()).toEqual([1, 2, 3]);
    expect(await store.createManagement(row(), { onlyIfChanged: true })).toBeNull();
    const next = await store.createManagement(row({ inputsHash: 'b'.repeat(64), content: { cover: { scopeName: 'Contoso' }, kpis: [{ key: 'projects', value: 1 }] } }), { onlyIfChanged: true });
    expect(next).toMatchObject({ version: 4, inputsHash: 'b'.repeat(64), content: { kpis: [{ key: 'projects', value: 1 }] }, summary: null, summarySource: 'plain', summaryLang: 'en' });
    const listed = await store.managementReports({ scopeKeys: [testScope], month: '2027-03' });
    expect(listed.map((m) => m.version)).toEqual([4, 3, 2, 1]);
    expect(await store.managementReports({ scopeKeys: [] })).toEqual([]);
    // The lists read the cover only, the same on MySQL and MariaDB: Arabic, quotes and the AI's mark included.
    for (const [i, m] of listed.entries())
      await prisma.managementReport.update({ where: { id: m.id }, data: { content: { cover: { scopeName: 'شركة "كونتوسو" \\ 1', reports: 3, missing: 0 }, projects: ['x'.repeat(5000)] }, summary: i === 0 ? { highlights: [], aiOrigin: true } : Prisma.DbNull } });
    const whole = await store.managementReports({ ids: listed.map((m) => m.id) });
    expect(await store.managementMetas(listed.map((m) => m.id))).toEqual(
      whole.map(({ content, summary, ...m }) => ({ ...m, cover: (content as { cover: unknown }).cover, aiOrigin: (summary as { aiOrigin?: boolean } | null)?.aiOrigin === true })),
    );
    expect(whole[0]!.summary).toMatchObject({ aiOrigin: true });
    expect(await store.managementMetas([])).toEqual([]);
    expect((await store.managementReport(next!.id))!.id).toBe(next!.id);
  });

  it('the approval of a version is asked for once, never of an approved one (26 Dec 2026)', async () => {
    const [m, done] = [(await store.createManagement(row({ month: '2027-01', needsApproval: true })))!, (await store.createManagement(row({ month: '2027-01', needsApproval: true })))!];
    const at = new Date('2027-02-03T04:05:06.000Z');
    const asks = await Promise.all([store.askManagementApproval(m.id, readerId, at), store.askManagementApproval(m.id, adminId, at)]);
    expect(asks.filter(Boolean)).toHaveLength(1);
    const kept = (await store.managementReport(m.id))!;
    expect(kept).toMatchObject({ approvalAskedAt: at, approvalAskedById: asks[0] ? readerId : adminId, rev: m.rev });
    await store.approveManagement(done.id, done.rev, adminId, at);
    expect(await store.askManagementApproval(done.id, readerId, at)).toBe(false);
    expect((await store.approveManagement(m.id, kept.rev, adminId, at))!.approvalAskedAt).toEqual(at);
  });

  it('heads list the versions of some months without content; reports can be read for several months', async () => {
    const heads = (await store.managementHeads(['2027-03', '1999-01'])).filter((h) => h.scopeKey === testScope);
    expect(heads.map((h) => h.version).sort()).toEqual([1, 2, 3, 4]);
    expect(heads[0]).not.toHaveProperty('content');
    expect(heads[0]!.createdAt).toBeInstanceOf(Date);
    expect(await store.managementHeads([])).toEqual([]);
    expect((await store.reports({ months: ['2027-02', '2027-03'], ids: [reportId] })).map((r) => r.id)).toEqual([reportId]);
    expect(await store.reports({ months: ['2027-02'], ids: [reportId] })).toEqual([]);
    expect(await store.reports({ months: [] })).toEqual([]);
  });

  it('the summary is written only while its source and language match', async () => {
    const m = (await store.createManagement(row({ month: '2027-02' })))!;
    expect(await store.updateManagementSummary(m.id, { sources: ['plain'], lang: 'ar' }, { summary: { highlights: [] }, summarySource: 'ai', summaryLang: 'ar' })).toBeNull();
    const edited = await store.updateManagementSummary(m.id, {}, { summary: { highlights: [{ text: 'Edited' }], aiOrigin: true }, summarySource: 'edited', summaryLang: 'en' });
    expect(edited).toMatchObject({ summarySource: 'edited', summary: { aiOrigin: true } });
    expect(await store.updateManagementSummary(m.id, { sources: ['plain'], lang: 'en' }, { summary: { highlights: [] }, summarySource: 'ai', summaryLang: 'en' })).toBeNull();
    expect((await store.managementReport(m.id))!.summarySource).toBe('edited');
  });

  it('the summary cache keeps the first entry for a hash', async () => {
    const hash = `${u}`.padEnd(64, 'c');
    hashes.push(hash);
    expect(await store.summaryCache(hash)).toBeNull();
    await Promise.all([store.saveSummaryCache(hash, 'en', { highlights: [{ text: 'First' }] }), store.saveSummaryCache(hash, 'en', { highlights: [{ text: 'First' }] })]);
    await store.saveSummaryCache(hash, 'en', { highlights: [{ text: 'Second' }] });
    expect(await store.summaryCache(hash)).toEqual({ highlights: [{ text: 'First' }] });
  });

  it('the automatic build makes version 1 per scope once, version 2 after a reopen and re-approval; the list reaches the reader', async () => {
    const svc = createManagementService({ store, zone: 'Asia/Muscat', now: () => new Date('2027-04-03T06:00:00Z') });
    const first = await svc.autoRun('2027-04-03');
    const mine = (b: { scopeKey: string }) => [scopeA(), scopeB(), 'all'].includes(b.scopeKey);
    expect(first.filter(mine).map((b) => `${b.scopeKey === 'all' ? 'all' : b.scopeKey === scopeA() ? 'A' : 'B'}@${b.version}`).sort()).toEqual(['A@1', 'B@1', 'all@1']);
    expect((await svc.autoRun('2027-04-03')).filter(mine)).toEqual([]);

    const a1 = (await store.managementReports({ scopeKeys: [scopeA()] }))[0]!;
    const content = a1.content as ManagementContent;
    expect(content.projects.map((p) => p.id)).toEqual([projectId]);
    expect(JSON.stringify(content)).not.toContain('workload');
    expect(a1).toMatchObject({ companyId: companyA, builtAuto: true, summarySource: 'plain' });

    await prisma.monthlyReport.update({ where: { id: reportId }, data: { status: 'RETURNED', reopenCount: 1 } });
    expect((await svc.autoRun('2027-04-04')).filter(mine)).toEqual([]);
    await prisma.monthlyReport.update({ where: { id: reportId }, data: { status: 'APPROVED', answers: { f_rev: 1500, f_done: '<p>Level 4 too.</p>' } } });
    const again = (await svc.autoRun('2027-04-05')).filter(mine);
    expect(again.map((b) => b.version)).toEqual([2, 2, 2]);
    expect((await store.managementReports({ scopeKeys: [scopeA()] })).map((m) => m.version)).toEqual([2, 1]);

    const reader = { id: readerId, roles: ['EMPLOYEE'] };
    // Both are drafts: the reader sees them once an administrator approves.
    expect(await svc.list(reader)).toEqual([]);
    for (const m of await store.managementReports({ scopeKeys: [scopeA(), scopeB()] })) await svc.approve({ id: adminId, roles: ['ADMIN'] }, m.id, m.rev);
    const list = await svc.list(reader);
    expect(list.map((r) => [r.scopeKey, r.version])).toEqual([[scopeA(), 2]]);
    expect((await svc.get(reader, list[0]!.id)).content.projects[0]!.numbers[0]!.value).toBe(1500);
    await expect(svc.get(reader, (await store.managementReports({ scopeKeys: [scopeB()] }))[0]!.id)).rejects.toMatchObject({ status: 404 });
  });

  it('distribution: contacts with their address, sends logged newest first, the PDF key; a real send reaches the list', async () => {
    const contacts = await store.mailContacts([adminId, readerId, 'nobody-there']);
    expect(contacts.map((c) => c.id).sort()).toEqual([adminId, readerId].sort());
    for (const c of contacts) expect(c).toMatchObject({ active: true, client: false, email: expect.stringContaining('@') });
    expect(await store.mailContacts([])).toEqual([]);

    const m = (await store.managementReports({ scopeKeys: [scopeA()] }))[0]!;
    const before = m.updatedAt;
    await store.setManagementPdfKey(m.id, `pdf/${m.id}-0123456789abcdef.pdf`);
    const keyed = (await store.managementReport(m.id))!;
    expect(keyed.pdfKey).toBe(`pdf/${m.id}-0123456789abcdef.pdf`);
    expect(keyed.summary).toEqual(m.summary);
    expect(keyed.updatedAt.getTime()).toBeGreaterThanOrEqual(before.getTime());
    await store.setManagementPdfKey('no-such-report', null);

    const mails: string[] = [];
    const notices: string[] = [];
    const svc = createManagementService({
      store,
      zone: 'Asia/Muscat',
      now: () => new Date('2027-04-10T06:00:00Z'),
      appUrl: 'https://tasks.contoso.test',
      mail: async (to) => void mails.push(to),
      notify: async (n) => void notices.push(n.userId),
    });
    const admin = { id: adminId, roles: ['ADMIN'] };
    const out = await svc.send(admin, m.id);
    expect(out).toMatchObject({ version: m.version, recipients: 1, emailed: 1, failed: 0 });
    expect(notices).toEqual([readerId]);
    expect(mails).toHaveLength(1);
    await svc.send(admin, m.id);
    const sends = await store.sends(m.id);
    expect(sends).toHaveLength(2);
    expect(sends[0]).toMatchObject({ reportId: m.id, sentById: adminId, auto: false, recipients: 1, version: m.version });
    expect(sends[0]!.sentAt.getTime()).toBeGreaterThanOrEqual(sends[1]!.sentAt.getTime());
    expect((await svc.get(admin, m.id)).sends).toHaveLength(2);
  });

  it('two Sends of a version at once, each with its own service (two servers): the reminder_logs claim lets one go', async () => {
    const m = (await store.managementReports({ scopeKeys: [scopeA()] }))[0]!;
    const before = (await store.sends(m.id)).length;
    const mails: string[] = [];
    const claimKey = async (key: string) => {
      claimedKeys.push(key);
      return (await prisma.reminderLog.createMany({ data: [{ dedupeKey: key }], skipDuplicates: true })).count === 1;
    };
    const server = () =>
      createManagementService({ store, zone: 'Asia/Muscat', now: () => new Date('2027-04-10T06:00:30Z'), appUrl: 'https://tasks.contoso.test', mail: async (to) => void mails.push(to), notify: async () => undefined, claimKey });
    const admin = { id: adminId, roles: ['ADMIN'] };
    const both = await Promise.allSettled([server().send(admin, m.id), server().send(admin, m.id), server().send(admin, m.id)]);
    expect(both.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    for (const r of both) if (r.status === 'rejected') expect(r.reason).toMatchObject({ status: 409, code: 'ALREADY_SENT' });
    expect(mails).toHaveLength(1);
    expect(await store.sends(m.id)).toHaveLength(before + 1);
  });

  it('a named reader who moved to another company: no access, not counted, never sent it, and named in the settings (coordinator ruling 21 Dec)', async () => {
    expect((await store.companyMemberIds(companyA, [readerId, adminId, 'nobody-there'])).sort()).toEqual([readerId]);
    expect(await store.companyMemberIds(companyA, [])).toEqual([]);
    const m = (await store.managementReports({ scopeKeys: [scopeA()] }))[0]!;
    const mails: string[] = [];
    const notices: string[] = [];
    const svc = createManagementService({ store, zone: 'Asia/Muscat', now: () => new Date('2027-04-12T06:00:00Z'), appUrl: 'https://tasks.contoso.test', mail: async (to) => void mails.push(to), notify: async (n) => void notices.push(n.userId) });
    const admin = { id: adminId, roles: ['ADMIN'] };
    const reader = { id: readerId, roles: ['EMPLOYEE'] };
    await store.saveSettings({ scopeKey: scopeA(), consolidationDay: 10, autoBuild: true, autoSend: false, autoById: null }, [{ kind: 'USER', userId: readerId }, { kind: 'USER', userId: adminId }]);
    expect((await svc.get(admin, m.id)).recipientCount).toBe(2);
    // The reader moves from company A to company B.
    await prisma.companyMember.delete({ where: { companyId_userId: { companyId: companyA, userId: readerId } } });
    await prisma.companyMember.create({ data: { companyId: companyB, userId: readerId } });
    expect((await svc.get(admin, m.id)).recipientCount).toBe(1);
    await expect(svc.get(reader, m.id)).rejects.toMatchObject({ status: 404 });
    expect((await svc.list(reader)).map((r) => r.scopeKey)).not.toContain(scopeA());
    const out = await svc.send(admin, m.id);
    expect(out.recipients).toBe(1);
    expect(notices).toEqual([adminId]);
    expect(mails).toHaveLength(1);
    const setup = createSetupService({ store, zone: 'Asia/Muscat', now: () => new Date('2027-04-12T06:00:00Z') });
    const settings = await setup.getSettings({ ...admin, ip: null }, scopeA());
    expect(settings.noAccess.map((p) => p.id)).toEqual([readerId]);
    // Back in company A: reads it again.
    await prisma.companyMember.create({ data: { companyId: companyA, userId: readerId } });
    expect((await svc.get(reader, m.id)).id).toBe(m.id);
    expect((await setup.getSettings({ ...admin, ip: null }, scopeA())).noAccess).toEqual([]);
  });
});
