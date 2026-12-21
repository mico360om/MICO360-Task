import type { ApiClient } from '../lib/api-client';

/**
 * Department Management (20 Dec 2026). Types follow the server (Web Portal/backend/src/modules/departments). A
 * department is shared by every company (companyId null) or one company's own. Staff see shared ones and their own
 * companies'; administrators see all; clients and guests never see any.
 */

/** A department as a chip shows it (projects carry these). */
export interface DepartmentChip {
  id: string;
  name: string;
  active: boolean;
  /** null: shared by every company. */
  companyId: string | null;
  /** On a project: a company department of a company the project is no longer in (kept, and flagged). */
  misfit?: true;
}

export interface DepartmentPersonRef {
  id: string;
  name: string;
}

/** One row of the Departments page. */
export interface DepartmentListItem extends DepartmentChip {
  code: string | null;
  description: string | null;
  scope: 'shared' | 'company';
  companyName: string | null;
  heads: DepartmentPersonRef[];
  people: number;
  projects: number;
  /** People and projects (that I see) that no longer belong to its company. */
  misfits: number;
  canManage: boolean;
}

/** A department's own page. */
export interface DepartmentDetail extends DepartmentChip {
  code: string | null;
  description: string | null;
  scope: 'shared' | 'company';
  companyName: string | null;
  heads: DepartmentPersonRef[];
  canManage: boolean;
  people: Array<{ id: string; name: string; jobTitle: string | null; avatarUrl: string | null; active: boolean; fits: boolean }>;
  projects: Array<{ id: string; code: string; name: string; status: string; archived: boolean; fits: boolean }>;
  figures: { people: number; projects: number; liveProjects: number; open: number; overdue: number };
}

/** A department a picker offers (shared ones first, then each company's). */
export interface DepartmentOption {
  id: string;
  name: string;
  code: string | null;
  companyId: string | null;
  companyName: string | null;
}

export interface DepartmentSearchHit extends DepartmentChip {
  code: string | null;
  companyName: string | null;
  /** Its active people the viewer knows, A–Z, a few (an older server sends none). */
  people?: Array<{ id: string; name: string; jobTitle: string | null; avatarUrl: string | null }>;
  /** How many there are in all. */
  peopleCount?: number;
}

/** The read-only person card (name, job title, department); `extra` is for other features' lines (Birthdays). */
export interface PersonCard {
  id: string;
  name: string;
  jobTitle: string | null;
  avatarUrl: string | null;
  active: boolean;
  department: (DepartmentChip & { fits: boolean }) | null;
  extra: Record<string, unknown>;
}

/** Reports → Departments: one row. */
export interface DepartmentReportRow {
  id: string;
  name: string;
  code: string | null;
  active: boolean;
  companyName: string | null;
  heads: string[];
  people: number;
  projects: number;
  total: number;
  open: number;
  overdue: number;
  done: number;
  onTimeRate: number;
  /** Activity count (an older server sends none). */
  activity?: number;
}

export interface DepartmentInput {
  name: string;
  code?: string | null;
  description?: string | null;
  /** null or absent: shared (administrators only). */
  companyId?: string | null;
}

export interface DepartmentPatch {
  name?: string;
  code?: string | null;
  description?: string | null;
  active?: boolean;
  companyId?: string | null;
}

export const DEPARTMENTS_KEY = ['departments'] as const;

export function departmentsApi(client: ApiClient) {
  const one = (id: string) => `/departments/${encodeURIComponent(id)}`;
  return {
    list: (opts: { inactive?: boolean } = {}) => client.get<{ data: DepartmentListItem[] }>(`/departments${opts.inactive === false ? '?inactive=0' : ''}`).then((r) => r.data),
    options: (companyIds: string[]) => client.get<{ data: DepartmentOption[] }>(`/departments/options?companyIds=${encodeURIComponent(companyIds.join(','))}`).then((r) => r.data),
    search: (q: string) => client.get<{ data: DepartmentSearchHit[] }>(`/departments/search?q=${encodeURIComponent(q)}`).then((r) => r.data),
    get: (id: string) => client.get<{ data: DepartmentDetail }>(one(id)).then((r) => r.data),
    create: (input: DepartmentInput) => client.post<{ data: DepartmentChip }>('/departments', input).then((r) => r.data),
    update: (id: string, patch: DepartmentPatch) => client.patch<{ data: DepartmentChip }>(one(id), patch).then((r) => r.data),
    remove: (id: string) => client.del<void>(one(id)),
    setHeads: (id: string, userIds: string[]) => client.put<{ data: DepartmentPersonRef[] }>(`${one(id)}/heads`, { userIds }).then((r) => r.data),
    setProjectDepartments: (projectId: string, departmentIds: string[]) =>
      client.put<{ data: DepartmentChip[] }>(`/projects/${encodeURIComponent(projectId)}/departments`, { departmentIds }).then((r) => r.data),
    personCard: (userId: string) => client.get<{ data: PersonCard }>(`/people/${encodeURIComponent(userId)}/card`).then((r) => r.data),
    report: (query: string) => client.get<{ data: DepartmentReportRow[] }>(`/reports/departments${query}`).then((r) => r.data),
  };
}
