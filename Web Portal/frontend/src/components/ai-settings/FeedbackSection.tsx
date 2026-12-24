import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { apiClient } from '../../api/client';
import type { AiConfig } from '../../api/ai';
import { FEEDBACK_FEATURES, aiInsightsApi } from '../../api/ai-insights';
import { FEEDBACK_REASONS } from '../ai-feedback/reasons';
import { useDateSettings } from '../../lib/useDatePrefs';
import { Badge } from '../ui/Badge';
import { EmptyState } from '../ui/EmptyState';
import { LoadError } from '../ui/LoadError';
import { Segmented } from '../ui/Segmented';
import { PartHeading } from './shared';
import { Figure, featureName, modelName, percent } from './insight-parts';
import { plural, t } from '../../lib/i18n';
import { fmtDate, fmtNumber } from '../../lib/i18n/format';

const reasonLabel = (id: string | null) => {
  const r = FEEDBACK_REASONS.find((x) => x.id === id);
  return r ? t(r.label) : t('No reason given');
};

/** "Was this helpful?" for administrators: how many of each, why not, and the newest ratings — never whose they are. */
export default function FeedbackSection({ config }: { config: AiConfig }) {
  const [days, setDays] = useState(30);
  const [show, setShow] = useState<'all' | 'no' | 'yes'>('all');
  const { timeZone } = useDateSettings();
  const q = useQuery({ queryKey: ['ai-feedback-list', days, show], queryFn: () => aiInsightsApi(apiClient).feedback(days, show === 'all' ? undefined : show), staleTime: 30_000, placeholderData: (old) => old });
  const totals = Array.isArray(q.data?.totals) ? q.data.totals : [];
  const count = (feature: string | null, helpful?: boolean) => totals.filter((x) => (!feature || x.feature === feature) && (helpful === undefined || x.helpful === helpful)).reduce((n, x) => n + x.count, 0);
  const all = count(null);
  const rows = q.data?.rows ?? [];
  const reasons = [...(q.data?.reasons ?? [])].sort((a, b) => b.count - a.count);
  return (
    <section aria-labelledby="ai-feedback-h">
      <PartHeading
        id="ai-feedback-h"
        title={t('Was it helpful?')}
        action={<Segmented label={t('Period')} value={days} onPick={setDays} options={[{ value: 7, label: t('7 days') }, { value: 30, label: t('30 days') }, { value: 90, label: t('90 days') }]} />}
      >
        {t('What people thought of the answers from MICO AI, Catch me up and Team update. Ratings show no names; the words of an answer show only when the person chose to share them.')}
      </PartHeading>
      {q.isError ? (
        <LoadError what={t('the ratings')} onRetry={() => void q.refetch()} className="card card-pad" />
      ) : q.isLoading ? (
        <div role="status" aria-label={t('Loading…')} className="skeleton h-56 rounded-xl" />
      ) : all === 0 ? (
        <EmptyState title={t('No ratings in this period')} description={t('People rate an answer with the thumbs under it. Their ratings show here.')} />
      ) : (
        <>
          <dl className="grid grid-cols-2 gap-3 xl:grid-cols-4 phone:gap-2">
            <Figure label={t('Helpful')} value={percent(count(null, true), all)} note={plural(all, { one: 'of {count} rating', other: 'of {count} ratings' })} />
            {FEEDBACK_FEATURES.map((f) => (
              <Figure key={f} label={featureName(f)} value={percent(count(f, true), count(f))} note={plural(count(f), { one: '{count} rating', other: '{count} ratings' })} />
            ))}
          </dl>
          {reasons.length ? (
            <div className="mt-5">
              <h3 className="mb-2 text-sm font-semibold text-ink">{t('Why it wasn’t helpful')}</h3>
              <ul className="flex flex-wrap gap-2">
                {reasons.map((r) => (
                  <li key={r.reason ?? 'none'} className="rounded-full border border-line bg-surface px-3 py-1 text-sm text-ink-2">{reasonLabel(r.reason)} <span className="font-semibold tabular-nums text-ink">{fmtNumber(r.count)}</span></li>
                ))}
              </ul>
            </div>
          ) : null}
          <div className="mb-2 mt-6 flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-ink">{t('Newest ratings')}</h3>
            <Segmented label={t('Show')} value={show} onPick={setShow} options={[{ value: 'all', label: t('All') }, { value: 'no', label: t('Not helpful') }, { value: 'yes', label: t('Helpful') }]} />
          </div>
          {rows.length === 0 ? <p className="card px-4 py-6 text-center text-sm text-ink-2">{t('None of these in this period.')}</p> : null}
          <ul data-ai-ratings className={rows.length ? 'card divide-y divide-line' : 'hidden'}>
            {rows.map((r) => (
              <li key={r.id} className="space-y-1.5 px-4 py-3 text-sm phone:px-3">
                <p className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                  <Badge tone={r.helpful ? 'success' : 'danger'}>{r.helpful ? t('Helpful') : t('Not helpful')}</Badge>
                  <span className="font-medium text-ink">{featureName(r.feature)}</span>
                  {!r.helpful && r.reason ? <span className="text-ink-2">{reasonLabel(r.reason)}</span> : null}
                  <span className="text-xs text-ink-2">{modelName(config, r.model)} · {fmtDate(r.createdAt, { timeZone, day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</span>
                </p>
                {r.note ? <p dir="auto" className="whitespace-pre-wrap break-words text-ink">{r.note}</p> : null}
                {r.shared && (r.question || r.answer) ? (
                  <details className="rounded-lg bg-ground/60 px-3 py-2">
                    <summary className="cursor-pointer text-xs font-semibold text-brand touch-wide:min-h-11 touch-wide:content-center">{t('See the shared answer')}</summary>
                    {r.question ? <p dir="auto" className="mt-2 break-words font-medium text-ink">{r.question}</p> : null}
                    {r.answer ? <p dir="auto" className="mt-1.5 whitespace-pre-wrap break-words text-ink-2">{r.answer}</p> : null}
                  </details>
                ) : null}
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
