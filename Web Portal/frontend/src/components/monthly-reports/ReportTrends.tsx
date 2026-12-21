import { useId, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { apiClient } from '../../api/client';
import { MONTHLY_REPORT_KEYS, monthlyReportsApi, type TemplateSection } from '../../api/monthly-reports';
import { fmtNumber } from '../../lib/i18n/format';
import { t } from '../../lib/i18n';
import { monthLabel } from '../../lib/monthly-reports';
import { FIGURE_KEYS, isNumericField } from '../../lib/monthly-report-page';
import { LineChart } from '../LineChart';
import { EmptyState } from '../ui/EmptyState';
import { FieldLabel, fieldClass } from '../ui/Field';
import { LoadError } from '../ui/LoadError';

interface Choice {
  key: string;
  label: string;
  group: 'field' | 'figure';
  unit?: string;
}

/**
 * The report's Trends tab (design "Historical comparison"): 12 months of one number field (matched by its id, so a
 * renamed field keeps its history) or one automatic figure, for this project or department — from the reports this
 * person may see (the server leaves the rest out).
 */
export function ReportTrends({ targetKey, structure }: { targetKey: string; structure: TemplateSection[] }) {
  const id = useId();
  const choices = useMemo<Choice[]>(() => {
    const fields = structure.flatMap((s) => s.fields).filter(isNumericField).map((f) => ({ key: f.id, label: f.label, group: 'field' as const, unit: f.type === 'PERCENT' ? '%' : '' }));
    const figures = FIGURE_KEYS.map((k) => ({ key: k.key, label: t(k.label), group: 'figure' as const, unit: k.percent ? '%' : '' }));
    return [...fields, ...figures];
  }, [structure]);
  const [key, setKey] = useState(choices[0]?.key ?? '');
  const choice = choices.find((c) => c.key === key) ?? choices[0];
  const q = useQuery({
    queryKey: MONTHLY_REPORT_KEYS.trends(targetKey, choice?.key ?? ''),
    queryFn: () => monthlyReportsApi(apiClient).trends(targetKey, choice!.key),
    enabled: !!choice,
  });
  if (!choice) return <EmptyState title={t('Nothing to show a trend of.')} />;
  const fields = choices.filter((c) => c.group === 'field');
  const figures = choices.filter((c) => c.group === 'figure');
  const data = q.data;
  const hasAny = !!data && data.values.some((v) => v !== null);
  // The newest month with a value, shown large above the chart (design pass: the number first, then its trend).
  const at = data ? data.values.map((v, i) => (v === null || v === undefined ? -1 : i)).reduce((a, b) => Math.max(a, b), -1) : -1;
  const latest = data && at >= 0 ? { value: data.values[at]!, month: data.months[at]! } : null;
  return (
    <div className="flex flex-col gap-3" data-report-trends>
      <div className="flex flex-col gap-1.5">
        <FieldLabel htmlFor={id}>{t('Show')}</FieldLabel>
        <select id={id} value={choice.key} onChange={(e) => setKey(e.target.value)} className={fieldClass(false, 'max-w-md')}>
          {fields.length ? (
            <optgroup label={t('Fields of the report')}>
              {fields.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
            </optgroup>
          ) : null}
          <optgroup label={t('Automatic figures')}>
            {figures.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
          </optgroup>
        </select>
      </div>
      {q.isError ? <LoadError what={t('the trend')} onRetry={() => void q.refetch()} /> : null}
      {q.isLoading ? <div className="skeleton h-56 rounded-xl" aria-hidden="true" /> : null}
      {data && !hasAny ? <EmptyState title={t('No values in the last 12 months.')} description={t('Values appear here once reports with them are written.')} /> : null}
      {data && hasAny ? (
        <div className="card card-pad">
          {latest ? (
            <p className="mb-3 flex flex-wrap items-baseline gap-x-2" data-trend-latest>
              <span className="font-display text-2xl font-semibold text-ink" dir="ltr">{fmtNumber(latest.value)}{choice.unit}</span>
              <span className="text-sm text-ink-2">{t('Latest, {month}', { month: monthLabel(latest.month) })}</span>
            </p>
          ) : null}
          <LineChart
            ariaLabel={t('{name}: 12 months', { name: choice.label })}
            labels={data.months.map((m) => monthLabel(m))}
            series={[{ name: choice.label, color: 'rgb(var(--c-brand))', values: data.values, area: true }]}
            unit={choice.unit}
            maxTicks={6}
          />
          <table className="sr-only">
            <caption>{t('{name}: 12 months', { name: choice.label })}</caption>
            <tbody>
              {data.months.map((m, i) => (
                <tr key={m}>
                  <th scope="row">{monthLabel(m)}</th>
                  <td>{data.values[i] === null || data.values[i] === undefined ? '—' : fmtNumber(data.values[i]!)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </div>
  );
}
