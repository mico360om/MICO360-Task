import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { apiClient } from '../../api/client';
import { departmentsApi, DEPARTMENTS_KEY } from '../../api/departments';
import { t } from '../../lib/i18n';

/**
 * Department Management (20 Dec 2026): departments whose name or code holds the words, above the search results —
 * each opens its page. Clients and guests are never asked (the server refuses them too); nothing found shows nothing.
 */
export function DepartmentSearchHits({ words }: { words: string }) {
  const q = useQuery({ queryKey: [...DEPARTMENTS_KEY, 'search', words], queryFn: () => departmentsApi(apiClient).search(words), enabled: words.length >= 2, retry: false, staleTime: 30_000 });
  const hits = Array.isArray(q.data) ? q.data : [];
  if (!hits.length) return null;
  return (
    <section data-department-hits aria-labelledby="dept-hits" className="mb-3 rounded-xl border border-line bg-surface p-3">
      <h2 id="dept-hits" className="mb-2 text-xs font-semibold uppercase tracking-wide text-ink-2">{t('Departments')}</h2>
      <ul className="flex flex-wrap gap-2">
        {hits.map((d) => (
          <li key={d.id}>
            <Link to={`/departments/${encodeURIComponent(d.id)}`} className="inline-flex min-h-9 items-center gap-1.5 rounded-full border border-line px-3 text-sm text-ink hover:border-brand/40 hover:text-brand touch-wide:min-h-11">
              <bdi className="font-medium">{d.name}</bdi>
              {d.code ? <span className="font-mono text-xs text-ink-2">{d.code}</span> : null}
              <span className="text-xs text-ink-2">· {d.companyName ?? t('Shared')}</span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
