import { useState } from 'react';
import type { TrendRow } from '../../api/management';
import { LineChart } from '../LineChart';
import { dayMonth } from '../../lib/management';
import { Section } from './parts';
import { OVERDUE_CLASS } from '../../lib/colour-classes';
import { currentLang, plural, t } from '../../lib/i18n';

/** In a chart's place when there is nothing to draw: what that means, in words. */
function Quiet({ children }: { children: string }) {
  return <p className="rounded-lg bg-ground/60 px-3 py-8 text-center text-sm text-ink-2">{children}</p>;
}

/** The weekly table shows this many weeks (the latest) until all are asked for. */
const SHOWN_WEEKS = 6;

/**
 * Weekly trends over the chosen period (company weeks, the current one last and still going): tasks
 * created against completed, tasks late at the end of each week, and the inspection pass rate — the
 * three charts over the same weeks (a gap where a week had no inspection), with the same figures in a
 * table under them.
 */
export function TrendsSection({ weeks }: { weeks: TrendRow[] }) {
  const [all, setAll] = useState(false);
  // The server's labels are English ("11 Oct"); in Arabic each week's first day in Arabic words.
  const labels = currentLang() === 'ar' ? weeks.map((w) => dayMonth(w.start)) : weeks.map((w) => w.label);
  const last = weeks.at(-1);
  const rated = weeks.filter((w) => w.passRate !== null);
  const newestFirst = [...weeks].reverse();
  const rows = all ? newestFirst : newestFirst.slice(0, SHOWN_WEEKS);
  return (
    <Section id="mgmt-trends" title={t('Trends')} note={
        weeks[0]
          ? plural(weeks.length, { one: '{count} week from {day}; the last one is this week, still going.', other: '{count} weeks from {day}; the last one is this week, still going.' }, { day: dayMonth(weeks[0].start) })
          : plural(weeks.length, { one: '{count} week; the last one is this week, still going.', other: '{count} weeks; the last one is this week, still going.' })
      }>
      <div className="grid gap-5 lg:grid-cols-3">
        <figure className="min-w-0">
          <figcaption className="mb-1 text-sm font-semibold text-ink">{t('Tasks created and completed')}</figcaption>
          {/* A quiet period says so: a flat line would only show a made-up scale. */}
          {weeks.every((w) => !w.created && !w.completed) ? (
            <Quiet>{t('No tasks were created or completed in these weeks.')}</Quiet>
          ) : <LineChart
            ariaLabel={
              last
                ? t('Tasks created and completed each week; this week {created} created, {completed} completed. The figures are in the table below.', { created: last.created, completed: last.completed })
                : t('Tasks created and completed each week. The figures are in the table below.')
            }
            labels={labels}
            series={[
              { name: t('Created'), color: 'rgb(var(--c-ink-2))', values: weeks.map((w) => w.created) },
              { name: t('Completed'), color: 'rgb(var(--c-success))', values: weeks.map((w) => w.completed), area: true },
            ]}
            height={180}
            maxTicks={4}
          />}
        </figure>
        <figure className="min-w-0">
          <figcaption className="mb-1 text-sm font-semibold text-ink">{t('Late tasks at each week’s end')}</figcaption>
          {weeks.every((w) => !w.late) ? (
            <Quiet>{t('No task was late at a week’s end.')}</Quiet>
          ) : <LineChart
            ariaLabel={last ? t('Late tasks at the end of each week; now {count}. The figures are in the table below.', { count: last.late }) : t('Late tasks at the end of each week. The figures are in the table below.')}
            labels={labels}
            series={[{ name: t('Late'), color: 'rgb(var(--c-danger))', values: weeks.map((w) => w.late), area: true }]}
            height={180}
            maxTicks={4}
          />}
        </figure>
        <figure className="min-w-0">
          <figcaption className="mb-1 text-sm font-semibold text-ink">{t('Inspection pass rate')}</figcaption>
          {rated.length ? (
            <LineChart
              ariaLabel={t('Inspection pass rate each week (no point where a week had no finished inspection); latest {percent}%. The figures are in the table below.', { percent: rated.at(-1)!.passRate })}
              labels={labels}
              series={[{ name: t('Pass rate'), color: 'rgb(var(--c-info))', values: weeks.map((w) => w.passRate) }]}
              unit="%"
              height={180}
              maxTicks={4}
            />
          ) : (
            <Quiet>{t('No inspections finished in these weeks.')}</Quiet>
          )}
        </figure>
      </div>
      {/* On a narrow screen the table scrolls sideways: focusable, so the keyboard can scroll it too. */}
      <div tabIndex={0} role="region" aria-label={t('Weekly figures, scrolls sideways on a narrow screen')} className="mt-4 table-scroll overflow-x-auto rounded-xl border border-line focus-visible:outline focus-visible:outline-2 focus-visible:outline-[rgb(var(--c-brand-text))]">
        <table className="w-full text-sm" aria-label={t('Weekly figures')}>
          <thead className="bg-surface-2">
            <tr className="text-xs font-semibold uppercase tracking-wide text-ink-3">
              <th scope="col" className="px-3 py-2 text-start">{t('Week of')}</th>
              <th scope="col" className="px-3 py-2 text-end">{t('Created')}</th>
              <th scope="col" className="px-3 py-2 text-end">{t('Completed')}</th>
              <th scope="col" className="px-3 py-2 text-end">{t('Late')}</th>
              <th scope="col" className="px-3 py-2 text-end">{t('Pass rate')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((w) => (
              <tr key={w.start} className="border-t border-line">
                <th scope="row" className="whitespace-nowrap px-3 py-1.5 text-start font-medium text-ink">
                  {dayMonth(w.start)}
                  {w.current ? <span className="ms-1 text-xs font-normal text-ink-3">{t('(this week)')}</span> : null}
                </th>
                <td className="px-3 py-1.5 text-end tabular-nums">{w.created}</td>
                <td className="px-3 py-1.5 text-end tabular-nums">{w.completed}</td>
                <td className={`px-3 py-1.5 text-end tabular-nums ${w.late ? OVERDUE_CLASS.text : ''}`}>{w.late}</td>
                <td className="px-3 py-1.5 text-end tabular-nums">{w.passRate === null ? '—' : `${w.passRate}%`}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {weeks.length > SHOWN_WEEKS ? (
        <button type="button" onClick={() => setAll((v) => !v)} aria-expanded={all} className="tap mt-2 rounded-lg px-2 text-sm font-semibold text-brand hover:underline touch-wide:!min-h-11">
          {all ? t('Show the latest {count} weeks', { count: SHOWN_WEEKS }) : t('Show all {count} weeks', { count: weeks.length })}
        </button>
      ) : null}
    </Section>
  );
}
