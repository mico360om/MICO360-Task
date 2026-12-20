import { describe, expect, it } from 'vitest';
import { createDepartmentService, type DeptPerson, type DeptViewer } from './department-service';
import { createMemoryDepartmentStore } from './memory-department-store';

// Demo names only: companies Contoso (co-c) and Fabrikam (co-f).
const person = (id: string, name: string, departmentId: string | null, companyIds: string[], more: Partial<DeptPerson> = {}): DeptPerson => ({
  id,
  name,
  jobTitle: null,
  avatarUrl: null,
  departmentId,
  active: true,
  client: false,
  companyIds,
  ...more,
});

const ADMIN: DeptViewer = { id: 'admin', roles: ['ADMIN'] };
const MGR_C: DeptViewer = { id: 'mgr-c', roles: ['MANAGER'] };
const EMP_C: DeptViewer = { id: 'emp-c', roles: ['EMPLOYEE'] };
const EMP_F: DeptViewer = { id: 'emp-f', roles: ['EMPLOYEE'] };
const CLIENT: DeptViewer = { id: 'cl', roles: ['CLIENT'] };

function setup(extra: Parameters<typeof createMemoryDepartmentStore>[0] = {}) {
  const mem = createMemoryDepartmentStore({
    companies: { 'co-c': 'Contoso', 'co-f': 'Fabrikam' },
    departments: [
      { id: 'eng', name: 'Engineering' },
      { id: 'c-site', name: 'Site Works', companyId: 'co-c', scopeKey: 'co-c' },
      { id: 'f-qa', name: 'Quality', companyId: 'co-f', scopeKey: 'co-f' },
    ],
    people: [
      person('emp-c', 'Amal Contoso', 'eng', ['co-c']),
      person('emp-f', 'Omar Fabrikam', 'f-qa', ['co-f']),
      person('mgr-c', 'Rana Manager', null, ['co-c']),
      person('gone', 'Old Person', 'eng', ['co-c'], { active: false }),
      person('moved', 'Moved Person', 'c-site', ['co-f']),
    ],
    projects: [
      { id: 'pc', code: 'PC', name: 'Contoso Tower', status: 'ACTIVE', archived: false, companyIds: ['co-c'] },
      { id: 'pf', code: 'PF', name: 'Fabrikam Depot', status: 'ACTIVE', archived: false, companyIds: ['co-f'] },
    ],
    links: [
      { projectId: 'pc', departmentId: 'eng' },
      { projectId: 'pf', departmentId: 'eng' },
    ],
    ...extra,
  });
  const members: Record<string, string[]> = { 'mgr-c': ['co-c'], 'emp-c': ['co-c'], 'emp-f': ['co-f'], admin: [] };
  const audits: Array<{ action: string; module: string }> = [];
  const svc = createDepartmentService({
    store: mem.store,
    audit: async (e) => audits.push(e),
    access: {
      managerCompanyIds: async (v) => (v.roles.includes('MANAGER') ? (members[v.id] ?? []) : []),
      memberCompanyIds: async (id) => members[id] ?? [],
      visibleProjectIds: async (v) => (v.roles.includes('ADMIN') ? null : (members[v.id] ?? []).includes('co-c') ? ['pc'] : ['pf']),
      knownPeople: async (v) => (v.roles.includes('ADMIN') ? 'everyone' : new Set(['emp-c', 'mgr-c', 'gone', 'moved'].filter(() => (members[v.id] ?? []).includes('co-c')))),
    },
  });
  return { svc, mem, audits };
}

describe('Departments: who sees what', () => {
  it('staff see shared + their own companies’ departments; admins see all; clients get 404', async () => {
    const { svc } = setup();
    expect((await svc.list(EMP_C, { pick: null })).map((d) => d.id).sort()).toEqual(['c-site', 'eng']);
    expect((await svc.list(EMP_F, { pick: null })).map((d) => d.id).sort()).toEqual(['eng', 'f-qa']);
    expect((await svc.list(ADMIN, { pick: null })).map((d) => d.id).sort()).toEqual(['c-site', 'eng', 'f-qa']);
    expect((await svc.list(ADMIN, { pick: 'co-f' })).map((d) => d.id).sort()).toEqual(['eng', 'f-qa']);
    await expect(svc.list(CLIENT, { pick: null })).rejects.toMatchObject({ status: 404 });
    await expect(svc.get(EMP_C, 'f-qa')).rejects.toMatchObject({ status: 404 });
  });

  it('counts and lists only what the viewer can already see', async () => {
    const { svc } = setup();
    const eng = (await svc.list(EMP_C, { pick: null })).find((d) => d.id === 'eng')!;
    expect(eng.projects).toBe(1); // Contoso Tower only, not Fabrikam Depot
    expect(eng.people).toBe(1); // active, known: Amal (Old Person inactive)
    const page = await svc.get(EMP_C, 'eng');
    expect(page.projects.map((p) => p.id)).toEqual(['pc']);
    expect(page.people.map((p) => p.id).sort()).toEqual(['emp-c', 'gone']);
    const adminEng = (await svc.list(ADMIN, { pick: null })).find((d) => d.id === 'eng')!;
    expect(adminEng.projects).toBe(2);
  });

  it('a person who left the department’s company is flagged, never cleared', async () => {
    const { svc } = setup();
    const site = (await svc.list(ADMIN, { pick: null })).find((d) => d.id === 'c-site')!;
    expect(site.misfits).toBe(1);
    expect((await svc.get(ADMIN, 'c-site')).people.find((p) => p.id === 'moved')!.fits).toBe(false);
  });
});

describe('Departments: who manages', () => {
  it('a company Manager makes and changes only their companies’ company-only departments', async () => {
    const { svc } = setup();
    const made = await svc.create(MGR_C, { name: 'Logistics', companyId: 'co-c' });
    expect(made.scopeKey).toBe('co-c');
    await expect(svc.create(MGR_C, { name: 'Finance' })).rejects.toMatchObject({ status: 403 });
    await expect(svc.create(MGR_C, { name: 'Finance', companyId: 'co-f' })).rejects.toMatchObject({ status: 403 });
    await expect(svc.update(MGR_C, 'eng', { name: 'Eng' })).rejects.toMatchObject({ status: 403 });
    await expect(svc.remove(MGR_C, 'eng')).rejects.toMatchObject({ status: 403 });
    await expect(svc.setHeads(MGR_C, 'eng', ['emp-c'])).rejects.toMatchObject({ status: 403 });
    await expect(svc.update(MGR_C, 'f-qa', { active: false })).rejects.toMatchObject({ status: 404 }); // not even seen
    await expect(svc.create(EMP_C, { name: 'Mine', companyId: 'co-c' })).rejects.toMatchObject({ status: 403 });
    expect((await svc.update(MGR_C, 'c-site', { active: false })).active).toBe(false);
    await expect(svc.update(MGR_C, 'c-site', { companyId: null })).rejects.toMatchObject({ status: 403 }); // moving: admins
  });

  it('names: unique per scope ignoring case; a company can’t reuse a shared name, nor shared a company’s; two companies may share one', async () => {
    const { svc } = setup();
    await expect(svc.create(ADMIN, { name: 'engineering' })).rejects.toMatchObject({ status: 409, code: 'NAME_TAKEN' });
    await expect(svc.create(MGR_C, { name: 'ENGINEERING ', companyId: 'co-c' })).rejects.toMatchObject({ status: 409 });
    await expect(svc.create(ADMIN, { name: 'site works' })).rejects.toMatchObject({ status: 409 });
    await expect(svc.create(ADMIN, { name: 'Site Works', companyId: 'co-f' })).resolves.toMatchObject({ companyId: 'co-f' });
    await expect(svc.create(ADMIN, { name: 'x'.repeat(81) })).rejects.toMatchObject({ status: 400 });
    await svc.create(ADMIN, { name: 'Finance', code: 'FIN' });
    await expect(svc.create(ADMIN, { name: 'Money', code: 'fin' })).rejects.toMatchObject({ status: 409, code: 'CODE_TAKEN' });
  });

  it('deactivating keeps everyone on it; it leaves pickers but stays listed', async () => {
    const { svc, mem } = setup();
    await svc.update(ADMIN, 'eng', { active: false });
    expect((await svc.options(ADMIN, ['co-c'])).map((d) => d.id)).toEqual(['c-site']);
    expect((await svc.list(ADMIN, { pick: null })).find((d) => d.id === 'eng')!.active).toBe(false);
    expect((await mem.store.peopleIn(['eng'])).length).toBe(2);
  });

  it('delete is refused while anything uses it — people (even deactivated), projects, training assignments or rules', async () => {
    const only = (extra: Parameters<typeof createMemoryDepartmentStore>[0]) => setup({ links: [], people: [], ...extra });
    await expect(only({ people: [person('gone', 'Old', 'eng', [], { active: false })] }).svc.remove(ADMIN, 'eng')).rejects.toMatchObject({ status: 409, code: 'DEPARTMENT_IN_USE' });
    await expect(only({ links: [{ projectId: 'pc', departmentId: 'eng' }] }).svc.remove(ADMIN, 'eng')).rejects.toMatchObject({ status: 409 });
    await expect(only({ training: { assignments: ['eng'] } }).svc.remove(ADMIN, 'eng')).rejects.toMatchObject({ status: 409 });
    const rule = only({ training: { rules: ['eng'] } });
    await expect(rule.svc.remove(ADMIN, 'eng')).rejects.toMatchObject({ details: { reasons: ['1 training rule targets it'] } });
    const free = only({});
    await free.svc.remove(ADMIN, 'eng');
    expect(free.mem.rows.map((r) => r.id)).not.toContain('eng');
    expect(free.audits.map((a) => a.action)).toContain('department.delete');
  });

  it('moving between shared and a company: admins only, refused with what doesn’t fit', async () => {
    const { svc } = setup();
    await expect(svc.update(ADMIN, 'eng', { companyId: 'co-c' })).rejects.toMatchObject({ status: 409, code: 'MOVE_REFUSED', details: { misfits: ['Fabrikam Depot (PF)'] } });
    const ok = setup({ people: [], links: [] });
    expect((await ok.svc.update(ADMIN, 'eng', { companyId: 'co-c' })).scopeKey).toBe('co-c');
    expect(ok.audits.map((a) => a.action)).toContain('department.move');
  });

  it('Heads: a company-only department’s Head must be in its company; shared: anyone active on staff', async () => {
    const { svc } = setup();
    await expect(svc.setHeads(MGR_C, 'c-site', ['emp-f'])).rejects.toMatchObject({ status: 400 });
    expect((await svc.setHeads(MGR_C, 'c-site', ['emp-c'])).map((h) => h.name)).toEqual(['Amal Contoso']);
    expect((await svc.setHeads(ADMIN, 'eng', ['emp-f', 'emp-c'])).map((h) => h.id)).toEqual(['emp-c', 'emp-f']);
    await expect(svc.setHeads(ADMIN, 'eng', ['gone'])).rejects.toMatchObject({ status: 400 });
  });
});

describe('Departments on projects and people', () => {
  it('a project takes departments usable in its companies; ones it has stay even when no longer usable', async () => {
    const { svc, mem, audits } = setup();
    const pf = { id: 'pf', companyIds: ['co-f'] };
    await expect(svc.setProjectDepartments(ADMIN, pf, ['eng', 'c-site'])).rejects.toMatchObject({ status: 400 });
    expect((await svc.setProjectDepartments(ADMIN, pf, ['eng', 'f-qa'])).map((d) => d.id)).toEqual(['eng', 'f-qa']);
    await svc.update(ADMIN, 'f-qa', { active: false });
    expect((await svc.setProjectDepartments(ADMIN, pf, ['f-qa'])).map((d) => d.id)).toEqual(['f-qa']); // kept, inactive
    expect(mem.links.filter((l) => l.projectId === 'pf')).toEqual([{ projectId: 'pf', departmentId: 'f-qa' }]);
    expect(audits.filter((a) => a.action === 'project.departments').length).toBe(2);
  });

  it('a person’s department must be active and belong to one of their companies (or be shared)', async () => {
    const { svc } = setup();
    await expect(svc.checkPersonDepartment('eng', [])).resolves.toBeUndefined();
    await expect(svc.checkPersonDepartment('c-site', ['co-c'])).resolves.toBeUndefined();
    await expect(svc.checkPersonDepartment('c-site', ['co-f'])).rejects.toMatchObject({ status: 400 });
    await expect(svc.checkPersonDepartment('nope', ['co-f'])).rejects.toMatchObject({ status: 400 });
    await expect(svc.checkPersonDepartment(null, [])).resolves.toBeUndefined();
  });

  it('the person card: name, job title, department, and an empty extra slot; never for clients or strangers', async () => {
    const { svc } = setup();
    const card = await svc.personCard(EMP_C, 'emp-c');
    expect(card).toMatchObject({ name: 'Amal Contoso', department: { id: 'eng', name: 'Engineering' }, extra: {} });
    await expect(svc.personCard(EMP_C, 'emp-f')).rejects.toMatchObject({ status: 404 });
    await expect(svc.personCard(CLIENT, 'emp-c')).rejects.toMatchObject({ status: 404 });
    expect((await svc.personCard(ADMIN, 'emp-f')).department!.name).toBe('Quality');
  });

  it('search finds departments the viewer sees by name or code', async () => {
    const { svc } = setup();
    expect((await svc.search(EMP_C, 'qual', null)).length).toBe(0);
    expect((await svc.search(EMP_F, 'qual', null)).map((d) => d.id)).toEqual(['f-qa']);
    expect((await svc.search(ADMIN, 'site', null)).map((d) => d.companyName)).toEqual(['Contoso']);
  });

  it('a filter: projects in the chosen departments (or with none), people by their department', async () => {
    const { svc } = setup();
    const f = await svc.filterTargets({ ids: ['eng'], none: false }, ['pc', 'pf', 'px']);
    expect(['pc', 'pf', 'px'].filter(f.projectMatches)).toEqual(['pc', 'pf']);
    const none = await svc.filterTargets({ ids: [], none: true }, ['pc', 'pf', 'px']);
    expect(['pc', 'pf', 'px'].filter(none.projectMatches)).toEqual(['px']);
    expect(none.personMatches(null)).toBe(true);
    expect(f.personMatches('eng')).toBe(true);
    expect(f.personMatches('f-qa')).toBe(false);
  });
});

describe('Departments in reports (filter sets and the Departments tab)', () => {
  it('a filter is "only" the chosen departments’ projects and people; with No department, "except" the others’', async () => {
    const { svc } = setup();
    const only = await svc.reportTargets({ ids: ['eng'], none: false });
    expect(only.projects.only!.sort()).toEqual(['pc', 'pf']);
    expect(only.people.only!.sort()).toEqual(['emp-c', 'gone']);
    const none = await svc.reportTargets({ ids: [], none: true });
    expect(none.projects.except!.sort()).toEqual(['pc', 'pf']);
    expect(none.people.except!.sort()).toEqual(['emp-c', 'emp-f', 'gone', 'moved']);
  });

  it('the Departments tab: departments the viewer sees, with only the projects and people they see', async () => {
    const { svc } = setup();
    const mgr = await svc.reportGroups(MGR_C, null);
    expect(mgr.map((d) => d.id).sort()).toEqual(['c-site', 'eng']);
    expect(mgr.find((d) => d.id === 'eng')).toMatchObject({ projectIds: ['pc'], people: 1 });
    const admin = await svc.reportGroups(ADMIN, 'co-f');
    expect(admin.map((d) => d.id).sort()).toEqual(['eng', 'f-qa']);
  });
});

// Final review (20 Dec 2026): Important 4 and 5.
describe('Departments: heads and deleted projects (final review)', () => {
  it('heads are only the people the viewer may see — unless they manage the department (Change heads replaces the list)', async () => {
    const { svc } = setup({ heads: [{ departmentId: 'eng', userId: 'emp-c' }, { departmentId: 'eng', userId: 'emp-f' }] });
    const names = (h: Array<{ name: string }>) => h.map((x) => x.name).sort();
    expect(names((await svc.list(EMP_C, { pick: null })).find((d) => d.id === 'eng')!.heads)).toEqual(['Amal Contoso']);
    expect(names((await svc.get(EMP_C, 'eng')).heads)).toEqual(['Amal Contoso']);
    expect(names((await svc.reportGroups(EMP_C, null)).find((d) => d.id === 'eng')!.heads)).toEqual(['Amal Contoso']);
    expect(names((await svc.get(ADMIN, 'eng')).heads)).toEqual(['Amal Contoso', 'Omar Fabrikam']);
  });

  it('Reports › Departments never counts a project in the Recycle Bin', async () => {
    // 'binned' is linked but no longer a live project (the store returns live projects only).
    const { svc } = setup({ links: [{ projectId: 'pc', departmentId: 'eng' }, { projectId: 'pf', departmentId: 'eng' }, { projectId: 'binned', departmentId: 'eng' }] });
    expect((await svc.reportGroups(ADMIN, null)).find((d) => d.id === 'eng')!.projectIds.sort()).toEqual(['pc', 'pf']);
    expect((await svc.get(ADMIN, 'eng')).projects.map((p) => p.id).sort()).toEqual(['pc', 'pf']);
  });
});

describe('Departments: no unauthorised access (follow-up review)', () => {
  it('a non-admin can’t attach another company’s department to a project, even one that project shares (403)', async () => {
    const { svc, mem } = setup();
    const both = { id: 'pc', companyIds: ['co-c', 'co-f'] }; // a project in both companies, changed by a Contoso-only employee
    await expect(svc.setProjectDepartments(EMP_C, both, ['eng', 'f-qa'])).rejects.toMatchObject({ status: 403 });
    expect((await mem.store.links({ projectIds: ['pc'] })).map((l) => l.departmentId)).toEqual(['eng']); // unchanged
    // Their own company's and shared departments still attach; a Fabrikam member may attach Fabrikam's; admins any.
    expect((await svc.setProjectDepartments(EMP_C, both, ['eng', 'c-site'])).map((d) => d.id).sort()).toEqual(['c-site', 'eng']);
    // A Fabrikam member sees (and is answered with) only shared and Fabrikam’s; Contoso’s own stays attached, unseen.
    expect((await svc.setProjectDepartments(EMP_F, both, ['eng', 'f-qa'])).map((d) => d.id).sort()).toEqual(['eng', 'f-qa']);
    expect((await mem.store.links({ projectIds: ['pc'] })).map((l) => l.departmentId).sort()).toEqual(['c-site', 'eng', 'f-qa']);
    expect((await svc.setProjectDepartments(ADMIN, both, ['f-qa'])).map((d) => d.id)).toEqual(['f-qa']);
  });

  it('an administrator in Manager View can’t manage departments (they are settings); off again, they can', async () => {
    const { svc } = setup();
    const MV: DeptViewer = { id: 'admin', roles: ['ADMIN'], managerView: true };
    await expect(svc.create(MV, { name: 'Logistics', companyId: null })).rejects.toMatchObject({ status: 403 });
    await expect(svc.update(MV, 'eng', { name: 'Engineering Office' })).rejects.toMatchObject({ status: 403 });
    await expect(svc.update(MV, 'c-site', { active: false })).rejects.toMatchObject({ status: 403 });
    await expect(svc.setHeads(MV, 'eng', ['emp-c'])).rejects.toMatchObject({ status: 403 });
    await expect(svc.remove(MV, 'eng')).rejects.toMatchObject({ status: 403 });
    expect((await svc.list(MV, { pick: null })).every((d) => d.canManage === false)).toBe(true);
    expect((await svc.list(MV, { pick: null })).map((d) => d.id).sort()).toEqual(['c-site', 'eng', 'f-qa']); // still sees the work
    expect((await svc.update(ADMIN, 'eng', { name: 'Engineering Office' })).name).toBe('Engineering Office');
  });

  it('moving into a company checks its Heads too: a Head outside that company is named and the move refused', async () => {
    const { svc, mem } = setup({ links: [], people: [person('emp-c', 'Amal Contoso', null, ['co-c']), person('emp-f', 'Omar Fabrikam', null, ['co-f'])], heads: [{ departmentId: 'eng', userId: 'emp-f' }] });
    await expect(svc.update(ADMIN, 'eng', { companyId: 'co-c' })).rejects.toMatchObject({ status: 409, code: 'MOVE_REFUSED', details: { misfits: ['Omar Fabrikam'] } });
    expect(mem.rows.find((r) => r.id === 'eng')!.companyId).toBeNull();
    await mem.store.setHeads('eng', ['emp-c']);
    expect((await svc.update(ADMIN, 'eng', { companyId: 'co-c' })).companyId).toBe('co-c');
  });
});

describe('Departments on a project that no longer fit (keep it, and flag it)', () => {
  it('a project’s company department outside its companies comes back flagged; shared and fitting ones never', async () => {
    const { svc } = setup({ links: [{ projectId: 'pc', departmentId: 'eng' }, { projectId: 'pc', departmentId: 'c-site' }, { projectId: 'pc', departmentId: 'f-qa' }] });
    const chips = (await svc.projectDepartments(['pc'])).get('pc')!;
    expect(chips.map((c) => [c.id, c.misfit === true])).toEqual([['eng', false], ['f-qa', true], ['c-site', false]]);
    expect(chips.find((c) => c.id === 'eng')).not.toHaveProperty('misfit');
  });
});

describe('Departments: people found by their department’s name (Search page)', () => {
  it('a department found by name lists its active people — only the ones the viewer already knows', async () => {
    const { svc } = setup();
    const mine = await svc.search(EMP_C, 'engin', null);
    expect(mine.map((d) => [d.id, d.people.map((p) => p.name)])).toEqual([['eng', ['Amal Contoso']]]); // not the inactive Old Person
    expect((await svc.search(EMP_F, 'engin', null))[0]!.people).toEqual([]); // nobody Fabrikam’s employee doesn’t know
    expect((await svc.search(ADMIN, 'site', null))[0]!.people.map((p) => p.name)).toEqual(['Moved Person']);
    expect(Object.keys((await svc.search(ADMIN, 'engin', null))[0]!.people[0]!).sort()).toEqual(['avatarUrl', 'id', 'jobTitle', 'name']);
  });
});

describe('Departments on a shared project, per viewer (company matrix (g))', () => {
  it('a project in two companies shows each person only shared departments and their own companies’ (admins all)', async () => {
    const { svc } = setup({ projects: [{ id: 'pab', code: 'PAB', name: 'Contoso–Fabrikam Link', status: 'ACTIVE', archived: false, companyIds: ['co-c', 'co-f'] }], links: [{ projectId: 'pab', departmentId: 'eng' }, { projectId: 'pab', departmentId: 'c-site' }, { projectId: 'pab', departmentId: 'f-qa' }] });
    const ids = async (v?: DeptViewer) => (await svc.projectDepartments(['pab'], v)).get('pab')!.map((d) => d.id).sort();
    expect(await ids(EMP_F)).toEqual(['eng', 'f-qa']); // never Contoso's own
    expect(await ids(EMP_C)).toEqual(['c-site', 'eng']);
    expect(await ids(ADMIN)).toEqual(['c-site', 'eng', 'f-qa']);
    expect(await ids()).toEqual(['c-site', 'eng', 'f-qa']); // server-side uses (no viewer) keep all
  });
});

describe('Departments: renamed or moved, its projects are re-indexed for search', () => {
  it('names its projects to re-index after a rename or a move (not after a description change)', async () => {
    const mem = createMemoryDepartmentStore({
      companies: { 'co-c': 'Contoso' },
      departments: [{ id: 'eng', name: 'Engineering' }],
      people: [],
      projects: [{ id: 'pc', code: 'PC', name: 'Contoso Tower', status: 'ACTIVE', archived: false, companyIds: ['co-c'] }],
      links: [{ projectId: 'pc', departmentId: 'eng' }],
    });
    const reindexed: string[][] = [];
    const svc = createDepartmentService({
      store: mem.store,
      access: { managerCompanyIds: async () => [], memberCompanyIds: async () => [], visibleProjectIds: async () => null, knownPeople: async () => 'everyone' },
      projectsToReindex: (ids) => void reindexed.push(ids),
    });
    await svc.update(ADMIN, 'eng', { description: 'Design office' });
    expect(reindexed).toEqual([]);
    await svc.update(ADMIN, 'eng', { name: 'Engineering Office' });
    await svc.update(ADMIN, 'eng', { companyId: 'co-c' });
    expect(reindexed).toEqual([['pc'], ['pc']]);
  });
});
