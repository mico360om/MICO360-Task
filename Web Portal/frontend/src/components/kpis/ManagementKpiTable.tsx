import { useState } from 'react';
import { Link } from 'react-router-dom';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { apiClient } from '../../api/client';
import { kpisApi, managementKpisKey, type KpiMetric, type ManagementKpis } from '../../api/kpis';
import type { ManagementFilters } from '../../api/management';
import { Button } from '../ui/Button';
import { LoadError } from '../ui/LoadError';
import { ProjectAvatar } from '../ProjectAvatar';
import { downloadBlob, fileNameOf } from '../../lib/download';
import { kpiPeriodLabel, kpiValueText, kpiWord } from '../../lib/kpi-words';
import { TOUCH_SQUARE, TOUCH_TALL } from '../../lib/touch';
import { LIGHT_LOOK, PeriodPicker, usePeriodParam } from './kpi-ui';
import { NeedsInternet } from '../offline/NeedsInternet';
import { t } from '../../lib/i18n';

type SortKey = 'name' | KpiMetric;
/** Worst first when sorting by a KPI: red, amber, green, then no target and no figure. */
const LIGHT_RANK = { red: 0, amber: 1, green: 2, none: 3, nodata: 4 } as const;

/**
 * The Management page's KPI table: every project in the reader's scope (administrators: all; whoever runs
 * projects: theirs), each KPI's figure with its light in words, for the period; sortable by any column
 * (a KPI sorts worst first); Excel, and a PDF with a page per project.
 */
export function ManagementKpiTable({ filters, today }: { filters: ManagementFilters; today: string }) {
  const [period, setPeriod] = usePeriodParam();
  const [customOpen, setCustomOpen] = useState(false);
  const q = useQuery({ queryKey: managementKpisKey(filters, period), queryFn: () => kpisApi(apiClient).management(filters, period), placeholderData: keepPreviousData, staleTime: 60_000 });
  // A table only when the answer is one (never a half-read page).
  const data: ManagementKpis | undefined = q.data && Array.isArray(q.data.rows) && q.data.period ? q.data : undefined;
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>({ key: 'name', desc: false });
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const rows = [...(data?.rows ?? [])].sort((a, b) => {
    let d: number;
    if (sort.key === 'name') d = a.project.name.localeCompare(b.project.name, 'en', { numeric: true, sensitivity: 'base' });
    else {
      const fa = a.figures[sort.key];
      const fb = b.figures[sort.key];
      // 1.34.1 (review 7 Dec 2026, row 26): within a light, the furthest off target first by the KPI's direction —
      // the lowest where higher is better (on time), the highest where lower is better (days late). No figure last.
      const lower = data?.metrics.find((m) => m.metric === sort.key)?.direction === 'lower';
      const worse = (v: number | null | undefined) => (typeof v !== 'number' ? Infinity : lower ? -v : v);
      d = LIGHT_RANK[fa?.light ?? 'nodata'] - LIGHT_RANK[fb?.light ?? 'nodata'] || worse(fa?.value) - worse(fb?.value) || 0;
    }
    return sort.desc ? -d : d;
  });
  const sortBy = (key: SortKey) => setSort((s) => (s.key === key ? { key, desc: !s.desc } : { key, desc: false }));
  const ariaSort = (key: SortKey) => (sort.key === key ? (sort.desc ? 'descending' : 'ascending') : 'none');

  async function file(kind: 'xlsx' | 'pdf') {
    setBusy(kind);
    setProblem(null);
    try {
      const blob = kind === 'xlsx' ? await kpisApi(apiClient).managementXlsx(filters, period) : await kpisApi(apiClient).managementPdf(filters, period);
      downloadBlob(fileNameOf(blob) ?? `management-kpis-${today}.${kind}`, blob);
    } catch {
      setProblem(t('Couldn’t make the file. Please try again.'));
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className="card card-pad" aria-labelledby="mgmt-kpis" data-kpis="management">
      <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <h2 id="mgmt-kpis" className="eyebrow">
            {t('Project KPIs')}</h2>
          <p className="text-sm text-ink-2" aria-live="polite">
            {data ? t('{period} · sort by a KPI to see the furthest off target first', { period: kpiPeriodLabel(data.period) }) : t('Loading…')}
          </p>
          <p className="text-xs text-ink-2">{t('Uses its own period, not the 4 / 12 / 26 weeks.')}</p>
        </div>
        <div className="flex flex-wrap items-end gap-2">
          <PeriodPicker value={period} onChange={setPeriod} today={data?.today ?? today} customOpen={customOpen} onCustomOpen={setCustomOpen} />
          <NeedsInternet>
          <Button size="sm" variant="secondary" disabled={!data} loading={busy === 'xlsx'} onClick={() => void file('xlsx')} className={TOUCH_TALL}>
            {t('Excel')}</Button>
          </NeedsInternet>
          <NeedsInternet>
          <Button size="sm" variant="secondary" disabled={!data} loading={busy === 'pdf'} onClick={() => void file('pdf')} className={TOUCH_TALL}>
            {t('PDF')}</Button>
          </NeedsInternet>
        </div>
      </div>
      {problem ? (
        <p role="alert" className="mb-3 rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
          {problem}
        </p>
      ) : null}
      {q.isError && !data ? (
        <LoadError what={t('the KPIs')} onRetry={() => void q.refetch()} />
      ) : !data ? (
        <div className="skeleton h-48 rounded-xl" aria-hidden="true" />
      ) : rows.length === 0 ? (
        <p className="text-sm text-ink-2">{t('No projects match these filters.')}</p>
      ) : (
        <div className={`transition-opacity ${q.isFetching && q.isPlaceholderData ? 'opacity-60' : ''}`}>
          {/* Below 1280 px: a card per project (every figure in view, as the health cards); the table from 1280 px. */}
          <label className="mb-3 flex max-w-xs flex-col gap-1 text-xs font-medium text-ink-2 xl:hidden">
            {t('Sort by')}<select
              value={`${sort.key}|${sort.desc ? 'desc' : 'asc'}`}
              onChange={(e) => {
                const [key, dir] = e.target.value.split('|') as [SortKey, string];
                setSort({ key, desc: dir === 'desc' });
              }}
              className={`rounded-lg border border-line bg-surface px-3 py-1.5 text-sm text-ink ${TOUCH_TALL}`}
            >
              <option value="name|asc">{t('Project name')}</option>
              {data.metrics.map((m) => (
                <option key={m.metric} value={`${m.metric}|asc`}>
                  {t('{kpi}: furthest off target first', { kpi: kpiWord(m.label) })}
                </option>
              ))}
            </select>
          </label>
          <ul className="grid gap-3 sm:grid-cols-2 xl:hidden" aria-label={t('Project KPIs')}>
            {rows.map((r) => (
              <li key={r.project.id} className="rounded-xl border border-line p-3">
                <Link to={`/projects/${encodeURIComponent(r.project.id)}?tab=kpis`} className={`flex min-w-0 items-center gap-2 font-semibold text-ink hover:text-brand ${TOUCH_TALL}`}>
                  <ProjectAvatar project={r.project} size="xs" />
                  <bdi className="truncate">{r.project.name}</bdi>
                </Link>
                <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-2 text-sm">
                  {data.metrics.map((m) => (
                    <div key={m.metric} className="min-w-0">
                      <dt className="truncate text-xs text-ink-2">{kpiWord(m.label)}</dt>
                      <dd>
                        <Figure f={r.figures[m.metric]!} metric={m.metric} unit={m.unit} align="start" />
                      </dd>
                    </div>
                  ))}
                </dl>
              </li>
            ))}
          </ul>
          {/* Design pass (10 Dec 2026): with many KPIs the table is wider than a 1280px screen — it scrolls in its own box
              (a shadow at the edge says more is there) instead of being cut off at the page's edge. A long project name is\n              cut at 16rem (tooltip) and each KPI column keeps 7.5rem, so figures don't wrap word by word. */}
          <div role="region" aria-label={t('Project KPIs table')} tabIndex={0} className="table-scroll hidden overflow-x-auto outline-none focus-visible:ring-2 focus-visible:ring-brand/40 xl:block">
            <table className="w-full text-sm">
              <caption className="sr-only">{t('Each project’s KPIs for {period}, with their lights', { period: kpiPeriodLabel(data.period) })}</caption>
              <thead>
                <tr className="border-b border-line text-start text-xs font-semibold text-ink-3">
                  <th scope="col" aria-sort={ariaSort('name')} className="py-2 pe-3">
                    <button type="button" onClick={() => sortBy('name')} className={`font-semibold hover:text-ink ${TOUCH_SQUARE}`}>
                      {t('Project')}</button>
                  </th>
                  {data.metrics.map((m) => (
                    <th key={m.metric} scope="col" aria-sort={ariaSort(m.metric)} className="min-w-[7.5rem] py-2 pe-3 text-end align-bottom">
                      <button type="button" onClick={() => sortBy(m.metric)} className={`text-end font-semibold hover:text-ink ${TOUCH_SQUARE}`}>
                        {kpiWord(m.label)}
                      </button>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.project.id} className="border-b border-line/70">
                    <th scope="row" className="max-w-[16rem] py-2 pe-3 text-start font-medium">
                      <Link to={`/projects/${encodeURIComponent(r.project.id)}?tab=kpis`} className={`flex min-w-0 max-w-full items-center gap-2 text-ink hover:text-brand ${TOUCH_TALL}`} title={r.project.name}>
                        <ProjectAvatar project={r.project} size="xs" />
                        <bdi className="truncate">{r.project.name}</bdi>
                      </Link>
                    </th>
                    {data.metrics.map((m) => (
                      <td key={m.metric} className="min-w-[7.5rem] py-2 pe-3 text-end tabular-nums">
                        <Figure f={r.figures[m.metric]!} metric={m.metric} unit={m.unit} align="end" />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-2 text-xs text-ink-2">{t('On target: at or better than the target. Close: within its amber band (10% of the target unless set). Off target: further off. Targets are the company’s unless a project sets its own.')}</p>
        </div>
      )}
    </section>
  );
}

/** A KPI's figure with its light in words under it — never colour alone (review I8). */
function Figure({ f, metric, unit, align }: { f: ManagementKpis['rows'][number]['figures'][string]; metric: string; unit: ManagementKpis['metrics'][number]['unit']; align: 'start' | 'end' }) {
  const look = LIGHT_LOOK[f.light];
  return (
    <span className={`inline-flex flex-col ${align === 'end' ? 'items-end' : 'items-start'}`}>
      <span className={f.value === null ? 'text-ink-3' : f.light === 'red' || f.light === 'amber' ? `font-semibold ${look.text}` : 'text-ink'}>{kpiValueText(metric, unit, f.value)}</span>
      {f.light === 'green' || f.light === 'amber' || f.light === 'red' ? (
        <span className={`inline-flex items-center gap-1 text-[11px] font-semibold ${look.text}`}>
          <span aria-hidden="true" className={`h-1.5 w-1.5 flex-none rounded-full ${look.dot}`} />
          {kpiWord(f.words)}
        </span>
      ) : null}
    </span>
  );
}
