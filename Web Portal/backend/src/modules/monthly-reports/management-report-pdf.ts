/**
 * Monthly reports (design §4 "Distribution", §7 "Access and figures"): a consolidated monthly management report as a
 * PDF, in the house style — the cover (the company's logo), a contents page with page numbers, the summary ("Prepared
 * with AI" when it is the AI's wording or an administrator's edit of it), KPIs at a glance, each approved project and
 * department report condensed, the month-on-month table and bars, and what is missing; "Figures as at {date}" on the
 * cover. Pure: the caller gives the content, the summary and the brand.
 *
 * The words: the labels the content stores in English (tile labels, "All companies", status words) are translated by
 * key here; what people wrote (names, field labels and answers) is printed as written. Counts only: the content has
 * no task or milestone titles and no names of people, and training and workload never reach it.
 *
 * The contents page: the document is laid out once to learn the page each section starts on, then again with those
 * numbers filled in (the contents page has one line per section either way, so nothing moves).
 */
import { PdfDocument, type StatTile } from '../../lib/pdf-document';
import { BRAND, formatDateTime, formatDay, printedLine } from '../../lib/export-format';
import { isolate } from '../../lib/pdf-text';
import { translateText, translator } from '../../lib/server-i18n';
import type { Translator } from '../../lib/i18n-core';
import { resolveBrand } from '../email/brand';
import { ALL_SCOPE, type Condensed, type ManagementContent } from './consolidate';
import type { HealthRag } from './report-figures';
import type { ReportStatusValue, TemplateLang } from './report-store';
import { monthName } from './report-words';
import { SUMMARY_PARTS, STATUS_WORD, type ManagementSummary, type SummaryPart } from './summary-ai';

export interface ManagementPdfMeta {
  /** The language the PDF is made in (the report's summary language). */
  lang: TemplateLang;
  /** The company printed in the footer (null: the site's). */
  companyName: string | null;
  /** The company's logo as the PDF can print it (null: the built-in one). */
  logo: Buffer | null;
  /** When this version was built. */
  builtAt: Date;
  version: number;
  /** The day the figures are as at ('YYYY-MM-DD'). */
  figuresAt: string;
  /** "Prepared with AI". */
  aiMarked: boolean;
  /** The site's time zone, for the build time (default UTC). */
  timeZone?: string;
}

export type PdfSectionKey = 'summary' | 'kpis' | 'projects' | 'departments' | 'monthOnMonth' | 'missing';

/** The sections after the cover and the contents page, in order, with their English titles (catalog keys, context mrPdf). */
export const PDF_SECTIONS: ReadonlyArray<{ key: PdfSectionKey; title: string }> = [
  { key: 'summary', title: 'Summary' },
  { key: 'kpis', title: 'KPIs at a glance' },
  { key: 'projects', title: 'Projects' },
  { key: 'departments', title: 'Departments' },
  { key: 'monthOnMonth', title: 'Month on month' },
  { key: 'missing', title: 'What is missing' },
];

const PART_TITLE: Record<SummaryPart, string> = {
  highlights: 'Highlights',
  challenges: 'Challenges',
  risks: 'Risks',
  delays: 'Delays',
  recommendations: 'Recommendations',
};

const RAG_WORD: Record<HealthRag, string> = { GREEN: 'On track', AMBER: 'At risk', RED: 'In trouble' };

const CTX = 'mrPdf';

/** Words in the PDF's language. */
function wordsOf(lang: TemplateLang) {
  const tr: Translator = translator(lang);
  return {
    lang,
    /** One of this file's own words (catalog context mrPdf). */
    w: (text: string, vars?: Record<string, string | number>) => tr.t(text, vars, CTX),
    /** A label the content stores in English (a tile's), translated by key. */
    tile: (label: string) => tr.t(label, undefined, 'mrTile'),
    status: (s: ReportStatusValue) => tr.t(STATUS_WORD[s] ?? s, undefined, 'mrStatus'),
    /** A neutral, count-only sentence the figures carry (a risk, a health reason): the catalog's pattern. */
    sentence: (text: string) => translateText(text, lang),
    day: (key: string) => formatDay(key, {}, lang) || key,
    /** People's words (names, labels, answers): kept as written, isolated so they keep their own direction. */
    own: (text: string) => (lang === 'ar' ? isolate(text) : text),
  };
}
type Words = ReturnType<typeof wordsOf>;

const num = (n: number | null | undefined): string => (n === null || n === undefined ? '—' : String(Math.round(n * 100) / 100));
const signed = (n: number | null): string => (n === null ? '—' : n > 0 ? `+${num(n)}` : num(n));

/** The scope's name: "All companies" translated, a company's name as it is. */
const scopeName = (c: ManagementContent, W: Words) => (c.cover.scopeKey === ALL_SCOPE ? translator(W.lang).t('All companies') : c.cover.scopeName);

function render(content: ManagementContent, summary: ManagementSummary | null, meta: ManagementPdfMeta, pageNumbers: Partial<Record<PdfSectionKey, number>> | null) {
  const W = wordsOf(meta.lang);
  const dir = meta.lang === 'ar' ? ({ direction: 'rtl' } as const) : {};
  const tz = meta.timeZone ?? 'UTC';
  const scope = scopeName(content, W);
  const month = monthName(content.cover.month, meta.lang);
  const title = W.w('{scope} management report', { scope });
  const doc = new PdfDocument({
    orientation: 'portrait',
    title: `${title} — ${month}`,
    runningTitle: `${title} — ${month}`,
    footer: {
      company: meta.companyName ?? resolveBrand().companyName,
      printed: meta.lang === 'ar' ? printedLine(meta.builtAt, tz, null, isolate, 'ar') : printedLine(meta.builtAt, tz),
    },
    palette: { brand: BRAND },
    ...(meta.logo ? { logo: meta.logo } : {}),
    ...(meta.lang === 'ar' ? { lang: 'ar' as const } : {}),
  });
  const pages: Partial<Record<PdfSectionKey, number>> = {};
  const section = (key: PdfSectionKey) => {
    doc.heading(W.w(PDF_SECTIONS.find((s) => s.key === key)!.title), { topGap: 14 });
    pages[key] = doc.pageCount;
  };

  // ── The cover ───────────────────────────────────────────────────────────────────────────────
  const c = content.cover;
  doc.reportHeader({
    title,
    subtitle: month,
    details: [
      W.w('Version {version}', { version: meta.version }),
      W.w('Built {when}', { when: formatDateTime(meta.builtAt, tz, meta.lang) }),
      W.w('Figures as at {date}', { date: W.day(meta.figuresAt) }),
    ],
  });
  doc.statTiles([
    { label: W.w('Reports'), value: String(c.reports), tone: 'muted' },
    { label: W.w('Approved'), value: String(c.approved), tone: 'success' },
    { label: W.w('Missing or not approved'), value: String(c.missing), tone: c.missing ? 'warning' : 'muted' },
  ]);
  doc.text(W.w('{approved} of {reports} reports approved. Only approved reports are included; the others are listed under "What is missing".', { approved: c.approved, reports: c.reports }), { gap: 6, ...dir });
  doc.text(W.w('For the people on this report’s distribution list. The automatic figures are counts only.'), { size: 8, ...dir });
  doc.pageBreak();

  // ── The contents page ───────────────────────────────────────────────────────────────────────
  doc.heading(W.w('Contents'), { topGap: 0 });
  doc.table(
    [{ header: W.w('Section') }, { header: W.w('Page'), align: 'right', nowrap: true }],
    PDF_SECTIONS.map((s) => [W.w(s.title), pageNumbers?.[s.key] !== undefined ? String(pageNumbers[s.key]) : '0']),
    { wide: 0 },
  );
  doc.pageBreak();

  // ── The summary ─────────────────────────────────────────────────────────────────────────────
  section('summary');
  if (meta.aiMarked) doc.text(W.w('Prepared with AI. Checked against the figures: every number and every project named comes from the approved reports.'), { size: 8, gap: 4, ...dir });
  const parts = summary ? SUMMARY_PARTS.filter((p) => (summary[p] ?? []).length) : [];
  if (!parts.length) doc.text(W.w('No summary.'), dir);
  for (const p of parts) {
    doc.subheading(W.w(PART_TITLE[p]));
    for (const item of summary![p]) doc.bullet(item.text, dir);
  }

  // ── KPIs at a glance ────────────────────────────────────────────────────────────────────────
  section('kpis');
  const tiles: StatTile[] = content.kpis.map((t) => ({ label: W.tile(t.label), value: String(t.value), tone: 'brand' }));
  for (let i = 0; i < tiles.length; i += 4) doc.statTiles(tiles.slice(i, i + 4)).spacer(4);
  doc.text(W.w('Totals over the approved project reports, each project counted once.'), { size: 8, ...dir });

  // ── Projects and departments ────────────────────────────────────────────────────────────────
  section('projects');
  if (!content.projects.length) doc.text(W.w('No approved project reports.'), dir);
  for (const r of content.projects) condensedBlock(doc, r, W, dir);
  section('departments');
  if (!content.departments.length) doc.text(W.w('No approved department reports.'), dir);
  for (const r of content.departments) condensedBlock(doc, r, W, dir);

  // ── Month on month ──────────────────────────────────────────────────────────────────────────
  section('monthOnMonth');
  doc.table(
    [{ header: W.w('Figure') }, { header: W.w('This month'), align: 'right', nowrap: true }, { header: W.w('Last month'), align: 'right', nowrap: true }, { header: W.w('Change'), align: 'right', nowrap: true }],
    content.monthOnMonth.map((r) => [W.tile(r.label), num(r.now), num(r.last), signed(r.change)]),
    { wide: 0 },
  );
  const bars = content.monthOnMonth.filter((r) => r.key !== 'projects' && r.key !== 'departments');
  if (bars.some((r) => r.now > 0)) {
    doc.subheading(W.w('This month'));
    doc.barList(bars.map((r) => ({ label: W.tile(r.label), value: r.now })));
  }

  // ── What is missing ─────────────────────────────────────────────────────────────────────────
  section('missing');
  if (!content.missing.length) doc.text(W.w('Every report of the month is approved.'), dir);
  else
    doc.table(
      [{ header: W.w('Project or department') }, { header: W.w('Status'), nowrap: true }, { header: W.w('Due'), nowrap: true }, { header: W.w('Overdue'), nowrap: true }],
      content.missing.map((m) => [W.own(m.target.name), W.status(m.status), W.day(m.dueOn), m.overdue ? W.w('Yes') : '']),
      { wide: 0 },
    );

  return { pdf: doc.build(), pages: pages as Record<PdfSectionKey, number> };
}

/** One approved report, condensed: its numbers against last month, its key figures, its risks and project KPIs, its texts. */
function condensedBlock(doc: PdfDocument, r: Condensed, W: Words, dir: { direction?: 'rtl' }) {
  doc.subheading(W.own(r.name), { keepWith: 60 });
  if (r.approvedAt) doc.text(W.w('Approved; figures as at {date}', { date: W.day(r.approvedAt.slice(0, 10)) }), { size: 8, gap: 2, ...dir });
  if (r.numbers.length)
    doc.table(
      [{ header: W.w('Field') }, { header: W.w('This month'), align: 'right', nowrap: true }, { header: W.w('Last month'), align: 'right', nowrap: true }, { header: W.w('Change'), align: 'right', nowrap: true }, { header: W.w('Target'), align: 'right', nowrap: true }],
      r.numbers.map((n) => [W.own(n.label), num(n.value), num(n.last), signed(n.change), num(n.target)]),
      { wide: 0 },
    );
  const f = r.figures;
  if (f) {
    const health = f.health.rag ? W.w(RAG_WORD[f.health.rag]) : f.health.counts ? W.w('{green} on track · {amber} at risk · {red} in trouble', { green: f.health.counts.GREEN, amber: f.health.counts.AMBER, red: f.health.counts.RED }) : '—';
    doc.table(
      [{ header: W.w('Figure') }, { header: W.w('Value'), align: 'right', nowrap: true }],
      [
        ...(typeof f.projects === 'number' ? [[W.tile('Project reports'), String(f.projects)]] : []),
        [W.tile('Tasks opened'), String(f.tasks.opened)],
        [W.tile('Tasks finished'), String(f.tasks.finished)],
        [W.tile('Tasks overdue'), String(f.tasks.overdue)],
        [W.tile('Milestones due'), String(f.milestones.due)],
        [W.tile('Milestones finished'), String(f.milestones.finished)],
        [W.tile('Meetings held'), String(f.meetings.held)],
        [W.tile('Open meeting actions'), String(f.meetings.openActions)],
        [W.tile('Inspections done'), String(f.inspections.done)],
        [W.tile('Failed inspection items'), String(f.inspections.failedItems)],
        [W.w('Health'), health],
      ],
      { wide: 0 },
    );
    if (f.risks.length) {
      doc.text(W.w('Risks'), { bold: true, gap: 2, ...dir });
      for (const risk of f.risks) doc.bullet(W.sentence(risk.text), dir);
    }
    if (f.projectKpis.length)
      doc.table(
        [{ header: W.w('Project KPI') }, { header: W.w('Value'), align: 'right', nowrap: true }, { header: W.w('Target'), align: 'right', nowrap: true }],
        f.projectKpis.map((k) => [W.own(`${k.name}${k.unit ? ` (${k.unit})` : ''}`), num(k.value), num(k.target)]),
        { wide: 0 },
      );
  }
  for (const t of r.texts) {
    doc.text(W.own(t.label), { bold: true, gap: 2 });
    doc.text(t.cut ? `${t.text}…` : t.text, { gap: 6 });
  }
}

/** The PDF and the page each section starts on (laid out twice: the second time with the contents page's numbers). */
export function layoutManagementReportPdf(content: ManagementContent, summary: ManagementSummary | null, meta: ManagementPdfMeta): { pdf: Buffer; pages: Record<PdfSectionKey, number> } {
  let out = render(content, summary, meta, null);
  for (let i = 0; i < 3; i++) {
    const next = render(content, summary, meta, out.pages);
    const same = PDF_SECTIONS.every((s) => next.pages[s.key] === out.pages[s.key]);
    out = next;
    if (same) break;
  }
  return out;
}

export function managementReportPdf(content: ManagementContent, summary: ManagementSummary | null, meta: ManagementPdfMeta): Buffer {
  return layoutManagementReportPdf(content, summary, meta).pdf;
}
