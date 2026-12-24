/**
 * Project KPIs as files: the project KPI PDF (one page per project, the 1.23.11 PDF standard — the
 * Management page's PDF is the same page for each project in its table) and Excel workbooks (a project's
 * KPIs with their trend and its own KPIs; the Management KPI table).
 *
 * Arabic version (Dec 2026): each file is in the language of the person who downloads it (`meta.lang`). The KPI
 * words that come from the shared kpi-format (also the website's copy) and the service are said again here in
 * Arabic; English goes through the same code as before, so English files are unchanged.
 */
import { PdfDocument, PDF_STANDARD, type RGB, type StatTile, type TableColumn } from '../../lib/pdf-document';
import { buildXlsx, type XlsxColumn, type XlsxKind, type XlsxSheet, type XlsxValue } from '../../lib/xlsx-writer';
import { BRAND, formatDay, printedLine, slugPart } from '../../lib/export-format';
import { words, type Lang } from '../../lib/export-i18n';
import { isolate } from '../../lib/pdf-text';
import { HEALTH_TONES } from '../../lib/colour-scheme';
import { resolveBrand } from '../email/brand';
import type { PdfBrand } from '../companies/company-branding';
import { METRIC, type Light, type Period, type Unit } from './kpi-defs';
import { formatCustomValue, formatKpiTarget, formatKpiValue } from './kpi-format';
import type { CustomKpiView, KpiTile, ManagementKpis, ProjectKpis } from './kpi-service';

const rgbOf = (hex: string): RGB => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as unknown as RGB;
const LIGHT_COLOR: Record<Light, RGB | null> = {
  green: rgbOf(HEALTH_TONES.ON_TRACK.light.text),
  amber: rgbOf(HEALTH_TONES.AT_RISK.light.text),
  red: rgbOf(HEALTH_TONES.LATE.light.text),
  none: null,
  nodata: null,
};
const LIGHT_TONE: Record<Light, StatTile['tone']> = { green: 'success', amber: 'warning', red: 'danger', none: 'muted', nodata: 'muted' };
const MUTED: RGB = [0.42, 0.4, 0.38];

/** The words of the file being built (set at the start of each builder, which run synchronously). */
let W = words('en');
const AR = () => W.lang === 'ar';
const t = (text: string, vars?: Record<string, string | number>) => W.t(text, vars);

/** A figure in Arabic (kpi-format's words, said again): "85%", "2.3 أيام عمل", "متأخر بنسبة 8%". */
function arValue(metric: string, unit: Unit, value: number | null): string {
  if (value === null || !Number.isFinite(value)) return '—';
  if (metric === 'progress') {
    if (value === 100) return t('On plan');
    return value > 100 ? t('Ahead by {pct}%', { pct: value - 100 }) : t('Behind by {pct}%', { pct: 100 - value });
  }
  switch (unit) {
    case 'percent':
      return `${value}%`;
    case 'days':
      return W.plural(value, { one: '{count} working day', other: '{count} working days' });
    case 'hours':
      return W.plural(value, { one: '{count} working hour', other: '{count} working hours' });
    case 'tasks':
      return W.plural(value, { one: '{count} task', other: '{count} tasks' });
    case 'perWeek':
      return t('{count} a week', { count: value });
    case 'items':
      return W.plural(value, { one: '{count} item', other: '{count} items' });
  }
}

function arTarget(metric: string, unit: Unit, direction: 'higher' | 'lower', target: number | null): string {
  if (target === null) return t('No target');
  if (metric === 'progress') return target === 100 ? t('On plan or ahead') : t('At least {pct}% of plan', { pct: target });
  const value = arValue(metric, unit, target);
  return direction === 'higher' ? t('At least {value}', { value }) : t('At most {value}', { value });
}

const valueOf = (k: Pick<KpiTile, 'metric' | 'unit' | 'value'>) => (AR() ? arValue(k.metric, k.unit, k.value) : formatKpiValue(k.metric, k.unit, k.value));
const targetOf = (k: Pick<KpiTile, 'metric' | 'unit' | 'direction' | 'target'>) => (AR() ? arTarget(k.metric, k.unit, k.direction, k.target) : formatKpiTarget(k.metric, k.unit, k.direction, k.target));
/** A light's words ("On target", "Close" …) and a KPI's name: the catalogue's English words, translated. */
const lightText = (s: string) => (AR() && s ? t(s) : s);
const kpiName = (label: string) => (AR() ? t(label) : label);
const lightWord = (k: { light: Light; words: string }) => (k.light === 'green' || k.light === 'amber' || k.light === 'red' ? `•\u00a0${lightText(k.words)}` : lightText(k.words) || '—');

/** The month's name alone in Arabic ("نوفمبر"). */
const arMonth = (month: string) => formatDay(`${month.slice(0, 7)}-01`, { year: false }, 'ar').replace(/^\d+ /, '');

/** kpi-defs' rangeWords in Arabic: "1–11 نوفمبر 2026", "1 أكتوبر – 11 نوفمبر 2026". */
function arRange(from: string, to: string): string {
  if (from === to) return formatDay(from, {}, 'ar');
  if (from.slice(0, 7) === to.slice(0, 7)) return `${Number(from.slice(8))}–${formatDay(to, {}, 'ar')}`;
  if (from.slice(0, 4) === to.slice(0, 4)) return `${formatDay(from, { year: false }, 'ar')} – ${formatDay(to, {}, 'ar')}`;
  return `${formatDay(from, {}, 'ar')} – ${formatDay(to, {}, 'ar')}`;
}

/** The period's words ("This month (1–11 Nov 2026)"), in the file's language. */
function periodWords(p: Period): string {
  if (!AR()) return p.label;
  if (p.kind === 'week') return t('This week ({range})', { range: arRange(p.from, p.to) });
  if (p.kind === 'month') return t('This month ({range})', { range: arRange(p.from, p.to) });
  if (p.kind === 'quarter') return t('This quarter ({range})', { range: arRange(p.from, p.to) });
  return arRange(p.from, p.end);
}

/** A trend column's name: "Nov" / "Nov 2025" (months) or "3 Nov" (weeks), in the file's language. */
function pointWords(p: { key: string; label: string }, kind: 'month' | 'week', today: string): string {
  if (!AR()) return p.label;
  if (kind === 'week') return formatDay(p.key, { year: false }, 'ar');
  return p.key.slice(0, 4) === today.slice(0, 4) ? arMonth(p.key) : `${arMonth(p.key)} ${p.key.slice(0, 4)}`;
}

/** The service's line under a KPI (Excel's Details column), in Arabic: each of its fixed sentences, said again. */
function detailWords(detail: string | null): string {
  if (!detail || !AR()) return detail ?? '';
  const n = (s: string) => Number(s);
  const rules: Array<[RegExp, (m: RegExpExecArray) => string]> = [
    [/^(\d+) of (\d+) tasks? finished on time$/, (m) => W.plural(n(m[2]!), { one: '{done} of {count} task finished on time', other: '{done} of {count} tasks finished on time' }, { done: n(m[1]!) })],
    [/^(\d+) of (\d+) open tasks? with a due day$/, (m) => W.plural(n(m[2]!), { one: '{late} of {count} open task with a due day', other: '{late} of {count} open tasks with a due day' }, { late: n(m[1]!) })],
    [/^(\d+) tasks? finished late$/, (m) => W.plural(n(m[1]!), { one: '{count} task finished late', other: '{count} tasks finished late' })],
    [/^(\d+) tasks? finished$/, (m) => W.plural(n(m[1]!), { one: '{count} task finished', other: '{count} tasks finished' })],
    [/^(\d+) decisions?$/, (m) => W.plural(n(m[1]!), { one: '{count} decision', other: '{count} decisions' })],
    [/^Oldest (\d+) days?$/, (m) => W.plural(n(m[1]!), { one: 'Oldest {count} day', other: 'Oldest {count} days' })],
    [/^(\d+)% done · (\d+)% of the time used$/, (m) => t('{done}% done · {used}% of the time used', { done: n(m[1]!), used: n(m[2]!) })],
  ];
  for (const [re, say] of rules) {
    const m = re.exec(detail);
    if (m) return say(m);
  }
  return t(detail);
}

/** "Printed … by …" in the file's language (an Arabic file keeps a Latin name in its place). */
const printed = (at: Date, timeZone: string, by: string | null, pdf = true) => (AR() ? printedLine(at, timeZone, by, pdf ? isolate : undefined, 'ar') : printedLine(at, timeZone, by));

/** project-kpis-<code>-<day>.pdf / .xlsx */
export function projectKpiFileName(k: Pick<ProjectKpis, 'project' | 'today'>, ext: 'pdf' | 'xlsx'): string {
  return `${['project-kpis', slugPart(k.project.code), k.today].filter(Boolean).join('-')}.${ext}`;
}

export function managementKpiFileName(k: Pick<ManagementKpis, 'today'>, ext: 'pdf' | 'xlsx'): string {
  return `management-kpis-${k.today}.${ext}`;
}

/** One project's page: the KPIs as tiles, then a table with the targets, lights and trend, then its own KPIs. */
function projectPage(doc: PdfDocument, k: ProjectKpis, first: boolean): void {
  if (!first) doc.keepTogether(100_000);
  if (first) doc.reportHeader({ title: t('Project KPIs'), subtitle: `${k.project.name} (${k.project.code})`, details: [periodWords(k.period)] });
  else {
    doc.heading(`${k.project.name} (${k.project.code})`, { topGap: 0, keepWith: 200 });
    doc.text(periodWords(k.period), { size: PDF_STANDARD.type.small, color: MUTED, gap: 4 });
  }
  projectFigures(doc, k);
}

/** The project's KPIs under a heading the caller has drawn: part of the whole project's PDF (project-export). */
export function drawProjectKpis(doc: PdfDocument, k: ProjectKpis, lang: Lang): void {
  W = words(lang);
  doc.text(periodWords(k.period), { size: PDF_STANDARD.type.small, color: MUTED, gap: 4 });
  projectFigures(doc, k, true);
}

/** The tiles, the table and the project's own KPIs; `inside` another document's section, its headings are subheadings. */
function projectFigures(doc: PdfDocument, k: ProjectKpis, inside = false): void {
  const heading = (text: string, keepWith: number) => (inside ? doc.subheading(text, { keepWith }) : doc.heading(text, { topGap: PDF_STANDARD.space.l, keepWith }));
  const tiles = k.tiles.map((x): StatTile => ({ label: kpiName(x.label), value: valueOf(x), ...(x.target !== null ? { note: lightText(x.words) } : {}), tone: LIGHT_TONE[x.light] }));
  doc.statTiles(tiles.slice(0, 4));
  doc.statTiles(tiles.slice(4));

  const labels = k.trend.points.map((p) => `${pointWords(p, k.trend.kind, k.today)}${p.rebuilt ? '*' : ''}`);
  const cols: TableColumn[] = [{ header: t('KPI') }, { header: t('Now'), align: 'right', nowrap: true }, { header: W.t('Target', undefined, 'kpi'), nowrap: true }, { header: t('Light'), nowrap: true }, ...labels.map((l) => ({ header: l, align: 'right' as const, nowrap: true }))];
  const rows = k.tiles.map((x) => [kpiName(x.label), valueOf(x), targetOf(x), lightWord(x), ...x.trend.map((v) => (v === null ? '—' : shortValue(x.metric, x.unit, v)))]);
  heading(k.trend.kind === 'week' ? t('Last 12 weeks') : t('Last 6 months'), doc.tableHeight(cols, rows, { firstRows: 2 }));
  doc.table(cols, rows, { cellColor: (r, c) => (c === 3 ? LIGHT_COLOR[k.tiles[r]!.light] : null) });
  if (k.trend.points.some((p) => p.rebuilt)) doc.text(t('* Worked out from task dates and history when the KPIs started (best effort).'), { size: PDF_STANDARD.type.small, color: MUTED, gap: 3 });
  if (k.custom.length) {
    const months = k.custom[0]!.values.map((v) => v.month);
    const ccols: TableColumn[] = [{ header: t('Own KPI') }, { header: W.t('Target', undefined, 'kpi'), nowrap: true }, { header: t('Light'), nowrap: true }, ...months.map((m) => ({ header: monthShort(m), align: 'right' as const, nowrap: true }))];
    const crows = k.custom.map((c) => [`${c.name}${c.unit ? ` (${c.unit})` : ''}`, customTarget(c), lightWord(c), ...c.values.map((v) => formatCustomValue(v.value, c.unit === '%' ? '%' : ''))]);
    heading(t('The project’s own KPIs'), doc.tableHeight(ccols, crows, { firstRows: 2 }));
    doc.table(ccols, crows, { cellColor: (r, c) => (c === 2 ? LIGHT_COLOR[k.custom[r]!.light] : null) });
  }
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const monthShort = (m: string) => (AR() ? arMonth(m) : MONTHS[Number(m.slice(5, 7)) - 1]!);

/** A trend cell: just the number and its sign ("85%", "2.3", "Ahead 5%"). */
function shortValue(metric: string, unit: Unit, v: number): string {
  if (metric === 'progress') return v === 100 ? t('On plan') : v > 100 ? `+${v - 100}%` : `−${100 - v}%`;
  return unit === 'percent' ? `${v}%` : String(v);
}

function customTarget(c: CustomKpiView): string {
  if (c.target === null) return t('No target');
  const value = formatCustomValue(c.target, c.unit);
  return AR() ? (c.direction === 'HIGHER' ? t('At least {value}', { value }) : t('At most {value}', { value })) : `${c.direction === 'HIGHER' ? 'At least' : 'At most'} ${value}`;
}

function newDoc(title: string, meta: { generatedAt: string; timeZone: string; generatedBy: string | null; company?: PdfBrand | null }): PdfDocument {
  return new PdfDocument({
    title,
    runningTitle: title,
    footer: { company: meta.company?.companyName ?? resolveBrand().companyName, printed: printed(new Date(meta.generatedAt), meta.timeZone, meta.generatedBy) },
    palette: { brand: BRAND },
    ...(meta.company?.logo ? { logo: meta.company.logo } : {}),
    ...(AR() ? { lang: 'ar' as const } : {}),
  });
}

/** A project's KPI PDF: one page. */
export function buildProjectKpiPdf(k: ProjectKpis, meta: { generatedBy: string | null; company?: PdfBrand | null; lang?: Lang }): Buffer {
  W = words(meta.lang ?? 'en');
  const doc = newDoc(t('Project KPIs'), { generatedAt: k.generatedAt, timeZone: k.timeZone, ...meta });
  projectPage(doc, k, true);
  return doc.build();
}

/** The Management page's KPI PDF: the table first, then one page per project. */
export function buildManagementKpiPdf(table: ManagementKpis, pages: ProjectKpis[], meta: { generatedBy: string | null; company?: PdfBrand | null; lang?: Lang }): Buffer {
  W = words(meta.lang ?? 'en');
  const doc = newDoc(t('Project KPIs'), { generatedAt: table.generatedAt, timeZone: table.timeZone, ...meta });
  doc.reportHeader({ title: t('Project KPIs'), subtitle: table.scope === 'ALL' ? t('All projects') : t('Projects you run'), details: [periodWords(table.period)] });
  const cols: TableColumn[] = [{ header: t('Project') }, ...table.metrics.map((m) => ({ header: kpiName(m.label), align: 'right' as const }))];
  const rows = table.rows.map((r) => [`${r.project.name} (${r.project.code})`, ...table.metrics.map((m) => valueOf({ metric: m.metric, unit: m.unit, value: r.figures[m.metric]?.value ?? null }))]);
  if (rows.length === 0) doc.text(t('No projects match these filters.'), { size: PDF_STANDARD.type.small, color: MUTED });
  else {
    const wide = PdfDocument.needsLandscape(cols, rows);
    if (wide) doc.orient('landscape');
    doc.table(cols, rows, { cellColor: (r, c) => (c > 0 ? LIGHT_COLOR[table.rows[r]!.figures[table.metrics[c - 1]!.metric]!.light] : null) });
    if (wide) doc.orient('portrait');
  }
  pages.forEach((p) => projectPage(doc, p, false));
  return doc.build();
}

const KIND: Record<Unit, XlsxKind> = { percent: 'percent', days: 'number', hours: 'number', tasks: 'integer', perWeek: 'number', items: 'integer' };
const unitWord: Record<Unit, string> = { percent: '%', days: 'working days', hours: 'working hours', tasks: 'tasks', perWeek: 'a week', items: 'items' };
const unitText = (u: Unit) => (AR() && u !== 'percent' ? W.t(unitWord[u], undefined, 'unit') : unitWord[u]);

/** A project's KPIs as an Excel workbook: the KPIs with their trend, and its own KPIs by month. */
export function buildProjectKpiXlsx(k: ProjectKpis, meta: { generatedBy: string | null; lang?: Lang }): Buffer {
  W = words(meta.lang ?? 'en');
  const lang = W.lang;
  const notes = [`${k.project.name} (${k.project.code}) · ${periodWords(k.period)}`, printed(new Date(k.generatedAt), k.timeZone, meta.generatedBy, false)];
  const labels = k.trend.points.map((p) => (AR() ? (p.rebuilt ? t('{label} (rebuilt)', { label: pointWords(p, k.trend.kind, k.today) }) : pointWords(p, k.trend.kind, k.today)) : `${p.label}${p.rebuilt ? ' (rebuilt)' : ''}`));
  const kpis: XlsxSheet = {
    name: t('KPIs'),
    title: t('Project KPIs'),
    notes,
    columns: [{ header: t('KPI') }, { header: t('Value'), kind: 'number' }, { header: t('Unit') }, { header: t('Shown as') }, { header: W.t('Target', undefined, 'kpi') }, { header: t('Light') }, { header: t('Details'), wrap: true }, ...labels.map((l): XlsxColumn => ({ header: l, kind: 'number' }))],
    rows: k.tiles.map((x): XlsxValue[] => [kpiName(x.label), x.value, unitText(x.unit), valueOf(x), targetOf(x), lightText(x.words) || '—', detailWords(x.detail), ...x.trend]),
  };
  const months = k.custom[0]?.values.map((v) => v.month) ?? [];
  const own: XlsxSheet = {
    name: t('Own KPIs'),
    title: t('The project’s own KPIs'),
    notes,
    columns: [{ header: t('KPI') }, { header: t('Unit') }, { header: t('Better') }, { header: W.t('Target', undefined, 'kpi'), kind: 'number' }, { header: t('Light') }, ...months.map((m): XlsxColumn => ({ header: m, kind: 'number' })), { header: t('Notes'), wrap: true }],
    rows: k.custom.map((c): XlsxValue[] => [
      c.name,
      c.unit,
      c.direction === 'HIGHER' ? t('Higher') : t('Lower'),
      c.target,
      lightText(c.words),
      ...c.values.map((v) => v.value),
      c.values.filter((v) => v.note).map((v) => `${v.month}: ${v.note}`).join(AR() ? '؛ ' : '; '),
    ]),
  };
  return buildXlsx([kpis, own], { title: t('{code} KPIs', { code: k.project.code }), brand: BRAND, ...(lang === 'ar' ? { lang } : {}) }, new Date(k.generatedAt));
}

/** The Management KPI table as an Excel sheet: a number and a light per KPI. */
export function buildManagementKpiXlsx(table: ManagementKpis, meta: { generatedBy: string | null; lang?: Lang }): Buffer {
  W = words(meta.lang ?? 'en');
  const lang = W.lang;
  const columns: XlsxColumn[] = [{ header: t('Project') }, { header: t('Code') }, { header: t('Owner') }];
  for (const m of table.metrics) {
    const name = kpiName(m.label);
    const plain = m.unit === 'percent' && m.metric !== 'progress';
    columns.push(
      { header: AR() ? (plain ? name : t('{kpi} ({unit})', { kpi: name, unit: unitText(m.unit) })) : `${m.label}${plain ? '' : ` (${unitWord[m.unit]})`}`, kind: m.metric === 'progress' ? 'percent' : KIND[m.unit] },
      { header: AR() ? t('{kpi}: light', { kpi: name }) : `${m.label}: light` },
    );
  }
  const rows = table.rows.map((r): XlsxValue[] => [r.project.name, r.project.code, r.owner?.name ?? '', ...table.metrics.flatMap((m) => [r.figures[m.metric]?.value ?? null, lightText(r.figures[m.metric]?.words ?? '')])]);
  const scope = table.scope === 'ALL' ? t('All projects') : t('Projects you run');
  const sheet: XlsxSheet = { name: t('Project KPIs'), title: t('Project KPIs'), notes: [`${scope} · ${periodWords(table.period)}`, printed(new Date(table.generatedAt), table.timeZone, meta.generatedBy, false)], columns, rows };
  return buildXlsx([sheet], { title: t('Project KPIs'), brand: BRAND, ...(lang === 'ar' ? { lang } : {}) }, new Date(table.generatedAt));
}

/** "1 Nov 2026" helper for callers. */
export const dayWords = (d: string) => formatDay(d);
export const metricLabel = (m: string) => METRIC[m as keyof typeof METRIC]?.label ?? m;

/**
 * Arabic version: the KPI words in Arabic for another Arabic PDF (the Workspace "My performance" PDF), said as this
 * file says them. Each runs with this file's words set to Arabic for that one call.
 */
function inArabic<T>(fn: () => T): T {
  const before = W;
  W = words('ar');
  try {
    return fn();
  } finally {
    W = before;
  }
}
export const arabicKpiWords = {
  value: (metric: string, unit: Unit, value: number | null): string => inArabic(() => arValue(metric, unit, value)),
  target: (metric: string, unit: Unit, direction: 'higher' | 'lower', target: number | null): string => inArabic(() => arTarget(metric, unit, direction, target)),
  name: (label: string): string => inArabic(() => kpiName(label)),
  light: (words: string): string => inArabic(() => lightText(words)),
  period: (p: Period): string => inArabic(() => periodWords(p)),
  point: (p: { key: string; label: string }, kind: 'month' | 'week', today: string): string => inArabic(() => pointWords(p, kind, today)),
};
