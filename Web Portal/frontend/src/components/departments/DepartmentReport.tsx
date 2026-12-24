import { useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { apiClient } from '../../api/client';
import { filterParams, reportsApi, type ReportFilters, type ReportFormat } from '../../api/reports';
import { downloadBlob, fileNameOf } from '../../lib/download';
import { t } from '../../lib/i18n';
import { Button } from '../ui/Button';

/**
 * Reports → Departments (20 Dec 2026): one row per department I may report on — its people, its projects and their
 * tasks in the period (only the projects and people I can see) — with the same filters as the rest of the page, as
 * Excel or PDF too. Hidden while there are no departments.
 */
export function DepartmentReport({ filters }: { filters: ReportFilters }) {
  const q = useQuery({ queryKey: ['report-departments', filters], queryFn: () => reportsApi(apiClient).departments(filters), placeholderData: keepPreviousData });
  const [busy, setBusy] = useState<ReportFormat | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const rows = Array.isArray(q.data) ? q.data : [];
  if (q.isSuccess && rows.length === 0 && !filters.departmentIds) return null;
  async function download(format: ReportFormat) {
    setBusy(format);
    setProblem(null);
    try {
      const blob = await reportsApi(apiClient).exportFile('departments', format, filterParams(filters));
      downloadBlob(fileNameOf(blob) ?? `departments-report.${format}`, blob);
    } catch {
      setProblem(t('Couldn’t export the report. Please try again.'));
    } finally {
      setBusy(null);
    }
  }
  return (
    <section data-department-report className="card table-scroll overflow-x-auto" tabIndex={0} aria-label={t('Departments')}>
      <div className="flex flex-wrap items-center gap-2 p-4 pb-0">
        <h2 className="eyebrow flex-1">{t('Departments')}</h2>
        <Button variant="secondary" size="sm" onClick={() => void download('xlsx')} loading={busy === 'xlsx'} disabled={!rows.length} aria-label={t('Departments report as Excel')} className="touch-wide:!min-h-11">{busy !== 'xlsx' ? <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 3v12M7 10l5 5 5-5M5 21h14" /></svg> : null}{t('Excel')}</Button>
        <Button variant="secondary" size="sm" onClick={() => void download('pdf')} loading={busy === 'pdf'} disabled={!rows.length} aria-label={t('Departments report as PDF')} className="touch-wide:!min-h-11">{busy !== 'pdf' ? <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 3v12M7 10l5 5 5-5M5 21h14" /></svg> : null}{t('PDF')}</Button>
      </div>
      {problem ? <p role="alert" className="px-4 pt-2 text-sm text-danger">{problem}</p> : null}
      {q.isError && !rows.length ? (
        <p role="alert" className="p-4 text-sm text-danger">
          {t('Couldn’t load the departments report.')}{' '}<button type="button" className="font-semibold underline" onClick={() => void q.refetch()}>{t('Retry')}</button>
        </p>
      ) : rows.length === 0 ? (
        <p className="p-4 text-sm text-ink-2">{q.isLoading ? t('Loading…') : t('No department matches the filters.')}</p>
      ) : (
        <table className="mt-2 w-full text-sm">
          <thead>
            <tr className="border-b border-line text-start text-xs uppercase tracking-wide text-ink-2">
              <th className="p-3 text-start">{t('Department')}</th>
              <th className="p-3 text-start">{t('Heads')}</th>
              <th className="p-3 text-end">{t('People')}</th>
              <th className="p-3 text-end">{t('Projects')}</th>
              <th className="p-3 text-end">{t('Tasks')}</th>
              <th className="p-3 text-end">{t('Open')}</th>
              <th className="p-3 text-end">{t('Overdue')}</th>
              <th className="p-3 text-end">{t('Done')}</th>
              <th className="p-3 text-end">{t('On-time rate')}</th>
              <th className="p-3 text-end">{t('Activity')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className="border-b border-line last:border-0">
                <td className="p-3 font-medium text-ink">
                  <Link to={`/departments/${encodeURIComponent(r.id)}`} className="hover:text-brand hover:underline touch-wide:inline-flex touch-wide:items-center"><bdi>{r.active ? r.name : t('{name} (inactive)', { name: r.name })}</bdi></Link>
                  <span className="block text-xs font-normal text-ink-2">{r.companyName ?? t('Shared')}</span>
                </td>
                <td className="p-3 text-ink-2"><bdi>{r.heads.join(', ') || '—'}</bdi></td>
                <td className="p-3 text-end tabular-nums">{r.people}</td>
                <td className="p-3 text-end tabular-nums">{r.projects}</td>
                <td className="p-3 text-end tabular-nums">{r.total}</td>
                <td className="p-3 text-end tabular-nums">{r.open}</td>
                <td className="p-3 text-end tabular-nums">{r.overdue}</td>
                <td className="p-3 text-end tabular-nums">{r.done}</td>
                <td className="p-3 text-end tabular-nums">{r.done ? `${r.onTimeRate}%` : '—'}</td>
                <td className="p-3 text-end tabular-nums">{r.activity ?? '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
