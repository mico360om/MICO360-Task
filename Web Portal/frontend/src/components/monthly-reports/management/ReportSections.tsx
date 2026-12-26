import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import type { CompanyRow, CondensedReport, ManagementReportDetail, SectionEntry, SummaryPart } from '../../../api/monthly-reports';
import { fmtNumber } from '../../../lib/i18n/format';
import { plural, t } from '../../../lib/i18n';
import { partWord, summaryHas } from '../../../lib/management-reports';
import { REPORT_SECTIONS, sectionNumber, sectionTitle, type ReportSectionKey } from '../../../lib/report-sections';
import { EntryBody } from './EntryView';
import { Condensed, MonthOnMonth } from './ReportContent';
import { SummaryItems } from './SummarySection';

export const sectionAnchor = (key: ReportSectionKey | 'missing'): string => `mr-section-${key}`;

/** One of the 12 sections: its number and title, and its content. */
export function SectionCard({ section, children, tools }: { section: ReportSectionKey; children: ReactNode; tools?: ReactNode }) {
  const id = sectionAnchor(section);
  return (
    <section className="card card-pad scroll-mt-20" id={id} aria-labelledby={`${id}-h`} data-report-section={section} tabIndex={-1}>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <h2 id={`${id}-h`} className="font-display text-base font-semibold text-ink">
          <span className="tabular-nums text-ink-2">{fmtNumber(sectionNumber(section))}.</span> {sectionTitle(section)}
        </h2>
        {tools}
      </div>
      {children}
    </section>
  );
}

function Nothing({ missing }: { missing: string[] }) {
  return (
    <div className="rounded-lg bg-ground px-3 py-2.5 text-sm text-ink-2" data-section-empty>
      <p>{t('No approved report gave information for this section.')}</p>
      {missing.length ? <p className="mt-0.5 text-xs">{t('Reports still missing: {names}.', { names: missing.join(' · ') })}</p> : null}
    </div>
  );
}

/** What the approved reports' own sections gave: each under its project's or department's name. */
function Entries({ list, link }: { list: SectionEntry[]; link: boolean }) {
  return (
    <ul className={`grid gap-2 ${list.length > 1 ? 'xl:grid-cols-2' : ''}`}>
      {list.map((e, i) => (
        <li key={i} className="min-w-0 rounded-xl border border-line p-3" data-section-entry={e.targetKey}>
          <h3 className="mb-1.5 text-sm font-semibold text-ink">
            {link ? (
              <Link to={`/monthly-reports/${encodeURIComponent(e.reportId)}`} className="hover:text-brand hover:underline">
                <bdi>{e.name || t('Removed')}</bdi>
              </Link>
            ) : (
              <bdi>{e.name || t('Removed')}</bdi>
            )}
          </h3>
          <EntryBody e={e} />
        </li>
      ))}
    </ul>
  );
}

/** Company-wise performance: the scope's own companies side by side. */
function Companies({ rows }: { rows: CompanyRow[] }) {
  if (!rows.length) return null;
  const ab = (a: number, b: number) => t('{a} of {b}', { a: fmtNumber(a), b: fmtNumber(b) });
  const cols: Array<[string, (r: CompanyRow) => ReactNode]> = [
    [t('Reports approved'), (r) => ab(r.approved, r.reports)],
    [t('Tasks finished'), (r) => fmtNumber(r.tasksFinished)],
    [t('Tasks overdue'), (r) => fmtNumber(r.tasksOverdue)],
    [t('Milestones finished'), (r) => ab(r.milestonesFinished, r.milestonesDue)],
    [t('Projects on track'), (r) => fmtNumber(r.healthGreen)],
    [t('Projects at risk'), (r) => fmtNumber(r.healthAmber)],
    [t('Projects in trouble'), (r) => fmtNumber(r.healthRed)],
  ];
  const name = (r: CompanyRow) => (r.companyId ? <bdi>{r.name}</bdi> : t('Shared departments'));
  return (
    <div className="mb-4" data-companies>
      <div className="hidden overflow-x-auto rounded-lg border border-line md:block" tabIndex={0} role="region" aria-label={sectionTitle('companies')}>
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-line bg-ground text-xs text-ink-2">
              <th scope="col" className="px-3 py-2 text-start font-medium">{t('Company')}</th>
              {cols.map(([h]) => <th key={h} scope="col" className="px-3 py-2 text-end font-medium">{h}</th>)}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.companyId ?? 'shared'} className="border-b border-line/60 last:border-0" data-company-row={r.companyId ?? 'shared'}>
                <th scope="row" className="px-3 py-2 text-start font-semibold text-ink">{name(r)}</th>
                {cols.map(([h, of]) => <td key={h} className="whitespace-nowrap px-3 py-2 text-end tabular-nums text-ink">{of(r)}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ul className="flex flex-col gap-2 md:hidden">
        {rows.map((r) => (
          <li key={r.companyId ?? 'shared'} className="rounded-xl border border-line p-3">
            <p className="mb-1.5 text-sm font-semibold text-ink">{name(r)}</p>
            <dl className="grid gap-y-1 text-sm">
              {cols.map(([h, of]) => (
                <div key={h} className="flex items-baseline justify-between gap-3">
                  <dt className="text-ink-2">{h}</dt>
                  <dd className="font-medium tabular-nums text-ink">{of(r)}</dd>
                </div>
              ))}
            </dl>
          </li>
        ))}
      </ul>
      {rows.length > 1 ? <p className="mt-1.5 text-xs text-ink-2">{t('A project shared by two companies counts for each of them.')}</p> : null}
    </div>
  );
}

/** Each project or department with what its own section gave, then its figures. */
function Own({ reports, entries, link }: { reports: CondensedReport[]; entries: SectionEntry[]; link: boolean }) {
  const rest = entries.filter((e) => !reports.some((r) => r.reportId === e.reportId));
  return (
    <>
      {reports.length ? (
        <ul className={`grid gap-2 ${reports.length > 1 ? 'xl:grid-cols-2' : ''}`}>
          {reports.map((r) => <Condensed key={r.reportId} r={r} linkReports={link} entries={entries.filter((e) => e.reportId === r.reportId)} />)}
        </ul>
      ) : null}
      {rest.length ? <div className={reports.length ? 'mt-2' : ''}><Entries list={rest} link={link} /></div> : null}
    </>
  );
}

/** A block of the summary shown in the section it belongs to (recurring problems, priorities). */
function PartBlock({ d, part }: { d: ManagementReportDetail; part: SummaryPart }) {
  if (!summaryHas(d.summary, part)) return null;
  return (
    <div className="mb-3 rounded-xl border border-line bg-ground/60 p-3" data-summary-part={part} lang={d.summaryLang}>
      <h3 className="mb-1.5 text-sm font-semibold text-ink">{partWord(part)}</h3>
      <SummaryItems items={d.summary![part]} month={d.month} />
    </div>
  );
}

/** Sections 2 to 12 (1, the Executive summary, is SummarySection). */
export function ReportSections({ d }: { d: ManagementReportDetail }) {
  const c = d.content;
  const link = d.can.openReports ?? d.can.build;
  const missing = c.missing.map((m) => m.target.name).filter(Boolean);
  const of = (key: ReportSectionKey) => c.sections?.[key] ?? [];
  return (
    <>
      {REPORT_SECTIONS.filter((k) => k !== 'summary').map((key) => {
        const list = of(key);
        let body: ReactNode;
        if (key === 'companies') {
          body = (
            <>
              <Companies rows={c.companies ?? []} />
              <MonthOnMonth rows={c.monthOnMonth} month={d.month} inside />
            </>
          );
        } else if (key === 'achievements' || key === 'projects') {
          const reports = key === 'projects' ? c.projects : c.departments;
          body = reports.length || list.length ? <Own reports={reports} entries={list} link={link} /> : <Nothing missing={missing} />;
        } else {
          const asked = key === 'decisions' && !!d.decisions;
          body = (
            <>
              {key === 'challenges' ? <PartBlock d={d} part="recurring" /> : null}
              {key === 'plans' ? <PartBlock d={d} part="priorities" /> : null}
              {asked ? (
                <div className="mb-3 rounded-xl border border-brand/30 bg-brand/5 p-3" data-decisions>
                  <h3 className="mb-1 text-sm font-semibold text-ink">{t('Decisions asked from management')}</h3>
                  <p className="whitespace-pre-line text-sm text-ink [overflow-wrap:anywhere]" dir="auto">{d.decisions}</p>
                </div>
              ) : null}
              {list.length ? <Entries list={list} link={link} /> : asked ? null : <Nothing missing={missing} />}
            </>
          );
        }
        return <SectionCard key={key} section={key}>{body}</SectionCard>;
      })}
    </>
  );
}

/** The report's sections as links: a side list on a wide window, a drop-down list on a narrow one. */
export function SectionLinks({ missing, side }: { missing: number; side: boolean }) {
  const links = (
    <ol className="flex flex-col gap-0.5">
      {REPORT_SECTIONS.map((k) => (
        <li key={k}>
          <a href={`#${sectionAnchor(k)}`} className="flex gap-2 rounded-lg px-2 py-1.5 text-sm text-ink-2 hover:bg-ground hover:text-ink touch-wide:min-h-11 touch-wide:items-center">
            <span className="w-5 flex-none text-end tabular-nums" aria-hidden="true">{fmtNumber(sectionNumber(k))}</span>
            <span>{sectionTitle(k)}</span>
          </a>
        </li>
      ))}
      {missing ? (
        <li>
          <a href={`#${sectionAnchor('missing')}`} className="flex gap-2 rounded-lg px-2 py-1.5 text-sm text-ink-2 hover:bg-ground hover:text-ink touch-wide:min-h-11 touch-wide:items-center">
            <span className="w-5 flex-none" aria-hidden="true" />
            <span>{plural(missing, { one: 'What is missing ({count})', other: 'What is missing ({count})' })}</span>
          </a>
        </li>
      ) : null}
    </ol>
  );
  return side ? (
    <nav className="card card-pad max-xl:hidden" aria-label={t('Sections of the report')} data-contents>
      <h2 className="mb-1.5 text-sm font-semibold text-ink">{t('Contents')}</h2>
      {links}
    </nav>
  ) : (
    <details className="card px-4 py-1 xl:hidden" data-contents>
      <summary className="flex min-h-11 cursor-pointer items-center text-sm font-semibold text-ink">{t('Contents')}</summary>
      <nav aria-label={t('Sections of the report')} className="pb-2">{links}</nav>
    </details>
  );
}
