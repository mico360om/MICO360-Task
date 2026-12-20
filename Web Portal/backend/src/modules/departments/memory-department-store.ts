import type { DeptPerson, DeptProject, DeptRow, DeptUsage, DepartmentStore } from './department-service';

/** Department Management: an in-memory store for unit tests (demo names only). */
export function createMemoryDepartmentStore(seed: {
  departments?: Array<Partial<DeptRow> & { id: string; name: string }>;
  companies?: Record<string, string>;
  people?: DeptPerson[];
  projects?: DeptProject[];
  links?: Array<{ projectId: string; departmentId: string }>;
  heads?: Array<{ departmentId: string; userId: string }>;
  training?: { assignments?: string[]; rules?: string[] };
  tasks?: Array<{ projectId: string; done: boolean; due?: Date | null }>;
}) {
  const at = new Date('2026-12-20T08:00:00Z');
  const rows: DeptRow[] = (seed.departments ?? []).map((d) => ({
    scopeKey: d.companyId ?? 'shared',
    companyId: null,
    code: null,
    description: null,
    active: true,
    createdAt: at,
    updatedAt: at,
    ...d,
  }));
  const people = seed.people ?? [];
  const projects = seed.projects ?? [];
  let links = [...(seed.links ?? [])];
  let heads = [...(seed.heads ?? [])];
  let n = rows.length;
  const store: DepartmentStore = {
    async all() {
      return rows.map((r) => ({ ...r }));
    },
    async byId(id) {
      const r = rows.find((x) => x.id === id);
      return r ? { ...r } : null;
    },
    async companyNames() {
      return new Map(Object.entries(seed.companies ?? {}));
    },
    async withNameLock(work) {
      return work(store);
    },
    async create(data) {
      const r: DeptRow = { ...data, id: `new${++n}`, createdAt: at, updatedAt: at };
      rows.push(r);
      return { ...r };
    },
    async update(id, data) {
      const r = rows.find((x) => x.id === id)!;
      Object.assign(r, data);
      return { ...r };
    },
    async remove(id) {
      rows.splice(
        rows.findIndex((x) => x.id === id),
        1,
      );
    },
    async heads(ids) {
      return heads.filter((h) => ids.includes(h.departmentId));
    },
    async setHeads(id, userIds) {
      heads = [...heads.filter((h) => h.departmentId !== id), ...userIds.map((userId) => ({ departmentId: id, userId }))];
    },
    async peopleIn(ids) {
      return people.filter((p) => p.departmentId !== null && (ids === null || ids.includes(p.departmentId)));
    },
    async people(ids) {
      return people.filter((p) => ids.includes(p.id));
    },
    async links(where) {
      return links.filter((l) => (!where.projectIds || where.projectIds.includes(l.projectId)) && (!where.departmentIds || where.departmentIds.includes(l.departmentId)));
    },
    async projects(ids) {
      return projects.filter((p) => ids.includes(p.id));
    },
    async setProjectLinks(projectId, ids) {
      links = [...links.filter((l) => l.projectId !== projectId), ...ids.map((departmentId) => ({ projectId, departmentId }))];
    },
    async usage(id): Promise<DeptUsage> {
      return {
        people: people.filter((p) => p.departmentId === id).length,
        projects: links.filter((l) => l.departmentId === id).length,
        trainingAssignments: (seed.training?.assignments ?? []).filter((x) => x === id).length,
        trainingRules: (seed.training?.rules ?? []).filter((x) => x === id).length,
      };
    },
    async taskFigures(projectIds, now) {
      const open = (seed.tasks ?? []).filter((t) => projectIds.includes(t.projectId) && !t.done);
      return { open: open.length, overdue: open.filter((t) => t.due && t.due < now).length };
    },
  };
  return { store, rows, get links() {
    return links;
  }, get heads() {
    return heads;
  } };
}
