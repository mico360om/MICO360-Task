import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { apiClient } from '../../api/client';
import type { AiConfig } from '../../api/ai';
import { aiInsightsApi, type UsageRow } from '../../api/ai-insights';
import { EmptyState } from '../ui/EmptyState';
import { LoadError } from '../ui/LoadError';
import { Segmented } from '../ui/Segmented';
import { PartHeading } from './shared';
import { Figure, featureName, modelName, percent, seconds } from './insight-parts';
import { t } from '../../lib/i18n';
import { fmtNumber } from '../../lib/i18n/format';

type Line = Omit<UsageRow, 'feature' | 'model'> & { key: string; name: string; sub: string };

/** The rows added up by feature or by model. */
export function linesOf(rows: readonly UsageRow[], by: 'feature' | 'model', config: AiConfig): Line[] {
  const groups = new Map<string, UsageRow[]>();
  for (const r of rows) groups.set(r[by], [...(groups.get(r[by]) ?? []), r]);
  return [...groups]
    .map(([key, own]) => {
      const sum = (pick: (r: UsageRow) => number) => own.reduce((n, r) => n + pick(r), 0);
      const calls = sum((r) => r.calls);
      return {
        key,
        name: by === 'feature' ? featureName(key) : modelName(config, key),
        sub: own.map((r) => (by === 'feature' ? modelName(config, r.model) : featureName(r.feature))).join(' · '),
        calls,
        failures: sum((r) => r.failures),
        slow: sum((r) => r.slow),
        averageMs: calls ? Math.round(sum((r) => r.averageMs * r.calls) / calls) : 0,
      };
    })
    .sort((a, b) => b.calls - a.calls);
}

function UsageTable({ title, first, lines }: { title: string; first: string; lines: Line[] }) {
  const cell = 'whitespace-nowrap px-3 py-2.5 text-end tabular-nums';
  const failed = (l: Line) => (l.failures ? `${fmtNumber(l.failures)} (${percent(l.failures, l.calls)})` : fmtNumber(0));
  return (
    <section aria-label={title} className="mt-6 min-w-0">
      <h3 className="mb-2 text-sm font-semibold text-ink">{title}</h3>
      <table className="card hidden w-full border-separate border-spacing-0 text-sm sm:table">
        <thead className="text-xs text-ink-2">
          <tr>
            <th scope="col" className="w-full px-4 py-2.5 text-start font-medium">{first}</th>
            {[t('Requests'), t('Failed'), t('Slow (over 30 s)'), t('Average time')].map((h) => (
              <th key={h} scope="col" className="whitespace-nowrap px-3 py-2.5 text-end font-medium">{h}</th>
            ))}
          </tr>
        </thead>
        <tbody className="[&_td]:border-t [&_td]:border-line [&_th]:border-t [&_th]:border-line">
          {lines.map((l) => (
            <tr key={l.key} data-usage-row={l.key}>
              <th scope="row" className="w-full max-w-0 px-4 py-2.5 text-start font-medium text-ink">
                <bdi className="block truncate">{l.name}</bdi>
                <span className="block truncate text-xs font-normal text-ink-2" title={l.sub}>{l.sub}</span>
              </th>
              <td className={`${cell} font-semibold text-ink`}>{fmtNumber(l.calls)}</td>
              <td className={`${cell} ${l.failures ? 'font-semibold text-danger' : 'text-ink-2'}`}>{failed(l)}</td>
              <td className={`${cell} ${l.slow ? 'font-semibold text-warning' : 'text-ink-2'}`}>{fmtNumber(l.slow)}</td>
              <td className={`${cell} text-ink-2`}>{seconds(l.averageMs)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {/* A phone: the same figures as a list, so nothing is hidden or scrolls sideways. */}
      <ul className="card divide-y divide-line sm:hidden">
        {lines.map((l) => (
          <li key={l.key} className="px-3 py-2.5 text-sm">
            <p className="flex justify-between gap-3 font-medium text-ink"><bdi className="min-w-0 break-words">{l.name}</bdi><span className="flex-none tabular-nums">{fmtNumber(l.calls)}</span></p>
            <p className="mt-0.5 text-xs text-ink-2">
              <span className={l.failures ? 'font-semibold text-danger' : ''}>{t('Failed: {count}', { count: failed(l) })}</span> · <span className={l.slow ? 'font-semibold text-warning' : ''}>{t('Slow: {count}', { count: fmtNumber(l.slow) })}</span> · {t('Average: {time}', { time: seconds(l.averageMs) })}
            </p>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Usage by feature: which AI features are used, how often they fail and how slow they are — counts only, no names. */
export default function UsageSection({ config }: { config: AiConfig }) {
  const [days, setDays] = useState(30);
  const q = useQuery({ queryKey: ['ai-usage', days], queryFn: () => aiInsightsApi(apiClient).usage(days), staleTime: 60_000, placeholderData: (old) => old });
  const rows = Array.isArray(q.data?.rows) ? q.data.rows : [];
  const all = linesOf(rows.map((r) => ({ ...r, feature: 'all' })), 'feature', config)[0];
  return (
    <section aria-labelledby="ai-usage-h">
      <PartHeading
        id="ai-usage-h"
        title={t('Usage by feature')}
        action={<Segmented label={t('Period')} value={days} onPick={setDays} options={[{ value: 7, label: t('7 days') }, { value: 30, label: t('30 days') }, { value: 90, label: t('90 days') }]} />}
      >
        {t('Which AI features are used, how often a request fails and how long an answer takes. Only counts are kept, for 90 days: no names and no text.')}
      </PartHeading>
      {q.isError ? (
        <LoadError what={t('the AI usage')} onRetry={() => void q.refetch()} className="card card-pad" />
      ) : q.isLoading ? (
        <div role="status" aria-label={t('Loading…')} className="skeleton h-56 rounded-xl" />
      ) : !all ? (
        <EmptyState title={t('No AI requests in this period')} description={t('Counting starts with this version. Come back after people have used the AI features.')} />
      ) : (
        <>
          <dl className="grid grid-cols-2 gap-3 xl:grid-cols-4 phone:gap-2">
            <Figure label={t('Requests to the AI')} value={fmtNumber(all.calls)} note={t('One question can take several')} />
            <Figure label={t('Failed')} value={percent(all.failures, all.calls)} note={fmtNumber(all.failures)} tone={all.failures ? 'text-danger' : undefined} />
            <Figure label={t('Slow (over 30 s)')} value={percent(all.slow, all.calls)} note={fmtNumber(all.slow)} tone={all.slow ? 'text-warning' : undefined} />
            <Figure label={t('Average time')} value={seconds(all.averageMs)} />
          </dl>
          <UsageTable title={t('By feature')} first={t('Feature')} lines={linesOf(rows, 'feature', config)} />
          <UsageTable title={t('By model')} first={t('Model')} lines={linesOf(rows, 'model', config)} />
        </>
      )}
    </section>
  );
}
