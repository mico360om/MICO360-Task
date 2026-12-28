import { useId, useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { REPORT_BY, type ReportBy, type ReportDates, type ReportQuery, type ReportRow, type TrackStatus } from '../../../api/training';
import { downloadBlob, fileNameOf } from '../../../lib/download';
import { useMediaQuery } from '../../../lib/useMediaQuery';
import { useCompanyTimeZone } from '../../../lib/useCompanyTimeZone';
import { OVERDUE_CLASS } from '../../../lib/colour-classes';
import { StatTile } from '../../StatTile';
import { Badge } from '../../ui/Badge';
import { Button } from '../../ui/Button';
import { LoadError } from '../../ui/LoadError';
import { fieldClass } from '../../ui/Field';
import { ModuleIcon } from '../ModuleIcon';
import { moduleKeyOf } from '../dashboard-rules';
import { LearningTimeSection, timePeriodProblem, type TimePeriod } from './LearningTimeSection';
import { ManageDialog } from './ManageDialog';
import { FilterField, Glyph, NAME_COL, Notice, ScrollRegion, SectionCard, dayWords, instantWords, pct, peopleCount, problemText, wordMap } from './manage-ui';
import { manageKeys, tc } from './manage-queries';
import { TrackingView, type TrackView } from './TrackingView';
import { SCOPE_LABELS, TRACK_FILTER_LABELS } from './tracking-words';
import { SearchableSelect } from '../../ui/SearchableSelect';
import { Segmented } from '../../ui/Segmented';
import { msg, plural, t } from '../../../lib/i18n';

const BY_LABELS = wordMap<ReportBy>({ course: msg('Course'), person: msg('Person'), department: msg('Department'), role: msg('Role'), company: msg('Company'), project: msg('Project') });
/** The rows' heading: "By course", "By person"… */
const BY_HEADINGS = wordMap<ReportBy>({ course: msg('By course'), person: msg('By person'), department: msg('By department'), role: msg('By role'), company: msg('By company'), project: msg('By project') });
const DATES_LABELS = wordMap<ReportDates>({ got: msg('Got the course'), finished: msg('Finished the course') });
const DATES_NOTE = wordMap<ReportDates>({
  got: msg('The period is the days people got the course; quiz results count the days they were handed in.'),
  finished: msg('The period is the days people finished the course; quiz results count the days they were handed in.'),
});
const PEOPLE_DATES_NOTE = wordMap<ReportDates>({
  got: msg('The period is the days people got the course.'),
  finished: msg('The period is the days people finished the course.'),
});
const PHONE_QUERY = '(max-width: 47.9375em)';

/** Who the whole tab is about (Learning Hub tracking, 28 Dec 2026). */
export interface WhoFilters {
  companyId: string;
  departmentId: string;
  userId: string;
  status: TrackStatus | '';
}
const NOBODY_LEFT_OUT: WhoFilters = { companyId: '', departmentId: '', userId: '', status: '' };

/** The report's question as the API takes it (empty filters left out). */
export function reportQuery(by: ReportBy, courseId: string, from: string, to: string, dates: ReportDates = 'got', who: WhoFilters = NOBODY_LEFT_OUT): ReportQuery {
  const chosen = Object.fromEntries(Object.entries(who).filter(([, v]) => v)) as Partial<ReportQuery>;
  return { by, ...chosen, ...(courseId ? { courseId } : {}), ...(from ? { from } : {}), ...(to ? { to } : {}), ...(dates !== 'got' ? { dates } : {}) };
}

const COLUMNS: { key: keyof ReportRow; label: string; show: (r: ReportRow) => string }[] = [
  { key: 'people', label: msg('People'), show: (r) => r.people.toLocaleString('en-US') },
  { key: 'assigned', label: msg('Assigned'), show: (r) => r.assigned.toLocaleString('en-US') },
  { key: 'selfStarted', label: msg('Started themselves'), show: (r) => r.selfStarted.toLocaleString('en-US') },
  { key: 'started', label: msg('Started'), show: (r) => r.started.toLocaleString('en-US') },
  { key: 'completed', label: msg('Completed'), show: (r) => r.completed.toLocaleString('en-US') },
  { key: 'overdue', label: msg('Overdue'), show: (r) => r.overdue.toLocaleString('en-US') },
  { key: 'completionRate', label: msg('Completion rate'), show: (r) => pct(r.completionRate) },
  { key: 'averageScore', label: msg('Average score'), show: (r) => pct(r.averageScore) },
];

/**
 * Training reports (owner request; R5): participation, completion, overdue, certificates expiring and quiz
 * results, grouped by course, person, department, role, company or project, for a course and a period (the
 * days people got the course); Excel and PDF. Administrators see everyone, Training managers their companies,
 * a project manager their team (`readOnly`: no Training Center calls).
 */
export function ReportsTab({ readOnly = false, startView = 'people' }: { readOnly?: boolean; startView?: 'people' | 'summary' }) {
  const timeZone = useCompanyTimeZone();
  const phone = useMediaQuery(PHONE_QUERY);
  const ids = { by: useId(), course: useId(), from: useId(), to: useId(), dates: useId(), company: useId(), department: useId(), person: useId(), status: useId(), filters: useId(), rows: useId(), modules: useId(), learners: useId() };
  const [by, setBy] = useState<ReportBy>('course');
  const [courseId, setCourseId] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [dates, setDates] = useState<ReportDates>('got');
  const [view, setView] = useState(startView);
  const people = view === 'people';
  const [who, setWho] = useState<WhoFilters>(NOBODY_LEFT_OUT);
  // The list's own search and order (its files carry them too).
  const [listView, setListView] = useState<TrackView>({ q: '', sort: 'attention', dir: 'asc' });
  const [showFilters, setShowFilters] = useState(false);
  // Learning time has its own dates (when people learned); the files carry the same ones.
  const [time, setTime] = useState<TimePeriod>({ from: '', to: '' });
  // The list's files don't carry the learning time.
  const timeProblem = !people && timePeriodProblem(time) !== null;
  const [allQuizzes, setAllQuizzes] = useState(false);
  const [downloadingCert, setDownloadingCert] = useState<string | null>(null);
  const [exporting, setExporting] = useState<'xlsx' | 'pdf' | null>(null);
  const [exportProblem, setExportProblem] = useState<string | null>(null);
  const [drill, setDrill] = useState<{ lessonId: string; title: string; courseTitle: string } | null>(null);
  const periodProblem = from && to && from > to ? t('The period ends before it starts.') : null;
  const query = reportQuery(by, courseId, from, to, dates, who);
  const listFilters = Object.fromEntries(Object.entries(query).filter(([k]) => k !== 'by')) as Omit<ReportQuery, 'by'>;
  const reportQ = useQuery({ queryKey: manageKeys.report(query), queryFn: () => tc().report(query), enabled: !periodProblem && !people, placeholderData: keepPreviousData });
  // Every filter's choices: only people who have a course, and only what this reader may already see.
  const optionsQ = useQuery({ queryKey: manageKeys.trackingOptions, queryFn: () => tc().trackingOptions(), staleTime: 60_000 });
  const o = optionsQ.data;
  const chosen = [courseId, from, to, ...Object.values(who)].filter(Boolean).length;
  function clearFilters() {
    setCourseId('');
    setFrom('');
    setTo('');
    setDates('got');
    setWho(NOBODY_LEFT_OUT);
  }
  const r = reportQ.data;
  // Quizzes nobody has handed in stay hidden until "Show all quizzes".
  const quizRows = r ? (allQuizzes ? r.quizzes : r.quizzes.filter((z) => z.attempts > 0)) : [];
  const hiddenQuizzes = r ? r.quizzes.filter((z) => z.attempts === 0).length : 0;

  async function certificatePdf(c: { id: string; code: string }) {
    setDownloadingCert(c.id);
    setExportProblem(null);
    try {
      const blob = await tc().certificatePdf(c.id);
      downloadBlob(fileNameOf(blob) ?? `certificate-${c.code}.pdf`, blob);
    } catch (err) {
      setExportProblem(t('Couldn’t download the certificate. {problem}', { problem: problemText(err) }));
    } finally {
      setDownloadingCert(null);
    }
  }

  async function exportFile(format: 'xlsx' | 'pdf') {
    setExporting(format);
    setExportProblem(null);
    try {
      const blob = people
        ? await tc().trackingFile({ ...listFilters, ...(listView.q.trim() ? { q: listView.q.trim() } : {}), sort: listView.sort, dir: listView.dir }, format)
        : await tc().reportFile(query, format, ...(time.from || time.to ? [time] : []));
      downloadBlob(fileNameOf(blob) ?? (people ? `learning-hub-tracking.${format}` : `training-report-by-${by}.${format}`), blob);
    } catch (err) {
      setExportProblem(t('Couldn’t make the {format} file. {problem}', { format: format === 'xlsx' ? 'Excel' : 'PDF', problem: problemText(err) }));
    } finally {
      setExporting(null);
    }
  }

  return (
    <section aria-label={t('Training reports')} className="flex min-w-0 flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Segmented label={t('View')} value={view} onPick={setView} options={[{ value: 'people', label: t('People and courses') }, { value: 'summary', label: t('Summary') }]} />
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" onClick={() => void exportFile('xlsx')} loading={exporting === 'xlsx'} disabled={!!periodProblem || timeProblem || exporting !== null} className="!min-h-[44px]">
            {Glyph.download}
            {t('Excel')}
          </Button>
          <Button variant="secondary" onClick={() => void exportFile('pdf')} loading={exporting === 'pdf'} disabled={!!periodProblem || timeProblem || exporting !== null} className="!min-h-[44px]">
            {Glyph.download}
            {t('PDF')}
          </Button>
        </div>
      </div>
      {phone ? (
        <Button variant="secondary" aria-expanded={showFilters} aria-controls={ids.filters} onClick={() => setShowFilters((v) => !v)} className="!min-h-[44px] w-full">
          {chosen ? t('Filters ({count} on)', { count: chosen }) : t('Filters')}
        </Button>
      ) : null}
      <div id={ids.filters} hidden={phone && !showFilters} className="card card-pad">
        <div role="group" aria-label={t('Filters')} className="grid grid-cols-1 items-end gap-3 sm:grid-cols-2 lg:grid-cols-4 2xl:grid-cols-8">
          {!people ? (
            <FilterField label={t('Group by')} htmlFor={ids.by} className="min-w-0">
              <select id={ids.by} value={by} onChange={(e) => setBy(e.target.value as ReportBy)} className={fieldClass(false, 'w-full')}>
                {REPORT_BY.map((b) => <option key={b} value={b}>{BY_LABELS[b]}</option>)}
              </select>
            </FilterField>
          ) : null}
          <FilterField label={t('Company')} htmlFor={ids.company} className="min-w-0">
            <select id={ids.company} value={who.companyId} onChange={(e) => setWho({ ...who, companyId: e.target.value })} className={fieldClass(false, 'w-full')}>
              <option value="">{t('All companies')}</option>
              {(o?.companies ?? []).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
            </select>
          </FilterField>
          <FilterField label={t('Department')} htmlFor={ids.department} className="min-w-0">
            <select id={ids.department} value={who.departmentId} onChange={(e) => setWho({ ...who, departmentId: e.target.value })} className={fieldClass(false, 'w-full')}>
              <option value="">{t('All departments')}</option>
              {(o?.departments ?? []).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
            </select>
          </FilterField>
          <FilterField label={t('Employee')} htmlFor={ids.person} className="min-w-0">
            <SearchableSelect
              id={ids.person}
              ariaLabel={t('Employee')}
              value={who.userId}
              onChange={(userId) => setWho({ ...who, userId })}
              placeholder={t('Everyone')}
              options={[{ value: '', label: t('Everyone') }, ...(o?.people ?? []).map((p) => ({ value: p.id, label: p.name, ...(p.client ? { hint: t('Client') } : {}) }))]}
            />
          </FilterField>
          <FilterField label={t('Course')} htmlFor={ids.course} className="min-w-0">
            <select id={ids.course} value={courseId} onChange={(e) => setCourseId(e.target.value)} className={fieldClass(false, 'w-full')}>
              <option value="">{t('All courses')}</option>
              {(o?.courses ?? []).map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}
            </select>
          </FilterField>
          <FilterField label={t('Status')} htmlFor={ids.status} className="min-w-0">
            <select id={ids.status} value={who.status} onChange={(e) => setWho({ ...who, status: e.target.value as TrackStatus | '' })} className={fieldClass(false, 'w-full')}>
              <option value="">{t('Any status')}</option>
              {(Object.keys(TRACK_FILTER_LABELS) as TrackStatus[]).map((s) => <option key={s} value={s}>{TRACK_FILTER_LABELS[s]}</option>)}
            </select>
          </FilterField>
          <FilterField label={t('Dates by')} htmlFor={ids.dates} className="min-w-0">
            <select id={ids.dates} value={dates} onChange={(e) => setDates(e.target.value as ReportDates)} className={fieldClass(false, 'w-full')}>
              {(Object.keys(DATES_LABELS) as ReportDates[]).map((d) => <option key={d} value={d}>{DATES_LABELS[d]}</option>)}
            </select>
          </FilterField>
          <FilterField label={t('From')} htmlFor={ids.from} className="min-w-0">
            <input id={ids.from} type="date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} aria-invalid={periodProblem ? true : undefined} className={fieldClass(!!periodProblem, 'w-full')} />
          </FilterField>
          <FilterField label={t('To')} htmlFor={ids.to} className="min-w-0">
            <input id={ids.to} type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} aria-invalid={periodProblem ? true : undefined} className={fieldClass(!!periodProblem, 'w-full')} />
          </FilterField>
        </div>
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs text-ink-2">{people ? PEOPLE_DATES_NOTE[dates] : DATES_NOTE[dates]}</p>
          {chosen ? (
            <Button variant="ghost" size="sm" onClick={clearFilters} className="touch-wide:!min-h-11">
              {t('Clear filters')}
            </Button>
          ) : null}
        </div>
      </div>
      {optionsQ.isError ? <LoadError what={t('the filters')} onRetry={() => void optionsQ.refetch()} /> : null}
      {periodProblem ? <Notice>{periodProblem}</Notice> : null}
      {exportProblem ? <Notice>{exportProblem}</Notice> : null}

      {people ? (
        periodProblem ? null : (
          <TrackingView
            filters={listFilters}
            view={listView}
            onView={setListView}
            readOnly={readOnly}
            onStatus={(status) => setWho({ ...who, status })}
            onCourse={setCourseId}
          />
        )
      ) : reportQ.isError ? (
        <LoadError what={t('the report')} onRetry={() => void reportQ.refetch()} />
      ) : !r ? (
        <div className="skeleton h-72 rounded-2xl" role="status" aria-label={t('Loading the report')} />
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-medium text-ink-2">{t('Showing')}</span>
            <Badge tone="brand">{SCOPE_LABELS[r.scope]}</Badge>
          </div>
          <div role="group" aria-label={t('Totals')} className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <StatTile label={t('People')} value={r.totals.people} hint={`${r.totals.started.toLocaleString('en-US')} started`} />
            <StatTile label={t('Completion')} value={pct(r.totals.completionRate)} hint={plural(r.totals.enrolments, { one: '{completed} of {count} enrolment', other: '{completed} of {count} enrolments' }, { completed: r.totals.completed.toLocaleString('en-US') })} tone="done" />
            <StatTile label={t('Overdue')} value={r.totals.overdue} tone="overdue" />
            <StatTile label={t('Certificates expiring')} value={r.expiring.length} hint={t('In the next 30 days')} tone="soon" />
          </div>

          <SectionCard id={ids.rows} title={BY_HEADINGS[r.by]}>
            {r.rows.length === 0 ? (
              <p className="text-sm text-ink-2">{t('Nobody has these courses in this period.')}</p>
            ) : phone ? (
              <ul aria-labelledby={ids.rows} className="flex flex-col gap-2">
                {r.rows.map((row) => (
                  <li key={row.key} className="rounded-xl border border-line p-3">
                    <p dir="auto" className="font-semibold text-ink [overflow-wrap:anywhere]">{row.label}</p>
                    <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-sm">
                      {COLUMNS.map((c) => (
                        <div key={c.key} className="flex min-w-0 justify-between gap-2">
                          <dt className="text-ink-2">{t(c.label)}</dt>
                          <dd className="font-medium text-ink">{c.show(row)}</dd>
                        </div>
                      ))}
                    </dl>
                  </li>
                ))}
              </ul>
            ) : (
              <ScrollRegion label={t('{heading} table', { heading: BY_HEADINGS[r.by] })}>
                <table aria-labelledby={ids.rows} className="w-full min-w-[40rem] text-sm">
                  <thead>
                    <tr className="border-b border-line text-start text-xs uppercase tracking-wide text-ink-2">
                      <th scope="col" className={`${NAME_COL} py-2 pe-3 font-semibold`}>{BY_LABELS[r.by]}</th>
                      {COLUMNS.map((c) => <th key={c.key} scope="col" className="px-2 py-2 text-end font-semibold">{t(c.label)}</th>)}
                    </tr>
                  </thead>
                  <tbody>
                    {r.rows.map((row) => (
                      <tr key={row.key} className="border-b border-line last:border-0">
                        <th scope="row" dir="auto" className="py-2 pe-3 text-start font-medium text-ink [overflow-wrap:anywhere]">{row.label}</th>
                        {COLUMNS.map((c) => <td key={c.key} className="px-2 py-2 text-end tabular-nums text-ink">{c.show(row)}</td>)}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </ScrollRegion>
            )}
          </SectionCard>

          {r.modules ? (
            <SectionCard id={ids.modules} title={t('By module')}>
              {r.modules.length === 0 ? (
                <p className="text-sm text-ink-2">{t('This course has no modules yet.')}</p>
              ) : (
                <ScrollRegion label={t('By module table')}>
                  <table aria-labelledby={ids.modules} className="w-full min-w-[28rem] text-sm">
                    <thead>
                      <tr className="border-b border-line text-start text-xs uppercase tracking-wide text-ink-2">
                        <th scope="col" className={`${NAME_COL} py-2 pe-3 font-semibold`}>{t('Module')}</th>
                        {[t('People'), t('Done'), t('In progress'), t('Not started')].map((h) => <th key={h} scope="col" className="px-2 py-2 text-end font-semibold">{h}</th>)}
                      </tr>
                    </thead>
                    <tbody>
                      {r.modules.map((m) => (
                        <tr key={m.moduleId} className="border-b border-line last:border-0">
                          <th scope="row" dir="auto" className="py-2 pe-3 text-start font-medium text-ink [overflow-wrap:anywhere]">
                            {/* The module's feature by its name (the report has no key; 13 Nov new look). */}
                            <span className="inline-flex min-w-0 items-start gap-1.5">
                              <ModuleIcon moduleKey={moduleKeyOf({ id: m.moduleId, title: m.title })} size={16} className="mt-0.5 text-ink-2" />
                              <span className="min-w-0">{m.title}</span>
                            </span>
                          </th>
                          {[m.people, m.done, m.inProgress, m.notStarted].map((n, i) => <td key={i} className="px-2 py-2 text-end tabular-nums text-ink">{n.toLocaleString('en-US')}</td>)}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </ScrollRegion>
              )}
            </SectionCard>
          ) : null}
          {r.learners ? (
            <SectionCard id={ids.learners} title={t('By person')}>
              {r.learners.length === 0 ? (
                <p className="text-sm text-ink-2">{t('Nobody has this course in this period.')}</p>
              ) : (
                <ScrollRegion label={t('By person table')}>
                  <table aria-labelledby={ids.learners} className="w-full min-w-[30rem] text-sm">
                    <thead>
                      <tr className="border-b border-line text-start text-xs uppercase tracking-wide text-ink-2">
                        <th scope="col" className={`${NAME_COL} py-2 pe-3 font-semibold`}>{t('Person')}</th>
                        <th scope="col" className="px-2 py-2 text-end font-semibold">{t('Modules done')}</th>
                        <th scope="col" className="px-2 py-2 text-start font-semibold">{t('Last activity')}</th>
                        <th scope="col" className="px-2 py-2 text-start font-semibold">{t('Certificate')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {r.learners.map((l) => (
                        <tr key={l.userId} className="border-b border-line last:border-0">
                          <th scope="row" dir="auto" className="py-2 pe-3 text-start font-medium text-ink [overflow-wrap:anywhere]">{l.name}</th>
                          <td className="px-2 py-2 text-end tabular-nums text-ink">{t('{done} of {total}', { done: l.modulesDone.toLocaleString('en-US'), total: l.modulesRequired.toLocaleString('en-US') })}</td>
                          <td className="px-2 py-2 text-ink">{l.lastActivityAt ? instantWords(l.lastActivityAt, timeZone) : '—'}</td>
                          <td className="px-2 py-2">
                            {!l.certificate ? (
                              <span className="text-ink-2">—</span>
                            ) : readOnly ? (
                              <span className="font-mono text-xs text-ink">{l.certificate.code}</span>
                            ) : (
                              <Button variant="ghost" size="sm" aria-label={t('Certificate {code} (PDF)', { code: l.certificate.code })} loading={downloadingCert === l.certificate.id} onClick={() => void certificatePdf(l.certificate!)} className="font-mono text-xs touch-wide:!min-h-11">
                                {l.certificate.code}
                              </Button>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </ScrollRegion>
              )}
            </SectionCard>
          ) : null}

          <div className="grid min-w-0 gap-4 lg:grid-cols-2">
            <SectionCard id="tc-rep-overdue" title={t('Overdue')}>
              {r.overdue.length === 0 ? (
                <p className="text-sm text-ink-2">{t('Nothing overdue.')}</p>
              ) : (
                <ul className="divide-y divide-line">
                  {r.overdue.map((o) => (
                    <li key={`${o.userId}-${o.courseId}`} className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1 py-2">
                      <div data-overdue-name className="min-w-0 flex-[1_1_10rem]">
                        <div className="flex flex-wrap items-center gap-2">
                          <span dir="auto" className="font-medium text-ink">{o.name}</span>
                          {o.client ? <Badge tone="info">{t('Client')}</Badge> : null}
                        </div>
                        <p dir="auto" className="text-sm text-ink-2 [overflow-wrap:anywhere]">{o.courseTitle}</p>
                        <p className={`text-xs font-medium ${OVERDUE_CLASS.text}`}>{plural(o.daysLate, { one: 'Due {day} · {count} day late', other: 'Due {day} · {count} days late' }, { day: dayWords(o.dueDay) })}</p>
                      </div>
                      <Badge tone={o.mandatory ? 'brand' : 'neutral'}>{o.mandatory ? t('Mandatory') : t('Optional')}</Badge>
                    </li>
                  ))}
                </ul>
              )}
            </SectionCard>
            <SectionCard id="tc-rep-expiring" title={t('Certificates expiring in 30 days')}>
              {r.expiring.length === 0 ? (
                <p className="text-sm text-ink-2">{t('None in the next 30 days.')}</p>
              ) : (
                <ul className="divide-y divide-line">
                  {r.expiring.map((x) => (
                    <li key={x.certificateId} className="py-2">
                      <span dir="auto" className="font-medium text-ink">{x.name}</span>
                      <p dir="auto" className="text-sm text-ink-2 [overflow-wrap:anywhere]">{x.courseTitle}</p>
                      <p className="text-xs text-ink-2">{t('Expires {day}', { day: instantWords(x.expiresAt, timeZone) })}</p>
                    </li>
                  ))}
                </ul>
              )}
            </SectionCard>
          </div>

          <SectionCard id="tc-rep-quizzes" title={t('Quiz results')}>
            {quizRows.length === 0 ? (
              <p className="text-sm text-ink-2">{t('No quiz was handed in.')}</p>
            ) : phone ? (
              <ul aria-labelledby="tc-rep-quizzes" className="flex flex-col gap-2">
                {quizRows.map((z) => (
                  <li key={z.lessonId} className="rounded-xl border border-line p-3">
                    <p dir="auto" className="font-semibold text-ink [overflow-wrap:anywhere]">{z.title}</p>
                    <p dir="auto" className="text-sm text-ink-2 [overflow-wrap:anywhere]">{z.moduleTitle ? `${z.courseTitle} · ${z.moduleTitle}` : z.courseTitle}</p>
                    <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-sm">
                      {[[t('Attempts'), z.attempts.toLocaleString('en-US')], [t('People'), z.people.toLocaleString('en-US')], [t('Pass rate'), pct(z.passRate)], [t('Average'), pct(z.averageScore)], [t('Questions'), z.questions.toLocaleString('en-US')]].map(([k, v]) => (
                        <div key={k} className="flex min-w-0 justify-between gap-2">
                          <dt className="text-ink-2">{k}</dt>
                          <dd className="font-medium text-ink">{v}</dd>
                        </div>
                      ))}
                    </dl>
                    {z.attempts > 0 ? (
                      <Button variant="secondary" size="sm" aria-label={t('Questions in “{quiz}”', { quiz: z.title })} onClick={() => setDrill({ lessonId: z.lessonId, title: z.title, courseTitle: z.courseTitle })} className="mt-2 !min-h-11">
                        {t('Questions')}</Button>
                    ) : null}
                  </li>
                ))}
              </ul>
            ) : (
              <ScrollRegion label={t('Quiz results table')}>
                <table aria-labelledby="tc-rep-quizzes" className="w-full min-w-[40rem] text-sm">
                  <thead>
                    <tr className="border-b border-line text-start text-xs uppercase tracking-wide text-ink-2">
                      <th scope="col" className={`${NAME_COL} py-2 pe-3 font-semibold`}>{t('Quiz')}</th>
                      <th scope="col" className={`${NAME_COL} px-2 py-2 font-semibold`}>{t('Course / module')}</th>
                      {[t('Attempts'), t('People'), t('Pass rate'), t('Average'), t('Questions')].map((h) => <th key={h} scope="col" className="px-2 py-2 text-end font-semibold">{h}</th>)}
                      <th scope="col" className="px-2 py-2 text-end font-semibold"><span className="sr-only">{t('Details')}</span></th>
                    </tr>
                  </thead>
                  <tbody>
                    {quizRows.map((z) => (
                      <tr key={z.lessonId} className="border-b border-line last:border-0">
                        <th scope="row" dir="auto" className="py-2 pe-3 text-start font-medium text-ink [overflow-wrap:anywhere]">{z.title}</th>
                        <td dir="auto" className="px-2 py-2 text-ink-2 [overflow-wrap:anywhere]">{z.moduleTitle ? `${z.courseTitle} · ${z.moduleTitle}` : z.courseTitle}</td>
                        {[z.attempts.toLocaleString('en-US'), z.people.toLocaleString('en-US'), pct(z.passRate), pct(z.averageScore), z.questions.toLocaleString('en-US')].map((v, i) => <td key={i} className="px-2 py-2 text-end tabular-nums text-ink">{v}</td>)}
                        <td className="px-2 py-1 text-end">
                          {z.attempts > 0 ? (
                            <Button variant="secondary" size="sm" aria-label={t('Questions in “{quiz}”', { quiz: z.title })} onClick={() => setDrill({ lessonId: z.lessonId, title: z.title, courseTitle: z.courseTitle })} className="touch-wide:!min-h-11">
                              {t('Questions')}</Button>
                          ) : null}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </ScrollRegion>
            )}
            {hiddenQuizzes > 0 || allQuizzes ? (
              <Button variant="ghost" size="sm" aria-pressed={allQuizzes} onClick={() => setAllQuizzes((v) => !v)} className="mt-2 touch-wide:!min-h-11">
                {allQuizzes ? t('Hide quizzes nobody has taken') : t('Show all quizzes')}
              </Button>
            ) : null}
          </SectionCard>

          <LearningTimeSection period={time} onPeriod={setTime} companyId={who.companyId} departmentId={who.departmentId} userId={who.userId} />
        </>
      )}
      {drill ? <QuizDrillDialog {...drill} onClose={() => setDrill(null)} /> : null}
    </section>
  );
}

/** One quiz's questions: how many people answered each, and how many got it right. */
function QuizDrillDialog({ lessonId, title, courseTitle, onClose }: { lessonId: string; title: string; courseTitle: string; onClose: () => void }) {
  const q = useQuery({ queryKey: manageKeys.quizReport(lessonId), queryFn: () => tc().quizReport(lessonId) });
  const d = q.data;
  return (
    <ManageDialog title={title} eyebrow={courseTitle} onClose={onClose}>
      {q.isError ? (
        <LoadError what={t('the quiz results')} onRetry={() => void q.refetch()} />
      ) : !d ? (
        <div className="skeleton h-40 rounded-xl" role="status" aria-label={t('Loading the quiz results')} />
      ) : (
        <>
          <p className="text-sm text-ink-2">{plural(d.attempts, { one: '{count} attempt by {people} · {passed} passed · average {average}', other: '{count} attempts by {people} · {passed} passed · average {average}' }, { people: peopleCount(d.people), passed: pct(d.passRate), average: pct(d.averageScore) })}</p>
          {d.questions.length === 0 ? (
            <p className="text-sm text-ink-2">{t('No questions answered yet.')}</p>
          ) : (
            <ol className="flex flex-col gap-3">
              {d.questions.map((x, i) => (
                <li key={x.id} className="min-w-0">
                  <p dir="auto" className="text-sm font-medium text-ink [overflow-wrap:anywhere]">
                    <span className="me-1 text-ink-2">{i + 1}.</span>
                    <span>{x.prompt}</span>
                  </p>
                  <div className="mt-1 flex items-center gap-3">
                    <div className="h-2 flex-1 overflow-hidden rounded-full bg-ground" aria-hidden="true">
                      <div className="h-full rounded-full bg-brand" style={{ width: `${x.rightPct ?? 0}%` }} />
                    </div>
                    <span className="flex-none text-xs text-ink-2">{plural(x.answered, { one: '{right} right · {count} answer', other: '{right} right · {count} answers' }, { right: pct(x.rightPct) })}</span>
                  </div>
                </li>
              ))}
            </ol>
          )}
        </>
      )}
    </ManageDialog>
  );
}
