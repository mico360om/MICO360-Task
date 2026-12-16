import type { ApiCompany } from '../../api/companies';
import type { CompanySet } from '../../api/rooms';
import { currentLang, t } from '../../lib/i18n';

/** 1.29: a building's (or room's) companies in words — "All companies", or their names. */
export function companiesWords(set: CompanySet, companies: Pick<ApiCompany, 'id' | 'name'>[]): string {
  if (set === 'all') return t('All companies');
  const names = new Map(companies.map((c) => [c.id, c.name]));
  return set.map((id) => names.get(id)).filter(Boolean).join(currentLang() === 'ar' ? '، ' : ', ') || t('No company');
}
