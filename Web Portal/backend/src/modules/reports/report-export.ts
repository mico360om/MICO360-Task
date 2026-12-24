import { exportFieldCells, exportFieldColumns } from './report-fields';
/**
 * Report exports: the same numbers as the Reports page, with the same filters, as an Excel
 * workbook (one sheet per section) or a branded PDF (logo header, summary tiles, status bars,
 * tables that repeat their header across pages, the completion trend chart, page numbers).
 */
import { PDF_STANDARD, PdfDocument, hexToRgb, type TableColumn } from '../../lib/pdf-document';
import type { XlsxSheet, XlsxValue } from '../../lib/xlsx-writer';
import { BRAND, CATEGORY_COLOR, CATEGORY_ORDER, categoryLabel, formatDateTime, formatDay, printedLine, priorityLabel, slugPart, wallClock } from '../../lib/export-format';
import { OVERDUE_TONES, STATUS_TONES } from '../../lib/colour-scheme';
import { resolveBrand } from '../email/brand';
import { words, type Lang } from '../../lib/export-i18n';
import { isolate } from '../../lib/pdf-text';
import type { CompletionStats, ProjectPerformance, ReportFilter, ReportService, TaskListRow, UserWorkload } from './report-service';
import type { TimeSeriesResult } from './report-timeseries';
import type { PdfBrand } from '../companies/company-branding';

export type ReportSection = 'summary' | 'status' | 'projects' | 'workload' | 'trend' | 'tasks';
export const ALL_SECTIONS: ReportSection[] = ['summary', 'status', 'projects', 'workload', 'trend', 'tasks'];

export interface ReportBundle {
  completion: CompletionStats;
  status: Record<string, number>;
  projects: ProjectPerformance[];
  workload: UserWorkload[];
  series: TimeSeriesResult;
  tasks: TaskListRow[];
  /** Activity count (21 Dec 2026): the changes recorded in the report's period and filters. */
  activity?: { total: number };
}

export interface ReportMeta {
  title: string;
  generatedAt: Date;
  timeZone: string;
  generatedBy?: string | null;
  /** The project filter's name (null = all projects). */
  projectName?: string | null;
  /** The team-member filter's name (null = everyone). */
  memberName?: string | null;
  /** The trend period, 'YYYY-MM-DD'. */
  from: string;
  to: string;
  /** Task archive: "Include archived" was ticked (the filters line says so). */
  includeArchived?: boolean;
  /**
   * Reports date range (owner, 16 Dec 2026): from–to is the whole report's period (every section counts the work in
   * it), named in the header ("Period: …") and the file name. Absent: all time, from–to only the trend's days.
   */
  period?: boolean;
}

/** The PDF lists at most this many tasks (the Excel file has them all). */
const PDF_TASK_LIMIT = 1500;
const EMPTY = 'No tasks match these filters.';

/**
 * Arabic version (Dec 2026): a report is in the language of the person who downloads it. The builders are synchronous,
 * so the words are set once at the start of each (as task-export.ts does); English is the text as written.
 */
let W = words('en');
const L = (text: string, vars?: Record<string, string | number>) => W.t(text, vars);
const ar = () => W.lang === 'ar';
/** A list of names: each isolated and joined with the Arabic comma in Arabic; as before in English. */
const list = (items: string[]) => (ar() ? items.map(isolate).join('، ') : items.join(', '));
const day = (key: string | null | undefined) => formatDay(key, {}, W.lang);

/**
 * Excel needs no direction marks (it orders each cell itself): the PDF's isolates (FSI/PDI) are taken out of every
 * text of an Arabic workbook, so a cell holds exactly the words (filters and copies work).
 */
const MARKS = /[\u2066-\u2069]/g;
function withoutMarks(sheets: XlsxSheet[]): XlsxSheet[] {
  const plain = <T>(v: T): T => (typeof v === 'string' ? (v.replace(MARKS, '') as T) : v);
  return sheets.map((s) => ({
    ...s,
    name: plain(s.name),
    ...(s.title !== undefined ? { title: plain(s.title) } : {}),
    ...(s.notes ? { notes: s.notes.map(plain) } : {}),
    columns: s.columns.map((c) => ({ ...c, header: plain(c.header) })),
    rows: s.rows.map((r) => r.map(plain)),
  }));
}


/** Load everything a report needs, with one set of filters. */
export async function loadReportBundle(svc: ReportService, opts: { filter: ReportFilter; from: string; to: string }): Promise<ReportBundle> {
  const [completion, status, projects, workload, series, tasks, activity] = await Promise.all([
    svc.completionReport(opts.filter),
    svc.taskStatusReport(opts.filter),
    svc.projectPerformanceReport(opts.filter),
    svc.workloadReport(opts.filter),
    svc.timeSeriesReport({ ...opts.filter, from: opts.from, to: opts.to }),
    svc.taskListReport(opts.filter),
    svc.activityReport(opts.filter),
  ]);
  return { completion, status, projects, workload, series, tasks, activity };
}

/** Sections whose numbers depend on the trend period (the rest cover all time). */
const PERIOD_SECTIONS: ReportSection[] = ['summary', 'trend'];

/**
 * The filters in words. A report's period (meta.period) is always named; otherwise the trend period only when a section
 * that uses it is included.
 */
export function filterSummary(meta: ReportMeta, sections: ReportSection[] = ALL_SECTIONS, lang: Lang = 'en'): string {
  if (lang === 'ar') {
    const { t } = words(lang);
    const days = { from: formatDay(meta.from, {}, lang), to: formatDay(meta.to, {}, lang) };
    return [
      meta.projectName ? t('Project: {name}', { name: isolate(meta.projectName) }) : t('Project: All projects'),
      meta.memberName ? t('Team member: {name}', { name: isolate(meta.memberName) }) : t('Team member: Everyone'),
      ...(meta.period ? [t('Period: {from} – {to}', days)] : sections.some((x) => PERIOD_SECTIONS.includes(x)) ? [t('Trend period: {from} – {to}', days)] : []),
      ...(meta.includeArchived ? [t('Archived tasks included')] : []),
    ].join(' · ');
  }
  return [
    `Project: ${meta.projectName || 'All projects'}`,
    `Team member: ${meta.memberName || 'Everyone'}`,
    ...(meta.period
      ? [`Period: ${formatDay(meta.from)} – ${formatDay(meta.to)}`]
      : sections.some((x) => PERIOD_SECTIONS.includes(x))
        ? [`Trend period: ${formatDay(meta.from)} – ${formatDay(meta.to)}`]
        : []),
    ...(meta.includeArchived ? ['Archived tasks included'] : []),
  ].join(' · ');
}

function generatedLine(meta: ReportMeta): string {
  if (ar())
    return L(meta.generatedBy ? 'Generated {when} ({zone}) by {name}' : 'Generated {when} ({zone})', { when: formatDateTime(meta.generatedAt, meta.timeZone, W.lang), zone: isolate(meta.timeZone), name: isolate(meta.generatedBy ?? '') });
  return `Generated ${formatDateTime(meta.generatedAt, meta.timeZone)} (${meta.timeZone})${meta.generatedBy ? ` by ${meta.generatedBy}` : ''}`;
}

/**
 * report + its filters (project, team member) + the company day, e.g. tasks-report-mico360-platform-2026-10-01.pdf —
 * or, for a report of a period, the period: tasks-report-2026-12-01-to-2026-12-16.pdf.
 */
export function reportFileName(base: string, meta: ReportMeta, ext: string): string {
  const when = meta.period ? `${meta.from}-to-${meta.to}` : wallClock(meta.generatedAt, meta.timeZone).slice(0, 10);
  const parts = [base, slugPart(meta.projectName ?? ''), slugPart(meta.memberName ?? ''), when];
  return `${parts.filter(Boolean).join('-')}.${ext}`;
}

const pct = (part: number, total: number) => (total ? Math.round((part / total) * 100) : 0);
const byName = <T>(rows: T[], name: (r: T) => string) => [...rows].sort((a, b) => name(a).localeCompare(name(b)));

function statusRows(status: Record<string, number>): { category: string; count: number }[] {
  const known = CATEGORY_ORDER.filter((c) => status[c]).map((c) => ({ category: c as string, count: status[c]! }));
  const other = Object.entries(status).filter(([c, n]) => n && !CATEGORY_ORDER.includes(c as (typeof CATEGORY_ORDER)[number])).map(([category, count]) => ({ category, count }));
  return [...known, ...other];
}

const SECTION_TITLE: Record<ReportSection, string> = {
  summary: 'Summary',
  status: 'Status breakdown',
  projects: 'Project performance',
  workload: 'Team workload',
  trend: 'Completion trend',
  tasks: 'Tasks',
};

// ---------------------------------------------------------------------------
// Excel
// ---------------------------------------------------------------------------

export function reportSheets(b: ReportBundle, meta: ReportMeta, sections: ReportSection[] = ALL_SECTIONS, lang: Lang = 'en'): XlsxSheet[] {
  W = words(lang);
  const notes = [filterSummary(meta, sections, lang), generatedLine(meta)];
  // A single-section export is already named after its section: don't say it twice.
  const titled = (section: ReportSection) => (sections.length === 1 ? meta.title : `${meta.title} — ${L(SECTION_TITLE[section])}`);
  const sheets: XlsxSheet[] = [];
  const total = b.completion.total;

  for (const section of sections) {
    if (section === 'summary') {
      sheets.push({
        name: L('Summary'),
        title: titled('summary'),
        notes,
        columns: [{ header: L('Measure') }, { header: L('Value'), kind: 'number' }],
        rows: [
          [L('Total tasks'), total],
          [L('Completed'), b.completion.completed],
          [L('Completion rate (%)'), pct(b.completion.completed, total)],
          [L('Open'), total - b.completion.completed],
          [L('Overdue'), b.tasks.filter((t) => t.overdue).length],
          [L('Completed on time'), b.completion.onTime],
          [L('Completed late'), b.completion.late],
          [L('On-time completion (%)'), b.completion.onTimeRate],
          [L('Average completed per week'), b.series.velocityPerWeek],
          [L('Activity'), b.activity?.total ?? 0],
        ],
      });
    } else if (section === 'status') {
      const rows = statusRows(b.status);
      const sum = rows.reduce((s, r) => s + r.count, 0);
      sheets.push({
        name: L('Status'),
        title: titled('status'),
        notes,
        columns: [{ header: L('Status') }, { header: L('Tasks'), kind: 'integer' }, { header: L('Share'), kind: 'percent' }],
        rows: rows.map((r) => [categoryLabel(r.category, lang), r.count, pct(r.count, sum)]),
      });
    } else if (section === 'projects') {
      sheets.push({
        name: L('Projects'),
        title: titled('projects'),
        notes,
        columns: [{ header: L('Project') }, { header: L('Tasks'), kind: 'integer' }, { header: L('Completed'), kind: 'integer' }, { header: L('Overdue'), kind: 'integer' }, { header: L('Completion'), kind: 'percent' }, { header: L('Activity'), kind: 'integer' }],
        rows: byName(b.projects, (p) => p.projectName).map((p) => [p.projectName, p.total, p.completed, p.overdue, p.completionPct, p.activity ?? 0]),
      });
    } else if (section === 'workload') {
      sheets.push({
        name: L('Team workload'),
        title: titled('workload'),
        notes,
        columns: [{ header: L('Team member') }, { header: L('Username') }, { header: L('Assigned'), kind: 'integer' }, { header: L('Completed'), kind: 'integer' }, { header: L('Open'), kind: 'integer' }, { header: L('Overdue'), kind: 'integer' }, { header: L('Activity'), kind: 'integer' }],
        rows: byName(b.workload, (w) => w.name).map((w) => [w.name, w.username, w.assigned, w.completed, w.assigned - w.completed, w.overdue, w.activity ?? 0]),
      });
    } else if (section === 'trend') {
      sheets.push({
        name: L('Trend'),
        title: titled('trend'),
        notes,
        columns: [{ header: L('Date'), kind: 'date' }, { header: L('Created'), kind: 'integer' }, { header: L('Completed'), kind: 'integer' }, { header: L('Overdue'), kind: 'integer' }, { header: L('Remaining'), kind: 'integer' }, { header: L('Ideal remaining'), kind: 'number' }],
        rows: b.series.points.map((p) => [{ date: p.date }, p.created, p.completed, p.overdue, p.remaining, Math.round(p.ideal * 10) / 10]),
      });
    } else if (section === 'tasks') {
      // Custom task fields: one column per field of the listed tasks' projects.
      const fieldCols = exportFieldColumns(b.tasks);
      sheets.push({
        name: L('Tasks'),
        title: titled('tasks'),
        notes,
        columns: [
          { header: L('Key') },
          { header: L('Title'), wrap: true },
          { header: L('Project') },
          { header: L('Status') },
          { header: L('Priority') },
          { header: L('Assignees'), wrap: true },
          { header: L('Guests'), wrap: true },
          { header: L('Categories'), wrap: true },
          { header: L('Due'), kind: 'date' },
          { header: L('Completed'), kind: 'datetime' },
          { header: L('Overdue') },
          { header: L('Merged from'), wrap: true },
          ...fieldCols.map((c) => c.column),
        ],
        rows: b.tasks.map((t): XlsxValue[] => [
          t.key,
          t.title,
          t.projectName,
          t.status,
          priorityLabel(t.priority, lang),
          list(t.assignees),
          list(t.guests ?? []),
          list(t.categories ?? []),
          t.dueDate ? { date: t.dueDate } : null,
          t.completedAt ? { date: wallClock(t.completedAt, meta.timeZone) } : null,
          t.overdue ? L('Yes') : '',
          t.mergedFrom?.length ? list(t.mergedFrom) : '',
          ...exportFieldCells(fieldCols, t.fields),
        ]),
      });
    }
  }
  return ar() ? withoutMarks(sheets) : sheets;
}

// ---------------------------------------------------------------------------
// PDF
// ---------------------------------------------------------------------------

/** `company` (companies): the company's name before the product's in the credit line (2+ companies), and its logo. */
export function reportPdf(b: ReportBundle, meta: ReportMeta, sections: ReportSection[] = ALL_SECTIONS, company?: PdfBrand | null, lang: Lang = 'en'): Buffer {
  W = words(lang);
  const runningTitle = `${meta.title}${meta.projectName ? ` · ${meta.projectName}` : ''}`;
  // The tasks table, laid out first: whether it needs a landscape page decides how the report starts.
  // One project chosen: its name is in the header, so the column that would repeat it gives its room to the titles.
  const oneProject = Boolean(meta.projectName);
  const withoutProject = <T,>(cells: T[]): T[] => (oneProject ? cells.filter((_, i) => i !== 2) : cells);
  const dueCol = oneProject ? 5 : 6;
  const taskCols: TableColumn[] = withoutProject<TableColumn>([{ header: L('Key'), nowrap: true }, { header: L('Title') }, { header: L('Project') }, { header: L('Status') }, { header: L('Priority') }, { header: L('Assignees') }, { header: L('Due') }, { header: L('Completed') }]);
  const shownTasks = b.tasks.slice(0, PDF_TASK_LIMIT);
  const taskRows = shownTasks.map((t) => withoutProject([
    t.key,
    [
      t.mergedFrom?.length ? (ar() ? L('{title} (merged from {keys})', { title: isolate(t.title), keys: list(t.mergedFrom) }) : `${t.title} (merged from ${t.mergedFrom.join(', ')})`) : t.title,
      // 1.24: its guests and categories under the title (the table has no room for two more columns).
      t.guests?.length ? (ar() ? L('Guests: {names}', { names: list(t.guests) }) : `Guests: ${t.guests.join(', ')}`) : '',
      t.categories?.length ? (ar() ? L('Categories: {names}', { names: list(t.categories) }) : `Categories: ${t.categories.join(', ')}`) : '',
    ]
      .filter(Boolean)
      .join('\n'),
    t.projectName,
    t.status,
    priorityLabel(t.priority, lang),
    list(t.assignees) || '—',
    t.dueDate ? (t.overdue ? (ar() ? L('{due} · Overdue', { due: day(t.dueDate) }) : `${formatDay(t.dueDate)} · Overdue`) : day(t.dueDate)) : '—',
    t.completedAt ? day(wallClock(t.completedAt, meta.timeZone).slice(0, 10)) : '—',
  ]));
  const tasksWide = sections.includes('tasks') && PdfDocument.needsLandscape(taskCols, taskRows);
  // 1.23.11: portrait (owner: documents stay portrait); a section whose table can't fit across a
  // portrait page turns landscape by itself — from the first page when it is the report's first
  // section, so page 1 is never left with its header alone. The footer: the company, "Printed … by …", the page.
  const doc = new PdfDocument({
    orientation: tasksWide && sections[0] === 'tasks' ? 'landscape' : 'portrait',
    title: runningTitle,
    runningTitle,
    footer: { company: company?.companyName ?? resolveBrand().companyName, printed: ar() ? printedLine(meta.generatedAt, meta.timeZone, meta.generatedBy, isolate, lang) : printedLine(meta.generatedAt, meta.timeZone, meta.generatedBy) },
    palette: { brand: BRAND },
    ...(company?.logo ? { logo: company.logo } : {}),
    ...(ar() ? { lang } : {}),
  });
  doc.reportHeader({ title: meta.title, subtitle: meta.projectName || L('All projects'), details: [filterSummary(meta, sections, lang)] });

  const total = b.completion.total;
  const muted: [number, number, number] = [0.42, 0.4, 0.38];
  const empty = () => doc.text(L(EMPTY), { color: muted, size: PDF_STANDARD.type.small, gap: 4 });
  /** A section heading kept on the same page as the first `keepWith` points of its content (the first one close under the header). */
  const heading = (s: ReportSection, keepWith: number) => doc.heading(L(SECTION_TITLE[s]), { topGap: s === sections[0] ? 0 : PDF_STANDARD.space.xl, keepWith });
  const DANGER = hexToRgb(OVERDUE_TONES.light.text);

  for (const section of sections) {
    if (section === 'summary') {
      const overdue = b.tasks.filter((t) => t.overdue).length;
      doc.section(() => {
        heading('summary', 60);
        doc.statTiles([
          { label: L('Total tasks'), value: String(total) },
          { label: L('Completed'), value: String(b.completion.completed), note: `${pct(b.completion.completed, total)}%`, tone: 'success' },
          { label: L('Open'), value: String(total - b.completion.completed), tone: 'muted' },
          { label: L('Overdue'), value: String(overdue), tone: overdue ? 'danger' : 'muted' },
          { label: L('On-time completion'), value: `${b.completion.onTimeRate}%`, note: L('{onTime} on time · {late} late', { onTime: b.completion.onTime, late: b.completion.late }), tone: 'brand' },
          { label: L('Activity'), value: String(b.activity?.total ?? 0), tone: 'muted' },
        ]);
        doc.keyValue(L('Average completed per week'), `${b.series.velocityPerWeek} (${day(b.series.from)} – ${day(b.series.to)})`);
      });
    } else if (section === 'status') {
      const rows = statusRows(b.status);
      const sum = rows.reduce((s, r) => s + r.count, 0);
      doc.section(() => {
        heading('status', rows.length * 14 + 4);
        if (rows.length === 0) empty();
        else doc.barList(rows.map((r) => ({ label: `${categoryLabel(r.category, lang)} · ${pct(r.count, sum)}%`, value: r.count, color: CATEGORY_COLOR[r.category] ?? BRAND })));
      });
    } else if (section === 'projects') {
      const cols: TableColumn[] = [{ header: L('Project') }, { header: L('Tasks'), align: 'right' }, { header: L('Completed'), align: 'right' }, { header: L('Overdue'), align: 'right' }, { header: L('Completion'), align: 'right' }, { header: L('Activity'), align: 'right' }];
      const rows = byName(b.projects, (p) => p.projectName).map((p) => [p.projectName, String(p.total), String(p.completed), String(p.overdue), `${p.completionPct}%`, String(p.activity ?? 0)]);
      doc.section(() => {
        heading('projects', doc.tableHeight(cols, rows, { firstRows: 2 }));
        if (rows.length === 0) empty();
        else doc.table(cols, rows, { cellColor: (r, c) => (c === 3 && rows[r]![3] !== '0' ? DANGER : null) });
      });
    } else if (section === 'workload') {
      const cols: TableColumn[] = [{ header: L('Team member') }, { header: L('Assigned'), align: 'right' }, { header: L('Completed'), align: 'right' }, { header: L('Open'), align: 'right' }, { header: L('Overdue'), align: 'right' }, { header: L('Activity'), align: 'right' }];
      const rows = byName(b.workload, (w) => w.name).map((w) => [w.name, String(w.assigned), String(w.completed), String(w.assigned - w.completed), String(w.overdue), String(w.activity ?? 0)]);
      doc.section(() => {
        heading('workload', doc.tableHeight(cols, rows, { firstRows: 2 }));
        if (rows.length === 0) empty();
        else doc.table(cols, rows, { cellColor: (r, c) => (c === 4 && rows[r]![4] !== '0' ? DANGER : null) });
      });
    } else if (section === 'trend') {
      const weekCols: TableColumn[] = [{ header: L('Week starting') }, { header: L('Completed'), align: 'right' }];
      const weekRows = b.series.velocity.map((v) => [day(v.weekStart), String(v.completed)]);
      // The chart (legend, plot and its gap: 144 pt) and the weekly table stay with the heading, on one
      // page when they fit one: the table is never left alone at the top of the next page.
      const chart = 144 + (weekRows.length ? doc.tableHeight(weekCols, weekRows) : 0);
      doc.section(() => {
        heading('trend', b.series.points.length ? chart : 40);
        if (b.series.points.length === 0) empty();
        else {
          doc.lineChart({
            labels: b.series.points.map((p) => day(p.date)),
            series: [
              { name: L('Created'), values: b.series.points.map((p) => p.created), color: '#57514C' },
              { name: L('Completed'), values: b.series.points.map((p) => p.completed), color: STATUS_TONES.DONE.light.fill },
              { name: L('Overdue'), values: b.series.points.map((p) => p.overdue), color: OVERDUE_TONES.light.fill },
            ],
          });
          if (weekRows.length > 0) doc.table(weekCols, weekRows);
        }
      });
    } else if (section === 'tasks') {
      // A table too wide for a portrait page turns its section landscape (owner, 10 Nov), then back.
      if (tasksWide) doc.orient('landscape');
      heading('tasks', doc.tableHeight(taskCols, taskRows, { firstRows: 2 }));
      if (taskRows.length === 0) empty();
      else {
        doc.table(taskCols, taskRows, { cellColor: (r, c) => (c === dueCol && shownTasks[r]!.overdue ? DANGER : null) });
        if (b.tasks.length > shownTasks.length) doc.text(L('Showing the first {shown} of {total} tasks — the Excel export lists them all.', { shown: shownTasks.length, total: b.tasks.length }), { size: PDF_STANDARD.type.small, color: muted });
      }
      if (tasksWide) doc.orient('portrait');
    }
  }
  return doc.build();
}
