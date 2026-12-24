import { useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { apiClient } from '../../api/client';
import { smsApi, type SmsUsageCounts, type SmsUsageLine } from '../../api/sms';
import { fieldClass } from '../ui/Field';
import { LoadError } from '../ui/LoadError';
import { msg, t } from '../../lib/i18n';

/** "40 delivered · 1 failed · 1 not sent". */
export function usageBreakdown(c: SmsUsageCounts): string {
  return t('{delivered} delivered · {failed} failed · {blocked} not sent', { delivered: c.delivered, failed: c.failed, blocked: c.blocked });
}

/**
 * SMS log → Usage (owner, 12 Dec 2026): messages given to the gateway (what the SIM pays for) today, this month and last
 * month, and a chosen month by day, by person (top 20) and by project. Days and months are the company's.
 */
export function SmsUsageCard() {
  const [month, setMonth] = useState('');
  const q = useQuery({ queryKey: ['sms', 'usage', month], queryFn: () => smsApi(apiClient).usage(month || undefined), placeholderData: keepPreviousData });
  const u = q.data;
  const most = Math.max(1, ...(u?.byDay.map((d) => d.accepted) ?? [0]));
  return (
    <section className="card card-pad mb-4" role="region" aria-label={t('SMS usage')}>
      <h2 className="eyebrow mb-1">{t('Usage')}</h2>
      <p className="mb-3 text-sm text-ink-2">{t('Messages given to the gateway — what the phone’s SIM pays for.')}</p>
      {q.isError ? (
        <LoadError what={t('the SMS usage')} onRetry={() => void q.refetch()} />
      ) : !u ? (
        <p className="text-sm text-ink-2">{t('Loading…')}</p>
      ) : (
        <>
          <dl className="grid gap-3 sm:grid-cols-3">
            {(
              [
                [msg('Today'), u.totals.today],
                [msg('This month'), u.totals.thisMonth],
                [msg('Last month'), u.totals.lastMonth],
              ] as const
            ).map(([label, c]) => (
              <div key={label} className="rounded-lg border border-line p-3">
                <dt className="text-xs font-medium uppercase tracking-wide text-ink-2">{t(label)}</dt>
                <dd className="text-2xl font-semibold text-ink">{c.accepted}</dd>
                <dd className="text-xs text-ink-2">{usageBreakdown(c)}</dd>
              </div>
            ))}
          </dl>
          <div className="mt-4 flex flex-wrap items-end gap-3">
            <label className="grid gap-1 text-sm">
              <span className="font-medium text-ink">{t('Month')}</span>
              <input type="month" dir="ltr" className={fieldClass()} value={month || u.month} onChange={(e) => setMonth(e.target.value)} />
            </label>
          </div>
          <div className="mt-3 overflow-x-auto" aria-label={t('By day, {month}', { month: u.month })} role="img">
            <div className="flex h-24 min-w-[32rem] items-end gap-0.5" title={t('Messages given to the gateway each day')}>
              {u.byDay.map((d) => (
                <div key={d.day} className="flex flex-1 flex-col items-center justify-end" title={`${d.day}: ${d.accepted}`}>
                  <div className="w-full rounded-t bg-brand" style={{ height: `${(d.accepted / most) * 100}%`, minHeight: d.accepted ? 2 : 0 }} />
                </div>
              ))}
            </div>
          </div>
          <div className="mt-4 grid gap-4 lg:grid-cols-2">
            <UsageTable title={t('By person')} rows={u.byPerson} />
            <UsageTable title={t('By project')} rows={u.byProject} />
          </div>
        </>
      )}
    </section>
  );
}

function UsageTable({ title, rows }: { title: string; rows: SmsUsageLine[] }) {
  return (
    <div className="min-w-0 overflow-x-auto" role="region" aria-label={title} tabIndex={0}>
      <table className="w-full text-sm">
        <caption className="mb-1 text-start text-sm font-medium text-ink">{title}</caption>
        <thead>
          <tr className="border-b border-line text-start text-xs uppercase tracking-wide text-ink-2">
            <th className="py-2 pe-3">{t('Name')}</th>
            <th className="py-2 pe-3 text-end">{t('Given')}</th>
            <th className="py-2 pe-3 text-end">{t('Delivered')}</th>
            <th className="py-2 pe-3 text-end">{t('Failed')}</th>
            <th className="py-2 text-end">{t('Not sent')}</th>
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 ? (
            <tr>
              <td colSpan={5} className="py-2 text-ink-2">{t('No messages this month.')}</td>
            </tr>
          ) : (
            rows.map((r) => (
              <tr key={r.key} className="border-b border-line last:border-0">
                <td dir="auto" className="py-2 pe-3 text-start text-ink">{r.name}</td>
                <td className="py-2 pe-3 text-end tabular-nums">{r.accepted}</td>
                <td className="py-2 pe-3 text-end tabular-nums">{r.delivered}</td>
                <td className="py-2 pe-3 text-end tabular-nums">{r.failed}</td>
                <td className="py-2 text-end tabular-nums">{r.blocked}</td>
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  );
}
