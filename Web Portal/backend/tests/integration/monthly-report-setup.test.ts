import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { testPrisma } from './test-prisma';
import { batch4aWorld } from './batch4a-helpers';
import { createPrismaReportStore } from '../../src/modules/monthly-reports/prisma-report-store';
import { createSetupService, type SetupViewer } from '../../src/modules/monthly-reports/setup-service';
import type { TemplateSection } from '../../src/modules/monthly-reports/template-rules';

// Requires a running MySQL / MariaDB (TEST_DATABASE_URL) with migrations applied.
// Monthly reports setup (20 Dec 2026): templates and their version rows, assignments with targets and people,
// a scope's settings with its distribution list replaced (ADMINS/MANAGERS rows have no person, never doubled), and
// "apply to Draft/Pending" leaving a submitted report as it was.
const prisma = testPrisma();
const w = batch4aWorld(prisma, 'MRS');
const store = createPrismaReportStore(prisma);
const service = createSetupService({ store, zone: 'Asia/Muscat', now: () => new Date('2026-12-20T08:00:00Z') });
let admin: SetupViewer;
let pm = '';
let projectId = '';
let companyId = '';
const templateIds: string[] = [];

const SECTIONS: TemplateSection[] = [{ id: 's_main', title: 'Progress', fields: [{ id: 'f_done', type: 'LONG_TEXT', label: 'What was done', required: true }, { id: 'f_cost', type: 'NUMBER', label: 'Cost', required: false }] }];

async function clean() {
  const assignments = (await prisma.reportAssignment.findMany({ where: { templateId: { in: templateIds } }, select: { id: true } })).map((a) => a.id);
  await prisma.monthlyReport.deleteMany({ where: { assignmentId: { in: assignments } } });
  await prisma.reportAssignment.deleteMany({ where: { id: { in: assignments } } });
  await prisma.reportTemplate.deleteMany({ where: { id: { in: templateIds } } });
  if (companyId) {
    await prisma.reportDistribution.deleteMany({ where: { scopeKey: `company:${companyId}` } });
    await prisma.reportScopeSettings.deleteMany({ where: { scopeKey: `company:${companyId}` } });
  }
}

beforeAll(async () => {
  await w.clean();
  const a = await w.user(true);
  admin = { id: a.id, roles: ['ADMIN'] };
  pm = (await w.user()).id;
  projectId = (await w.project(pm)).p.id;
  companyId = (await prisma.company.create({ data: { name: `MRS Contoso ${Date.now().toString(36)}`, code: `MR${Date.now().toString(36).slice(-6).toUpperCase()}` } })).id;
});

afterAll(async () => {
  await clean();
  await w.clean();
  await prisma.company.deleteMany({ where: { id: companyId } });
  await prisma.$disconnect();
});

describe('monthly reports setup on the database', () => {
  it('a template is made at version 1 with its version row; an edit adds version 2', async () => {
    const t = await service.createTemplate(admin, { name: 'Contoso project monthly', sections: SECTIONS });
    templateIds.push(t.id);
    const changed = structuredClone(SECTIONS);
    changed[0]!.fields[0]!.label = 'What was achieved';
    const { template } = await service.updateTemplate(admin, t.id, { sections: changed });
    expect(template.version).toBe(2);
    const versions = await service.templateVersions(admin, t.id);
    expect(versions.map((v) => v.version)).toEqual([2, 1]);
    expect(versions[1]!.sections).toEqual(SECTIONS);
    expect(versions[0]!.sections).toEqual(changed);
  });

  it('an assignment keeps its targets and people; the default submitter is the project’s owner', async () => {
    expect(await service.assignmentDefaults(admin, 'PROJECT', projectId)).toEqual({ submitterIds: [pm] });
    const a = await service.createAssignment(admin, {
      templateId: templateIds[0]!,
      targets: [{ kind: 'PROJECT', id: projectId }],
      submitterIds: [pm],
      reviewerIds: [admin.id],
      reviewManagers: true,
      openDay: 25,
      dueDay: 3,
      startMonth: '2026-12',
      active: true,
    });
    expect(a).toMatchObject({ openDay: 25, dueDay: 3, startMonth: '2026-12', reviewManagers: true, submitterIds: [pm], reviewerIds: [admin.id], targets: [{ kind: 'PROJECT', id: projectId, targetKey: `project:${projectId}` }] });
    const edited = await service.updateAssignment(admin, a.id, { ...a, submitterIds: [admin.id, pm], reviewerIds: [] });
    expect(edited.submitterIds.sort()).toEqual([admin.id, pm].sort());
    expect(edited.reviewerIds).toEqual([]);
    expect(await prisma.reportAssignmentPerson.count({ where: { assignmentId: a.id } })).toBe(2);
    expect((await service.assignmentFor(`project:${projectId}`, '2027-01'))?.id).toBe(a.id);
    await expect(service.removeTemplate(admin, templateIds[0]!)).rejects.toMatchObject({ status: 409 });
  });

  it('apply to Draft/Pending changes those only, keeps answers by field id, and records the event', async () => {
    const t = templateIds[0]!;
    const assignmentId = (await prisma.reportAssignment.findFirstOrThrow({ where: { templateId: t } })).id;
    const base = { assignmentId, templateId: t, templateVersion: 1, structure: SECTIONS as object[], answers: { f_done: '<p>Done</p>', f_cost: 5 }, kind: 'PROJECT', projectId };
    const submitted = await prisma.monthlyReport.create({ data: { ...base, targetKey: `project:${projectId}`, month: '2026-11', status: 'SUBMITTED' } });
    const draft = await prisma.monthlyReport.create({ data: { ...base, targetKey: `project:${projectId}`, month: '2026-12', status: 'DRAFT' } });
    const { applied, template } = await service.updateTemplate(admin, t, { applyToOpen: true });
    expect(applied).toBe(1);
    const [s, d] = await Promise.all([prisma.monthlyReport.findUniqueOrThrow({ where: { id: submitted.id } }), prisma.monthlyReport.findUniqueOrThrow({ where: { id: draft.id } })]);
    expect(s.structure).toEqual(SECTIONS);
    expect(s.templateVersion).toBe(1);
    expect(d.structure).toEqual(template.sections);
    expect(d.templateVersion).toBe(2);
    expect(d.answers).toEqual({ f_done: '<p>Done</p>', f_cost: 5 });
    expect(d.version).toBe(1);
    // a stale copy (save counter moved on) is never written over
    expect(await store.applyTemplate(d.id, 0, { structure: SECTIONS, answers: {}, templateVersion: 1, lang: 'en' }, { reportId: d.id, actorId: admin.id, type: 'TEMPLATE_APPLIED', version: 1 })).toBe(false);
    expect((await prisma.monthlyReport.findUniqueOrThrow({ where: { id: d.id } })).answers).toEqual({ f_done: '<p>Done</p>', f_cost: 5 });
    expect(await prisma.monthlyReportEvent.findMany({ where: { reportId: { in: [s.id, d.id] } }, select: { reportId: true, type: true, actorId: true, version: true } })).toEqual([{ reportId: d.id, type: 'TEMPLATE_APPLIED', actorId: admin.id, version: 1 }]);
  });

  it('settings saved twice keep ONE row per kind (the NULL-person rows are replaced, not doubled)', async () => {
    const scope = `company:${companyId}`;
    const body = { consolidationDay: 12, autoBuild: true, autoSend: true, distribution: { admins: true, managers: true, userIds: [pm] } };
    // Automatic sending is switched on on the list that was previewed (21 Dec 2026).
    const { key } = await service.previewSettings(admin, scope, body);
    await service.saveSettings(admin, scope, { ...body, previewKey: key });
    await service.saveSettings(admin, scope, body);
    expect(await prisma.reportDistribution.count({ where: { scopeKey: scope } })).toBe(3);
    expect(await service.getSettings(admin, scope)).toMatchObject({ consolidationDay: 12, autoBuild: true, autoSend: true, autoById: admin.id, distribution: { admins: true, managers: true, userIds: [pm] } });
    await service.saveSettings(admin, scope, { ...body, autoSend: false, distribution: { admins: false, managers: false, userIds: [] } });
    expect(await prisma.reportDistribution.count({ where: { scopeKey: scope } })).toBe(0);
  });

  it('the AI switch for automatic builds: off on a saved row; on records the administrator charged; a save leaving it out keeps it; off clears it', async () => {
    const scope = `company:${companyId}`;
    const body = { consolidationDay: 10, autoBuild: true, autoSend: false, distribution: { admins: false, managers: false, userIds: [] } };
    expect(await service.saveSettings(admin, scope, body)).toMatchObject({ autoAi: false, autoAiById: null, aiBy: null });
    await service.saveSettings(admin, scope, { ...body, autoAi: true });
    expect(await prisma.reportScopeSettings.findUniqueOrThrow({ where: { scopeKey: scope } })).toMatchObject({ autoAi: true, autoAiById: admin.id });
    expect((await service.getSettings(admin, scope)).aiBy).toMatchObject({ id: admin.id, active: true });
    await service.saveSettings(admin, scope, body);
    expect((await prisma.reportScopeSettings.findUniqueOrThrow({ where: { scopeKey: scope } })).autoAi).toBe(true);
    await service.saveSettings(admin, scope, { ...body, autoAi: false });
    expect(await prisma.reportScopeSettings.findUniqueOrThrow({ where: { scopeKey: scope } })).toMatchObject({ autoAi: false, autoAiById: null });
  });
});
