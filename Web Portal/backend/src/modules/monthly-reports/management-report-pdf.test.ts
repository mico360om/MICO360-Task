import { describe, it, expect } from 'vitest';
import { readPdfText } from '../../lib/pdf-read-text';
import { TILE_KEYS, TILE_LABELS, type Condensed, type ManagementContent } from './consolidate';
import { layoutManagementReportPdf, managementReportPdf, PDF_SECTIONS, type ManagementPdfMeta } from './management-report-pdf';
import type { ManagementSummary } from './summary-ai';

const LONG = 'Level 3 slab poured and the façade survey finished; the next pour waits for the crane inspection. '.repeat(6).trim();

const condensed = (i: number, kind: 'PROJECT' | 'DEPARTMENT'): Condensed => ({
  reportId: `r${kind}${i}`,
  targetKey: `${kind === 'PROJECT' ? 'project' : 'department'}:t${i}`,
  kind,
  id: `t${i}`,
  name: kind === 'PROJECT' ? `Contoso Tower ${i}` : `Fabrikam Engineering ${i}`,
  status: 'APPROVED',
  version: 2,
  reopenCount: 0,
  approvedAt: '2027-04-03T05:00:00.000Z',
  numbers: [
    { fieldId: 'f_rev', label: 'Revenue', type: 'MONEY', value: 1200 + i, last: 1000, target: 1100, better: 'HIGHER', rag: 'green', change: 200 + i, arrow: 'up', good: true },
    { fieldId: 'f_inc', label: 'Incidents', type: 'NUMBER', value: 1, last: null, target: null, better: 'LOWER', rag: null, change: null, arrow: null, good: null },
  ],
  texts: [{ fieldId: 'f_done', label: 'What was achieved', text: LONG, cut: true }],
  figures: {
    tasks: { opened: 4, finished: 5, overdue: 1, onTimePct: 80 },
    milestones: { due: 2, finished: 1 },
    health: kind === 'PROJECT' ? { rag: 'AMBER', reasons: [{ code: 'LATE_TASKS', text: 'Some tasks are late' }] } : { rag: null, reasons: [], counts: { GREEN: 2, AMBER: 1, RED: 0 } },
    risks: [{ code: 'MILESTONE_LATE', text: 'Late milestones: 2' }],
    meetings: { held: 3, openActions: 2 },
    inspections: { done: 2, failedItems: 1 },
    kpis: [],
    projectKpis: [{ name: 'Concrete poured', unit: 'm³', value: 340, target: 300, direction: 'HIGHER' }],
  },
});

const content = (projects = 6, departments = 2): ManagementContent => ({
  cover: { scopeKey: 'company:co-c', scopeName: 'Contoso', month: '2027-03', reports: projects + departments + 1, approved: projects + departments, missing: 1, builtOn: '2027-04-10' },
  kpis: TILE_KEYS.map((key, i) => ({ key, label: TILE_LABELS[key], value: i + 1 })),
  projects: Array.from({ length: projects }, (_, i) => condensed(i + 1, 'PROJECT')),
  departments: Array.from({ length: departments }, (_, i) => condensed(i + 1, 'DEPARTMENT')),
  monthOnMonth: TILE_KEYS.map((key, i) => ({ key, label: TILE_LABELS[key], now: i + 2, last: i, change: 2, good: i % 2 === 0 })),
  missing: [{ target: { key: 'project:p9', kind: 'PROJECT', id: 'p9', name: 'Northwind Depot' }, reportId: 'r9', status: 'DRAFT', dueOn: '2027-04-05', overdue: true }],
});

const summary: ManagementSummary = {
  highlights: [{ text: 'Contoso Tower 1 — tasks finished: 5.', source: { kind: 'project', id: 't1', name: 'Contoso Tower 1' } }],
  challenges: [{ text: 'No challenges were reported.', source: { kind: 'scope', id: 'company:co-c', name: 'Contoso' } }],
  risks: [{ text: 'No risks were flagged.', source: { kind: 'scope', id: 'company:co-c', name: 'Contoso' } }],
  delays: [{ text: 'Report overdue: Northwind Depot (being written).', source: { kind: 'project', id: 'p9', name: 'Northwind Depot' } }],
  recommendations: [{ text: 'Keep the current pace.', source: { kind: 'scope', id: 'company:co-c', name: 'Contoso' } }],
};

const meta = (over: Partial<ManagementPdfMeta> = {}): ManagementPdfMeta => ({
  lang: 'en',
  companyName: 'Contoso',
  logo: null,
  builtAt: new Date('2027-04-10T05:00:00Z'),
  version: 2,
  figuresAt: '2027-04-10',
  aiMarked: false,
  timeZone: 'Asia/Muscat',
  ...over,
});

const flat = (s: string) => s.replace(/\s+/g, ' ');
/** The text of pages 1..n. */
const upTo = (pdf: Buffer, n: number) => (n <= 0 ? '' : flat(readPdfText(pdf, { maxPages: n }).text));
/** The text of page n alone (the text of pages 1..n after that of pages 1..n-1). */
function pageText(pdf: Buffer, n: number): string {
  const before = upTo(pdf, n - 1);
  const through = upTo(pdf, n);
  return through.startsWith(before) ? through.slice(before.length) : through;
}

describe('the consolidated report as a PDF (design §4 "Distribution")', () => {
  it('reads back with the cover, every section title, the figures-as-at line and the scope', () => {
    const pdf = managementReportPdf(content(), summary, meta());
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    const text = upTo(pdf, 99);
    expect(text).toContain('Contoso management report');
    expect(text).toContain('March 2027');
    expect(text).toContain('Version 2');
    expect(text).toContain('Figures as at');
    for (const title of ['Contents', 'Summary', 'KPIs at a glance', 'Projects', 'Departments', 'Month on month', 'What is missing']) expect(text).toContain(title);
    expect(text).toContain('Contoso Tower 1');
    expect(text).toContain('Fabrikam Engineering 2');
    expect(text).toContain('Northwind Depot');
    expect(text).toContain('Tasks finished');
    expect(text).toContain('Concrete poured');
    // Training and workload are never in the consolidated report.
    expect(text).not.toMatch(/training|workload/i);
  });

  it('the contents page lists each section with the page its heading is on', () => {
    const { pdf, pages } = layoutManagementReportPdf(content(8, 3), summary, meta());
    const total = readPdfText(pdf).pages;
    expect(total).toBeGreaterThanOrEqual(5);
    // The contents page is page 2, after the cover.
    const contents = pageText(pdf, 2);
    expect(contents).toContain('Contents');
    let last = 2;
    for (const s of PDF_SECTIONS) {
      const page = pages[s.key];
      expect(page, s.key).toBeGreaterThan(2);
      expect(page, s.key).toBeGreaterThanOrEqual(last);
      last = page;
      // The contents line: the title and its page number.
      expect(contents, s.key).toMatch(new RegExp(`${s.title}\\s*${page}\\b`));
      // The heading really is on that page.
      expect(pageText(pdf, page), s.key).toContain(s.title);
    }
    // A long report spreads over pages: the last sections are not all on page 3.
    expect(pages.missing).toBeGreaterThan(3);
  });

  it('says "Prepared with AI" only when the summary is marked', () => {
    expect(upTo(managementReportPdf(content(1, 0), summary, meta({ aiMarked: true })), 99)).toContain('Prepared with AI');
    expect(upTo(managementReportPdf(content(1, 0), summary, meta({ aiMarked: false })), 99)).not.toContain('Prepared with AI');
  });

  it('in Arabic: the section titles, labels and month are Arabic; names people wrote stay as written', () => {
    const { pdf, pages } = layoutManagementReportPdf(content(2, 1), summary, meta({ lang: 'ar' }));
    const text = upTo(pdf, 99);
    for (const word of ['المحتويات', 'الملخص', 'المشاريع', 'الأقسام', 'مارس']) expect(text).toContain(word);
    expect(text).toContain('Contoso Tower 1');
    // "All companies" and the tile labels are stored in English and translated by key.
    expect(text).not.toContain('KPIs at a glance');
    expect(text).not.toContain('Tasks finished');
    expect(pages.summary).toBeGreaterThan(2);
    const all = upTo(managementReportPdf({ ...content(1, 0), cover: { ...content(1, 0).cover, scopeKey: 'all', scopeName: 'All companies' } }, summary, meta({ lang: 'ar' })), 99);
    expect(all).toContain('جميع الشركات');
    expect(all).not.toContain('All companies');
  });

  it('an empty month (nothing approved) still builds, saying so in each section', () => {
    const empty: ManagementContent = { ...content(0, 0), monthOnMonth: content(0, 0).monthOnMonth.map((r) => ({ ...r, last: null, change: null, good: null })) };
    const text = upTo(managementReportPdf(empty, null, meta()), 99);
    expect(text).toContain('No approved project reports');
    expect(text).toContain('No approved department reports');
    expect(text).not.toContain('Prepared with AI');
  });
});
