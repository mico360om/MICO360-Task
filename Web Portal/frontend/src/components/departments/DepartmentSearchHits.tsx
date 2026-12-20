import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { apiClient } from '../../api/client';
import { departmentsApi, DEPARTMENTS_KEY } from '../../api/departments';
import { Avatar } from '../ui/Avatar';
import { PersonCard } from './PersonCard';
import { plural, t } from '../../lib/i18n';

/**
 * Department Management (20 Dec 2026): departments whose name or code holds the words, above the search results —
 * each opens its page, and lists its people (the ones the server says I know; design: people are searchable by their
 * department), each opening their card. Clients and guests are never asked (the server refuses them too); nothing
 * found shows nothing.
 */
export function DepartmentSearchHits({ words }: { words: string }) {
  const q = useQuery({ queryKey: [...DEPARTMENTS_KEY, 'search', words], queryFn: () => departmentsApi(apiClient).search(words), enabled: words.length >= 2, retry: false, staleTime: 30_000 });
  const [open, setOpen] = useState<string | null>(null);
  const hits = Array.isArray(q.data) ? q.data : [];
  if (!hits.length) return null;
  return (
    <section data-department-hits aria-labelledby="dept-hits" className="mb-3 rounded-xl border border-line bg-surface p-3">
      <h2 id="dept-hits" className="mb-2 text-xs font-semibold uppercase tracking-wide text-ink-2">{t('Departments')}</h2>
      <ul className="flex flex-col gap-3">
        {hits.map((d) => {
          const people = d.people ?? [];
          const more = Math.max(0, (d.peopleCount ?? people.length) - people.length);
          return (
            <li key={d.id} className="min-w-0">
              <Link to={`/departments/${encodeURIComponent(d.id)}`} className="inline-flex min-h-9 items-center gap-1.5 rounded-full border border-line px-3 text-sm text-ink hover:border-brand/40 hover:text-brand touch-wide:min-h-11">
                <bdi className="font-medium">{d.name}</bdi>
                {d.code ? <span className="font-mono text-xs text-ink-2">{d.code}</span> : null}
                <span className="text-xs text-ink-2">· {d.companyName ?? t('Shared')}</span>
              </Link>
              {people.length ? (
                <>
                  <ul aria-label={t('People in {name}', { name: d.name })} data-department-people className="mt-2 flex flex-wrap gap-1.5 ps-1">
                    {people.map((p) => {
                      const key = `${d.id}:${p.id}`;
                      return (
                        <li key={p.id}>
                          <button
                            type="button"
                            aria-expanded={open === key}
                            onClick={() => setOpen((o) => (o === key ? null : key))}
                            className="inline-flex min-h-9 max-w-[16rem] items-center gap-2 rounded-full border border-line bg-ground py-1 pe-3 ps-1 text-start text-sm text-ink hover:border-brand/40 aria-expanded:border-brand/50 aria-expanded:bg-brand/5 touch-wide:min-h-11"
                          >
                            <Avatar name={p.name} src={p.avatarUrl} size="sm" decorative />
                            <span className="min-w-0">
                              <bdi className="block truncate font-medium">{p.name}</bdi>
                              {p.jobTitle ? <bdi className="block truncate text-xs text-ink-2">{p.jobTitle}</bdi> : null}
                            </span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                  {more ? (
                    <Link to={`/departments/${encodeURIComponent(d.id)}`} className="mt-1.5 inline-flex min-h-9 items-center ps-1 text-xs font-medium text-brand hover:underline touch-wide:min-h-11">
                      {plural(more, { one: '{count} more on the department’s page', other: '{count} more on the department’s page' })}
                    </Link>
                  ) : null}
                  {people.some((p) => open === `${d.id}:${p.id}`) ? (
                    <div className="mt-2 max-w-md">
                      <PersonCard userId={open!.slice(d.id.length + 1)} />
                    </div>
                  ) : null}
                </>
              ) : null}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
