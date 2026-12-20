import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useParams } from 'react-router-dom';
import { apiClient } from '../api/client';
import { departmentsApi, DEPARTMENTS_KEY, type DepartmentListItem } from '../api/departments';
import { usersApi } from '../api/users';
import { DepartmentFormDialog } from '../components/departments/DepartmentFormDialog';
import { PersonCard } from '../components/departments/PersonCard';
import { Avatar } from '../components/ui/Avatar';
import { Breadcrumbs } from '../components/ui/Breadcrumbs';
import { Button } from '../components/ui/Button';
import { EmptyState } from '../components/ui/EmptyState';
import { LoadError } from '../components/ui/LoadError';
import { PageHeader } from '../components/ui/PageHeader';
import { StatTile } from '../components/StatTile';
import { ApiError } from '../lib/api-client';
import { t } from '../lib/i18n';

/**
 * One department (20 Dec 2026): its heads, its people and its projects — only those I can already see — and its open
 * and overdue tasks on its live projects. Whoever may manage it (administrators; a company Manager for their
 * companies' own) edits it and names its heads here.
 */
/** A person's line under their name: job title, and whether they are inactive or out of the department's company. */
function subtitle(p: { jobTitle: string | null; active: boolean; fits: boolean }): string {
  return [p.jobTitle, p.active ? null : t('Inactive'), p.fits ? null : t('No longer in its company')].filter(Boolean).join(' · ');
}

export function DepartmentPage() {
  const { id = '' } = useParams();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: [...DEPARTMENTS_KEY, 'one', id], queryFn: () => departmentsApi(apiClient).get(id) });
  const [editing, setEditing] = useState(false);
  const [headsOpen, setHeadsOpen] = useState(false);
  const [card, setCard] = useState<string | null>(null);
  const d = q.data;
  if (q.isError) {
    const gone = q.error instanceof ApiError && q.error.status === 404;
    return (
      <div className="mx-auto w-full max-w-5xl">
        {gone ? <EmptyState title={t('This department isn’t here.')} description={t('It was deleted, or it is another company’s.')} action={<Link to="/departments" className="text-brand hover:underline">{t('All departments')}</Link>} /> : <LoadError what={t('the departments')} onRetry={() => void q.refetch()} />}
      </div>
    );
  }
  if (!d) return <div className="skeleton mx-auto h-64 w-full max-w-5xl rounded-xl" aria-hidden="true" />;
  const asListItem: DepartmentListItem = { ...d, people: d.figures.people, projects: d.figures.projects, misfits: 0 };
  return (
    <div className="mx-auto w-full max-w-5xl">
      <Breadcrumbs items={[{ label: t('Departments'), to: '/departments' }, { label: d.name }]} />
      <PageHeader
        title={d.name}
        subtitle={[d.code, d.companyName ?? t('Shared by every company'), d.active ? null : t('Inactive')].filter(Boolean).join(' · ')}
        actions={d.canManage ? <Button variant="secondary" onClick={() => setEditing(true)}>{t('Edit')}</Button> : null}
      />
      {d.description ? <p className="mb-4 whitespace-pre-line text-sm text-ink-2" dir="auto">{d.description}</p> : null}
      <div data-department-figures className="mb-5 grid grid-cols-2 gap-3 md:grid-cols-4">
        <StatTile label={t('People')} value={d.figures.people} />
        <StatTile label={t('Projects')} value={d.figures.projects} />
        <StatTile label={t('Open tasks')} value={d.figures.open} />
        <StatTile label={t('Overdue')} value={d.figures.overdue} tone="overdue" />
      </div>
      <section aria-labelledby="dept-heads" className="card card-pad mb-4">
        <div className="mb-2 flex items-center gap-2">
          <h2 id="dept-heads" className="flex-1 font-semibold text-ink">{t('Heads')}</h2>
          {d.canManage ? <button type="button" onClick={() => setHeadsOpen((o) => !o)} className="rounded-lg border border-line px-2.5 py-1 text-xs font-medium hover:border-brand/40 touch-wide:!min-h-11">{headsOpen ? t('Close') : t('Change heads')}</button> : null}
        </div>
        {d.heads.length ? (
          <ul className="flex flex-wrap gap-2">
            {d.heads.map((h) => (
              <li key={h.id} className="inline-flex items-center rounded-full border border-line px-3 py-1 text-sm"><bdi>{h.name}</bdi></li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-ink-2">{t('No head yet. A head is shown here only: it gives no extra access.')}</p>
        )}
        {headsOpen ? <HeadsEditor departmentId={d.id} current={d.heads.map((h) => h.id)} onDone={() => { setHeadsOpen(false); void qc.invalidateQueries({ queryKey: DEPARTMENTS_KEY }); }} /> : null}
      </section>
      <div className="grid gap-4 lg:grid-cols-2">
        <section aria-labelledby="dept-people" className="card card-pad">
          <h2 id="dept-people" className="mb-2 font-semibold text-ink">{t('People')}</h2>
          {d.people.length ? (
            <ul className="flex flex-col divide-y divide-line">
              {d.people.map((p) => (
                <li key={p.id} className="py-1.5">
                  {/* The person card (shared with Birthdays): opens under the name. */}
                  <button type="button" aria-expanded={card === p.id} onClick={() => setCard((c) => (c === p.id ? null : p.id))} className="group flex min-h-11 w-full items-center gap-2.5 rounded-lg px-1.5 text-start transition-colors hover:bg-ground">
                    <Avatar name={p.name} src={p.avatarUrl} size="md" />
                    <span className="min-w-0 flex-1">
                      <bdi className="block truncate text-sm font-medium text-ink">{p.name}</bdi>
                      {subtitle(p) ? <span className="block truncate text-xs text-ink-2">{subtitle(p)}</span> : null}
                    </span>
                    <svg viewBox="0 0 24 24" className="h-4 w-4 flex-none text-ink-2 transition-transform group-aria-expanded:rotate-180 motion-reduce:transition-none" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
                  </button>
                  {card === p.id ? <div className="mt-1.5"><PersonCard userId={p.id} /></div> : null}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-ink-2">{t('Nobody you can see is in this department.')}</p>
          )}
        </section>
        <section aria-labelledby="dept-projects" className="card card-pad">
          <h2 id="dept-projects" className="mb-2 font-semibold text-ink">{t('Projects')}</h2>
          {d.projects.length ? (
            <ul className="flex flex-col divide-y divide-line">
              {d.projects.map((p) => (
                <li key={p.id} className="flex min-h-11 items-center gap-2 py-1.5">
                  <Link to={`/projects/${encodeURIComponent(p.id)}`} className="min-w-0 flex-1 truncate text-sm font-medium text-ink hover:text-brand hover:underline">
                    <span className="me-1.5 font-mono text-xs text-ink-2">{p.code}</span>
                    <bdi>{p.name}</bdi>
                  </Link>
                  <span className="flex-none text-xs text-ink-2">{[p.archived ? t('Archived') : null, p.fits ? null : t('No longer in its company')].filter(Boolean).join(' · ')}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-ink-2">{t('No project you can see is in this department.')}</p>
          )}
        </section>
      </div>
      {editing ? <DepartmentFormDialog department={asListItem} onClose={() => setEditing(false)} /> : null}
    </div>
  );
}

/** Choose the department's heads among active staff (up to 50). A head has no extra access. */
function HeadsEditor({ departmentId, current, onDone }: { departmentId: string; current: string[]; onDone: () => void }) {
  const dirQ = useQuery({ queryKey: ['directory'], queryFn: () => usersApi(apiClient).directory() });
  const [chosen, setChosen] = useState<string[]>(current);
  const [find, setFind] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: () => departmentsApi(apiClient).setHeads(departmentId, chosen),
    onSuccess: onDone,
    onError: (err) => setProblem(err instanceof ApiError && err.message ? err.message : t('Please try again.')),
  });
  const people = (Array.isArray(dirQ.data) ? dirQ.data : []).filter((p) => p.active !== false);
  const text = find.trim().toLocaleLowerCase('en');
  const nameOf = (p: (typeof people)[number]) => `${p.firstName} ${p.lastName}`.trim() || p.username;
  const shown = people.filter((p) => chosen.includes(p.id) || !text || nameOf(p).toLocaleLowerCase('en').includes(text)).slice(0, 60);
  return (
    <div data-heads-editor className="mt-3 rounded-xl border border-line p-3">
      <input type="search" value={find} onChange={(e) => setFind(e.target.value)} placeholder={t('Find a person…')} aria-label={t('Find a person')} className="mb-2 min-h-10 w-full rounded-lg border border-line bg-surface px-3 text-sm" />
      <ul className="flex max-h-56 flex-col overflow-y-auto">
        {shown.map((p) => (
          <li key={p.id}>
            <label className="flex min-h-10 cursor-pointer items-center gap-2.5 rounded-lg px-1 hover:bg-ground">
              <input type="checkbox" className="h-4 w-4 accent-brand" checked={chosen.includes(p.id)} onChange={() => setChosen((c) => (c.includes(p.id) ? c.filter((x) => x !== p.id) : [...c, p.id]))} />
              <bdi className="truncate text-sm text-ink">{nameOf(p)}</bdi>
            </label>
          </li>
        ))}
      </ul>
      {problem ? <p role="alert" className="mt-2 text-sm text-danger">{problem}</p> : null}
      <div className="mt-2 flex justify-end">
        <Button onClick={() => save.mutate()} loading={save.isPending}>{t('Save heads')}</Button>
      </div>
    </div>
  );
}
