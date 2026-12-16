import type { ReactNode } from 'react';
import type { ManagementOverview } from '../../api/management';
import { EmptyState } from '../ui/EmptyState';
import { Link } from 'react-router-dom';
import { TOUCH_TALL } from '../../lib/touch';
import { NumberButton, Section, fill, type OpenList } from './parts';
import { plural, t } from '../../lib/i18n';

/** One figure: its number (opening the list behind it) over its words. */
function Figure({ label, children, help }: { label: string; children: ReactNode; help?: string }) {
  return (
    <div className="min-w-0 rounded-xl border border-line p-3">
      <div className="text-xl font-bold leading-none">{children}</div>
      <div className="mt-1 text-xs font-semibold text-ink-2">{label}</div>
      {help ? <div className="mt-0.5 text-[11px] text-ink-3">{help}</div> : null}
    </div>
  );
}

/**
 * Inspections: checks done against those due in the period, done late, missing now, closed without a
 * report, the pass rate (items passed of those passed or failed), open follow-up tasks, and the items
 * and forms that failed most. Every count opens its list; a percentage is shown, not a list.
 */
export function InspectionsSection({ data, onOpen }: { data: ManagementOverview['inspections']; onOpen: OpenList }) {
  const nothing = data.due === 0 && data.finished === 0 && data.missing === 0 && data.openFollowUps === 0;
  return (
    <Section id="mgmt-inspections" title={t('Inspections')} note={t('Checks are tasks that carry an inspection form. Due, done and the pass rate cover the chosen period; missing checks and follow-ups are now.')}>
      {nothing ? (
        <EmptyState
          bare
          title={t('No inspections yet')}
          description={t('Checks due and inspections finished in this period show here. Start with a form in Templates, then schedule checks from a project’s Inspections tab.')}
          action={
            <Link to="/templates?tab=inspections" className={`inline-flex items-center rounded-xl border border-line bg-surface px-4 py-2 text-sm font-semibold text-ink transition-colors hover:border-brand/30 hover:bg-ground ${TOUCH_TALL}`}>
              {t('Inspection forms')}</Link>
          }
        />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <Figure label={t('Checks due')}>
              <NumberButton value={data.due} label={plural(data.due, { one: '{count} check due in the period', other: '{count} checks due in the period' })} query={{ metric: 'checks-due' }} onOpen={onOpen} />
            </Figure>
            <Figure label={t('Done')} help={data.due ? t('{percent}% of those due', { percent: Math.round((data.done / data.due) * 100) }) : undefined}>
              <NumberButton value={data.done} label={plural(data.done, { one: '{count} check done', other: '{count} checks done' })} query={{ metric: 'checks-done' }} onOpen={onOpen} />
            </Figure>
            <Figure label={t('Done late')}>
              <NumberButton value={data.doneLate} label={plural(data.doneLate, { one: '{count} check done late', other: '{count} checks done late' })} query={{ metric: 'checks-done-late' }} onOpen={onOpen} tone="warning" />
            </Figure>
            <Figure label={t('Missing now')}>
              <NumberButton value={data.missing} label={plural(data.missing, { one: '{count} missing check', other: '{count} missing checks' })} query={{ metric: 'missing-checks' }} onOpen={onOpen} tone="danger" />
            </Figure>
            <Figure label={t('Closed without a report')}>
              <NumberButton value={data.noReport} label={plural(data.noReport, { one: '{count} check closed without a report', other: '{count} checks closed without a report' })} query={{ metric: 'checks-no-report' }} onOpen={onOpen} tone="warning" />
            </Figure>
            <Figure label={t('Inspections finished')} help={data.passRate === null ? t('No items passed or failed yet') : t('{passed} items passed · {failed} failed', { passed: data.passed, failed: data.failed })}>
              <NumberButton value={data.finished} label={plural(data.finished, { one: '{count} inspection finished in the period', other: '{count} inspections finished in the period' })} query={{ metric: 'inspections' }} onOpen={onOpen} />
            </Figure>
            <Figure label={t('Pass rate')} help={t('Items passed of those passed or failed')}>
              <span className="inline-block px-2 py-1 tabular-nums text-ink">{data.passRate === null ? '—' : `${data.passRate}%`}</span>
            </Figure>
            <Figure label={t('Open follow-ups')}>
              <NumberButton value={data.openFollowUps} label={plural(data.openFollowUps, { one: '{count} open follow-up task', other: '{count} open follow-up tasks' })} query={{ metric: 'follow-ups' }} onOpen={onOpen} />
            </Figure>
          </div>

          <div className="mt-4 grid gap-4 xl:grid-cols-2">
            <div className="min-w-0">
              <h3 className="mb-2 text-sm font-semibold text-ink">{t('Most-failed items')}</h3>
              {data.topItems.length === 0 ? (
                <p className="rounded-lg bg-ground/60 px-3 py-3 text-sm text-ink-2">{t('No item failed in this period.')}</p>
              ) : (
                <ol className="divide-y divide-line rounded-xl border border-line">
                  {data.topItems.map((i) => (
                    <li key={`${i.formId}|${i.itemId}`} className="flex items-center justify-between gap-3 px-3 py-1.5">
                      <span className="min-w-0">
                        <span className="block truncate text-sm font-medium text-ink" title={i.label}>
                          <bdi>{i.label}</bdi>
                        </span>
                        <span className="block truncate text-xs text-ink-3" title={i.formTitle}>
                          <bdi>{i.formTitle}</bdi>
                        </span>
                      </span>
                      <NumberButton
                        value={i.failures}
                        label={plural(i.failures, { one: '“{item}” failed {count} time', other: '“{item}” failed {count} times' }, { item: i.label })}
                        query={{ metric: 'failed-item', formId: i.formId ?? 'none', itemId: i.itemId }}
                        onOpen={onOpen}
                        tone="danger"
                        suffix={<span className="text-xs font-normal text-ink-2">×</span>}
                      />
                    </li>
                  ))}
                </ol>
              )}
            </div>
            <div className="min-w-0">
              <h3 className="mb-2 text-sm font-semibold text-ink">{t('Forms with the most failed items')}</h3>
              {data.topForms.length === 0 ? (
                <p className="rounded-lg bg-ground/60 px-3 py-3 text-sm text-ink-2">{t('No form had a failed item in this period.')}</p>
              ) : (
                <ul className="divide-y divide-line rounded-xl border border-line">
                  {data.topForms.map((f) => {
                    const formId = f.formId ?? 'none';
                    return (
                      <li key={f.formId ?? f.title} className="px-3 py-2">
                        <span className="block truncate text-sm font-medium text-ink" title={f.title}>
                          <bdi>{f.title}</bdi>
                        </span>
                        <span className="flex flex-wrap items-center gap-x-1 text-xs text-ink-2">
                          {fill(plural(f.failedItems, { one: '{count} failed item ·', other: '{count} failed items ·' }, { count: '{count}' }), {
                            count: <NumberButton value={f.failedItems} label={plural(f.failedItems, { one: '{count} failed item in {form}', other: '{count} failed items in {form}' }, { form: f.title })} query={{ metric: 'failed-form', formId }} onOpen={onOpen} tone="danger" />,
                          })}
                          {fill(
                            plural(f.finished, { one: '{withFailures} of {count} inspection had a failure', other: '{withFailures} of {count} inspections had a failure' }, { count: '{count}', withFailures: '{withFailures}' }),
                            {
                              withFailures: <NumberButton value={f.withFailures} label={plural(f.withFailures, { one: '{count} inspection of {form} had a failure', other: '{count} inspections of {form} had a failure' }, { form: f.title })} query={{ metric: 'inspections', formId, failed: true }} onOpen={onOpen} />,
                              count: <NumberButton value={f.finished} label={plural(f.finished, { one: '{count} inspection of {form} finished', other: '{count} inspections of {form} finished' }, { form: f.title })} query={{ metric: 'inspections', formId }} onOpen={onOpen} />,
                            },
                          )}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </div>
        </>
      )}
    </Section>
  );
}
