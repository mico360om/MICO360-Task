import { describe, it, expect, beforeEach } from 'vitest';
import { createMemoryReportStore, type MemoryReportSeed } from './memory-report-store';
import { createSetupService, pickAssignment, type AssignmentInput, type SetupViewer } from './setup-service';
import { defaultSections, type TemplateSection } from './template-rules';
import type { AssignmentRow } from './report-store';

const admin: SetupViewer = { id: 'admin', roles: ['ADMIN'], ip: null };
const SECTIONS: TemplateSection[] = [
  {
    id: 's_main',
    title: 'Progress',
    fields: [
      { id: 'f_done', type: 'LONG_TEXT', label: 'What was done', required: true },
      { id: 'f_cost', type: 'NUMBER', label: 'Cost', required: false },
    ],
  },
];

const report = (id: string, status: MemoryReportSeed['status']): MemoryReportSeed => ({
  id,
  templateId: 'tpl',
  status,
  templateVersion: 1,
  structure: structuredClone(SECTIONS),
  answers: { f_done: '<p>Fit-out done</p>', f_cost: 1200 },
  lang: 'en',
  version: 3,
});

let mem: ReturnType<typeof createMemoryReportStore>;
let audits: Array<{ action: string; module: string }>;
let now = new Date('2026-12-20T08:00:00Z');
const service = () =>
  createSetupService({ store: mem.store, zone: 'Asia/Muscat', now: () => now, audit: async (e) => void audits.push(e) });

beforeEach(() => {
  now = new Date('2026-12-20T08:00:00Z');
  audits = [];
  mem = createMemoryReportStore({
    companies: [
      { id: 'co-c', name: 'Contoso', active: true },
      { id: 'co-old', name: 'Fabrikam', active: false },
    ],
    projects: [
      { id: 'p1', code: 'NWF', name: 'Northwind Fit-out', live: true, companyIds: ['co-c'], managerIds: ['pm', 'gone'] },
      { id: 'p-arch', code: 'OLD', name: 'Acme Archive', live: false, companyIds: ['co-c'], managerIds: [] },
    ],
    departments: [
      { id: 'eng', name: 'Engineering', active: true, companyId: 'co-c', headIds: ['head'] },
      { id: 'fin', name: 'Finance', active: true, companyId: null, headIds: [] },
      { id: 'off', name: 'Closed', active: false, companyId: 'co-c', headIds: [] },
    ],
    people: [
      { id: 'admin', name: 'Admin', active: true, client: false },
      { id: 'pm', name: 'Amal Haddad', active: true, client: false },
      { id: 'head', name: 'Omar Said', active: true, client: false },
      { id: 'rev', name: 'Layla Nasser', active: true, client: false },
      { id: 'gone', name: 'Former Person', active: false, client: false },
      { id: 'cl', name: 'Contoso Client', active: true, client: true },
    ],
    templates: [{ id: 'tpl', name: 'Project monthly', sections: SECTIONS }],
    reports: [report('march', 'SUBMITTED'), report('april', 'DRAFT'), report('may', 'PENDING')],
    admins: ['admin'],
  });
});

const assignment = (over: Partial<AssignmentInput> = {}): AssignmentInput => ({
  templateId: 'tpl',
  targets: [{ kind: 'PROJECT', id: 'p1' }],
  submitterIds: ['pm'],
  reviewerIds: [],
  reviewManagers: false,
  openDay: 20,
  dueDay: 5,
  startMonth: '2026-12',
  active: true,
  ...over,
});

describe('Monthly reports setup: who may use it', () => {
  it('only an effective administrator (not a Manager, not Manager View)', async () => {
    await expect(service().listTemplates({ id: 'm', roles: ['MANAGER'] })).rejects.toMatchObject({ status: 403 });
    await expect(service().listTemplates({ id: 'admin', roles: ['ADMIN'], managerView: true })).rejects.toMatchObject({ status: 403 });
    await expect(service().listTemplates({ id: 'cl', roles: ['CLIENT'] })).rejects.toMatchObject({ status: 404 });
    expect((await service().listTemplates(admin)).map((t) => t.name)).toEqual(['Project monthly']);
  });
});

describe('Templates', () => {
  it('a new template starts at version 1 with the standard sections in its language, and is audited', async () => {
    const t = await service().createTemplate(admin, { name: '  Department monthly ', lang: 'ar' });
    expect(t).toMatchObject({ name: 'Department monthly', lang: 'ar', version: 1, status: 'ACTIVE' });
    expect(t.sections).toEqual(defaultSections('ar'));
    expect(mem.versions().filter((v) => v.templateId === t.id).map((v) => v.version)).toEqual([1]);
    expect(audits).toEqual([expect.objectContaining({ module: 'monthly-reports', action: 'template.create' })]);
  });

  it('refuses a bad template in words', async () => {
    await expect(service().createTemplate(admin, { name: ' ' })).rejects.toMatchObject({ status: 400, message: 'Give the template a name.' });
    await expect(service().createTemplate(admin, { name: 'X', sections: [] })).rejects.toMatchObject({ status: 400, message: 'Add at least one section.' });
  });

  it('an edit makes version 2; a SUBMITTED report keeps its structure; Draft/Pending change only when asked (Review Focus 2)', async () => {
    const renamed = structuredClone(SECTIONS);
    renamed[0]!.fields[0]!.label = 'What was achieved';
    renamed[0]!.fields.splice(1, 1); // Cost removed
    renamed[0]!.fields.push({ id: 'f_next', type: 'SHORT_TEXT', label: 'Next step', required: false });

    const first = await service().updateTemplate(admin, 'tpl', { sections: renamed });
    expect(first).toMatchObject({ template: { version: 2 }, applied: 0 });
    expect(mem.versions().filter((v) => v.templateId === 'tpl').map((v) => v.version).sort()).toEqual([1, 2]);
    for (const r of mem.reports()) expect(r.structure, r.id).toEqual(SECTIONS);

    const second = await service().updateTemplate(admin, 'tpl', { applyToOpen: true });
    expect(second).toMatchObject({ template: { version: 2 }, applied: 2 });
    const byId = new Map(mem.reports().map((r) => [r.id, r]));
    expect(byId.get('march')!.structure).toEqual(SECTIONS);
    expect(byId.get('march')!.answers).toEqual({ f_done: '<p>Fit-out done</p>', f_cost: 1200 });
    for (const id of ['april', 'may']) {
      const r = byId.get(id)!;
      expect(r.structure).toEqual(renamed);
      expect(r.templateVersion).toBe(2);
      // the renamed field keeps its answer (matched by id); the removed one's answer goes
      expect(r.answers).toEqual({ f_done: '<p>Fit-out done</p>' });
      expect(r.version).toBe(4);
    }
    expect(mem.events().map((e) => [e.reportId, e.type, e.actorId])).toEqual([
      ['april', 'TEMPLATE_APPLIED', 'admin'],
      ['may', 'TEMPLATE_APPLIED', 'admin'],
    ]);
  });

  it('an unchanged body makes no new version', async () => {
    const same = await service().updateTemplate(admin, 'tpl', { name: 'Project monthly', sections: SECTIONS });
    expect(same.template.version).toBe(1);
    expect(audits).toEqual([]);
  });

  it('delete only while never used and with no assignment; otherwise "Deactivate it instead"', async () => {
    mem.markUsed('tpl');
    await expect(service().removeTemplate(admin, 'tpl')).rejects.toMatchObject({ status: 409, message: 'This template has been used for reports. Deactivate it instead.' });
    const fresh = await service().createTemplate(admin, { name: 'Spare' });
    await service().createAssignment(admin, assignment({ templateId: fresh.id }));
    await expect(service().removeTemplate(admin, fresh.id)).rejects.toMatchObject({ status: 409, message: 'An assignment uses this template. Deactivate it instead.' });
    const other = await service().createTemplate(admin, { name: 'Unused' });
    await service().removeTemplate(admin, other.id);
    await expect(service().getTemplate(admin, other.id)).rejects.toMatchObject({ status: 404 });
  });

  it('duplicate adds "(copy)" in the template’s language, at version 1', async () => {
    const en = await service().duplicateTemplate(admin, 'tpl');
    expect(en).toMatchObject({ name: 'Project monthly (copy)', version: 1, status: 'ACTIVE', usedAt: null });
    expect(en.sections).toEqual(SECTIONS);
    const ar = await service().createTemplate(admin, { name: 'تقرير شهري', lang: 'ar' });
    expect((await service().duplicateTemplate(admin, ar.id)).name).toBe('تقرير شهري (نسخة)');
  });

  it('archive and restore; an archived template can’t be given to a new assignment', async () => {
    expect((await service().archiveTemplate(admin, 'tpl', true)).status).toBe('ARCHIVED');
    await expect(service().createAssignment(admin, assignment())).rejects.toMatchObject({ status: 400, message: 'That template is not active. Activate it first.' });
    expect((await service().archiveTemplate(admin, 'tpl', false)).status).toBe('ACTIVE');
  });
});

describe('Assignments', () => {
  it('a start month in the past is refused (company time)', async () => {
    await expect(service().createAssignment(admin, assignment({ startMonth: '2026-11' }))).rejects.toMatchObject({ status: 400, message: 'The first month can’t be before December 2026.' });
    // 31 Dec 21:00 UTC is already 1 January in Muscat
    now = new Date('2026-12-31T21:00:00Z');
    await expect(service().createAssignment(admin, assignment({ startMonth: '2026-12' }))).rejects.toMatchObject({ status: 400 });
    expect((await service().createAssignment(admin, assignment({ startMonth: '2027-01' }))).startMonth).toBe('2027-01');
  });

  it('needs at least one active submitter; every person must be active staff', async () => {
    await expect(service().createAssignment(admin, assignment({ submitterIds: [] }))).rejects.toMatchObject({ status: 400, message: 'Choose at least one person to write the report.' });
    await expect(service().createAssignment(admin, assignment({ submitterIds: ['gone'] }))).rejects.toMatchObject({ status: 400, message: '“Former Person” can’t be chosen: only active staff accounts can.' });
    await expect(service().createAssignment(admin, assignment({ reviewerIds: ['cl'] }))).rejects.toMatchObject({ status: 400 });
  });

  it('a shared department can’t use "Managers review" and needs named reviewers', async () => {
    const shared = assignment({ targets: [{ kind: 'DEPARTMENT', id: 'fin' }], reviewManagers: true, reviewerIds: ['rev'] });
    await expect(service().createAssignment(admin, shared)).rejects.toMatchObject({ status: 400, message: '“Finance” is shared by every company: choose its reviewers by name instead of the company’s Managers.' });
    await expect(service().createAssignment(admin, { ...shared, reviewManagers: false, reviewerIds: [] })).rejects.toMatchObject({ status: 400, message: '“Finance” is shared by every company: choose who reviews its report.' });
    expect((await service().createAssignment(admin, { ...shared, reviewManagers: false })).targets).toEqual([{ kind: 'DEPARTMENT', id: 'fin', targetKey: 'department:fin' }]);
  });

  it('archived projects and inactive departments can’t be chosen', async () => {
    await expect(service().createAssignment(admin, assignment({ targets: [{ kind: 'PROJECT', id: 'p-arch' }] }))).rejects.toMatchObject({ status: 400, message: 'The project “Acme Archive” is archived or deleted.' });
    await expect(service().createAssignment(admin, assignment({ targets: [{ kind: 'DEPARTMENT', id: 'off' }] }))).rejects.toMatchObject({ status: 400, message: 'The department “Closed” is inactive.' });
    await expect(service().createAssignment(admin, assignment({ targets: [] }))).rejects.toMatchObject({ status: 400, message: 'Choose at least one project or department.' });
  });

  it('a second active assignment on a target replaces the first from its start month; a third is refused', async () => {
    const s = service();
    const first = await s.createAssignment(admin, assignment({ startMonth: '2026-12' }));
    const second = await s.createAssignment(admin, assignment({ startMonth: '2027-03', submitterIds: ['head'] }));
    expect((await s.assignmentFor('project:p1', '2026-12'))?.id).toBe(first.id);
    expect((await s.assignmentFor('project:p1', '2027-02'))?.id).toBe(first.id);
    expect((await s.assignmentFor('project:p1', '2027-03'))?.id).toBe(second.id);
    expect((await s.assignmentFor('project:p1', '2027-09'))?.id).toBe(second.id);
    expect(await s.assignmentFor('project:p1', '2026-11')).toBeNull();
    await expect(s.createAssignment(admin, assignment({ startMonth: '2027-05' }))).rejects.toMatchObject({
      status: 409,
      message: '“Northwind Fit-out” already has a change waiting from March 2027. Change that assignment instead.',
    });
    await expect(s.createAssignment(admin, assignment({ startMonth: '2026-12' }))).rejects.toMatchObject({ status: 409, message: '“Northwind Fit-out” already has an assignment that starts in December 2026.' });
    // once March is the current month, a new change may wait again
    now = new Date('2027-03-10T08:00:00Z');
    const third = await s.createAssignment(admin, assignment({ startMonth: '2027-06' }));
    expect((await s.assignmentFor('project:p1', '2027-06'))?.id).toBe(third.id);
    expect(audits.filter((a) => a.action === 'assignment.create')).toHaveLength(3);
  });

  it('an inactive assignment is never chosen and is not counted', async () => {
    const s = service();
    const off = await s.createAssignment(admin, assignment({ active: false }));
    expect(await s.assignmentFor('project:p1', '2026-12')).toBeNull();
    const on = await s.createAssignment(admin, assignment());
    expect((await s.assignmentFor('project:p1', '2026-12'))?.id).toBe(on.id);
    await expect(s.updateAssignment(admin, off.id, assignment({ active: true }))).rejects.toMatchObject({ status: 409 });
  });

  it('an update keeps a start month that has since passed, but a changed one must not be in the past', async () => {
    const s = service();
    const a = await s.createAssignment(admin, assignment({ startMonth: '2026-12' }));
    now = new Date('2027-02-10T08:00:00Z');
    const kept = await s.updateAssignment(admin, a.id, assignment({ startMonth: '2026-12', dueDay: 7, reviewerIds: ['rev'] }));
    expect(kept).toMatchObject({ dueDay: 7, reviewerIds: ['rev'], startMonth: '2026-12' });
    await expect(s.updateAssignment(admin, a.id, assignment({ startMonth: '2027-01' }))).rejects.toMatchObject({ status: 400 });
    await expect(s.updateAssignment(admin, 'nope', assignment())).rejects.toMatchObject({ status: 404 });
  });

  it('days and months in range', async () => {
    await expect(service().createAssignment(admin, assignment({ openDay: 0 }))).rejects.toMatchObject({ status: 400 });
    await expect(service().createAssignment(admin, assignment({ dueDay: 32 }))).rejects.toMatchObject({ status: 400 });
    await expect(service().createAssignment(admin, assignment({ startMonth: '2027-13' }))).rejects.toMatchObject({ status: 400 });
  });

  it('default submitters: the project’s managers / the department’s Heads (active staff only)', async () => {
    expect(await service().assignmentDefaults(admin, 'PROJECT', 'p1')).toEqual({ submitterIds: ['pm'] });
    expect(await service().assignmentDefaults(admin, 'DEPARTMENT', 'eng')).toEqual({ submitterIds: ['head'] });
    await expect(service().assignmentDefaults(admin, 'DEPARTMENT', 'nope')).rejects.toMatchObject({ status: 404 });
  });

  it('pickAssignment: the active one with the greatest start month on or before the month', () => {
    const row = (id: string, startMonth: string, active = true): AssignmentRow =>
      ({ id, startMonth, active, targets: [{ kind: 'PROJECT', id: 'p1', targetKey: 'project:p1' }] }) as AssignmentRow;
    const list = [row('a', '2026-01'), row('b', '2026-06'), row('c', '2026-04', false)];
    expect(pickAssignment(list, 'project:p1', '2026-05')?.id).toBe('a');
    expect(pickAssignment(list, 'project:p1', '2026-06')?.id).toBe('b');
    expect(pickAssignment(list, 'project:p2', '2026-06')).toBeNull();
  });
});

describe('An assignment and its reports (owner, 21 Dec 2026: "Not able to fill the report")', () => {
  it('opens what is due as soon as an active assignment is saved, never for a paused one; a failure never fails the saving', async () => {
    let opened = 0;
    const s = createSetupService({ store: mem.store, zone: 'Asia/Muscat', now: () => now, openDue: async () => void (opened += 1) });
    const a = await s.createAssignment(admin, assignment({ active: false, startMonth: '2026-12' }));
    expect(opened).toBe(0);
    await s.updateAssignment(admin, a.id, assignment({ startMonth: '2026-12' }));
    expect(opened).toBe(1);
    const broken = createSetupService({ store: mem.store, zone: 'Asia/Muscat', now: () => now, openDue: async () => { throw new Error('no'); } });
    await expect(broken.updateAssignment(admin, a.id, assignment({ startMonth: '2026-12' }))).resolves.toMatchObject({ id: a.id });
  });

  it('the list shows each target’s newest report and the day the next opens', async () => {
    const s = service();
    const a = await s.createAssignment(admin, assignment({ startMonth: '2026-12', openDay: 20 }));
    expect((await s.listAssignments(admin))[0]!.targets[0]!.report).toBeUndefined();
    for (const month of ['2026-11', '2026-12']) {
      await mem.store.createReport({ assignmentId: a.id, targetKey: 'project:p1', kind: 'PROJECT', projectId: 'p1', departmentId: null, month, templateId: 'tpl', templateVersion: 1, structure: SECTIONS, lang: 'en', openedOn: `${month}-20`, dueOn: '2027-01-05', openedLate: false }, { actorId: null, type: 'OPENED' });
    }
    const [view] = await s.listAssignments(admin);
    expect(view!.targets[0]!.report).toMatchObject({ month: '2026-12', status: 'PENDING', dueOn: '2027-01-05' });
    expect(view!.opensOn).toBe('2027-01-20');
    // Before the opening day it is this month's; from a later first month, that month's; paused, none.
    now = new Date('2026-12-10T08:00:00Z');
    expect((await s.listAssignments(admin))[0]!.opensOn).toBe('2026-12-20');
    await s.updateAssignment(admin, a.id, assignment({ startMonth: '2027-03', openDay: 31 }));
    expect((await s.listAssignments(admin))[0]!.opensOn).toBe('2027-03-31');
    await s.updateAssignment(admin, a.id, assignment({ startMonth: '2027-03', active: false }));
    expect((await s.listAssignments(admin))[0]!.opensOn).toBeUndefined();
  });
});

describe('Options and settings', () => {
  it('options: live projects, active departments, active staff, active templates and companies', async () => {
    const o = await service().options(admin);
    expect(o.projects.map((p) => p.id)).toEqual(['p1']);
    expect(o.departments.map((d) => d.id)).toEqual(['eng', 'fin']);
    expect(o.people.map((p) => p.id).sort()).toEqual(['admin', 'head', 'pm', 'rev']);
    expect(o.templates.map((t) => t.id)).toEqual(['tpl']);
    expect(o.companies).toEqual([{ id: 'co-c', name: 'Contoso' }]);
  });

  it('no settings row means the defaults; nothing on the list', async () => {
    expect(await service().getSettings(admin, 'all')).toEqual({ scopeKey: 'all', consolidationDay: 10, autoBuild: true, autoSend: false, autoById: null, autoAi: false, autoAiById: null, aiBy: null, attachPdf: false, distribution: { admins: false, managers: false, userIds: [] }, cc: { userIds: [], emails: [] }, noAccess: [], next: { month: '2026-11', on: '2026-12-10', due: true, version: null, approved: false, waiting: [] } });
  });

  it('the AI switch for automatic builds: off by default; turning it on records (and audits) the administrator charged; off clears it', async () => {
    const s = service();
    const body = { consolidationDay: 10, autoBuild: true, autoSend: false, distribution: { admins: false, managers: false, userIds: [] } };
    // Saving automatic building on leaves the AI switch off: nobody is charged.
    expect(await s.saveSettings(admin, 'all', body)).toMatchObject({ autoBuild: true, autoById: 'admin', autoAi: false, autoAiById: null, aiBy: null });
    // Turning it on records who did, and names them.
    const on = await s.saveSettings(admin, 'all', { ...body, autoAi: true });
    expect(on).toMatchObject({ autoAi: true, autoAiById: 'admin', aiBy: { id: 'admin', name: 'Admin', active: true } });
    expect(audits.filter((a) => a.action === 'settings.auto_ai')).toEqual([expect.objectContaining({ userId: 'admin', entityId: 'all', newValue: { autoAi: true, chargedTo: 'admin' } })]);
    // Another administrator saves with it still on: the one charged stays. Leaving the field out keeps it as it is.
    const other: SetupViewer = { id: 'admin2', roles: ['ADMIN'], ip: null };
    expect((await s.saveSettings(other, 'all', { ...body, autoAi: true })).autoAiById).toBe('admin');
    expect((await s.saveSettings(other, 'all', body)).autoAi).toBe(true);
    // Off: nobody is charged.
    expect(await s.saveSettings(other, 'all', { ...body, autoAi: false })).toMatchObject({ autoAi: false, autoAiById: null, aiBy: null });
    expect(audits.filter((a) => a.action === 'settings.auto_ai').map((a) => (a as unknown as { newValue: unknown }).newValue)).toEqual([{ autoAi: true, chargedTo: 'admin' }, { autoAi: false, chargedTo: null }]);
    // Switched on by someone who is no longer an active administrator: named, and automatic summaries are plain.
    await mem.store.saveSettings({ scopeKey: 'all', consolidationDay: 10, autoBuild: true, autoSend: false, autoById: null, autoAi: true, autoAiById: 'rev' }, []);
    expect((await s.getSettings(admin, 'all')).aiBy).toEqual({ id: 'rev', name: 'Layla Nasser', active: false });
  });

  it('names the people on the list who no longer have access (moved to another company, or no longer active staff) — greyed, to remove', async () => {
    const s = service();
    await s.saveSettings(admin, 'company:co-c', { consolidationDay: 10, autoBuild: true, autoSend: false, distribution: { admins: false, managers: false, userIds: ['rev', 'pm', 'admin'] } });
    expect((await s.getSettings(admin, 'company:co-c')).noAccess).toEqual([]);
    // Layla moved: no longer a member of Contoso. The administrator belongs to no company but always has access.
    mem.setMembers('co-c', ['pm']);
    const after = await s.getSettings(admin, 'company:co-c');
    expect(after.noAccess).toEqual([{ id: 'rev', name: 'Layla Nasser' }]);
    expect(after.distribution.userIds).toEqual(['admin', 'pm', 'rev']);
    // "All companies" needs no company; someone no longer active has no access anywhere.
    await mem.store.saveSettings({ scopeKey: 'all', consolidationDay: 10, autoBuild: true, autoSend: false, autoById: null }, [{ kind: 'USER', userId: 'rev' }, { kind: 'USER', userId: 'gone' }]);
    expect((await s.getSettings(admin, 'all')).noAccess).toEqual([{ id: 'gone', name: 'Former Person' }]);
  });

  it('saves settings and replaces the distribution list; turning automatic sending on records who did', async () => {
    const s = service();
    await s.saveSettings(admin, 'company:co-c', { consolidationDay: 12, autoBuild: false, autoSend: false, distribution: { admins: true, managers: true, userIds: ['rev', 'rev', 'pm'] } });
    expect(await s.getSettings(admin, 'company:co-c')).toMatchObject({ consolidationDay: 12, autoBuild: false, autoById: null, distribution: { admins: true, managers: true, userIds: ['pm', 'rev'] } });
    const other: SetupViewer = { id: 'admin2', roles: ['ADMIN'], ip: null };
    const on = { consolidationDay: 12, autoBuild: false, autoSend: true, distribution: { admins: true, managers: false, userIds: ['rev'] } };
    await s.saveSettings(other, 'company:co-c', { ...on, previewKey: (await s.previewSettings(other, 'company:co-c', on)).key });
    expect(await s.getSettings(admin, 'company:co-c')).toMatchObject({ autoSend: true, autoById: 'admin2', distribution: { admins: true, managers: false, userIds: ['rev'] } });
    // saving again with it still on keeps who turned it on
    await s.saveSettings(admin, 'company:co-c', { consolidationDay: 14, autoBuild: false, autoSend: true, distribution: { admins: true, managers: false, userIds: ['rev'] } });
    expect((await s.getSettings(admin, 'company:co-c')).autoById).toBe('admin2');
    expect(audits.filter((a) => a.action === 'settings.update')).toHaveLength(3);
  });

  it('refuses Managers for the all-companies report, unknown or inactive companies, people who aren’t active staff', async () => {
    const body = { consolidationDay: 10, autoBuild: true, autoSend: false, distribution: { admins: false, managers: true, userIds: [] } };
    await expect(service().saveSettings(admin, 'all', body)).rejects.toMatchObject({ status: 400, message: 'The company Managers option is only for one company’s report.' });
    await expect(service().saveSettings(admin, 'company:co-old', body)).rejects.toMatchObject({ status: 404 });
    await expect(service().getSettings(admin, 'company:nope')).rejects.toMatchObject({ status: 404 });
    await expect(service().getSettings(admin, 'bogus')).rejects.toMatchObject({ status: 404 });
    await expect(service().saveSettings(admin, 'all', { ...body, distribution: { admins: false, managers: false, userIds: ['cl'] } })).rejects.toMatchObject({ status: 400 });
    await expect(service().saveSettings(admin, 'all', { ...body, consolidationDay: 29, distribution: { admins: false, managers: false, userIds: [] } })).rejects.toMatchObject({ status: 400 });
  });
});

describe('Setup refusals in Arabic', () => {
  it('fixed sentences and sentences with names and months', async () => {
    const { translateText } = await import('../../lib/server-i18n');
    expect(translateText('Give the template a name.', 'ar')).toBe('أعطِ القالب اسمًا.');
    expect(translateText('“Northwind Fit-out” already has an assignment that starts in December 2026.', 'ar')).toBe('لدى «Northwind Fit-out» تكليف يبدأ في December 2026 بالفعل.');
    expect(translateText('Choose at most 100 people.', 'ar')).toBe('اختر 100 أشخاص على الأكثر.');
    expect(translateText('The company Managers option is only for one company’s report.', 'ar')).toBe('خيار مديري الشركة متاح فقط لتقرير شركة واحدة.');
  });
});

describe('Review round 1', () => {
  it('a target with a change waiting refuses any other active assignment, even one for this month', async () => {
    const s = service();
    await s.createAssignment(admin, assignment({ startMonth: '2027-02' }));
    await expect(s.createAssignment(admin, assignment({ startMonth: '2026-12' }))).rejects.toMatchObject({
      status: 409,
      message: '“Northwind Fit-out” already has a change waiting from February 2027. Change that assignment instead.',
    });
  });

  it('the list marks the older assignment’s target replacedFrom the newer one’s start month', async () => {
    const s = service();
    const old = await s.createAssignment(admin, assignment({ startMonth: '2026-12' }));
    const next = await s.createAssignment(admin, assignment({ startMonth: '2027-04' }));
    const list = await s.listAssignments(admin);
    expect(list.find((a) => a.id === old.id)!.targets).toEqual([expect.objectContaining({ targetKey: 'project:p1', name: 'Northwind Fit-out', replacedFrom: '2027-04' })]);
    expect(list.find((a) => a.id === next.id)!.targets[0]).not.toHaveProperty('replacedFrom');
  });

  it('apply to Draft never overwrites a save made meanwhile: it reads again and keeps the new answers', async () => {
    const renamed = structuredClone(SECTIONS);
    renamed[0]!.fields[0]!.label = 'What was achieved';
    await service().updateTemplate(admin, 'tpl', { sections: renamed });
    mem.saveBeforeNextApply('april', { f_done: '<p>Typed just now</p>', f_cost: 9 });
    const { applied } = await service().updateTemplate(admin, 'tpl', { applyToOpen: true });
    expect(applied).toBe(2);
    const april = mem.reports().find((r) => r.id === 'april')!;
    expect(april.answers).toEqual({ f_done: '<p>Typed just now</p>', f_cost: 9 });
    expect(april.structure).toEqual(renamed);
    expect(april.version).toBe(5); // 3 → 4 (the save) → 5 (the template)
    const ev = mem.events().find((e) => e.reportId === 'april')!;
    expect(ev).toMatchObject({ type: 'TEMPLATE_APPLIED', version: 5, meta: { fromVersion: 1, toVersion: 2 } });
  });

  it('a report already on a newer template version than the one applied is left alone', async () => {
    mem = createMemoryReportStore({
      people: [{ id: 'admin', name: 'Admin', active: true, client: false }],
      templates: [{ id: 'tpl', name: 'Project monthly', sections: SECTIONS, version: 2 }],
      reports: [{ ...report('april', 'DRAFT'), templateVersion: 3 }],
    });
    expect((await service().updateTemplate(admin, 'tpl', { applyToOpen: true })).applied).toBe(0);
    expect(mem.events()).toEqual([]);
  });

  it('a delete refused by the database (an assignment made meanwhile) is a 409 in words', async () => {
    const fresh = await service().createTemplate(admin, { name: 'Spare' });
    mem.store.removeTemplate = async () => {
      throw Object.assign(new Error('Foreign key constraint violated'), { code: 'P2003' });
    };
    await expect(service().removeTemplate(admin, fresh.id)).rejects.toMatchObject({ status: 409, message: 'An assignment uses this template. Deactivate it instead.' });
  });
});

describe('CC list, Attach PDF and turning automatic sending on (owner, 21 Dec 2026)', () => {
  const body = { consolidationDay: 10, autoBuild: true, autoSend: false, distribution: { admins: false, managers: false, userIds: ['rev'] } };
  const cc = (userIds: string[], ...emails: string[]) => ({ userIds, emails: emails.map((email) => ({ email, name: '' })) });

  it('keeps staff and outside addresses, each once; an active account’s address becomes that person', async () => {
    const s = service();
    const v = await s.saveSettings(admin, 'company:co-c', { ...body, attachPdf: true, cc: { userIds: ['pm'], emails: [{ email: ' Board@Northwind.test ', name: 'Board' }, { email: 'board@northwind.test', name: 'Twice' }, { email: 'head@contoso.test', name: 'x' }] } });
    expect(v).toMatchObject({ attachPdf: true, cc: { userIds: ['head', 'pm'], emails: [{ email: 'board@northwind.test', name: 'Board' }] } });
    // Settings saved without them keep them as they are.
    expect(await s.saveSettings(admin, 'company:co-c', body)).toMatchObject({ attachPdf: true, cc: v.cc });
    // Each scope has its own list.
    expect((await s.getSettings(admin, 'all')).cc).toEqual({ userIds: [], emails: [] });
  });

  it('refuses a bad address, an account that isn’t active, a client account and more than 50', async () => {
    const s = service();
    for (const bad of ['nope', 'a@b', 'a b@c.test', '<x@y.test>', 'a@b.test, c@d.test']) await expect(s.saveSettings(admin, 'all', { ...body, cc: cc([], bad) }), bad).rejects.toMatchObject({ status: 400 });
    await expect(s.saveSettings(admin, 'all', { ...body, cc: cc([], 'gone@contoso.test') })).rejects.toMatchObject({ status: 400 });
    await expect(s.saveSettings(admin, 'all', { ...body, cc: cc(['cl']) })).rejects.toMatchObject({ status: 400 });
    const many = (n: number) => cc([], ...Array.from({ length: n }, (_, i) => `p${i}@northwind.test`));
    await expect(s.saveSettings(admin, 'all', { ...body, cc: many(51) })).rejects.toMatchObject({ status: 400, message: 'A CC list can have at most 50 people.' });
    expect((await s.saveSettings(admin, 'all', { ...body, cc: many(50) })).cc.emails).toHaveLength(50);
  });

  it('automatic sending is turned on only on the preview that was confirmed, and never with nobody to send to', async () => {
    const s = service();
    const on = { ...body, autoSend: true };
    await expect(s.saveSettings(admin, 'all', on)).rejects.toMatchObject({ status: 409, code: 'PREVIEW_NEEDED' });
    await expect(s.saveSettings(admin, 'all', { ...on, distribution: { admins: false, managers: false, userIds: [] } })).rejects.toMatchObject({ status: 409, code: 'NO_RECIPIENTS' });
    const p = await s.previewSettings(admin, 'all', on);
    expect(p).toMatchObject({ people: [{ userId: 'rev', role: 'TO', via: 'LINK' }], next: { month: '2026-11', on: '2026-12-10' } });
    await expect(s.saveSettings(admin, 'all', { ...on, cc: cc(['pm']), previewKey: p.key })).rejects.toMatchObject({ status: 409, code: 'DISTRIBUTION_CHANGED' });
    expect((await s.getSettings(admin, 'all')).autoSend).toBe(false);
    expect((await s.saveSettings(admin, 'all', { ...on, previewKey: p.key })).autoSend).toBe(true);
    // Already on: other changes need no preview.
    expect((await s.saveSettings(admin, 'all', { ...on, consolidationDay: 12 })).autoSend).toBe(true);
    await expect(s.previewSettings({ id: 'm', roles: ['MANAGER'] }, 'all', on)).rejects.toMatchObject({ status: 403 });
  });
});
