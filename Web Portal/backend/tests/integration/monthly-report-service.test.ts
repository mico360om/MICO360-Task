import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { mkdtempSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { testPrisma } from './test-prisma';
import { batch4aWorld } from './batch4a-helpers';
import { createPrismaReportStore } from '../../src/modules/monthly-reports/prisma-report-store';
import { createReportService, type ReportViewer } from '../../src/modules/monthly-reports/report-service';
import { createPrismaFiguresSource } from '../../src/modules/monthly-reports/prisma-report-figures-source';
import { createReportFileStore } from '../../src/modules/monthly-reports/report-files';
import { createKpiEngine } from '../../src/modules/kpis/kpi-engine';
import { createPrismaKpiSource } from '../../src/modules/kpis/prisma-kpi-source';
import { createPrismaSnapshotStore, createPrismaTargetStore } from '../../src/modules/kpis/kpi-stores';
import type { TemplateSection } from '../../src/modules/monthly-reports/template-rules';

// Requires a running MySQL / MariaDB (TEST_DATABASE_URL) with migrations applied.
// Monthly reports, one report on the database (20 Dec 2026): a versioned save and its 409, the 5-minute lock and
// take-over, approval freezing the figures (a later change in the project leaves them), the files table and the
// private folder, and a department's figures counting each of its live projects once (the real figures source).
const prisma = testPrisma();
const w = batch4aWorld(prisma, 'MRT');
const TZ = 'Asia/Muscat';
const store = createPrismaReportStore(prisma);
const kpiSource = createPrismaKpiSource(prisma, TZ);
const figures = createPrismaFiguresSource({
  prisma,
  timeZone: TZ,
  kpi: {
    source: kpiSource,
    engine: createKpiEngine({ source: kpiSource, timeZone: TZ, rules: async () => ({ calendar: { workingDays: [0, 1, 2, 3, 4], holidays: [] }, hours: { start: '08:00', end: '17:00' } }) }),
    snapshots: createPrismaSnapshotStore(prisma),
  },
  targets: createPrismaTargetStore(prisma),
  health: async () => null,
});
const dir = mkdtempSync(join(tmpdir(), 'mr-it-files-'));
let clock = new Date('2027-03-25T06:00:00Z');
const service = createReportService({ store, figures, files: createReportFileStore(dir), zone: TZ, now: () => clock });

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
const PDF = Buffer.from('%PDF-1.7\n%Contoso site photos\n', 'utf8');

let sub: ReportViewer;
let sub2: ReportViewer;
let rev: ReportViewer;
let templateId = '';
let assignmentId = '';
const departmentIds: string[] = [];
const ids = { report: '', d1Report: '', d2Report: '', p1: '', p2: '', p1Todo: '', p1Done: '', p2Todo: '', owner: '' };

const at = (day: string) => new Date(`${day}T08:00:00Z`);

async function newReport(targetKey: string, kind: 'PROJECT' | 'DEPARTMENT', target: { projectId?: string; departmentId?: string }) {
  const r = await prisma.monthlyReport.create({
    data: { assignmentId, targetKey, kind, ...target, month: '2027-03', templateId, templateVersion: 1, structure: SECTIONS as object[], answers: {}, openedOn: '2027-03-20', dueOn: '2027-04-05' },
  });
  return r.id;
}

beforeAll(async () => {
  await w.clean();
  const users = await Promise.all([w.user(), w.user(), w.user()]);
  const [v1, v2, v3] = users.map((u) => ({ id: u.id, roles: ['EMPLOYEE'] }));
  [sub, sub2, rev] = [v1!, v2!, v3!];
  ids.owner = users[0]!.id;
  const p1 = await w.project(ids.owner);
  const p2 = await w.project(ids.owner);
  Object.assign(ids, { p1: p1.p.id, p2: p2.p.id, p1Todo: p1.todo.id, p1Done: p1.done.id, p2Todo: p2.todo.id });
  // March 2027: p1 has 2 tasks opened (one finished), p2 has 1 opened.
  await w.task(ids.p1, p1.p.code, p1.done.id, ids.owner, { createdAt: at('2027-03-03'), completedAt: at('2027-03-10'), dueDate: at('2027-03-12') });
  await w.task(ids.p1, p1.p.code, p1.todo.id, ids.owner, { createdAt: at('2027-03-05') });
  await w.task(ids.p2, p2.p.code, p2.todo.id, ids.owner, { createdAt: at('2027-03-06') });

  const u = Date.now().toString(36);
  const d1 = await prisma.department.create({ data: { name: `MRT Northwind Ops ${u}`, scopeKey: 'shared' } });
  const d2 = await prisma.department.create({ data: { name: `MRT Fabrikam Works ${u}`, scopeKey: 'shared' } });
  departmentIds.push(d1.id, d2.id);
  // p1 is in both departments; d1 also has p2.
  await prisma.projectDepartment.createMany({ data: [{ projectId: ids.p1, departmentId: d1.id }, { projectId: ids.p2, departmentId: d1.id }, { projectId: ids.p1, departmentId: d2.id }] });

  templateId = (await prisma.reportTemplate.create({ data: { name: `MRT Contoso monthly ${u}`, sections: SECTIONS as object[] } })).id;
  const a = await prisma.reportAssignment.create({ data: { templateId, startMonth: '2027-01' } });
  assignmentId = a.id;
  await prisma.reportAssignmentTarget.createMany({
    data: [
      { assignmentId, kind: 'PROJECT', projectId: ids.p1, targetKey: `project:${ids.p1}` },
      { assignmentId, kind: 'DEPARTMENT', departmentId: d1.id, targetKey: `department:${d1.id}` },
      { assignmentId, kind: 'DEPARTMENT', departmentId: d2.id, targetKey: `department:${d2.id}` },
    ],
  });
  await prisma.reportAssignmentPerson.createMany({
    data: [
      { assignmentId, userId: sub.id, role: 'SUBMITTER' },
      { assignmentId, userId: sub2.id, role: 'SUBMITTER' },
      { assignmentId, userId: rev.id, role: 'REVIEWER' },
    ],
  });
  ids.report = await newReport(`project:${ids.p1}`, 'PROJECT', { projectId: ids.p1 });
  ids.d1Report = await newReport(`department:${d1.id}`, 'DEPARTMENT', { departmentId: d1.id });
  ids.d2Report = await newReport(`department:${d2.id}`, 'DEPARTMENT', { departmentId: d2.id });
});

afterAll(async () => {
  await prisma.monthlyReport.deleteMany({ where: { assignmentId } });
  await prisma.reportAssignment.deleteMany({ where: { id: assignmentId } });
  await prisma.reportTemplate.deleteMany({ where: { id: templateId } });
  await prisma.projectDepartment.deleteMany({ where: { departmentId: { in: departmentIds } } });
  await prisma.department.deleteMany({ where: { id: { in: departmentIds } } });
  await w.clean();
  await prisma.$disconnect();
});

describe('monthly report service on the database', () => {
  it('a save names its copy: the next save on the old copy is 409, and the figures are stored with it', async () => {
    const saved = await service.save(sub, ids.report, { answers: { f_done: '<p>Floor 2 done</p>' }, version: 0 });
    expect(saved).toMatchObject({ version: 1, status: 'DRAFT' });
    await expect(service.save(sub, ids.report, { answers: { f_done: '<p>Old copy</p>' }, version: 0 })).rejects.toMatchObject({ status: 409, code: 'REPORT_VERSION' });
    const row = await prisma.monthlyReport.findUniqueOrThrow({ where: { id: ids.report } });
    expect(row.version).toBe(1);
    expect(row.answers).toEqual({ f_done: '<p>Floor 2 done</p>' });
    expect((row.figures as { tasks: { opened: number; finished: number } }).tasks).toMatchObject({ opened: 2, finished: 1 });
    expect(row.lockedById).toBe(sub.id);
  });

  it('the lock: a second writer gets 409 naming the holder, takes it over, and the SAVED event says so', async () => {
    await expect(service.save(sub2, ids.report, { answers: {}, version: 1 })).rejects.toMatchObject({ status: 409, code: 'REPORT_LOCKED', details: { holder: { id: sub.id } } });
    await expect(service.lock(sub2, ids.report)).rejects.toMatchObject({ status: 409, code: 'REPORT_LOCKED' });
    expect(await service.lock(sub2, ids.report, true)).toMatchObject({ holder: { id: sub2.id }, mine: true });
    await service.save(sub2, ids.report, { answers: { f_done: '<p>Floor 2 and 3 done</p>' }, version: 1 });
    const saved = await prisma.monthlyReportEvent.findMany({ where: { reportId: ids.report, type: 'SAVED' }, orderBy: { createdAt: 'asc' } });
    expect(saved.map((e) => [e.actorId, e.meta])).toEqual([
      [sub.id, null],
      [sub2.id, { tookOverFrom: sub.id }],
    ]);
  });

  it('files: a row in monthly_report_files, the bytes in the private folder, gone with the row', async () => {
    const up = await service.uploadFile(sub2, ids.report, 'f_files', { filename: 'site.pdf', mimeType: 'application/pdf', content: PDF });
    const row = await prisma.monthlyReportFile.findUniqueOrThrow({ where: { id: up.id } });
    expect(row).toMatchObject({ reportId: ids.report, fieldId: 'f_files', mime: 'application/pdf', size: PDF.length, uploadedById: sub2.id });
    expect(existsSync(join(dir, ...row.fileKey.split('/')))).toBe(true);
    expect((await service.readFile(rev, ids.report, up.id)).content.equals(PDF)).toBe(true);
    await service.save(sub2, ids.report, { answers: { f_done: '<p>Floor 2 and 3 done</p>', f_files: [up.id] }, version: 2 });
    await expect(service.save(sub2, ids.report, { answers: { f_files: ['not-a-file-of-this-report'] }, version: 3 })).rejects.toMatchObject({ status: 400 });
    await service.removeFile(sub2, ids.report, up.id);
    expect(await prisma.monthlyReportFile.count({ where: { id: up.id } })).toBe(0);
    expect(existsSync(join(dir, ...row.fileKey.split('/')))).toBe(false);
  });

  it('approval freezes the figures: a later change in the project leaves them as they were', async () => {
    await service.act(sub2, ids.report, 'submit', { version: 3 });
    clock = new Date('2027-04-01T12:00:00Z');
    await expect(service.act(rev, ids.report, 'approve', { version: 3 })).rejects.toMatchObject({ status: 409, message: 'Approval opens on 2027-04-02.' });
    clock = new Date('2027-04-02T05:00:00Z');
    // A reviewer who read an older copy can't approve the newer one unseen.
    await expect(service.act(rev, ids.report, 'approve', { version: 2 })).rejects.toMatchObject({ status: 409, code: 'REPORT_VERSION' });
    const done = await service.act(rev, ids.report, 'approve', { version: 3 });
    expect(done.report.status).toBe('APPROVED');
    expect(done.figures!.tasks.opened).toBe(2);
    const p1 = await prisma.project.findUniqueOrThrow({ where: { id: ids.p1 } });
    await w.task(ids.p1, p1.code, ids.p1Todo, ids.owner, { createdAt: at('2027-03-20') });
    clock = new Date('2027-04-20T05:00:00Z');
    const later = await service.get(rev, ids.report);
    expect(later.figures!.tasks.opened).toBe(2);
    expect(later.figuresNote.kind).toBe('final');
    const row = await prisma.monthlyReport.findUniqueOrThrow({ where: { id: ids.report } });
    expect(row).toMatchObject({ status: 'APPROVED', figuresFinal: true, approvedById: rev.id });
  });

  it('a reopen keeps the approved figures frozen, and the re-approval keeps them (no recompute)', async () => {
    const admin = { id: (await w.user()).id, roles: ['ADMIN'] };
    const before = await prisma.monthlyReport.findUniqueOrThrow({ where: { id: ids.report } });
    const back = await service.act(admin, ids.report, 'reopen', { reason: 'The costs were for April' });
    expect(back.report).toMatchObject({ status: 'RETURNED', reopenCount: 1, overdue: false });
    expect(back.figures!.tasks.opened).toBe(2); // the project has 3 now: still the approved figures
    await service.save(sub2, ids.report, { answers: { f_done: '<p>Floor 2 and 3 done, costs moved</p>' }, version: 3 });
    await service.act(sub2, ids.report, 'submit', { version: 4 });
    const again = await service.act(rev, ids.report, 'approve', { version: 4 });
    expect(again.figures!.tasks.opened).toBe(2);
    const row = await prisma.monthlyReport.findUniqueOrThrow({ where: { id: ids.report } });
    expect(row).toMatchObject({ status: 'APPROVED', figuresFinal: true, reopenCount: 1 });
    expect(row.figuresAt).toEqual(before.figuresAt);
  });

  it('a department counts each of its projects once; a project in two departments counts in each', async () => {
    clock = new Date('2027-03-25T06:00:00Z');
    const d1 = await service.get(rev, ids.d1Report);
    expect(d1.figures!.projects).toBe(2);
    expect(d1.figures!.tasks.opened).toBe(4); // p1: 3 (one added in the test above) + p2: 1
    expect(d1.figures).not.toHaveProperty('training'); // a reviewer who is not an administrator or Training manager
    const d2 = await service.get(rev, ids.d2Report);
    expect(d2.figures!.projects).toBe(1);
    expect(d2.figures!.tasks.opened).toBe(3);
  });

  it('someone not on the assignment gets 404', async () => {
    const outsider = await w.user();
    await expect(service.get({ id: outsider.id, roles: ['EMPLOYEE'] }, ids.report)).rejects.toMatchObject({ status: 404 });
    await expect(service.trends({ id: outsider.id, roles: ['EMPLOYEE'] }, `project:${ids.p1}`, 'f_done')).rejects.toMatchObject({ status: 404 });
  });
});
