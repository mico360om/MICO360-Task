import { Link } from 'react-router-dom';
import type { CondensedNumber, CondensedReport, KeyFigures, ManagementContent, MissingReport, MonthOnMonthRow, SectionEntry } from '../../../api/monthly-reports';
import { dayText } from '../../../lib/i18n/day-words-l10n';
import { fmtNumber } from '../../../lib/i18n/format';
import { t } from '../../../lib/i18n';
import { kpiValueText, kpiWord } from '../../../lib/kpi-words';
import { REPORT_METRICS } from '../../../lib/monthly-report-page';
import { tileWord } from '../../../lib/management-reports';
import { monthLabel, statusTone, statusWord, addMonths, riskText } from '../../../lib/monthly-reports';
import { Badge } from '../../ui/Badge';
import { KpiLightBadge } from '../AutoBlock';
import { CompareChip } from '../CompareChip';
import { HealthChip, OverdueChip } from '../ReportChips';
import { EntryBody } from './EntryView';

const ragWord = (r: 'GREEN' | 'AMBER' | 'RED') => (r === 'GREEN' ? t('On track') : r === 'AMBER' ? t('At risk') : t('Off track'));
const numberText = (n: CondensedNumber, v: number) => (n.type === 'PERCENT' ? `${fmtNumber(v)}%` : fmtNumber(v));

/** The totals as tiles (inside "KPIs at a glance", or the Executive summary). */
export function KpiGrid({ content }: { content: ManagementContent }) {
  return (
      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4 2xl:grid-cols-7" data-kpi-grid>
        {content.kpis.map((k) => (
          <div key={k.key} className="flex flex-col gap-0.5 rounded-lg border border-line bg-surface px-3 py-2" data-tile={k.key}>
            <dt className="text-xs text-ink-2">{tileWord(k.key, k.label)}</dt>
            <dd className="text-lg font-semibold tabular-nums text-ink" dir="ltr">{fmtNumber(k.value)}</dd>
          </div>
        ))}
      </dl>
  );
}

/** KPIs at a glance: totals over the project reports, each project once. */
export function KpiTiles({ content }: { content: ManagementContent }) {
  return (
    <section className="card card-pad" aria-labelledby="mr-kpis" data-kpis>
      <h2 id="mr-kpis" className="mb-3 font-display text-base font-semibold text-ink">{t('KPIs at a glance')}</h2>
      <KpiGrid content={content} />
    </section>
  );
}

/** A condensed report's key figures: counts only. */
function Figures({ f }: { f: KeyFigures }) {
  const rows: Array<[string, number]> = [
    [t('Tasks opened'), f.tasks.opened],
    [t('Tasks finished'), f.tasks.finished],
    [t('Tasks overdue'), f.tasks.overdue],
    [t('Milestones due'), f.milestones.due],
    [t('Milestones finished'), f.milestones.finished],
    [t('Meetings held'), f.meetings.held],
    [t('Inspections done'), f.inspections.done],
    [t('Failed inspection items'), f.inspections.failedItems],
  ];
  return (
    <div className="flex flex-col gap-2">
      {f.health.counts ? (
        <ul className="flex flex-wrap gap-1.5" aria-label={t('Projects by health')}>
          {(['GREEN', 'AMBER', 'RED'] as const).map((r) => (
            <li key={r}>
              <HealthChip rag={r}>{t('{label}: {count}', { label: ragWord(r), count: fmtNumber(f.health.counts![r]) })}</HealthChip>
            </li>
          ))}
        </ul>
      ) : f.health.rag ? (
        <span>
          <HealthChip rag={f.health.rag}>{ragWord(f.health.rag)}</HealthChip>
        </span>
      ) : null}
      <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs sm:grid-cols-4">
        {rows.map(([label, value]) => (
          <div key={label} className="flex items-baseline justify-between gap-2 border-b border-line/60 py-0.5">
            <dt className="text-ink-2">{label}</dt>
            <dd className="font-semibold tabular-nums text-ink" dir="ltr">{fmtNumber(value)}</dd>
          </div>
        ))}
      </dl>
      {f.kpis.length ? (
        <dl className="flex flex-wrap gap-x-4 gap-y-1 text-xs" aria-label={t('Key figures')} data-condensed-kpis>
          {f.kpis.map((k) => {
            const def = REPORT_METRICS[k.metric];
            return (
              <div key={k.metric} className="flex flex-wrap items-center gap-1.5" data-kpi={k.metric}>
                <dt className="text-ink-2">{def ? kpiWord(def.label) : k.metric}</dt>
                <dd className="flex items-center gap-1.5">
                  <span className="font-semibold text-ink">{kpiValueText(k.metric, def?.unit ?? 'items', k.value)}</span>
                  <KpiLightBadge light={k.light} />
                </dd>
              </div>
            );
          })}
        </dl>
      ) : null}
      {f.risks.length ? (
        <div data-condensed-risks>
          <p className="text-xs font-medium text-ink-2">{t('Early warnings')}</p>
          <ul className="list-disc ps-5 text-xs text-ink">
            {f.risks.map((x, i) => (
              <li key={`${x.code}-${i}`}>
                {x.project ? <><bdi className="font-medium">{x.project}</bdi>: </> : null}
                <bdi>{riskText(x)}</bdi>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

/**
 * One approved report: with `entries`, what its sections gave here first, and only the answers no other section of the
 * report shows (`routed`).
 */
export function Condensed({ r, linkReports, entries }: { r: CondensedReport; linkReports: boolean; entries?: SectionEntry[] }) {
  const numbers = entries ? r.numbers.filter((n) => !n.routed) : r.numbers;
  const texts = entries ? r.texts.filter((x) => !x.routed) : r.texts;
  return (
    <li className="min-w-0 rounded-xl border border-line p-3" data-condensed={r.reportId}>
      <h3 className="mb-2 text-sm font-semibold text-ink">
        {linkReports ? (
          <Link to={`/monthly-reports/${encodeURIComponent(r.reportId)}`} className="hover:text-brand hover:underline">
            <bdi>{r.name || t('Removed')}</bdi>
          </Link>
        ) : (
          <bdi>{r.name || t('Removed')}</bdi>
        )}
      </h3>
      {(entries ?? []).map((e, i) => (
        <div key={i} className="mb-3">
          <EntryBody e={e} />
        </div>
      ))}
      {numbers.length ? (
        <dl className="mb-2 grid gap-1.5 sm:grid-cols-2">
          {numbers.map((n) => (
            <div key={n.fieldId} className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm">
              <dt className="text-ink-2" dir="auto">{n.label}</dt>
              <dd className="flex flex-wrap items-center gap-1.5">
                <span className="font-semibold text-ink" dir="ltr">{n.value === null ? '—' : numberText(n, n.value)}</span>
                {n.rag ? <KpiLightBadge light={n.rag} /> : null}
                {n.target !== null ? <span className="text-xs text-ink-2">{t('Target: {target}', { target: numberText(n, n.target) })}</span> : null}
                <CompareChip now={n.value} last={n.last} better={n.better ?? undefined} format={(v) => numberText(n, v)} />
              </dd>
            </div>
          ))}
        </dl>
      ) : null}
      {texts.length ? (
        <dl className="mb-2 flex flex-col gap-1.5">
          {texts.map((x) => (
            <div key={x.fieldId} className="text-sm">
              <dt className="text-xs font-medium text-ink-2" dir="auto">{x.label}</dt>
              <dd className="whitespace-pre-line text-ink" dir="auto">
                {x.text}
                {x.cut ? '…' : ''}
              </dd>
            </div>
          ))}
        </dl>
      ) : null}
      {r.figures ? <Figures f={r.figures} /> : null}
    </li>
  );
}

/** The projects' or departments' approved reports, condensed. */
export function CondensedList({ id, title, empty, reports, linkReports }: { id: string; title: string; empty: string; reports: CondensedReport[]; linkReports: boolean }) {
  return (
    <section className="card card-pad" aria-labelledby={id} data-condensed-list={id}>
      <h2 id={id} className="mb-3 font-display text-base font-semibold text-ink">{title}</h2>
      {reports.length ? (
        <ul className="grid gap-2 xl:grid-cols-2">
          {reports.map((r) => <Condensed key={r.reportId} r={r} linkReports={linkReports} />)}
        </ul>
      ) : (
        <p className="text-sm text-ink-2">{empty}</p>
      )}
    </section>
  );
}

const changeText = (r: MonthOnMonthRow) => (r.change === null ? '—' : r.change === 0 ? t('no change') : `${r.change > 0 ? '+' : '−'}${fmtNumber(Math.abs(r.change))}`);

/** Month on month: bars of this month and last month for each figure, and the same as a table. */
export function MonthOnMonth({ rows, month, inside = false }: { rows: MonthOnMonthRow[]; month: string; inside?: boolean }) {
  const prev = monthLabel(addMonths(month, -1));
  const now = monthLabel(month);
  const hasLast = rows.some((r) => r.last !== null);
  const shown = rows.filter((r) => r.now > 0 || (r.last ?? 0) > 0);
  const max = Math.max(1, ...shown.flatMap((r) => [r.now, r.last ?? 0]));
  return (
    <section className={inside ? '' : 'card card-pad'} aria-labelledby="mr-mom" data-month-on-month>
      {inside ? <h3 id="mr-mom" className="mb-1 text-sm font-semibold text-ink">{t('Month on month')}</h3> : <h2 id="mr-mom" className="mb-1 font-display text-base font-semibold text-ink">{t('Month on month')}</h2>}
      <div className="grid gap-x-8 gap-y-4 xl:grid-cols-2">
      <div>
      <p className="mb-3 text-xs text-ink-2">{hasLast ? t('{now} against {last}.', { now, last: prev }) : t('There is no approved report from {last} to compare with.', { last: prev })}</p>
      {/* Design pass: each figure's name above its bars (the side labels were cut short on a phone), this month in the
          brand colour and last month in grey, with a key. The table below has the same figures for screen readers. */}
      {shown.length ? (
        <>
          {hasLast ? (
            <p className="mb-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-ink-2" aria-hidden="true">
              <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-full bg-brand" />{now}</span>
              <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-full bg-ink-3" />{prev}</span>
            </p>
          ) : null}
          <ul className="grid gap-x-6 gap-y-3 sm:grid-cols-2" aria-hidden="true" data-mom-bars>
            {shown.map((r) => (
              <li key={r.key} className="flex flex-col gap-1">
                <span className="text-xs font-medium text-ink-2">{tileWord(r.key, r.label)}</span>
                {[{ value: r.now, tone: 'bg-brand' }, ...(r.last !== null ? [{ value: r.last, tone: 'bg-ink-3' }] : [])].map((bar, i) => (
                  <span key={i} className="flex items-center gap-2">
                    <span className="relative h-2.5 flex-1 overflow-hidden rounded-full bg-ground">
                      <span data-bar className={`absolute inset-y-0 start-0 rounded-full ${bar.tone}`} style={{ width: `${Math.min(100, (bar.value / max) * 100)}%` }} />
                    </span>
                    <span className="w-10 flex-none text-end text-xs font-semibold tabular-nums text-ink" dir="ltr">{fmtNumber(bar.value)}</span>
                  </span>
                ))}
              </li>
            ))}
          </ul>
        </>
      ) : (
        <p className="text-sm text-ink-2">{t('No data to chart yet.')}</p>
      )}
      </div>
      <table className="w-full self-start text-sm" data-mom-table>
        <caption className="mb-1 text-start text-xs font-medium text-ink-2">{t('The same figures as a table')}</caption>
        <thead>
          <tr className="border-b border-line text-xs text-ink-2">
            <th scope="col" className="py-1 text-start font-medium">{t('Figure')}</th>
            <th scope="col" className="py-1 ps-3 text-end align-bottom font-medium">{now}</th>
            <th scope="col" className="py-1 ps-3 text-end align-bottom font-medium">{prev}</th>
            <th scope="col" className="py-1 ps-3 text-end align-bottom font-medium">{t('Change')}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key} className="border-b border-line/60" data-mom-row={r.key}>
              <th scope="row" className="py-1 text-start font-normal text-ink">{tileWord(r.key, r.label)}</th>
              <td className="py-1 ps-3 text-end tabular-nums"><span dir="ltr">{fmtNumber(r.now)}</span></td>
              <td className="py-1 ps-3 text-end tabular-nums text-ink-2"><span dir="ltr">{r.last === null ? '—' : fmtNumber(r.last)}</span></td>
              <td className={`py-1 ps-3 text-end tabular-nums ${r.good === true ? 'text-success' : r.good === false ? 'text-danger' : 'text-ink-2'}`}>
                <span dir="ltr">{changeText(r)}</span>
                {r.good !== null ? <span className="sr-only"> ({r.good ? t('better') : t('worse')})</span> : null}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      </div>
    </section>
  );
}

/** What is missing: the month's reports that aren't approved, with their status and due day. */
export function MissingList({ missing, linkReports }: { missing: MissingReport[]; linkReports: boolean }) {
  return (
    <section className="card card-pad scroll-mt-20" id="mr-section-missing" aria-labelledby="mr-missing" data-missing tabIndex={-1}>
      <h2 id="mr-missing" className="mb-3 font-display text-base font-semibold text-ink">{t('What is missing')}</h2>
      {missing.length ? (
        <ul className="grid gap-x-8 gap-y-1.5 2xl:grid-cols-2">
          {missing.map((m) => (
            <li key={m.reportId} className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
              <span className="min-w-0 flex-1">
                {linkReports ? (
                  <Link to={`/monthly-reports/${encodeURIComponent(m.reportId)}`} className="font-medium text-ink hover:text-brand hover:underline">
                    <bdi>{m.target.name || t('Removed')}</bdi>
                  </Link>
                ) : (
                  <bdi className="font-medium text-ink">{m.target.name || t('Removed')}</bdi>
                )}
                <span className="text-xs text-ink-2"> · {m.target.kind === 'PROJECT' ? t('Project') : t('Department')} · {t('Due {date}', { date: dayText(m.dueOn) })}</span>
              </span>
              <span className="flex flex-wrap items-center gap-1.5">
                {m.overdue ? <OverdueChip /> : null}
                <Badge tone={statusTone(m.status)} dot>{statusWord(m.status)}</Badge>
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-ink-2">{t('Every report of the month is approved.')}</p>
      )}
    </section>
  );
}
