import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { apiClient } from '../api/client';
import { departmentsApi, DEPARTMENTS_KEY, type DepartmentListItem } from '../api/departments';
import { DepartmentFormDialog } from '../components/departments/DepartmentFormDialog';
import { useDepartmentList } from '../components/departments/DepartmentFilter';
import { useShortcut } from '../components/shortcuts/ShortcutProvider';
import { Button } from '../components/ui/Button';
import { ConfirmDialog } from '../components/ui/ConfirmDialog';
import { EmptyState } from '../components/ui/EmptyState';
import { LoadError } from '../components/ui/LoadError';
import { PageHeader } from '../components/ui/PageHeader';
import { ApiError } from '../lib/api-client';
import { useEffectiveAdmin } from '../lib/manager-view';
import { isCompanyManager } from '../lib/roles';
import { useAuthStore } from '../stores/auth-store';
import { plural, t } from '../lib/i18n';

const TOUCH = 'touch-wide:!min-h-11';
const ACTION = `rounded-lg border border-line px-2.5 py-1 text-xs font-medium transition-colors hover:border-brand/40 disabled:opacity-50 ${TOUCH}`;

/** Why a department can't be deleted, from the server's 409 (its reasons), in words. */
function inUseText(err: unknown): string {
  if (err instanceof ApiError && err.code === 'DEPARTMENT_IN_USE') {
    const usage = (err.details as { usage?: Record<string, number> } | undefined)?.usage ?? {};
    const parts = [
      usage.people ? plural(usage.people, { one: '{count} person', other: '{count} people' }) : null,
      usage.projects ? plural(usage.projects, { one: '{count} project', other: '{count} projects' }) : null,
      usage.trainingAssignments ? plural(usage.trainingAssignments, { one: '{count} training assignment', other: '{count} training assignments' }) : null,
      usage.trainingRules ? plural(usage.trainingRules, { one: '{count} training rule', other: '{count} training rules' }) : null,
    ].filter(Boolean);
    return parts.length ? t('It is still used by {things}. Make it inactive instead, or move them first.', { things: parts.join(', ') }) : t('It is still in use. Make it inactive instead.');
  }
  return err instanceof ApiError && err.message ? err.message : t('Please try again.');
}

/**
 * Departments (20 Dec 2026): every department I can see — shared ones and my companies' own (administrators: all) —
 * with its heads, people and projects (only those I can see). Administrators manage every department; a company
 * Manager their companies' own; everyone else reads.
 */
export function DepartmentsPage() {
  const qc = useQueryClient();
  const admin = useEffectiveAdmin();
  const manager = useAuthStore((s) => isCompanyManager(s.user?.roles));
  const mayCreate = admin || manager;
  const q = useDepartmentList();
  const [filter, setFilter] = useState('');
  const [showInactive, setShowInactive] = useState(false);
  const [editing, setEditing] = useState<DepartmentListItem | 'new' | null>(null);
  const [deleting, setDeleting] = useState<DepartmentListItem | null>(null);
  const [deleteProblem, setDeleteProblem] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  useShortcut('new', () => (mayCreate ? setEditing('new') : undefined));
  const api = departmentsApi(apiClient);
  const refresh = () => void qc.invalidateQueries({ queryKey: DEPARTMENTS_KEY });
  const activeMut = useMutation({
    mutationFn: (d: DepartmentListItem) => api.update(d.id, { active: !d.active }),
    onSuccess: (d) => {
      setNotice(d.active ? t('{name} is active again.', { name: d.name }) : t('{name} is now inactive: it stays on people and projects that have it, but isn’t offered for new ones.', { name: d.name }));
      refresh();
    },
    onError: (err) => setNotice(err instanceof ApiError && err.message ? err.message : t('Please try again.')),
  });
  const deleteMut = useMutation({
    mutationFn: (d: DepartmentListItem) => api.remove(d.id),
    onSuccess: () => {
      setNotice(t('{name} deleted.', { name: deleting?.name ?? '' }));
      setDeleting(null);
      refresh();
    },
    onError: (err) => setDeleteProblem(inUseText(err)),
  });

  const all = Array.isArray(q.data) ? q.data : [];
  const text = filter.trim().toLocaleLowerCase('en');
  const shown = all.filter((d) => (showInactive || d.active) && (!text || d.name.toLocaleLowerCase('en').includes(text) || (d.code ?? '').toLocaleLowerCase('en').includes(text)));
  const inactiveCount = all.filter((d) => !d.active).length;

  return (
    <div className="w-full">
      <PageHeader
        eyebrow={t('People')}
        title={t('Departments')}
        subtitle={t('Shared departments and your companies’ own, with their heads, people and projects.')}
        actions={mayCreate ? <Button onClick={() => setEditing('new')} shortcut="new">{t('New department')}</Button> : null}
      />
      {notice ? <p role="status" className="mb-3 rounded-lg border border-line bg-surface px-3 py-2 text-sm text-ink">{notice}</p> : null}
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <input
          type="search"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          placeholder={t('Find a department…')}
          aria-label={t('Find a department')}
          data-page-search
          className="min-h-10 w-full max-w-xs rounded-lg border border-line bg-surface px-3 text-sm touch-wide:min-h-11"
        />
        {inactiveCount ? (
          <label className="inline-flex min-h-10 items-center gap-2 text-sm text-ink-2">
            <input type="checkbox" className="h-4 w-4 accent-brand" checked={showInactive} onChange={(e) => setShowInactive(e.target.checked)} />
            {t('Show inactive ({count})', { count: inactiveCount })}
          </label>
        ) : null}
      </div>
      {q.isError ? <LoadError what={t('the departments')} onRetry={() => void q.refetch()} /> : null}
      {q.isLoading ? <div className="skeleton h-40 rounded-xl" aria-hidden="true" /> : null}
      {q.data && shown.length === 0 ? (
        <EmptyState title={all.length ? t('No department matches.') : t('No departments yet.')} description={all.length ? undefined : mayCreate ? t('Make one with New department.') : t('An administrator can make them.')} />
      ) : null}
      {shown.length ? (
        <ul data-departments-list className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {shown.map((d) => (
            <li key={d.id} data-department={d.name} className={`card card-pad flex flex-col gap-2 ${d.active ? '' : 'opacity-75'}`}>
              <div className="flex items-start gap-2">
                <div className="min-w-0 flex-1">
                  <Link to={`/departments/${encodeURIComponent(d.id)}`} className="block truncate font-semibold text-ink hover:text-brand hover:underline">
                    <bdi>{d.name}</bdi>
                  </Link>
                  <p className="truncate text-xs text-ink-2">
                    {d.code ? <span className="me-1.5 font-mono">{d.code}</span> : null}
                    {d.companyName ?? t('Shared by every company')}
                    {d.active ? '' : ` · ${t('Inactive')}`}
                  </p>
                </div>
              </div>
              {d.description ? <p className="line-clamp-2 text-sm text-ink-2" dir="auto">{d.description}</p> : null}
              <p className="text-sm text-ink">
                {plural(d.people, { one: '{count} person', other: '{count} people' })} · {plural(d.projects, { one: '{count} project', other: '{count} projects' })}
              </p>
              <p className="truncate text-xs text-ink-2">
                {d.heads.length ? t('Heads: {names}', { names: d.heads.map((h) => h.name).join(', ') }) : t('No head yet')}
              </p>
              {d.misfits ? <p className="text-xs text-warning">{plural(d.misfits, { one: '{count} person or project is no longer in its company.', other: '{count} people or projects are no longer in its company.' })}</p> : null}
              {d.canManage ? (
                <div className="mt-auto flex flex-wrap gap-1.5 pt-1">
                  <button type="button" className={ACTION} onClick={() => setEditing(d)}>{t('Edit')}</button>
                  <button type="button" className={ACTION} disabled={activeMut.isPending} onClick={() => activeMut.mutate(d)}>{d.active ? t('Make inactive') : t('Make active')}</button>
                  <button type="button" className={`${ACTION} text-danger`} onClick={() => { setDeleteProblem(null); setDeleting(d); }}>{t('Delete')}</button>
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      {editing ? <DepartmentFormDialog department={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onSaved={(d) => setNotice(t('{name} saved.', { name: d.name }))} /> : null}
      {deleting ? (
        <ConfirmDialog
          title={t('Delete {name}?', { name: deleting.name })}
          confirmLabel={t('Delete')}
          busy={deleteMut.isPending}
          error={deleteProblem}
          onConfirm={() => deleteMut.mutate(deleting)}
          onClose={() => setDeleting(null)}
        >
          {t('Only a department nobody uses can be deleted. One in use can be made inactive instead.')}
        </ConfirmDialog>
      ) : null}
    </div>
  );
}
