import { useId, useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { learning } from '../../../api/learning';
import { plural, t } from '../../../lib/i18n';
import { Button } from '../../ui/Button';
import { LoadError } from '../../ui/LoadError';
import { fieldClass } from '../../ui/Field';
import { wholeMinutes } from '../LearningToday';
import { REPORTS_KEY } from './manage-queries';
import { FilterField, SectionCard, dayWords } from './manage-ui';

const FOLD = 20;
export interface TimePeriod {
  from: string;
  to: string;
}
/** Why this period can't be shown (the server's rules), or null. */
export function timePeriodProblem({ from, to }: TimePeriod, today = new Date().toISOString().slice(0, 10)): string | null {
  if (from && to && from > to) return t('The period ends before it starts.');
  if (from && (Date.parse(to || today) - Date.parse(from)) / 86_400_000 > 366) return t('Choose a period of a year or less.');
  return null;
}

/**
 * Reports → Learning time (26 Dec 2026): one row per person the reader's reports already cover (staff), with its own
 * dates — when the learning happened. The Excel and PDF files carry the same period.
 */
export function LearningTimeSection({ period, onPeriod, companyId = '', departmentId = '', userId = '' }: { period: TimePeriod; onPeriod: (p: TimePeriod) => void; companyId?: string; departmentId?: string; userId?: string }) {
  const ids = { title: useId(), from: useId(), to: useId() };
  const [all, setAll] = useState(false);
  const problem = timePeriodProblem(period);
  const wrong = problem !== null;
  const q = useQuery({ queryKey: [...REPORTS_KEY, 'time', period.from, period.to, companyId, departmentId, userId], queryFn: () => learning.timeReport({ ...period, companyId, departmentId, userId }), placeholderData: keepPreviousData, enabled: !wrong });
  const r = q.data;
  const rows = r ? (all ? r.rows : r.rows.slice(0, FOLD)) : [];
  return (
    <SectionCard
      id={ids.title}
      title={t('Learning time')}
      description={
        <>
          {t('Minutes staff spent on lessons, by the day they learned.')} {r?.since ? t('Time is counted since {day}.', { day: dayWords(r.since) }) : t('Counting starts now.')}
        </>
      }
    >
      <div className="mb-3 flex flex-wrap items-end gap-3">
        <FilterField label={t('Learned from')} htmlFor={ids.from} className="min-w-[9rem] flex-1 sm:max-w-[11rem]">
          <input id={ids.from} type="date" value={period.from || (r?.from ?? '')} max={period.to || undefined} aria-invalid={wrong || undefined} onChange={(e) => onPeriod({ from: e.target.value, to: period.to })} className={fieldClass(wrong, 'w-full')} />
        </FilterField>
        <FilterField label={t('Learned to')} htmlFor={ids.to} className="min-w-[9rem] flex-1 sm:max-w-[11rem]">
          <input id={ids.to} type="date" value={period.to || (r?.to ?? '')} min={period.from || undefined} aria-invalid={wrong || undefined} onChange={(e) => onPeriod({ from: period.from, to: e.target.value })} className={fieldClass(wrong, 'w-full')} />
        </FilterField>
      </div>
      {wrong ? (
        <p role="alert" className="text-sm text-danger">
          {problem}
        </p>
      ) : q.isError ? (
        <LoadError what={t('the learning time')} onRetry={() => void q.refetch()} />
      ) : !r ? (
        <div className="skeleton h-24 rounded-xl" role="status" aria-label={t('Loading the learning time')} />
      ) : r.rows.length === 0 ? (
        <p className="text-sm text-ink-2">{t('No learning time in this period.')}</p>
      ) : (
        <>
          <div role="region" tabIndex={0} aria-label={t('Learning time by person')} className="relative -mx-1 table-scroll overflow-x-auto rounded-md px-1 outline-none focus-visible:ring-2 focus-visible:ring-brand/40">
            <table className="w-full text-start text-sm">
              <thead className="text-xs uppercase tracking-wide text-ink-2">
                <tr className="border-b border-line">
                  <th scope="col" className="min-w-[10rem] py-2 pe-3 text-start font-semibold">{t('Name')}</th>
                  <th scope="col" className="px-3 py-2 text-end font-semibold">{t('Minutes learned')}</th>
                  <th scope="col" className="px-3 py-2 text-end font-semibold">{t('Days learned')}</th>
                  <th scope="col" className="px-3 py-2 text-end font-semibold">{t('Days goal met')}</th>
                  <th scope="col" className="py-2 ps-3 text-end font-semibold">{t('Last learned')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {rows.map((p) => (
                  <tr key={p.userId}>
                    <th scope="row" dir="auto" className="py-2 pe-3 text-start font-medium text-ink [overflow-wrap:anywhere]">{p.name}</th>
                    <td className="px-3 py-2 text-end tabular-nums text-ink">{wholeMinutes(p.seconds).toLocaleString('en-US')}</td>
                    <td className="px-3 py-2 text-end tabular-nums text-ink">{p.daysLearned}</td>
                    <td className="px-3 py-2 text-end tabular-nums text-ink">{p.goalDays}</td>
                    <td className="whitespace-nowrap py-2 ps-3 text-end text-ink-2">{p.lastLearnedDay ? dayWords(p.lastLearnedDay) : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {r.rows.length > FOLD && !all ? (
            <div className="mt-3">
              <Button variant="secondary" onClick={() => setAll(true)}>
                {plural(r.rows.length, { one: 'Show all {count} person', other: 'Show all {count} people' })}
              </Button>
            </div>
          ) : null}
        </>
      )}
    </SectionCard>
  );
}
