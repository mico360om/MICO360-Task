import { isEffectiveAdmin } from '../auth/manager-view';
import { Prisma } from '@prisma/client';
import { ConflictError, ForbiddenError, HttpError, NotFoundError, ValidationError } from '../../lib/http-errors';
import { isClientRoles } from '../clients/client-kind';
import { DEPT_LIMITS, cleanDeptText, fits, mayManage, scopeKeyOf, usableIn } from './department-rules';

/**
 * Department Management (owner, 20 Dec 2026; Plans/department-management/design.md §3–§8).
 *
 *   - Administrators manage every department; a company Manager the company-only departments of their companies.
 *   - Everyone on staff SEES departments (owner, 20 Dec: all staff), never clients or guests (routes refuse them).
 *   - What a page shows of a department — its people, projects and figures — is only ever what the viewer can already
 *     see (visibleProjectIds with the pick, knownPeople): departments group and label, they never widen access.
 *   - A person or project that no longer fits a company-only department keeps it, flagged ("doesn't fit"): never
 *     cleared automatically.
 */

export interface DeptRow {
  id: string;
  name: string;
  scopeKey: string;
  companyId: string | null;
  code: string | null;
  description: string | null;
  active: boolean;
  createdAt: Date;
  updatedAt: Date;
}

/** A department as it is shown beside a person or a project. */
export interface DeptChip {
  id: string;
  name: string;
  active: boolean;
  companyId: string | null;
  /** On a project: a company department of a company the project is no longer in (kept, and flagged). */
  misfit?: true;
}

export interface DeptPerson {
  id: string;
  name: string;
  jobTitle: string | null;
  avatarUrl: string | null;
  departmentId: string | null;
  active: boolean;
  client: boolean;
  companyIds: string[];
}

export interface DeptProject {
  id: string;
  code: string;
  name: string;
  status: string;
  archived: boolean;
  companyIds: string[];
}

export interface DeptUsage {
  people: number;
  projects: number;
  trainingAssignments: number;
  trainingRules: number;
}

export interface DepartmentData {
  create: Omit<DeptRow, 'id' | 'createdAt' | 'updatedAt'>;
  update: Partial<Omit<DeptRow, 'id' | 'createdAt' | 'updatedAt'>>;
}

export interface DepartmentStore {
  all(): Promise<DeptRow[]>;
  byId(id: string): Promise<DeptRow | null>;
  companyNames(): Promise<Map<string, string>>;
  /** Runs `work` one at a time across the site (names are checked inside). */
  withNameLock<T>(work: (store: DepartmentStore) => Promise<T>): Promise<T>;
  create(data: DepartmentData['create']): Promise<DeptRow>;
  update(id: string, data: DepartmentData['update']): Promise<DeptRow>;
  remove(id: string): Promise<void>;
  heads(departmentIds: string[]): Promise<Array<{ departmentId: string; userId: string }>>;
  setHeads(departmentId: string, userIds: string[]): Promise<void>;
  /** People holding one of these departments (null: every person with a department), any status. */
  peopleIn(departmentIds: string[] | null): Promise<DeptPerson[]>;
  people(ids: string[]): Promise<DeptPerson[]>;
  links(where: { projectIds?: string[]; departmentIds?: string[] }): Promise<Array<{ projectId: string; departmentId: string }>>;
  /** Live (not deleted) projects with their companies and archived state. */
  projects(ids: string[]): Promise<DeptProject[]>;
  setProjectLinks(projectId: string, departmentIds: string[]): Promise<void>;
  usage(id: string): Promise<DeptUsage>;
  /** Open and overdue tasks (live, not archived) of these projects. */
  taskFigures(projectIds: string[], now: Date): Promise<{ open: number; overdue: number }>;
}

export interface DeptViewer {
  id: string;
  roles: string[];
  /** Manager View (users.managerView): an administrator then manages no departments — they are settings. */
  managerView?: boolean;
  ip?: string | null;
}

export interface DepartmentAccess {
  /** The ACTIVE companies a company Manager leads ([] for anyone else). */
  managerCompanyIds(v: DeptViewer): Promise<string[]>;
  /** The companies a person belongs to. */
  memberCompanyIds(userId: string): Promise<string[]>;
  /** The projects the viewer may see, within the pick (null: every project — an administrator without a pick). */
  visibleProjectIds(v: DeptViewer, pick: string | null): Promise<string[] | null>;
  /** The people the viewer knows ('everyone': administrators, or a site without companies). */
  knownPeople(v: DeptViewer): Promise<Set<string> | 'everyone'>;
}

export interface AuditEntry {
  userId: string;
  ip: string | null;
  module: string;
  action: string;
  entityId: string | null;
  oldValue?: unknown;
  newValue?: unknown;
}

export interface DepartmentServiceDeps {
  store: DepartmentStore;
  access: DepartmentAccess;
  audit?: (e: AuditEntry) => Promise<unknown>;
  /** A project's departments changed: its history line (best effort) and its search entry. */
  projectDepartmentsChanged?: (e: { projectId: string; actorId: string; added: string[]; removed: string[] }) => Promise<void> | void;
  /** A department renamed or moved: its projects' search entries are written again (best effort). */
  projectsToReindex?: (projectIds: string[]) => void;
  /** Other modules' details for the person card (Birthdays: the day and month). Best effort: a failure adds nothing. */
  cardExtra?: (v: DeptViewer, userId: string) => Promise<Record<string, unknown>>;
  now?: () => Date;
}

export const DEPT_WORDS = {
  notFound: 'Department not found.',
  refused: 'Only administrators, or the Managers of its company, can change this department.',
  sharedOnlyAdmins: 'Only administrators can make or change shared departments.',
  nameTaken: 'That name is taken.',
  codeTaken: 'That code is taken.',
  inUse: 'This department is in use, so it can’t be deleted. Deactivate it instead.',
  moveRefused: 'It can’t move: some of its people or projects don’t belong to that company.',
  inactive: 'That department is inactive.',
  notUsable: 'Choose a department that belongs to this person’s company.',
  notUsableProject: 'Choose departments that belong to this project’s companies.',
  badHead: 'A Head must be an active person on staff (in the department’s company, for a company-only department).',
} as const;

const MAX_HEADS = 20;
const MAX_PROJECT_DEPTS = 20;

const sameText = (a: string | null, b: string | null): boolean => a !== null && b !== null && a.trim().localeCompare(b.trim(), 'en', { sensitivity: 'base' }) === 0;
const byName = <T extends { name: string }>(a: T, b: T) => a.name.localeCompare(b.name) || 0;
const chipOf = (d: DeptRow): DeptChip => ({ id: d.id, name: d.name, active: d.active, companyId: d.companyId });

export interface DepartmentListItem extends DeptChip {
  code: string | null;
  description: string | null;
  scope: 'shared' | 'company';
  companyName: string | null;
  heads: Array<{ id: string; name: string }>;
  people: number;
  projects: number;
  /** People and projects (that the viewer sees) that no longer belong to its company. */
  misfits: number;
  canManage: boolean;
}

export interface CreateInput {
  name: string;
  code?: string | null;
  description?: string | null;
  companyId?: string | null;
}

export interface UpdateInput {
  name?: string;
  code?: string | null;
  description?: string | null;
  active?: boolean;
  /** Administrators: move to a company (its id) or make it shared (null). */
  companyId?: string | null;
}

/** People listed under each department the Search page finds (its page lists them all). */
const SEARCH_PEOPLE_MAX = 12;

export function createDepartmentService(deps: DepartmentServiceDeps) {
  const { store, access } = deps;
  const now = deps.now ?? (() => new Date());
  const isAdmin = (v: DeptViewer) => v.roles.includes('ADMIN');

  function refuseClients(v: DeptViewer): void {
    if (isClientRoles(v.roles)) throw new NotFoundError('Not found.');
  }

  // Managing departments is a setting: an administrator in Manager View is a non-administrator here (as everywhere
  // else on the site); seeing them stays the administrator's (the work).
  async function manager(v: DeptViewer) {
    const admin = isEffectiveAdmin(v);
    return { admin, managerCompanyIds: admin ? [] : await access.managerCompanyIds(v) };
  }

  /** The departments a viewer sees: administrators all; anyone else shared + their companies' (∩ the pick). */
  async function seen(v: DeptViewer, pick: string | null): Promise<DeptRow[]> {
    const rows = await store.all();
    const mine = isAdmin(v) ? null : new Set(await access.memberCompanyIds(v.id));
    return rows.filter((d) => {
      if (d.companyId === null) return true;
      if (mine && !mine.has(d.companyId)) return false;
      return !pick || d.companyId === pick;
    });
  }

  async function visibleOf(v: DeptViewer, pick: string | null) {
    const [projectIds, known] = await Promise.all([access.visibleProjectIds(v, pick), access.knownPeople(v)]);
    const projectSeen = (id: string) => projectIds === null || projectIds.includes(id);
    const personSeen = (p: DeptPerson) => !p.client && (known === 'everyone' || known.has(p.id) || p.id === v.id);
    return { projectIds, projectSeen, personSeen };
  }

  async function auditOf(v: DeptViewer, action: string, entityId: string | null, newValue?: unknown, oldValue?: unknown) {
    try {
      await deps.audit?.({ userId: v.id, ip: v.ip ?? null, module: 'departments', action, entityId, ...(newValue !== undefined ? { newValue } : {}), ...(oldValue !== undefined ? { oldValue } : {}) });
    } catch {
      // The change is saved; a missing audit line is logged by the audit service itself.
    }
  }

  /** Name and code are free: never the same name in the same scope, and a company never reuses a shared name (or the other way round). */
  function clash(rows: DeptRow[], self: string | null, companyId: string | null, name: string | null, code: string | null): 'name' | 'code' | null {
    for (const r of rows) {
      if (r.id === self) continue;
      const related = r.scopeKey === scopeKeyOf(companyId) || r.companyId === null || companyId === null;
      if (!related) continue;
      if (sameText(r.name, name)) return 'name';
      if (code && sameText(r.code, code)) return 'code';
    }
    return null;
  }
  const clashError = (what: 'name' | 'code') => new ConflictError(what === 'name' ? DEPT_WORDS.nameTaken : DEPT_WORDS.codeTaken, what === 'name' ? 'NAME_TAKEN' : 'CODE_TAKEN');
  /** A duplicate-key error from the database (a race the lock didn't see): 409 "That name / code is taken". */
  function rethrowUnique(err: unknown): never {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') throw clashError(/scopeKey_code/.test(`${err.message} ${JSON.stringify(err.meta ?? {})}`) ? 'code' : 'name');
    throw err;
  }

  /**
   * Each department's heads (final review, 20 Dec 2026): only the people this viewer may see — someone in another
   * company stays hidden — except for those who manage the department, who see them all (Change heads replaces the list).
   */
  async function headsOf(ids: string[], keep: (departmentId: string, p: DeptPerson) => boolean): Promise<Map<string, Array<{ id: string; name: string }>>> {
    const rows = await store.heads(ids);
    const people = new Map((await store.people([...new Set(rows.map((r) => r.userId))])).map((p) => [p.id, p]));
    const out = new Map<string, Array<{ id: string; name: string }>>();
    for (const r of rows) {
      const p = people.get(r.userId);
      if (!p || !keep(r.departmentId, p)) continue;
      out.set(r.departmentId, [...(out.get(r.departmentId) ?? []), { id: p.id, name: p.name }].sort(byName));
    }
    return out;
  }

  async function list(v: DeptViewer, opts: { pick: string | null; includeInactive?: boolean }): Promise<DepartmentListItem[]> {
    refuseClients(v);
    const rows = (await seen(v, opts.pick)).filter((d) => opts.includeInactive !== false || d.active);
    if (rows.length === 0) return [];
    const ids = rows.map((d) => d.id);
    const [names, mgr, vis, people, links] = await Promise.all([store.companyNames(), manager(v), visibleOf(v, opts.pick), store.peopleIn(ids), store.links({ departmentIds: ids })]);
    const byId = new Map(rows.map((d) => [d.id, d]));
    const heads = await headsOf(ids, (id, p) => mayManage(mgr, byId.get(id)!) || vis.personSeen(p));
    const projects = new Map((await store.projects([...new Set(links.map((l) => l.projectId))].filter(vis.projectSeen))).map((p) => [p.id, p]));
    return rows
      .map((d): DepartmentListItem => {
        const mine = people.filter((p) => p.departmentId === d.id && vis.personSeen(p));
        const projs = links.filter((l) => l.departmentId === d.id).map((l) => projects.get(l.projectId)).filter((p): p is DeptProject => !!p);
        const misfits = d.companyId === null ? 0 : mine.filter((p) => !fits(d, p.companyIds)).length + projs.filter((p) => !fits(d, p.companyIds)).length;
        return {
          ...chipOf(d),
          code: d.code,
          description: d.description,
          scope: d.companyId === null ? 'shared' : 'company',
          companyName: d.companyId ? (names.get(d.companyId) ?? null) : null,
          heads: heads.get(d.id) ?? [],
          people: mine.filter((p) => p.active).length,
          projects: projs.length,
          misfits,
          canManage: mayManage(mgr, d),
        };
      })
      .sort((a, b) => Number(b.active) - Number(a.active) || a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  }

  /** The departments that may be given in these companies (active; shared or one of theirs), for pickers. */
  async function options(v: DeptViewer, companyIds: string[]) {
    refuseClients(v);
    const mine = isAdmin(v) ? null : new Set(await access.memberCompanyIds(v.id));
    const [rows, names] = await Promise.all([store.all(), store.companyNames()]);
    return rows
      .filter((d) => usableIn(d, companyIds) && (d.companyId === null || !mine || mine.has(d.companyId)))
      .map((d) => ({ id: d.id, name: d.name, code: d.code, companyId: d.companyId, companyName: d.companyId ? (names.get(d.companyId) ?? null) : null }))
      .sort((a, b) => Number(a.companyId !== null) - Number(b.companyId !== null) || (a.companyName ?? '').localeCompare(b.companyName ?? '') || a.name.localeCompare(b.name));
  }

  /** A department the viewer sees (any pick), else 404. */
  async function visibleDepartment(v: DeptViewer, id: string): Promise<DeptRow> {
    refuseClients(v);
    const d = await store.byId(id);
    if (!d) throw new NotFoundError(DEPT_WORDS.notFound);
    if (d.companyId !== null && !isAdmin(v) && !(await access.memberCompanyIds(v.id)).includes(d.companyId)) throw new NotFoundError(DEPT_WORDS.notFound);
    return d;
  }

  async function get(v: DeptViewer, id: string, pick: string | null = null) {
    const d = await visibleDepartment(v, id);
    const [names, mgr, vis, people, links] = await Promise.all([store.companyNames(), manager(v), visibleOf(v, pick), store.peopleIn([d.id]), store.links({ departmentIds: [d.id] })]);
    const heads = await headsOf([d.id], (_, p) => mayManage(mgr, d) || vis.personSeen(p));
    const projects = (await store.projects(links.map((l) => l.projectId).filter(vis.projectSeen))).sort(byName);
    const shownPeople = people.filter(vis.personSeen).sort(byName);
    const live = projects.filter((p) => !p.archived).map((p) => p.id);
    const figures = await store.taskFigures(live, now());
    return {
      ...chipOf(d),
      code: d.code,
      description: d.description,
      scope: d.companyId === null ? ('shared' as const) : ('company' as const),
      companyName: d.companyId ? (names.get(d.companyId) ?? null) : null,
      heads: heads.get(d.id) ?? [],
      canManage: mayManage(mgr, d),
      people: shownPeople.map((p) => ({ id: p.id, name: p.name, jobTitle: p.jobTitle, avatarUrl: p.avatarUrl, active: p.active, fits: fits(d, p.companyIds) })),
      projects: projects.map((p) => ({ id: p.id, code: p.code, name: p.name, status: p.status, archived: p.archived, fits: fits(d, p.companyIds) })),
      figures: { people: shownPeople.filter((p) => p.active).length, projects: projects.length, liveProjects: live.length, ...figures },
    };
  }

  async function search(v: DeptViewer, q: string, pick: string | null) {
    refuseClients(v);
    const text = q.trim().toLowerCase();
    if (text.length < 1) return [];
    const names = await store.companyNames();
    const found = (await seen(v, pick))
      .filter((d) => d.name.toLowerCase().includes(text) || (d.code ?? '').toLowerCase().includes(text))
      .sort((a, b) => Number(b.active) - Number(a.active) || a.name.localeCompare(b.name))
      .slice(0, 10);
    if (found.length === 0) return [];
    // Design: people are searchable by their department — each found department brings its active people, only the
    // ones the viewer already knows (the department page's rule), A–Z, a few each (the department page has them all).
    const [vis, people] = await Promise.all([visibleOf(v, pick), store.peopleIn(found.map((d) => d.id))]);
    return found.map((d) => {
      const mine = people.filter((p) => p.departmentId === d.id && p.active && vis.personSeen(p)).sort(byName);
      return {
        ...chipOf(d),
        code: d.code,
        companyName: d.companyId ? (names.get(d.companyId) ?? null) : null,
        people: mine.slice(0, SEARCH_PEOPLE_MAX).map((p) => ({ id: p.id, name: p.name, jobTitle: p.jobTitle, avatarUrl: p.avatarUrl })),
        peopleCount: mine.length,
      };
    });
  }

  async function create(v: DeptViewer, input: CreateInput): Promise<DeptRow> {
    refuseClients(v);
    const name = cleanDeptText(input.name, DEPT_LIMITS.name, 'name');
    if (!name) throw new ValidationError('A department needs a name.', { field: 'name' });
    const code = cleanDeptText(input.code, DEPT_LIMITS.code, 'code');
    const description = cleanDeptText(input.description, DEPT_LIMITS.description, 'description');
    const companyId = input.companyId ?? null;
    const mgr = await manager(v);
    if (!mayManage(mgr, { companyId })) throw new ForbiddenError(companyId === null ? DEPT_WORDS.sharedOnlyAdmins : DEPT_WORDS.refused);
    if (companyId !== null && mgr.admin && !(await store.companyNames()).has(companyId)) throw new ValidationError('Choose a company.', { field: 'companyId' });
    const made = await store
      .withNameLock(async (s) => {
        const c = clash(await s.all(), null, companyId, name, code);
        if (c) throw clashError(c);
        return s.create({ name, code, description, companyId, scopeKey: scopeKeyOf(companyId), active: true });
      })
      .catch(rethrowUnique);
    await auditOf(v, 'department.create', made.id, { name, code, description, companyId });
    return made;
  }

  async function update(v: DeptViewer, id: string, input: UpdateInput): Promise<DeptRow> {
    const before = await visibleDepartment(v, id);
    const mgr = await manager(v);
    if (!mayManage(mgr, before)) throw new ForbiddenError(before.companyId === null ? DEPT_WORDS.sharedOnlyAdmins : DEPT_WORDS.refused);
    const patch: DepartmentData['update'] = {};
    if (input.name !== undefined) {
      const name = cleanDeptText(input.name, DEPT_LIMITS.name, 'name');
      if (!name) throw new ValidationError('A department needs a name.', { field: 'name' });
      if (name !== before.name) patch.name = name;
    }
    if (input.code !== undefined) {
      const code = cleanDeptText(input.code, DEPT_LIMITS.code, 'code');
      if (code !== before.code) patch.code = code;
    }
    if (input.description !== undefined) {
      const description = cleanDeptText(input.description, DEPT_LIMITS.description, 'description');
      if (description !== before.description) patch.description = description;
    }
    if (input.active !== undefined && input.active !== before.active) patch.active = input.active;
    let moving = false;
    if (input.companyId !== undefined && input.companyId !== before.companyId) {
      if (!mgr.admin) throw new ForbiddenError('Only administrators can move a department between shared and a company.');
      if (input.companyId !== null && !(await store.companyNames()).has(input.companyId)) throw new ValidationError('Choose a company.', { field: 'companyId' });
      if (input.companyId !== null) {
        const target = { companyId: input.companyId };
        const [people, links, headRows] = await Promise.all([store.peopleIn([id]), store.links({ departmentIds: [id] }), store.heads([id])]);
        const projects = await store.projects(links.map((l) => l.projectId));
        // Design §4: only when every current use fits — its people, its projects and its Heads.
        const inIt = new Set(people.map((p) => p.id));
        const heads = (await store.people(headRows.map((h) => h.userId).filter((u) => !inIt.has(u)))).filter((p) => !fits(target, p.companyIds));
        const misfits = [...people.filter((p) => !fits(target, p.companyIds)).map((p) => p.name), ...heads.map((p) => p.name), ...projects.filter((p) => !fits(target, p.companyIds)).map((p) => `${p.name} (${p.code})`)];
        if (misfits.length) throw new HttpError(DEPT_WORDS.moveRefused, 'MOVE_REFUSED', 409, { misfits: misfits.slice(0, 50) });
      }
      patch.companyId = input.companyId;
      patch.scopeKey = scopeKeyOf(input.companyId);
      moving = true;
    }
    if (Object.keys(patch).length === 0) return before;
    const after = await store
      .withNameLock(async (s) => {
        if (patch.name !== undefined || patch.code !== undefined || moving) {
          const companyId = patch.companyId !== undefined ? patch.companyId : before.companyId;
          const c = clash(await s.all(), id, companyId, patch.name ?? before.name, patch.code !== undefined ? patch.code : before.code);
          if (c) throw clashError(c);
        }
        return s.update(id, patch);
      })
      .catch(rethrowUnique);
    const old: Record<string, unknown> = {};
    for (const k of Object.keys(patch) as Array<keyof DeptRow>) old[k] = before[k];
    const action = moving ? 'department.move' : patch.active === false ? 'department.deactivate' : patch.active === true ? 'department.activate' : 'department.update';
    await auditOf(v, action, id, patch, old);
    if (patch.name !== undefined || moving) {
      try {
        const ids = [...new Set((await store.links({ departmentIds: [id] })).map((l) => l.projectId))];
        if (ids.length) deps.projectsToReindex?.(ids);
      } catch {
        // saved; the search sweep heals it (the stamp holds names and companies)
      }
    }
    return after;
  }

  async function remove(v: DeptViewer, id: string): Promise<void> {
    const d = await visibleDepartment(v, id);
    if (!mayManage(await manager(v), d)) throw new ForbiddenError(d.companyId === null ? DEPT_WORDS.sharedOnlyAdmins : DEPT_WORDS.refused);
    const used = await store.usage(id);
    const reasons = [
      used.people ? `${used.people} ${used.people === 1 ? 'person has' : 'people have'} it` : null,
      used.projects ? `${used.projects} ${used.projects === 1 ? 'project has' : 'projects have'} it` : null,
      used.trainingAssignments ? `${used.trainingAssignments} training ${used.trainingAssignments === 1 ? 'assignment targets' : 'assignments target'} it` : null,
      used.trainingRules ? `${used.trainingRules} training ${used.trainingRules === 1 ? 'rule targets' : 'rules target'} it` : null,
    ].filter((r): r is string => r !== null);
    if (reasons.length) throw new HttpError(DEPT_WORDS.inUse, 'DEPARTMENT_IN_USE', 409, { reasons, usage: used });
    try {
      await store.remove(id);
    } catch (err) {
      // Something started using it a moment ago (the project link is RESTRICT): the same answer.
      if (err instanceof Prisma.PrismaClientKnownRequestError && (err.code === 'P2003' || err.code === 'P2014')) throw new HttpError(DEPT_WORDS.inUse, 'DEPARTMENT_IN_USE', 409, { reasons: [] });
      throw err;
    }
    await auditOf(v, 'department.delete', id, undefined, { name: d.name, code: d.code, companyId: d.companyId });
  }

  async function setHeads(v: DeptViewer, id: string, userIds: string[]) {
    const d = await visibleDepartment(v, id);
    if (!mayManage(await manager(v), d)) throw new ForbiddenError(d.companyId === null ? DEPT_WORDS.sharedOnlyAdmins : DEPT_WORDS.refused);
    const wanted = [...new Set(userIds)];
    if (wanted.length > MAX_HEADS) throw new ValidationError(`At most ${MAX_HEADS} Heads.`, { field: 'userIds' });
    const before = (await store.heads([id])).map((h) => h.userId);
    const people = new Map((await store.people(wanted)).map((p) => [p.id, p]));
    for (const uid of wanted) {
      if (before.includes(uid)) continue; // kept as they are (even if they left its company since)
      const p = people.get(uid);
      if (!p || !p.active || p.client || (d.companyId !== null && !p.companyIds.includes(d.companyId))) throw new ValidationError(DEPT_WORDS.badHead, { field: 'userIds' });
    }
    await store.setHeads(id, wanted);
    const nameOf = (uid: string) => people.get(uid)?.name ?? uid;
    if (JSON.stringify([...before].sort()) !== JSON.stringify([...wanted].sort())) await auditOf(v, 'department.heads', id, { heads: wanted.map(nameOf) }, { heads: before.map(nameOf) });
    return (await headsOf([id], () => true)).get(id) ?? [];
  }

  /** Each project's departments, A–Z, for the project payloads. */
  /**
   * Each project's departments. Given the viewer (a project payload), only the departments they may see: shared ones and
   * their own companies' (a project shared by two companies never names one company's own to the other's people).
   */
  async function projectDepartments(projectIds: string[], v?: DeptViewer): Promise<Map<string, DeptChip[]>> {
    const out = new Map<string, DeptChip[]>();
    if (projectIds.length === 0) return out;
    const links = await store.links({ projectIds });
    if (links.length === 0) return out;
    const [all, projects, mine] = await Promise.all([store.all(), store.projects([...new Set(links.map((l) => l.projectId))]), v && !isAdmin(v) ? access.memberCompanyIds(v.id).then((ids) => new Set(ids)) : Promise.resolve(null)]);
    const rows = new Map(all.map((d) => [d.id, d]));
    const companiesOf = new Map(projects.map((p) => [p.id, p.companyIds]));
    for (const l of links) {
      const d = rows.get(l.departmentId);
      if (!d || (mine && d.companyId !== null && !mine.has(d.companyId))) continue;
      const theirs = companiesOf.get(l.projectId);
      const chip = theirs && !fits(d, theirs) ? { ...chipOf(d), misfit: true as const } : chipOf(d);
      out.set(l.projectId, [...(out.get(l.projectId) ?? []), chip].sort(byName));
    }
    return out;
  }

  /**
   * A project's departments, set by whoever may change the project (the route checks that). New ones must be usable in
   * its companies; ones it already has stay even when inactive or no longer fitting (never cleared automatically).
   */
  async function setProjectDepartments(v: DeptViewer, project: { id: string; companyIds: string[] }, ids: string[]) {
    refuseClients(v);
    const wanted = [...new Set(ids)];
    if (wanted.length > MAX_PROJECT_DEPTS) throw new ValidationError(`At most ${MAX_PROJECT_DEPTS} departments.`, { field: 'departmentIds' });
    const before = (await store.links({ projectIds: [project.id] })).map((l) => l.departmentId);
    const rows = new Map((await store.all()).map((d) => [d.id, d]));
    // A company-only department is attached only by someone who sees it: an administrator, or a member of its company
    // (a project shared by two companies never lets one company's people use the other's departments).
    const mine = isAdmin(v) ? null : new Set(await access.memberCompanyIds(v.id));
    for (const id of wanted) {
      if (before.includes(id)) continue;
      const d = rows.get(id);
      if (d && d.companyId !== null && mine && !mine.has(d.companyId)) throw new ForbiddenError(DEPT_WORDS.refused);
      if (!d || !usableIn(d, project.companyIds)) throw new ValidationError(DEPT_WORDS.notUsableProject, { field: 'departmentIds' });
    }
    // Ones the person can't see (another company's own, on a shared project) were never offered to them: kept as they are.
    for (const id of before) {
      const d = rows.get(id);
      if (mine && d && d.companyId !== null && !mine.has(d.companyId) && !wanted.includes(id)) wanted.push(id);
    }
    const added = wanted.filter((id) => !before.includes(id));
    const removed = before.filter((id) => !wanted.includes(id));
    if (added.length || removed.length) {
      await store.setProjectLinks(project.id, wanted);
      const nameOf = (id: string) => rows.get(id)?.name ?? id;
      try {
        await deps.audit?.({ userId: v.id, ip: v.ip ?? null, module: 'projects', action: 'project.departments', entityId: project.id, oldValue: { departments: before.map(nameOf) }, newValue: { departments: wanted.map(nameOf) } });
      } catch {
        // saved; the audit service logs its own failures
      }
      try {
        await deps.projectDepartmentsChanged?.({ projectId: project.id, actorId: v.id, added: added.map(nameOf), removed: removed.map(nameOf) });
      } catch {
        // history and search follow on their own; never fails the save
      }
    }
    return (await projectDepartments([project.id], v)).get(project.id) ?? [];
  }

  /**
   * A person's department as Edit user / New user sets it: only when it actually changes — then it must exist, be
   * active and belong to one of their companies (or be shared). Null clears it.
   */
  async function checkPersonDepartment(departmentId: string | null, companyIds: readonly string[]): Promise<void> {
    if (departmentId === null) return;
    const d = await store.byId(departmentId);
    if (!d) throw new ValidationError(DEPT_WORDS.notUsable, { field: 'departmentId' });
    if (!d.active) throw new ValidationError(DEPT_WORDS.inactive, { field: 'departmentId' });
    if (!fits(d, companyIds)) throw new ValidationError(DEPT_WORDS.notUsable, { field: 'departmentId' });
  }

  /** The read-only person card (name, job title, department): staff only, for a person the viewer knows. */
  async function personCard(v: DeptViewer, userId: string) {
    refuseClients(v);
    const [p] = await store.people([userId]);
    if (!p || p.client) throw new NotFoundError('Person not found.');
    const known = await access.knownPeople(v);
    if (!(known === 'everyone' || known.has(p.id) || p.id === v.id)) throw new NotFoundError('Person not found.');
    const d = p.departmentId ? await store.byId(p.departmentId) : null;
    return {
      id: p.id,
      name: p.name,
      jobTitle: p.jobTitle,
      avatarUrl: p.avatarUrl,
      active: p.active,
      department: d ? { ...chipOf(d), fits: fits(d, p.companyIds) } : null,
      /** Room for other modules' details (Birthdays adds the day and month here). */
      extra: deps.cardExtra ? await deps.cardExtra(v, p.id).catch(() => ({}) as Record<string, unknown>) : ({} as Record<string, unknown>),
    };
  }

  /** The departments (with who sees them) for a filter: which projects and people a choice covers. */
  async function filterTargets(filter: { ids: string[]; none: boolean }, projectIds: string[] | null) {
    const links = await store.links(projectIds ? { projectIds } : {});
    const picked = new Set(filter.ids);
    const withAny = new Set(links.map((l) => l.projectId));
    const projectMatches = (projectId: string) => links.some((l) => l.projectId === projectId && picked.has(l.departmentId)) || (filter.none && !withAny.has(projectId));
    const personMatches = (departmentId: string | null) => (departmentId !== null && picked.has(departmentId)) || (filter.none && departmentId === null);
    return { projectMatches, personMatches, linkedProjectIds: [...new Set(links.filter((l) => picked.has(l.departmentId)).map((l) => l.projectId))] };
  }

  /**
   * Reports, Management and Workload: a Department filter as sets of projects and people — "only" these (the chosen
   * departments'), or with "No department" among the choices "every one except" those in the departments NOT chosen.
   * Applied on top of the viewer's own scope, so it never reveals a hidden project or person.
   */
  async function reportTargets(filter: { ids: string[]; none: boolean }): Promise<{ projects: { only?: string[]; except?: string[] }; people: { only?: string[]; except?: string[] } }> {
    const picked = new Set(filter.ids);
    const [links, people] = await Promise.all([store.links({}), store.peopleIn(null)]);
    const inPicked = [...new Set(links.filter((l) => picked.has(l.departmentId)).map((l) => l.projectId))];
    if (!filter.none) return { projects: { only: inPicked }, people: { only: people.filter((p) => picked.has(p.departmentId!)).map((p) => p.id) } };
    const keep = new Set(inPicked);
    return {
      projects: { except: [...new Set(links.map((l) => l.projectId))].filter((id) => !keep.has(id)) },
      people: { except: people.filter((p) => !picked.has(p.departmentId!)).map((p) => p.id) },
    };
  }

  /** Reports → Departments: the departments the viewer sees (with the pick), each with its visible projects and people. */
  async function reportGroups(v: DeptViewer, pick: string | null, includeInactive = false) {
    const rows = (await seen(v, pick)).filter((d) => includeInactive || d.active).sort(byName);
    const ids = rows.map((d) => d.id);
    if (ids.length === 0) return [];
    const [names, vis, people, links] = await Promise.all([store.companyNames(), visibleOf(v, pick), store.peopleIn(ids), store.links({ departmentIds: ids })]);
    // A report names only the heads the viewer may see; a project in the Recycle Bin is not counted (live projects only).
    const heads = await headsOf(ids, (_, p) => vis.personSeen(p));
    const live = new Set((await store.projects([...new Set(links.map((l) => l.projectId))].filter(vis.projectSeen))).map((p) => p.id));
    return rows.map((d) => ({
      ...chipOf(d),
      code: d.code,
      companyName: d.companyId ? (names.get(d.companyId) ?? null) : null,
      heads: heads.get(d.id) ?? [],
      projectIds: links.filter((l) => l.departmentId === d.id && live.has(l.projectId)).map((l) => l.projectId),
      people: people.filter((p) => p.departmentId === d.id && p.active && vis.personSeen(p)).length,
    }));
  }

  return { list, options, get, search, create, update, remove, setHeads, projectDepartments, setProjectDepartments, checkPersonDepartment, personCard, filterTargets, visibleDepartment, reportTargets, reportGroups };
}

export type DepartmentService = ReturnType<typeof createDepartmentService>;
