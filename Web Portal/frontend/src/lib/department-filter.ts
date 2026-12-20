/**
 * Department Management (20 Dec 2026): the Department filter's choice — several departments and/or "No department" —
 * as the pages and the server read it. Pure, so the pages and the tests share it.
 */

/** "No department" in a filter (the server reads the same word). */
export const NO_DEPARTMENT = 'none';

export interface DepartmentFilterValue {
  ids: string[];
  none: boolean;
}

export const EMPTY_DEPARTMENT_FILTER: DepartmentFilterValue = { ids: [], none: false };

export const isFiltering = (v: DepartmentFilterValue): boolean => v.ids.length > 0 || v.none;

/** The query value: `a,b` or `a,none` (empty: no filter). */
export const departmentQuery = (v: DepartmentFilterValue): string => [...v.ids, ...(v.none ? [NO_DEPARTMENT] : [])].join(',');

/** A project (by its departments) matches: in a chosen one, or none at all when "No department" is chosen. */
export function projectMatches(v: DepartmentFilterValue, departmentIds: readonly string[]): boolean {
  if (!isFiltering(v)) return true;
  return departmentIds.some((id) => v.ids.includes(id)) || (v.none && departmentIds.length === 0);
}

/** A person (by their department) matches. */
export function personMatches(v: DepartmentFilterValue, departmentId: string | null | undefined): boolean {
  if (!isFiltering(v)) return true;
  return departmentId ? v.ids.includes(departmentId) : v.none;
}

const KEY = (page: string) => `dept-filter:${page}`;

/** The page's choice, remembered on this device (like the other filters); anything unreadable is no filter. */
export function loadDepartmentFilter(page: string): DepartmentFilterValue {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY(page)) ?? 'null') as unknown;
    if (!raw || typeof raw !== 'object') return EMPTY_DEPARTMENT_FILTER;
    const r = raw as { ids?: unknown; none?: unknown };
    const ids = Array.isArray(r.ids) ? r.ids.filter((x): x is string => typeof x === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(x)).slice(0, 50) : [];
    return { ids, none: r.none === true };
  } catch {
    return EMPTY_DEPARTMENT_FILTER;
  }
}

export function saveDepartmentFilter(page: string, v: DepartmentFilterValue): void {
  try {
    if (isFiltering(v)) localStorage.setItem(KEY(page), JSON.stringify(v));
    else localStorage.removeItem(KEY(page));
  } catch {
    // Private mode or full storage: the choice just isn't remembered.
  }
}

/** Drops chosen departments that no longer exist (or I no longer see). */
export const keepKnown = (v: DepartmentFilterValue, known: ReadonlySet<string>): DepartmentFilterValue =>
  v.ids.every((id) => known.has(id)) ? v : { ids: v.ids.filter((id) => known.has(id)), none: v.none };

type WithDepartments = { id: string; departments?: readonly { id: string }[] };

/**
 * Items tied to a project (Calendar layers), narrowed by the project's departments: items without a project stay; with
 * no filter the very same list comes back (the page is exactly as before). Only removes — never adds a project.
 */
export function keepProjectItems<T extends { projectId?: string | null }>(items: T[], v: DepartmentFilterValue, projects: readonly WithDepartments[]): T[] {
  if (!isFiltering(v)) return items;
  const depts = new Map(projects.map((p) => [p.id, (p.departments ?? []).map((d) => d.id)]));
  return items.filter((i) => !i.projectId || projectMatches(v, depts.get(i.projectId) ?? []));
}

/** The projects a Department filter leaves out (the All-projects board); empty with no filter. */
export function projectsLeftOut(projects: readonly WithDepartments[], v: DepartmentFilterValue): Set<string> {
  if (!isFiltering(v)) return new Set();
  return new Set(projects.filter((p) => !projectMatches(v, (p.departments ?? []).map((d) => d.id))).map((p) => p.id));
}

/**
 * A department that no longer fits (design: "keep it, and flag it"): a company's department where that company isn't
 * among these (a person's or a project's). Shared departments always fit; unknown companies (an older server) never flag.
 */
export const departmentMisfit = (companyId: string | null | undefined, companyIds: readonly string[] | null | undefined): boolean =>
  !!companyId && !!companyIds && !companyIds.includes(companyId);
