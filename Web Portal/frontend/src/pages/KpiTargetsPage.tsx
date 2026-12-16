import { Link, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../api/client';
import { KPI_ROOT, companyTargetsKey, kpisApi, type TargetChange } from '../api/kpis';
import { PageHeader } from '../components/ui/PageHeader';
import { LoadError } from '../components/ui/LoadError';
import { TargetsEditor } from '../components/kpis/TargetsEditor';
import { ApiError } from '../lib/api-client';
import { usePageName } from '../lib/page-meta';
import { TOUCH_TALL } from '../lib/touch';
import { t } from '../lib/i18n';

/**
 * System Settings → KPI targets (administrators): each company's default targets (owner 3: e.g. on time
 * 85%, days late ≤ 2) — every project uses them unless whoever runs it sets its own.
 */
export function KpiTargetsPage() {
  usePageName(t('KPI targets'));
  const qc = useQueryClient();
  const [params, setParams] = useSearchParams();
  const asked = params.get('company');
  const q = useQuery({ queryKey: companyTargetsKey(asked), queryFn: () => kpisApi(apiClient).companyTargets(asked) });
  const data = q.data;
  // 1.34.1 (review 7 Dec 2026, row 67 item 2): a save belongs to the company it was made for — its answer goes to
  // that company's targets (not to one picked meanwhile), and "Saved." goes when another company is picked.
  const save = useMutation({
    mutationFn: ({ changes, companyId }: { changes: TargetChange[]; companyId: string | null; asked: string | null }) => kpisApi(apiClient).saveCompanyTargets(companyId, changes),
    onSuccess: (next, sent) => {
      qc.setQueryData(companyTargetsKey(sent.asked), next);
      void qc.invalidateQueries({ queryKey: [...KPI_ROOT, 'project'] });
      void qc.invalidateQueries({ queryKey: [...KPI_ROOT, 'management'] });
      void qc.invalidateQueries({ queryKey: [...KPI_ROOT, 'person'] });
    },
  });
  return (
    <div data-page="kpi-targets">
      {/* Design pass (10 Dec 2026): the way back is the "System Settings /" link before the title, as on every System Settings page. */}
      <PageHeader eyebrow={<Link to="/admin/settings" className="tap hover:text-ink hover:underline">{t('System Settings')}</Link>} title={t('KPI targets')} subtitle={t('The company’s default targets for the project and people KPIs; a project’s manager can set the project’s own.')} />
      {data && data.companies.length > 1 ? (
        <label className="mb-4 flex max-w-sm flex-col gap-1 text-xs font-medium text-ink-2">
          {t('Company')}
          <select
            value={data.companyId ?? ''}
            onChange={(e) => {
              save.reset();
              setParams((p) => {
                const n = new URLSearchParams(p);
                n.set('company', e.target.value);
                return n;
              });
            }}
            className={`rounded-lg border border-line bg-surface px-3 py-1.5 text-sm text-ink ${TOUCH_TALL}`}
          >
            {data.companies.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      <section className="card card-pad max-w-4xl">
        {q.isError ? (
          <LoadError what={t('the targets')} onRetry={() => void q.refetch()} />
        ) : data ? (
          <>
            {save.isSuccess && save.variables?.companyId === data.companyId ? (
              <p role="status" className="mb-3 rounded-lg bg-ground px-3 py-2 text-sm text-ink">
                {t('Saved. Every project without its own target uses these now.')}
              </p>
            ) : null}
            <TargetsEditor metrics={data.metrics} level="company" busy={save.isPending} error={save.error ? (save.error instanceof ApiError ? save.error.message : t('Couldn’t save the targets.')) : null} onSave={(c) => save.mutate({ changes: c, companyId: data.companyId ?? null, asked })} />
          </>
        ) : (
          <div className="skeleton h-72 rounded-xl" aria-hidden="true" />
        )}
      </section>
    </div>
  );
}
