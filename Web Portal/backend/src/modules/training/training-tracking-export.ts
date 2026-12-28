import { PdfDocument, PDF_STANDARD, type RGB, type StatTile, type TableColumn } from '../../lib/pdf-document';
import { buildXlsx, type XlsxSheet, type XlsxValue } from '../../lib/xlsx-writer';
import { BRAND, formatDay, printedLine, wallClock } from '../../lib/export-format';
import { words, type Lang } from '../../lib/export-i18n';
import { isolate } from '../../lib/pdf-text';
import { zonedDayKey } from '../../lib/due-date';
import { resolveBrand } from '../email/brand';
import type { TrackRow, TrackTotals, TrackUnit } from './training-types';

/**
 * Learning Hub tracking (28 Dec 2026) as files: the list with the page's filters, on every page — an Excel sheet and
 * a landscape PDF, in the reader's language. One person or one course adds the lessons done and left by module.
 */
export interface TrackingFileInput {
  scope: 'ALL' | 'COMPANIES' | 'TEAM';
  dates: 'got' | 'finished';
  totals: TrackTotals;
  rows: readonly TrackRow[];
  /** By `userId|courseId`; null: not in this file. */
  units: ReadonlyMap<string, TrackUnit[]> | null;
}
export interface TrackingFileMeta {
  generatedBy: string | null;
  timeZone: string;
  now: Date;
  filters: readonly string[];
  company?: { companyName: string | null; logo: Buffer | null } | null;
  lang?: Lang;
}

type Words = ReturnType<typeof words>;

const TITLE = 'Learning Hub tracking';
const SCOPE = { ALL: 'All people', COMPANIES: 'People in your companies', TEAM: 'Your projects’ teams' } as const;
const STATUS = { NOT_STARTED: 'Not started', IN_PROGRESS: 'In progress', COMPLETED: 'Completed' } as const;
const MUTED: RGB = [0.42, 0.4, 0.38];

export const trackingFileName = (ext: 'xlsx' | 'pdf', today: string) => `${TITLE} ${today}.${ext}`;

/** "In progress · Overdue", "In progress · Taking it again". */
export function statusWords(r: Pick<TrackRow, 'status' | 'overdue' | 'again'>, w: Words): string {
  return [w.t(STATUS[r.status]), ...(r.overdue ? [w.t('Overdue')] : []), ...(r.again === 'REVIEW' ? [w.t('Reviewing changes')] : r.again === 'RETAKE' ? [w.t('Taking it again')] : [])].join(' · ');
}
const typeWords = (r: TrackRow, w: Words) => w.t(!r.assigned ? 'Started themselves' : r.mandatory ? 'Mandatory' : 'Optional');
const linesOf = (i: TrackingFileInput, m: TrackingFileMeta, w: Words) => [w.t(SCOPE[i.scope]), ...(i.dates === 'finished' ? [w.t('Dates by: Finished the course')] : []), ...m.filters];
const unitRows = (i: TrackingFileInput, w: Words) =>
  i.rows.flatMap((r) => (i.units?.get(`${r.userId}|${r.courseId}`) ?? []).map((u) => ({ name: r.name, course: r.courseTitle, module: u.moduleTitle ?? w.t('All lessons'), done: u.done, left: u.left })));

export function buildTrackingXlsx(i: TrackingFileInput, m: TrackingFileMeta): Buffer {
  const w = words(m.lang ?? 'en');
  const t = w.t;
  const ar = w.lang === 'ar';
  const at = (iso: string | null): XlsxValue => (iso ? { date: wallClock(new Date(iso), m.timeZone) } : null);
  const notes = [...linesOf(i, m, w), ar ? printedLine(m.now, m.timeZone, m.generatedBy, undefined, 'ar') : printedLine(m.now, m.timeZone, m.generatedBy)];
  const sheets: XlsxSheet[] = [
    {
      name: t('People and courses'),
      title: t(TITLE),
      notes,
      columns: [
        { header: t('Name') },
        { header: t('Company') },
        { header: t('Department') },
        { header: t('Course') },
        { header: t('Type') },
        { header: t('Status') },
        { header: t('Progress'), kind: 'percent' },
        { header: t('Lessons done'), kind: 'integer' },
        { header: t('Lessons left'), kind: 'integer' },
        { header: t('Due'), kind: 'date' },
        { header: t('Days late'), kind: 'integer' },
        { header: t('Last activity'), kind: 'datetime' },
        { header: t('Last reminded'), kind: 'datetime' },
      ],
      rows: i.rows.map((r): XlsxValue[] => [r.name, r.companies.join(', '), r.department, r.courseTitle, typeWords(r, w), statusWords(r, w), r.progressPct, r.lessonsDone, r.lessonsLeft, r.dueDay ? { date: r.dueDay } : null, r.overdue ? r.daysLate : null, at(r.lastActivityAt), at(r.lastReminded?.at ?? null)]),
    },
  ];
  if (i.units) {
    sheets.push({
      name: t('By module'),
      title: t('Lessons by module'),
      notes,
      columns: [{ header: t('Name') }, { header: t('Course') }, { header: t('Module') }, { header: t('Lessons done'), kind: 'integer' }, { header: t('Lessons left'), kind: 'integer' }],
      rows: unitRows(i, w).map((u): XlsxValue[] => [u.name, u.course, u.module, u.done, u.left]),
    });
  }
  return buildXlsx(sheets, { title: t(TITLE), brand: BRAND, ...(ar ? { lang: 'ar' as const } : {}) }, m.now);
}

export function buildTrackingPdf(i: TrackingFileInput, m: TrackingFileMeta): Buffer {
  const w = words(m.lang ?? 'en');
  const t = w.t;
  const ar = w.lang === 'ar';
  const day = (key: string) => formatDay(key, {}, w.lang);
  const dayAt = (iso: string | null | undefined) => (iso ? day(zonedDayKey(new Date(iso), m.timeZone)) : '—');
  const doc = new PdfDocument({
    title: t(TITLE),
    runningTitle: t(TITLE),
    footer: { company: m.company?.companyName ?? resolveBrand().companyName, printed: ar ? printedLine(m.now, m.timeZone, m.generatedBy, isolate, 'ar') : printedLine(m.now, m.timeZone, m.generatedBy) },
    palette: { brand: BRAND },
    ...(m.company?.logo ? { logo: m.company.logo } : {}),
    ...(ar ? { lang: 'ar' as const } : {}),
  });
  doc.orient('landscape');
  const [first, ...rest] = linesOf(i, m, w);
  doc.reportHeader({ title: t(TITLE), subtitle: first!, details: rest });
  const tt = i.totals;
  const tiles: StatTile[] = [
    { label: t('Assigned'), value: String(tt.assigned) },
    { label: t('Not started'), value: String(tt.notStarted), tone: 'muted' },
    { label: t('In progress'), value: String(tt.inProgress), tone: 'brand' },
    { label: t('Completed'), value: String(tt.completed), tone: 'success' },
    { label: t('Overdue'), value: String(tt.overdue), tone: tt.overdue > 0 ? 'danger' : 'muted' },
    { label: t('Completion rate'), value: tt.completionRate === null ? '—' : `${tt.completionRate}%` },
  ];
  doc.statTiles(tiles);
  const table = (heading: string, cols: TableColumn[], rows: string[][], none: string) => {
    doc.heading(heading, { topGap: PDF_STANDARD.space.l, keepWith: rows.length ? doc.tableHeight(cols, rows, { firstRows: 2 }) : 20 });
    if (rows.length) doc.table(cols, rows);
    else doc.text(none, { size: PDF_STANDARD.type.small, color: MUTED });
  };
  table(
    t('People and courses'),
    [
      { header: t('Name') },
      { header: t('Company') },
      { header: t('Department') },
      { header: t('Course') },
      { header: t('Type') },
      { header: t('Status') },
      { header: t('Progress'), align: 'right', nowrap: true },
      { header: t('Lessons'), align: 'right', nowrap: true },
      { header: t('Due'), nowrap: true },
      { header: t('Last activity'), nowrap: true },
      { header: t('Last reminded'), nowrap: true },
    ],
    i.rows.map((r) => [r.name, r.companies.join(', ') || '—', r.department ?? '—', r.courseTitle, typeWords(r, w), statusWords(r, w), `${r.progressPct}%`, t('{done} of {count}', { done: r.lessonsDone, count: r.lessonsDone + r.lessonsLeft }), r.dueDay ? day(r.dueDay) : '—', dayAt(r.lastActivityAt), dayAt(r.lastReminded?.at)]),
    t('Nobody matches these filters.'),
  );
  if (i.units) {
    table(
      t('Lessons by module'),
      [{ header: t('Name') }, { header: t('Course') }, { header: t('Module') }, { header: t('Lessons done'), align: 'right', nowrap: true }, { header: t('Lessons left'), align: 'right', nowrap: true }],
      unitRows(i, w).map((u) => [u.name, u.course, u.module, String(u.done), String(u.left)]),
      t('Nobody matches these filters.'),
    );
  }
  return doc.build();
}
