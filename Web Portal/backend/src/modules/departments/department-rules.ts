import { ValidationError } from '../../lib/http-errors';

/**
 * Department Management (owner, 20 Dec 2026; Plans/department-management/design.md). A department is SHARED (every
 * company: made and managed by administrators) or COMPANY-ONLY (one company: its Managers and administrators). The
 * scope key ('shared' or the company id) makes names and codes unique per scope in the database.
 */
export const SHARED_SCOPE = 'shared';

export const DEPT_LIMITS = { name: 80, code: 12, description: 500 } as const;

export const scopeKeyOf = (companyId: string | null | undefined): string => companyId ?? SHARED_SCOPE;

/** Trimmed, inner spaces folded; null when nothing is left; longer than `max` characters → 400. */
export function cleanDeptText(raw: string | null | undefined, max: number, field: string): string | null {
  const text = String(raw ?? '').replace(/\s+/g, ' ').trim();
  if (!text) return null;
  if ([...text].length > max) throw new ValidationError(`At most ${max} characters.`, { field });
  return text;
}

type Scoped = { companyId: string | null; active?: boolean };

/** The department fits these companies: shared, or company-only of one of them (active or not). */
export const fits = (d: Scoped, companyIds: readonly string[]): boolean => d.companyId === null || companyIds.includes(d.companyId);

/** The department may be given now, in these companies: active and fitting. */
export const usableIn = (d: Scoped & { active: boolean }, companyIds: readonly string[]): boolean => d.active && fits(d, companyIds);

/** Administrators manage every department; a company Manager the company-only departments of their own companies. */
export const mayManage = (viewer: { admin: boolean; managerCompanyIds: readonly string[] }, d: Scoped): boolean =>
  viewer.admin || (d.companyId !== null && viewer.managerCompanyIds.includes(d.companyId));

const ID = /^[A-Za-z0-9_-]{1,64}$/;
export const NO_DEPARTMENT = 'none';
const MAX_FILTER = 50;

/** A page's Department filter (`?departments=a,b,none`): null when absent or empty. */
export function parseDepartmentFilter(raw: unknown): { ids: string[]; none: boolean } | null {
  if (typeof raw !== 'string' || raw.trim() === '') return null;
  const parts = [...new Set(raw.split(',').map((x) => x.trim()).filter(Boolean))];
  if (parts.length > MAX_FILTER + 1 || parts.some((p) => !ID.test(p))) throw new ValidationError('Choose departments from the list.', { field: 'departments' });
  const ids = parts.filter((p) => p !== NO_DEPARTMENT);
  if (ids.length > MAX_FILTER) throw new ValidationError('Choose departments from the list.', { field: 'departments' });
  return { ids, none: parts.includes(NO_DEPARTMENT) };
}
