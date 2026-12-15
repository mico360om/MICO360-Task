import type { XlsxColumn, XlsxValue } from '../../lib/xlsx-writer';
import { formatFieldValue, type TaskFieldType } from '../tasks/task-fields';

/** Custom task fields (15 Dec 2026): a task's filled field as the task list export reads it (live fields only). */
export interface ExportFieldValue {
  name: string;
  type: string;
  currency: string | null;
  position: number;
  /** The stored form (task-fields.ts). */
  value: string;
}

const headerOf = (f: Omit<ExportFieldValue, 'value'>) => (f.type === 'MONEY' ? `${f.name} (${(f.currency ?? 'OMR').toUpperCase()})` : f.name);
const kindOf = (type: string): XlsxColumn['kind'] => (type === 'NUMBER' || type === 'MONEY' ? 'number' : type === 'DATE' ? 'date' : undefined);

/**
 * The field columns of a task list: one per field name and kind found on the tasks (money: per currency), in the
 * fields' order — the same name in several projects is one column.
 */
export function exportFieldColumns(rows: { fields?: ExportFieldValue[] }[]): { header: string; type: string; column: XlsxColumn }[] {
  const seen = new Map<string, { header: string; type: string; position: number; at: number }>();
  for (const r of rows) {
    for (const f of r.fields ?? []) {
      const header = headerOf(f);
      const key = `${header.toLowerCase()}|${f.type}`;
      if (!seen.has(key)) seen.set(key, { header, type: f.type, position: f.position, at: seen.size });
    }
  }
  return [...seen.values()]
    .sort((a, b) => a.position - b.position || a.at - b.at)
    .map((c) => {
      const kind = kindOf(c.type);
      return { header: c.header, type: c.type, column: { header: c.header, ...(kind ? { kind } : {}), ...(c.type === 'LONG_TEXT' ? { wrap: true } : {}) } };
    });
}

/** One row's cells for those columns. */
export function exportFieldCells(columns: { header: string; type: string }[], fields: ExportFieldValue[] | undefined): XlsxValue[] {
  return columns.map((c) => {
    const f = (fields ?? []).find((x) => headerOf(x) === c.header && x.type === c.type);
    if (!f || f.value === '') return null;
    if (f.type === 'NUMBER' || f.type === 'MONEY') return Number(f.value);
    if (f.type === 'DATE') return { date: f.value };
    return formatFieldValue({ id: '', name: f.name, type: f.type as TaskFieldType, currency: f.currency }, f.value);
  });
}
