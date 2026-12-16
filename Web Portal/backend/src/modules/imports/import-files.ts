import { toCsv } from '../../lib/csv';
import { buildXlsx, XLSX_CONTENT_TYPE } from '../../lib/xlsx-writer';
import { IMPORT_FIELDS, type ImportKind } from './import-fields';
import { words, type Lang } from '../../lib/export-i18n';

/**
 * Excel/CSV import (3 Dec 2026): the files the import page offers — a template per kind (the columns, one
 * example row in demo names, and a sheet saying what each column takes) and the rows with problems, to fix
 * and import again. Every text cell a spreadsheet could run as a formula gets a leading apostrophe; the
 * import takes it off again when the file comes back (import-read.ts).
 */
export interface ImportDownload {
  fileName: string;
  contentType: string;
  body: Buffer;
}

const FORMULA_LEAD = /^[=+\-@\t\r]/;
const PLAIN_NUMBER = /^[-+]?(\d+(\.\d*)?|\.\d+)(e[-+]?\d+)?$/i;

/** A cell that starts like a formula (= + - @), unless it is a plain number, is kept as text: "'=…". */
export const guardFormula = (s: string): string => (FORMULA_LEAD.test(s) && !PLAIN_NUMBER.test(s) ? `'${s}` : s);

const SHEET_NAMES: Record<ImportKind, string> = { tasks: 'Tasks', users: 'Users', guests: 'Guests', projects: 'Projects' };

/** The template's columns: every field but the users' Full name (First and Last name are the template's way). */
const templateFields = (kind: ImportKind) => IMPORT_FIELDS[kind].filter((f) => !(kind === 'users' && f.key === 'name'));

/**
 * Arabic version (Dec 2026): the .xlsx template in the language of the person who downloads it — its sheet names, the
 * instructions and what each column takes, right to left. The column names (the first sheet's header row and the
 * Column list) and the example row stay in English: the import matches uploaded columns by those English names
 * (import-fields.ts) and reads the example's words (High, To Do, Employee). The CSV is unchanged.
 */
export function templateFile(kind: ImportKind, format: 'xlsx' | 'csv', lang: Lang = 'en'): ImportDownload {
  const fields = templateFields(kind);
  const { t } = words(lang);
  const ar = lang === 'ar';
  const base = `MICO360 ${kind} import template`;
  if (format === 'csv') {
    const row = Object.fromEntries(fields.map((f) => [f.label, f.example]));
    return { fileName: `${base}.csv`, contentType: 'text/csv; charset=utf-8', body: Buffer.from(toCsv([row], fields.map((f) => f.label)), 'utf8') };
  }
  const body = buildXlsx(
    [
      { name: t(SHEET_NAMES[kind]), columns: fields.map((f) => ({ header: f.label, wrap: f.key === 'checklist' || f.key === 'description' })), rows: [fields.map((f) => f.example)] },
      {
        name: t('How to fill it in'),
        title: ar ? t(`Importing ${kind} into MICO360 Tasks`) : `Importing ${kind} into MICO360 Tasks`,
        notes: [
          t('Fill in one row for each item on the first sheet. Replace the example row with your own. Keep the header row.'),
          ...(ar ? [t('Keep the column names in English, as they are: the import reads them.')] : []),
          t('At most 1,000 rows in one file.'),
        ],
        columns: [{ header: t('Column') }, { header: t('What to enter'), wrap: true }],
        rows: fields.map((f) => [f.label, t(f.hint)]),
      },
    ],
    { title: ar ? t(`MICO360 ${kind} import template`) : base, ...(ar ? { lang } : {}) },
  );
  return { fileName: `${base}.xlsx`, contentType: XLSX_CONTENT_TYPE, body };
}

export interface ProblemRowsInput {
  kind: ImportKind;
  headers: string[];
  rows: Array<{ rowNumber: number; cells: string[]; problems: string[] }>;
}

/** The rows with problems as an .xlsx: the file's own columns, then Row (its number in the file) and Problem. */
export function problemRowsFile(input: ProblemRowsInput): ImportDownload {
  const headers = input.headers.map((h, i) => h || `Column ${i + 1}`);
  const body = buildXlsx(
    [
      {
        name: 'To fix',
        columns: [...headers.map((header) => ({ header })), { header: 'Row', kind: 'integer' as const }, { header: 'Problem', wrap: true }],
        rows: input.rows.map((r) => [...headers.map((_, i) => guardFormula(r.cells[i] ?? '')), r.rowNumber, guardFormula(r.problems.join(' '))]),
      },
    ],
    { title: `MICO360 ${input.kind} to fix` },
  );
  return { fileName: `MICO360 ${input.kind} to fix.xlsx`, contentType: XLSX_CONTENT_TYPE, body };
}
