import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { testPrisma } from './test-prisma';
import { batch4aWorld } from './batch4a-helpers';
import { createPrismaReportStore } from '../../src/modules/monthly-reports/prisma-report-store';
import { createCycleSweep } from '../../src/modules/monthly-reports/cycle-sweep';
import type { TemplateSection } from '../../src/modules/monthly-reports/template-rules';

// Requires a running MySQL / MariaDB (TEST_DATABASE_URL) with migrations applied.
// Monthly reports, the cycle sweep on the database (21 Dec 2026): two sweeps at once open exactly one report per target
// and month (UNIQUE + createMany skipDuplicates), the OPENED event and the template's usedAt are written with it, a
// later run creates and sends nothing, and a catch-up after downtime opens only the current cycle, marked late.
const prisma = testPrisma();
const w = batch4aWorld(prisma, 'MRC');
const TZ = 'Asia/Muscat';
const real = createPrismaReportStore(prisma);
const SECTIONS: TemplateSection[] = [{ id: 's_main', title: 'Progress', fields: [{ id: 'f_done', type: 'LONG_TEXT', label: 'What was achieved', required: true }] }];
const at = (day: string, hhmm = '09:00') => new Date(`${day}T${hhmm}:00+04:00`);

let templateId = '';
let assignmentId = '';
let projectId = '';
let submitter = '';
let reviewer = '';
const sent: Array<{ userId: string; type: string }> = [];
let now = at('2027-03-20');

// Only this test's assignment is swept (other test files may leave their own rows around while they run).
const store = { ...real, assignments: async () => (await real.assignments()).filter((a) => a.id === assignmentId) };
const sweep = () =>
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
  const [a, b] = await Promise.all([w.user(), w.user()]);
  [submitter, reviewer] = [a.id, b.id];
  projectId = (await w.project(submitter)).p.id;
  const u = Date.now().toString(36);
  templateId = (await prisma.reportTemplate.create({ data: { name: `MRC Contoso monthly ${u}`, sections: SECTIONS as object[], version: 3 } })).id;
  assignmentId = (await prisma.reportAssignment.create({ data: { templateId, startMonth: '2027-03' } })).id;
  await prisma.reportAssignmentTarget.create({ data: { assignmentId, kind: 'PROJECT', projectId, targetKey: `project:${projectId}` } });
  await prisma.reportAssignmentPerson.createMany({ data: [{ assignmentId, userId: submitter, role: 'SUBMITTER' }, { assignmentId, userId: reviewer, role: 'REVIEWER' }] });
});

afterAll(async () => {
  const ids = (await prisma.monthlyReport.findMany({ where: { assignmentId }, select: { id: true } })).map((r) => r.id);
  for (const id of ids) await prisma.reminderLog.deleteMany({ where: { dedupeKey: { contains: id } } });
  await prisma.monthlyReport.deleteMany({ where: { assignmentId } });
  await prisma.reportAssignment.deleteMany({ where: { id: assignmentId } });
  await prisma.reportTemplate.deleteMany({ where: { id: templateId } });
  await w.clean();
  await prisma.$disconnect();
});

describe('the monthly cycle sweep on the database', () => {
  it('nothing opens before the opening day', async () => {
    now = at('2027-03-19', '23:30');
    expect(await sweep().run()).toEqual({ opened: 0, reminded: 0 });
    expect(await prisma.monthlyReport.count({ where: { assignmentId } })).toBe(0);
  });

  it('two sweeps at once open exactly one report with its event; a third run creates and sends nothing', async () => {
    now = at('2027-03-20', '09:00');
    const both = await Promise.all([sweep().run(), sweep().run()]);
    expect(both.reduce((n, r) => n + r.opened, 0)).toBe(1);
    const rows = await prisma.monthlyReport.findMany({ where: { assignmentId } });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ targetKey: `project:${projectId}`, month: '2027-03', status: 'PENDING', templateVersion: 3, openedOn: '2027-03-20', dueOn: '2027-04-05', openedLate: false, answers: {} });
    expect(rows[0]!.structure).toEqual(SECTIONS);
    expect((await prisma.monthlyReportEvent.findMany({ where: { reportId: rows[0]!.id } })).map((e) => e.type)).toEqual(['OPENED']);
    expect((await prisma.reportTemplate.findUniqueOrThrow({ where: { id: templateId } })).usedAt).not.toBeNull();
    // The open notice went to the submitter once, whichever sweep got there.
    expect(sent).toEqual([{ userId: submitter, type: 'MONTHLY_REPORT_OPEN' }]);
    expect(await sweep().run()).toEqual({ opened: 0, reminded: 0 });
    expect(sent).toHaveLength(1);
  });

  it('the reminders read the open and waiting reports (statuses filter) and the overdue notice reaches both, once', async () => {
    expect((await real.reports({ statuses: ['SUBMITTED', 'UNDER_REVIEW'], targetKeys: [`project:${projectId}`] })).length).toBe(0);
    expect((await real.reports({ statuses: ['PENDING', 'DRAFT'], targetKeys: [`project:${projectId}`] })).length).toBe(1);
    now = at('2027-04-06', '09:00');
    expect((await sweep().run()).reminded).toBe(2);
    expect(sent.slice(1).map((s) => `${s.userId === submitter ? 's' : 'r'}:${s.type}`).sort()).toEqual(['r:MONTHLY_REPORT_OVERDUE', 's:MONTHLY_REPORT_OVERDUE']);
    expect(await sweep().run()).toEqual({ opened: 0, reminded: 0 });
  });

  it('a catch-up after downtime opens only the current cycle, marked late', async () => {
    await prisma.monthlyReport.deleteMany({ where: { assignmentId } });
    now = at('2027-04-12', '09:00'); // a week past the March due day
    const before = sent.length;
    expect(await sweep().run()).toEqual({ opened: 1, reminded: 1 });
    expect(sent.slice(before).map((s) => s.type)).toEqual(['MONTHLY_REPORT_OPEN']);
    const rows = await prisma.monthlyReport.findMany({ where: { assignmentId } });
    expect(rows.map((r) => [r.month, r.openedLate, r.openedOn])).toEqual([['2027-03', true, '2027-04-12']]);
  });
});
