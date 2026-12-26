/**
 * The Training Center's Reports page as files (owner request: participation, completion, quiz results,
 * overdue, certificates expiring): an Excel workbook with a sheet each, and a PDF in the 1.23.11 PDF
 * standard. Both say whose people they cover (all, the Training manager's companies, the project
 * manager's teams), the filters and who printed them.
 *
 * Arabic version (Dec 2026): in the language of the person who downloads it (`meta.lang`; English as before).
 */
import { PdfDocument, PDF_STANDARD, type RGB, type StatTile, type TableColumn } from '../../lib/pdf-document';
import { buildXlsx, type XlsxColumn, type XlsxSheet, type XlsxValue } from '../../lib/xlsx-writer';
import { BRAND, formatDay, printedLine, wallClock } from '../../lib/export-format';
import { words, type Lang } from '../../lib/export-i18n';
import { isolate } from '../../lib/pdf-text';
import { zonedDayKey } from '../../lib/due-date';
import { resolveBrand } from '../email/brand';
import type { ReportBy, ReportRow, TrainingReport } from './training-types';
import type { LearningTimeReport } from '../learning/learning-service';

export interface ReportFileMeta {
  generatedBy: string | null;
  timeZone: string;
  now?: Date;
  /** Lines saying the filters ("Course: Tasks basics", "1 Oct 2026 – 31 Oct 2026"). */
  filters: string[];
  company?: { companyName: string | null; logo: Buffer | null } | null;
  /** The downloader's language (default English). */
  lang?: Lang;
  /** Learning time (26 Dec 2026): its own dates, one row per person. */
  time?: LearningTimeReport | null;
}

/** The words of the file being built (set at the start of each builder, which run synchronously). */
let W = words('en');
const AR = () => W.lang === 'ar';
const t = (text: string, vars?: Record<string, string | number>) => W.t(text, vars);
/** A grouping's own words ("No department", "Clients", "All") — never a name people typed. */
const FIXED_ROW_KEYS = new Set(['none', 'clients', 'admins', 'employees', 'other', 'all']);
const rowLabel = (row: Pick<ReportRow, 'key' | 'label'>) => (AR() && FIXED_ROW_KEYS.has(row.key) ? t(row.label) : row.label);
const day = (key: string) => formatDay(key, {}, W.lang);
const printed = (now: Date, timeZone: string, by: string | null, pdf = true) => (AR() ? printedLine(now, timeZone, by, pdf ? isolate : undefined, 'ar') : printedLine(now, timeZone, by));
/** "By course · All people" */
const scopeLineOf = (r: Pick<TrainingReport, 'by' | 'scope'>) => (AR() ? t('By {by} · {scope}', { by: t(BY_WORD[r.by]), scope: t(SCOPE_LABEL[r.scope]) }) : `By ${BY_LABEL[r.by].toLowerCase()} · ${SCOPE_LABEL[r.scope]}`);
/** The grouping in a sentence ("by course"): its own catalog words in Arabic. */
const BY_WORD: Record<ReportBy, string> = { course: 'by course', person: 'by person', department: 'by department', role: 'by role', company: 'by company', project: 'by project' };

const BY_LABEL: Record<ReportBy, string> = { course: 'Course', person: 'Person', department: 'Department', role: 'Role', company: 'Company', project: 'Project' };
const SCOPE_LABEL: Record<TrainingReport['scope'], string> = { ALL: 'All people', COMPANIES: 'People in your companies', TEAM: 'Your projects’ teams' };
const MUTED: RGB = [0.42, 0.4, 0.38];
const TITLE = 'Learning Hub report';

const pct = (v: number | null) => (v === null ? '—' : `${v}%`);
const yesNo = (b: boolean) => (b ? t('Yes') : t('No'));
const expiresDay = (iso: string, timeZone: string) => zonedDayKey(new Date(iso), timeZone);

/** "Learning Hub report by course 2026-11-11.xlsx" */
export function trainingReportFileName(r: Pick<TrainingReport, 'by'>, ext: 'pdf' | 'xlsx', today: string): string {
  return `${TITLE} by ${r.by} ${today}.${ext}`;
}

const SUMMARY_HEADERS = ['People', 'Assigned', 'Started themselves', 'Started', 'Completed', 'Overdue', 'Completion rate', 'Average score'] as const;
const summaryValues = (r: ReportRow): XlsxValue[] => [r.people, r.assigned, r.selfStarted, r.started, r.completed, r.overdue, r.completionRate, r.averageScore];

/** R2: what the period's dates are about, in every file's header. */
const datesLine = (r: Pick<TrainingReport, 'dates'>) => (r.dates === 'finished' ? t('Dates by: Finished the course') : t('Dates by: Got the course'));
/** 1.23.33: quiz results always count the day each quiz was handed in (as the page says), whatever "Dates by" is. */
const QUIZ_DATES_XLSX = 'Quiz results: by the day they were handed in';
const QUIZ_DATES_PDF = 'Quiz results count the day each quiz was handed in.';
const lastSeen = (iso: string | null, timeZone: string) => (iso ? day(zonedDayKey(new Date(iso), timeZone)) : '—');

/** "Learned 1 Dec 2026 – 26 Dec 2026. Time is counted since 26 Dec 2026." */
const timeLine = (r: LearningTimeReport) => `${t('Learned from {from} to {to}.', { from: day(r.from), to: day(r.to) })}${r.since ? ` ${t('Time is counted since {day}.', { day: day(r.since) })}` : ''}`;
const wholeMinutes = (seconds: number) => Math.floor(seconds / 60);

/** The report as an Excel workbook: Summary, Overdue, Certificates expiring, Quizzes. */
export function buildTrainingReportXlsx(r: TrainingReport, meta: ReportFileMeta): Buffer {
  W = words(meta.lang ?? 'en');
  const now = meta.now ?? new Date();
  const scopeLine = scopeLineOf(r);
  const notes = [scopeLine, datesLine(r), ...meta.filters, printed(now, meta.timeZone, meta.generatedBy, false)];
  const quizNotes = [scopeLine, t(QUIZ_DATES_XLSX), ...meta.filters, printed(now, meta.timeZone, meta.generatedBy, false)];
  const summary: XlsxSheet = {
    name: t('Summary'),
    title: t(TITLE),
    notes,
    columns: [
      { header: t(BY_LABEL[r.by]) },
      ...SUMMARY_HEADERS.slice(0, 6).map((header): XlsxColumn => ({ header: t(header), kind: 'integer' })),
      { header: t('Completion rate'), kind: 'percent' },
      { header: t('Average score'), kind: 'percent' },
    ],
    rows: [...r.rows.map((row) => [rowLabel(row), ...summaryValues(row)]), ...(r.rows.length ? [[rowLabel(r.totals), ...summaryValues(r.totals)]] : [])],
  };
  const overdue: XlsxSheet = {
    name: t('Overdue'),
    title: t('Overdue training'),
    notes,
    columns: [{ header: t('Name') }, { header: t('Course') }, { header: t('Due'), kind: 'date' }, { header: t('Days late'), kind: 'integer' }, { header: t('Mandatory') }, { header: t('Client') }],
    rows: r.overdue.map((o): XlsxValue[] => [o.name, o.courseTitle, { date: o.dueDay }, o.daysLate, yesNo(o.mandatory), yesNo(o.client)]),
  };
  const expiring: XlsxSheet = {
    name: t('Certificates expiring'),
    title: t('Certificates expiring'),
    notes,
    columns: [{ header: t('Name') }, { header: t('Course') }, { header: t('Expires'), kind: 'date' }],
    rows: r.expiring.map((e): XlsxValue[] => [e.name, e.courseTitle, { date: expiresDay(e.expiresAt, meta.timeZone) }]),
  };
  const quizzes: XlsxSheet = {
    name: t('Quizzes'),
    title: t('Quizzes'),
    notes: quizNotes,
    columns: [
      { header: t('Quiz') },
      { header: t('Course') },
      { header: t('Module') },
      { header: t('Attempts'), kind: 'integer' },
      { header: t('People'), kind: 'integer' },
      { header: t('Pass rate'), kind: 'percent' },
      { header: t('Average score'), kind: 'percent' },
      { header: t('Questions'), kind: 'integer' },
    ],
    rows: r.quizzes.map((q): XlsxValue[] => [q.title, q.courseTitle, q.moduleTitle ?? '', q.attempts, q.people, q.passRate, q.averageScore, q.questions]),
  };
  const sheets = [summary, overdue, expiring, quizzes];
  if (r.modules && r.learners) {
    sheets.push(
      {
        name: t('By module'),
        title: t('By module'),
        notes,
        columns: [{ header: t('Module') }, { header: t('People'), kind: 'integer' }, { header: t('Done'), kind: 'integer' }, { header: t('In progress'), kind: 'integer' }, { header: t('Not started'), kind: 'integer' }],
        rows: r.modules.map((m): XlsxValue[] => [m.title, m.people, m.done, m.inProgress, m.notStarted]),
      },
      {
        name: t('By person'),
        title: t('By person'),
        notes,
        columns: [{ header: t('Name') }, { header: t('Modules done'), kind: 'integer' }, { header: t('Modules needed'), kind: 'integer' }, { header: t('Last activity'), kind: 'datetime' }, { header: t('Certificate') }],
        rows: r.learners.map((l): XlsxValue[] => [l.name, l.modulesDone, l.modulesRequired, l.lastActivityAt ? { date: wallClock(new Date(l.lastActivityAt), meta.timeZone) } : null, l.certificate?.code ?? '']),
      },
    );
  }
  if (meta.time) {
    sheets.push({
      name: t('Learning time'),
      title: t('Learning time'),
      notes: [t(SCOPE_LABEL[meta.time.scope]), timeLine(meta.time), printed(now, meta.timeZone, meta.generatedBy, false)],
      columns: [{ header: t('Name') }, { header: t('Minutes learned'), kind: 'integer' }, { header: t('Days learned'), kind: 'integer' }, { header: t('Days goal met'), kind: 'integer' }, { header: t('Last learned'), kind: 'date' }],
      rows: meta.time.rows.map((p): XlsxValue[] => [p.name, wholeMinutes(p.seconds), p.daysLearned, p.goalDays, p.lastLearnedDay ? { date: p.lastLearnedDay } : null]),
    });
  }
  return buildXlsx(sheets, { title: t(TITLE), brand: BRAND, ...(AR() ? { lang: 'ar' as const } : {}) }, now);
}

/** A table, turned landscape when it can't fit across a portrait page; or a plain line when there is nothing. `about`: a line under the heading. */
function tableOrNote(doc: PdfDocument, heading: string, cols: TableColumn[], rows: string[][], none: string, about?: string): void {
  const aboutHeight = about ? 16 : 0;
  doc.heading(heading, { topGap: PDF_STANDARD.space.l, keepWith: (rows.length ? doc.tableHeight(cols, rows, { firstRows: 2 }) : 20) + aboutHeight });
  if (about) doc.text(about, { size: PDF_STANDARD.type.small, color: MUTED });
  if (rows.length === 0) {
    doc.text(none, { size: PDF_STANDARD.type.small, color: MUTED });
    return;
  }
  const wide = PdfDocument.needsLandscape(cols, rows);
  if (wide) doc.orient('landscape');
  doc.table(cols, rows);
  if (wide) doc.orient('portrait');
}

/** The report as a PDF: the totals, the table by the chosen grouping, then overdue, expiring and quizzes. */
export function buildTrainingReportPdf(r: TrainingReport, meta: ReportFileMeta): Buffer {
  W = words(meta.lang ?? 'en');
  const now = meta.now ?? new Date();
  const doc = new PdfDocument({
    title: t(TITLE),
    runningTitle: t(TITLE),
    footer: { company: meta.company?.companyName ?? resolveBrand().companyName, printed: printed(now, meta.timeZone, meta.generatedBy) },
    palette: { brand: BRAND },
    ...(meta.company?.logo ? { logo: meta.company.logo } : {}),
    ...(AR() ? { lang: 'ar' as const } : {}),
  });
  doc.reportHeader({ title: t(TITLE), subtitle: scopeLineOf(r), details: [datesLine(r), ...meta.filters] });

  const tt = r.totals;
  const tiles: StatTile[] = [
    { label: t('People'), value: String(tt.people), note: t('{count} started', { count: tt.started }) },
    { label: t('Completed'), value: String(tt.completed), note: t('{done} of {count} enrolments · {rate}', { done: tt.completed, count: tt.enrolments, rate: pct(tt.completionRate) }), tone: 'success' },
    { label: t('Overdue'), value: String(tt.overdue), tone: tt.overdue > 0 ? 'danger' : 'muted' },
    { label: t('Average score'), value: pct(tt.averageScore), tone: 'brand' },
  ];
  doc.statTiles(tiles);

  const byCols: TableColumn[] = [{ header: t(BY_LABEL[r.by]) }, ...SUMMARY_HEADERS.map((header): TableColumn => ({ header: t(header), align: 'right', nowrap: true }))];
  const line = (row: ReportRow) => [rowLabel(row), String(row.people), String(row.assigned), String(row.selfStarted), String(row.started), String(row.completed), String(row.overdue), pct(row.completionRate), pct(row.averageScore)];
  tableOrNote(doc, AR() ? t(`By ${r.by}`) : `By ${BY_LABEL[r.by].toLowerCase()}`, byCols, r.rows.length ? [...r.rows.map(line), line(r.totals)] : [], t('Nobody has this training yet.'));

  tableOrNote(
    doc,
    t('Overdue training'),
    [{ header: t('Name') }, { header: t('Course') }, { header: t('Due'), nowrap: true }, { header: t('Days late'), align: 'right', nowrap: true }, { header: t('Mandatory'), nowrap: true }, { header: t('Client'), nowrap: true }],
    r.overdue.map((o) => [o.name, o.courseTitle, day(o.dueDay), String(o.daysLate), yesNo(o.mandatory), yesNo(o.client)]),
    t('No training is overdue.'),
  );
  tableOrNote(
    doc,
    t('Certificates expiring'),
    [{ header: t('Name') }, { header: t('Course') }, { header: t('Expires'), nowrap: true }],
    r.expiring.map((e) => [e.name, e.courseTitle, day(expiresDay(e.expiresAt, meta.timeZone))]),
    t('No certificates expire soon.'),
  );
  tableOrNote(
    doc,
    t('Quizzes'),
    [
      { header: t('Quiz') },
      { header: t('Course') },
      { header: t('Module') },
      { header: t('Attempts'), align: 'right', nowrap: true },
      { header: t('People'), align: 'right', nowrap: true },
      { header: t('Pass rate'), align: 'right', nowrap: true },
      { header: t('Average score'), align: 'right', nowrap: true },
      { header: t('Questions'), align: 'right', nowrap: true },
    ],
    r.quizzes.filter((q) => q.attempts > 0).map((q) => [q.title, q.courseTitle, q.moduleTitle ?? '—', String(q.attempts), String(q.people), pct(q.passRate), pct(q.averageScore), String(q.questions)]),
    t('No quiz attempts yet.'),
    t(QUIZ_DATES_PDF),
  );
  if (r.modules && r.learners) {
    tableOrNote(
      doc,
      t('By module'),
      [{ header: t('Module') }, { header: t('People'), align: 'right', nowrap: true }, { header: t('Done'), align: 'right', nowrap: true }, { header: t('In progress'), align: 'right', nowrap: true }, { header: t('Not started'), align: 'right', nowrap: true }],
      r.modules.map((m) => [m.title, String(m.people), String(m.done), String(m.inProgress), String(m.notStarted)]),
      t('This course has no modules.'),
    );
    tableOrNote(
      doc,
      t('By person'),
      [{ header: t('Name') }, { header: t('Modules'), align: 'right', nowrap: true }, { header: t('Last activity'), nowrap: true }, { header: t('Certificate'), nowrap: true }],
      r.learners.map((l) => [l.name, t('{done} of {count}', { done: l.modulesDone, count: l.modulesRequired }), lastSeen(l.lastActivityAt, meta.timeZone), l.certificate?.code ?? '—']),
      t('Nobody has this course yet.'),
    );
  }
  if (meta.time) {
    tableOrNote(
      doc,
      t('Learning time'),
      [{ header: t('Name') }, { header: t('Minutes learned'), align: 'right', nowrap: true }, { header: t('Days learned'), align: 'right', nowrap: true }, { header: t('Days goal met'), align: 'right', nowrap: true }, { header: t('Last learned'), nowrap: true }],
      meta.time.rows.map((p) => [p.name, String(wholeMinutes(p.seconds)), String(p.daysLearned), String(p.goalDays), p.lastLearnedDay ? day(p.lastLearnedDay) : '—']),
      t('No learning time in this period.'),
      timeLine(meta.time),
    );
  }
  return doc.build();
}
