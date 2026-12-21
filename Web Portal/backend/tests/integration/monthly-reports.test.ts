import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { testPrisma } from './test-prisma';
import { batch4aWorld, outcome } from './batch4a-helpers';
import { createPrismaReportStore } from '../../src/modules/monthly-reports/prisma-report-store';
import { createCycleSweep } from '../../src/modules/monthly-reports/cycle-sweep';
import { createPersonalDataRemover } from '../../src/modules/data-policy/personal-data-removal';
import { createPrismaDataExporter } from '../../src/modules/users/data-export';
import { pruneReminderLog } from '../../src/modules/notifications/prisma-notification-repository';
import type { TemplateSection } from '../../src/modules/monthly-reports/template-rules';

// Requires a running MySQL / MariaDB (TEST_DATABASE_URL) with migrations applied.
// Monthly reports on the database (21 Dec 2026): the migration's defaults, one report per target and month under two
// sweeps at once, RESTRICT on a used template and assignment, Arabic answers round-tripping through JSON, "Remove
// personal data" for a submitter / reviewer, the person's own export, and the reminder markers (np:) surviving the prune.
const prisma = testPrisma();
const w = batch4aWorld(prisma, 'MRT');
const TZ = 'Asia/Muscat';
const SECTIONS: TemplateSection[] = [{ id: 's_main', title: 'Progress', fields: [{ id: 'f_done', type: 'LONG_TEXT', label: 'What was achieved', required: true }] }];
const at = (day: string, hhmm = '09:00') => new Date(`${day}T${hhmm}:00+04:00`);
const tag = Date.now().toString(36);

let templateId = '';
let assignmentId = '';
let projectId = '';
let submitter = '';
let reviewer = '';
let admin = '';
const sent: Array<{ userId: string; type: string }> = [];
const mine = (userId: string) => ({ userId });

async function cleanWorld() {
  const reports = (await prisma.monthlyReport.findMany({ where: { OR: [{ assignmentId }, { targetKey: { startsWith: `project:${projectId}` } }] }, select: { id: true } })).map((r) => r.id);
  for (const id of reports) await prisma.reminderLog.deleteMany({ where: { dedupeKey: { contains: id } } });
  await prisma.reminderLog.deleteMany({ where: { dedupeKey: { startsWith: `np:mr:mrt-${tag}` } } });
  await prisma.monthlyReport.deleteMany({ where: { id: { in: reports } } });
  await prisma.managementReport.deleteMany({ where: { scopeKey: `all-mrt-${tag}` } });
  await prisma.reportDistribution.deleteMany({ where: { scopeKey: `all-mrt-${tag}` } });
  await prisma.reportScopeSettings.deleteMany({ where: { scopeKey: `all-mrt-${tag}` } });
  if (assignmentId) await prisma.reportAssignment.deleteMany({ where: { id: assignmentId } });
  await prisma.reportTemplate.deleteMany({ where: { name: { startsWith: `MRT ${tag}` } } });
}

const real = createPrismaReportStore(prisma);
const store = { ...real, assignments: async () => (await real.assignments()).filter((a) => a.id === assignmentId) };
const sweep = (now: Date) =>
  createCycleSweep({
    store,
    notify: async (n) => void sent.push({ userId: n.userId, type: n.type }),
    rules: async () => ({ calendar: { workingDays: [0, 1, 2, 3, 4], holidays: [] }, hours: { start: '08:00', end: '17:00' } }),
    zone: TZ,
    now: () => now,
    sleep: async () => undefined,
    spreadMs: 0,
    claimKey: async (key) => (await prisma.reminderLog.createMany({ data: [{ dedupeKey: key }], skipDuplicates: true })).count === 1,
  });

beforeAll(async () => {
  await w.clean();
  const [a, b, c] = await Promise.all([w.user(), w.user(), w.user(true)]);
  [submitter, reviewer, admin] = [a.id, b.id, c.id];
  projectId = (await w.project(submitter)).p.id;
  templateId = (await prisma.reportTemplate.create({ data: { name: `MRT ${tag} Contoso monthly`, sections: SECTIONS as object[] } })).id;
  assignmentId = (await prisma.reportAssignment.create({ data: { templateId } })).id;
  await prisma.reportAssignmentTarget.create({ data: { assignmentId, kind: 'PROJECT', projectId, targetKey: `project:${projectId}` } });
  await prisma.reportAssignmentPerson.createMany({ data: [{ assignmentId, userId: submitter, role: 'SUBMITTER' }, { assignmentId, userId: reviewer, role: 'REVIEWER' }, { assignmentId, userId: admin, role: 'REVIEWER' }] });
});

afterAll(async () => {
  await cleanWorld();
  await w.clean();
  await prisma.$disconnect();
});

describe('monthly reports on the database', () => {
  it('every new column has its default (nothing to fill in on deploy)', async () => {
    const t = await prisma.reportTemplate.findUniqueOrThrow({ where: { id: templateId } });
    expect(t).toMatchObject({ lang: 'en', version: 1, status: 'ACTIVE', usedAt: null, createdById: null });
    const a = await prisma.reportAssignment.findUniqueOrThrow({ where: { id: assignmentId } });
    expect(a).toMatchObject({ openDay: 20, dueDay: 5, active: true, reviewManagers: false });
    const now = at('2027-05-20');
    await sweep(now).run();
    const r = await prisma.monthlyReport.findFirstOrThrow({ where: { assignmentId } });
    expect(r).toMatchObject({ status: 'PENDING', lang: 'en', openedLate: false, figures: null, figuresFinal: false, version: 0, lockedById: null, submittedById: null, approvedById: null, reopenCount: 0 });
    expect(r.answers).toEqual({});
    const mr = await prisma.managementReport.create({ data: { scopeKey: `all-mrt-${tag}`, month: '2027-05', content: {} } });
    expect(mr).toMatchObject({ version: 1, summary: null, summarySource: 'none', summaryLang: 'en', inputsHash: '', builtById: null, builtAuto: false, pdfKey: null });
    const send = await prisma.managementReportSend.create({ data: { reportId: mr.id } });
    expect(send).toMatchObject({ auto: false, recipients: 0, version: 1 });
    const settings = await prisma.reportScopeSettings.create({ data: { scopeKey: `all-mrt-${tag}` } });
    expect(settings).toMatchObject({ consolidationDay: 10, autoBuild: true, autoSend: false, autoById: null, autoAi: false, autoAiById: null });
    // Management reports: the same scope, month and version cannot be written twice.
    await expect(prisma.managementReport.create({ data: { scopeKey: `all-mrt-${tag}`, month: '2027-05', content: {} } })).rejects.toMatchObject({ code: 'P2002' });
    await prisma.reminderLog.deleteMany({ where: { dedupeKey: { contains: r.id } } });
    await prisma.monthlyReport.deleteMany({ where: { assignmentId } });
    sent.length = 0;
  });

  it('two sweeps at once leave one report per target and month, one OPENED event and one set of open notices', async () => {
    const now = at('2027-06-20', '09:00');
    const both = await Promise.all([sweep(now).run(), sweep(now).run()]);
    expect(both.reduce((n, r) => n + r.opened, 0)).toBe(1);
    const rows = await prisma.monthlyReport.findMany({ where: { assignmentId } });
    expect(rows.map((r) => r.month)).toEqual(['2027-06']);
    expect((await prisma.monthlyReportEvent.findMany({ where: { reportId: rows[0]!.id } })).map((e) => e.type)).toEqual(['OPENED']);
    expect(sent.filter((s) => s.type === 'MONTHLY_REPORT_OPEN')).toEqual([{ userId: submitter, type: 'MONTHLY_REPORT_OPEN' }]);
    // The database itself refuses a second report for the same target and month.
    const again = await Promise.allSettled([1, 2].map(() => prisma.monthlyReport.create({ data: { assignmentId, templateId, targetKey: `project:${projectId}`, month: '2027-06', structure: [], answers: {} } })));
    expect(again.map(outcome)).toEqual(['P2002', 'P2002']);
  });

  it('a used template and a used assignment cannot be deleted (RESTRICT), and a template version goes with its template', async () => {
    await expect(prisma.reportTemplate.delete({ where: { id: templateId } })).rejects.toMatchObject({ code: 'P2003' });
    await expect(prisma.reportAssignment.delete({ where: { id: assignmentId } })).rejects.toMatchObject({ code: 'P2003' });
    const t2 = await prisma.reportTemplate.create({ data: { name: `MRT ${tag} spare`, sections: [] } });
    await prisma.reportTemplateVersion.create({ data: { templateId: t2.id, version: 1, name: 'spare', sections: [] } });
    await expect(prisma.reportTemplateVersion.create({ data: { templateId: t2.id, version: 1, name: 'again', sections: [] } })).rejects.toMatchObject({ code: 'P2002' });
    await prisma.reportTemplate.delete({ where: { id: t2.id } });
    expect(await prisma.reportTemplateVersion.count({ where: { templateId: t2.id } })).toBe(0);
  });

  it('Arabic answers, comments and structure round-trip through the JSON columns', async () => {
    const r = await prisma.monthlyReport.findFirstOrThrow({ where: { assignmentId } });
    const answers = { f_done: '<p>تم إنجاز أعمال الحفر في الموقع بنسبة ٨٠٪</p>', f_tbl: [['المقاول', '١٢٣'], ['Contoso', '4']] };
    await prisma.monthlyReport.update({ where: { id: r.id }, data: { answers, structure: [{ id: 's1', title: 'التقدّم', fields: [] }], lang: 'ar' } });
    await prisma.monthlyReportEvent.create({ data: { reportId: r.id, actorId: submitter, type: 'COMMENT', body: 'يرجى إضافة التفاصيل', meta: { ملاحظة: 'نعم' } } });
    const back = await prisma.monthlyReport.findUniqueOrThrow({ where: { id: r.id } });
    expect(back.answers).toEqual(answers);
    expect(back.structure).toEqual([{ id: 's1', title: 'التقدّم', fields: [] }]);
    const ev = await prisma.monthlyReportEvent.findFirstOrThrow({ where: { reportId: r.id, type: 'COMMENT' } });
    expect(ev).toMatchObject({ body: 'يرجى إضافة التفاصيل', meta: { ملاحظة: 'نعم' } });
  });

  it('the person who leaves: Remove personal data drops their roles and lists, keeps their past entries as "Removed person", and the export lists only their own reports', async () => {
    const r = await prisma.monthlyReport.findFirstOrThrow({ where: { assignmentId } });
    const leaver = await w.user();
    const other = await w.user();
    await prisma.reportAssignmentPerson.createMany({ data: [{ assignmentId, userId: leaver.id, role: 'SUBMITTER' }, { assignmentId, userId: leaver.id, role: 'REVIEWER' }] });
    await prisma.reportDistribution.createMany({ data: [{ scopeKey: `all-mrt-${tag}`, kind: 'USER', userId: leaver.id }, { scopeKey: `all-mrt-${tag}`, kind: 'USER', userId: other.id }] });
    await prisma.monthlyReport.update({ where: { id: r.id }, data: { lockedById: leaver.id, lockedUntil: new Date(Date.now() + 300_000), submittedById: leaver.id, approvedById: leaver.id, status: 'APPROVED' } });
    await prisma.monthlyReportEvent.createMany({ data: [{ reportId: r.id, actorId: leaver.id, type: 'SUBMITTED' }, { reportId: r.id, actorId: other.id, type: 'COMMENT', body: 'ok' }] });
    await prisma.monthlyReportFile.create({ data: { reportId: r.id, fieldId: 'f_done', fileKey: `k-${tag}`, name: 'a.pdf', mime: 'application/pdf', uploadedById: leaver.id } });
    const mr = await prisma.managementReport.findFirstOrThrow({ where: { scopeKey: `all-mrt-${tag}` } });
    await prisma.managementReport.update({ where: { id: mr.id }, data: { builtById: leaver.id } });
    await prisma.managementReportSend.updateMany({ where: { reportId: mr.id }, data: { sentById: leaver.id } });
    await prisma.reportScopeSettings.updateMany({ where: { scopeKey: `all-mrt-${tag}` }, data: { autoById: leaver.id, autoAi: true, autoAiById: leaver.id } });

    // Their own export lists the report (month, target, status) and nothing of anyone else's.
    const exported = await createPrismaDataExporter(prisma)(leaver.id);
    expect(exported!.monthlyReports).toEqual([{ month: '2027-06', target: expect.stringContaining('Contoso'), kind: 'PROJECT', status: 'APPROVED', iSubmitted: true, iApproved: true }]);
    // …the files they added and what they wrote themselves — never what the other person wrote.
    expect(exported!.monthlyReportFiles).toEqual([{ month: '2027-06', target: expect.stringContaining('Contoso'), name: 'a.pdf', mime: 'application/pdf', size: 0, createdAt: expect.any(Date) }]);
    expect(exported!.monthlyReportComments).toEqual([]);
    const theirs = (await createPrismaDataExporter(prisma)(other.id))!;
    expect(theirs.monthlyReports).toEqual([]);
    expect(theirs.monthlyReportComments).toEqual([{ month: '2027-06', target: expect.stringContaining('Contoso'), type: 'COMMENT', body: 'ok', createdAt: expect.any(Date) }]);

    await prisma.user.update({ where: { id: leaver.id }, data: { status: 'INACTIVE' } });
    await createPersonalDataRemover({ prisma }).remove(leaver.id, leaver.email);

    expect(await prisma.reportAssignmentPerson.count({ where: mine(leaver.id) })).toBe(0);
    expect(await prisma.reportDistribution.count({ where: mine(leaver.id) })).toBe(0);
    expect(await prisma.reportDistribution.count({ where: mine(other.id) })).toBe(1);
    // The assignment itself, and the other people on it, stay.
    expect(await prisma.reportAssignmentPerson.count({ where: { assignmentId } })).toBe(3);
    const after = await prisma.monthlyReport.findUniqueOrThrow({ where: { id: r.id } });
    expect(after).toMatchObject({ lockedById: null, lockedUntil: null, submittedById: null, approvedById: null, status: 'APPROVED' });
    expect((await prisma.monthlyReportEvent.findFirstOrThrow({ where: { reportId: r.id, type: 'SUBMITTED' } })).actorId).toBeNull();
    expect((await prisma.monthlyReportEvent.findFirstOrThrow({ where: { reportId: r.id, type: 'COMMENT', body: 'ok' } })).actorId).toBe(other.id);
    expect((await prisma.monthlyReportFile.findFirstOrThrow({ where: { reportId: r.id } })).uploadedById).toBeNull();
    expect((await prisma.managementReport.findUniqueOrThrow({ where: { id: mr.id } })).builtById).toBeNull();
    expect(await prisma.reportScopeSettings.findFirstOrThrow({ where: { scopeKey: `all-mrt-${tag}` } })).toMatchObject({ autoById: null, autoAi: false, autoAiById: null });
    expect((await prisma.managementReportSend.findFirstOrThrow({ where: { reportId: mr.id } })).sentById).toBeNull();
  });

  it('a project in two companies reports both (main first), a department only its own, a shared one none', async () => {
    const [x, y] = await Promise.all([1, 2].map((n) => prisma.company.create({ data: { name: `MRT ${tag} Co ${n}`, code: `M${n}${tag.slice(-6)}`.slice(0, 10) } })));
    const { p } = await w.project(submitter);
    await prisma.project.update({ where: { id: p.id }, data: { mainCompanyId: y!.id } });
    await prisma.projectCompany.createMany({ data: [{ projectId: p.id, companyId: x!.id }, { projectId: p.id, companyId: y!.id }] });
    const dep = await prisma.department.create({ data: { name: `MRT ${tag} Dept`, scopeKey: x!.id, companyId: x!.id } as never });
    const shared = await prisma.department.create({ data: { name: `MRT ${tag} Shared`, scopeKey: 'shared' } as never });
    try {
      const got = await real.targetCompanies([`project:${p.id}`, `department:${dep.id}`, `department:${shared.id}`]);
      const project = got.get(`project:${p.id}`)!;
      expect(project.companyId).toBe(y!.id);
      expect(project.companyIds[0]).toBe(y!.id);
      expect([...project.companyIds].sort()).toEqual([x!.id, y!.id].sort());
      expect(got.get(`department:${dep.id}`)).toMatchObject({ companyIds: [x!.id], shared: false });
      expect(got.get(`department:${shared.id}`)).toMatchObject({ companyIds: [], shared: true });
    } finally {
      await prisma.department.deleteMany({ where: { id: { in: [dep.id, shared.id] } } });
      await prisma.projectCompany.deleteMany({ where: { projectId: p.id } });
      await prisma.project.update({ where: { id: p.id }, data: { mainCompanyId: null } });
      await prisma.company.deleteMany({ where: { id: { in: [x!.id, y!.id] } } });
    }
  });

  it('the np:mr: reminder markers survive the 35-day prune; other old markers do not', async () => {
    const old = new Date(Date.now() - 40 * 86_400_000);
    const keys = [`np:mr:mrt-${tag}:open:r1:u1`, `np:mr:mrt-${tag}:wait:r1:1:u2`, `np:mr:mrt-${tag}:overw2:r1:u1`];
    await prisma.reminderLog.createMany({ data: [...keys, `mrt-${tag}:plain`].map((dedupeKey) => ({ dedupeKey, createdAt: old })), skipDuplicates: true });
    await pruneReminderLog(prisma);
    expect((await prisma.reminderLog.findMany({ where: { dedupeKey: { contains: `mrt-${tag}` } }, select: { dedupeKey: true } })).map((x) => x.dedupeKey).sort()).toEqual([...keys].sort());
  });
});
