import { words, type Lang } from './export-i18n';

function escapeXml(value: unknown): string {
  if (value === null || value === undefined) return '';
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function cell(value: unknown): string {
  const isNumber = typeof value === 'number' && Number.isFinite(value);
  const type = isNumber ? 'Number' : 'String';
  return `<Cell><Data ss:Type="${type}">${isNumber ? value : escapeXml(value)}</Data></Cell>`;
}

function row(cells: string[]): string {
  return `<Row>${cells.join('')}</Row>`;
}

/**
 * The header row's words for the reports' column keys: the CSV files (both languages) and the Arabic .xls. A key not listed stays as written.
 */
export const COLUMN_WORDS: Record<string, string> = {
  date: 'Date',
  created: 'Created',
  completed: 'Completed',
  overdue: 'Overdue',
  remaining: 'Remaining',
  ideal: 'Ideal remaining',
  category: 'Status',
  count: 'Tasks',
  projectId: 'Project ID',
  projectName: 'Project',
  total: 'Tasks',
  completionPct: 'Completion',
  userId: 'User ID',
  username: 'Username',
  name: 'Name',
  assigned: 'Assigned',
  activity: 'Activity',
};

/**
 * Serialize rows to a SpreadsheetML 2003 (.xls) XML workbook — a single XML file
 * (no zip, no dependency) that Excel and LibreOffice open natively.
 * Arabic (`lang: 'ar'`): the sheet reads right to left and its header row is in Arabic (the caller names the sheet);
 * English is exactly as before.
 */
export function toSpreadsheetXml(sheetName: string, columns: string[], rows: Record<string, unknown>[], opts: { lang?: Lang } = {}): string {
  const ar = opts.lang === 'ar';
  const { t } = words(opts.lang ?? 'en');
  const header = row(columns.map((c) => cell(ar ? t(COLUMN_WORDS[c] ?? c) : c)));
  const body = rows.map((r) => row(columns.map((c) => cell(r[c])))).join('');
  return (
    '<?xml version="1.0"?>\n' +
    '<?mso-application progid="Excel.Sheet"?>\n' +
    '<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">\n' +
    `<Worksheet ss:Name="${escapeXml(sheetName)}"><Table>${header}${body}</Table>${ar ? '<WorksheetOptions xmlns="urn:schemas-microsoft-com:office:excel"><DisplayRightToLeft/></WorksheetOptions>' : ''}</Worksheet>\n` +
    '</Workbook>'
  );
}
