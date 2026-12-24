import { PdfDocument, type TableColumn } from '../../lib/pdf-document';
import { buildXlsx, type XlsxColumn, type XlsxValue } from '../../lib/xlsx-writer';
import { BRAND, formatDateTime, formatDay, printedLine } from '../../lib/export-format';
import { isolate } from '../../lib/pdf-text';
import { resolveBrand } from '../email/brand';
import { words, type Lang } from '../../lib/export-i18n';
import type { GroupFigures } from './report-service';
import type { PdfBrand } from '../companies/company-branding';

/**
 * Department Management (20 Dec 2026): the Reports page's Departments tab — one row per department the viewer sees,
 * with its people and projects (only ones they see) and its tasks' figures over the report's period and scope.
 */
export interface DepartmentReportRow extends GroupFigures {
  id: string;
  name: string;
  code: string | null;
  active: boolean;
  /** null: shared by every company. */
  companyName: string | null;
  heads: string[];
  people: number;
  projects: number;
}

export interface DepartmentReportMeta {
  generatedAt: Date;
  timeZone: string;
  generatedBy: string | null;
  from: string | null;
  to: string | null;
}

const headers = (lang: Lang) => {
  const { t } = words(lang);
  return [t('Department'), t('Company'), t('Heads'), t('People'), t('Projects'), t('Open'), t('Overdue'), t('Done'), t('On time'), t('Activity')];
};

const cells = (r: DepartmentReportRow, lang: Lang) => {
  const { t } = words(lang);
  const name = r.active ? r.name : t('{name} (inactive)', { name: r.name });
  return [name, r.companyName ?? t('Shared'), r.heads.join(', ') || '—'];
};

const period = (meta: DepartmentReportMeta, lang: Lang) => {
  const { t } = words(lang);
  return meta.from && meta.to ? t('Period: {from} to {to}', { from: formatDay(meta.from, {}, lang), to: formatDay(meta.to, {}, lang) }) : t('Period: all time');
};

const notes = (meta: DepartmentReportMeta, lang: Lang) => {
  const { t } = words(lang);
  return [
    period(meta, lang),
    t('Generated {when}', { when: `${formatDateTime(meta.generatedAt, meta.timeZone, lang)} (${meta.timeZone})` }) + (meta.generatedBy ? ` · ${meta.generatedBy}` : ''),
  ];
};

export function departmentReportXlsx(rows: DepartmentReportRow[], meta: DepartmentReportMeta, lang: Lang = 'en'): Buffer {
  const { t } = words(lang);
  const h = headers(lang);
  const columns: XlsxColumn[] = h.map((header, i) => ({ header, ...(i >= 3 ? { kind: i === 8 ? ('percent' as const) : ('integer' as const) } : {}) }));
  const data: XlsxValue[][] = rows.map((r) => [...cells(r, lang), r.people, r.projects, r.open, r.overdue, r.done, r.onTimeRate, r.activity]);
  return buildXlsx([{ name: t('Departments'), title: t('Departments report'), notes: notes(meta, lang), columns, rows: data }], { title: t('Departments report'), brand: BRAND, ...(lang === 'ar' ? { lang } : {}) }, meta.generatedAt);
}

export function departmentReportPdf(rows: DepartmentReportRow[], meta: DepartmentReportMeta, company: PdfBrand | null, lang: Lang = 'en'): Buffer {
  const { t } = words(lang);
  const doc = new PdfDocument({
    title: t('Departments report'),
    runningTitle: t('Departments report'),
    orientation: 'landscape',
    lang,
    footer: { company: company?.companyName ?? resolveBrand().companyName, printed: lang === 'ar' ? printedLine(meta.generatedAt, meta.timeZone, meta.generatedBy, isolate, lang) : printedLine(meta.generatedAt, meta.timeZone, meta.generatedBy) },
    palette: { brand: BRAND },
    ...(company?.logo ? { logo: company.logo } : {}),
  });
  doc.reportHeader({ title: t('Departments report'), subtitle: t('All departments'), details: [period(meta, lang)] });
  const columns: TableColumn[] = headers(lang).map((header, i) => ({ header, ...(i >= 3 ? { align: 'right' as const, nowrap: true } : {}) }));
  if (rows.length) doc.table(columns, rows.map((r) => [...cells(r, lang), String(r.people), String(r.projects), String(r.open), String(r.overdue), String(r.done), `${r.onTimeRate}%`, String(r.activity)]), { wide: 0 });
  else doc.text(t('No departments yet.'));
  return doc.build();
}
