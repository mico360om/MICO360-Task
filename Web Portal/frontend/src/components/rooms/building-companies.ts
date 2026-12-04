import type { ApiCompany } from '../../api/companies';
import type { CompanySet } from '../../api/rooms';

/** 1.29: a building's (or room's) companies in words — "All companies", or their names. */
export function companiesWords(set: CompanySet, companies: Pick<ApiCompany, 'id' | 'name'>[]): string {
  if (set === 'all') return 'All companies';
  const names = new Map(companies.map((c) => [c.id, c.name]));
  return set.map((id) => names.get(id)).filter(Boolean).join(', ') || 'No company';
}
