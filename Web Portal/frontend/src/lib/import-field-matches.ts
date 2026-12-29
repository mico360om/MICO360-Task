import { t } from './i18n';

/** The match a column has when it fills one of the project's task fields (the server's import-task-fields.ts). */
export const FIELD_MATCH_PREFIX = 'field:';

interface FieldLike {
  id: string;
  name: string;
  type: string;
  currency: string | null;
  archived: boolean;
}

/** A header as compared: case, accents, spaces and punctuation aside (the server's headerKey). */
const headerKey = (s: string): string => s.normalize('NFKD').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

/** Custom task fields (15 Dec 2026): the project's live fields as "Imports as" choices. */
export function fieldImportOptions(fields: FieldLike[]): { key: string; label: string; required: boolean; hint: string }[] {
  return fields.filter((f) => !f.archived).map((f) => ({ key: `${FIELD_MATCH_PREFIX}${f.id}`, label: t('{name} (task field)', { name: f.name }), required: false, hint: '' }));
}

/**
 * The matches with each column nobody matched filled in when its header is a live field's name (or, for money,
 * "Cost (OMR)" as the task export names it) — each field to one column, as the server would match it.
 * Board Excel (30 Dec 2026): `listOnly` columns (an exported list's own) are never a field. A project's own field called
 * "Start date", "Hours" or "Category" keeps a column of that name, unless the file has two (then the second is the field's).
 */
const NEWER = ['startDate', 'estimatedHours', 'categories'];
export function withFieldMatches(fields: FieldLike[], headers: string[], matches: Array<string | null>, listOnly: boolean[] = []): Array<string | null> {
  const out = [...matches];
  const keys = headers.map(headerKey);
  const taken = new Set(out.filter((m): m is string => !!m && m.startsWith(FIELD_MATCH_PREFIX)));
  headers.forEach((h, i) => {
    const own = NEWER.includes(out[i] ?? '') && keys.filter((k) => k === keys[i]).length === 1;
    if (listOnly[i] || (out[i] && !own)) return;
    const key = headerKey(h);
    const field = fields.find((f) => !f.archived && !taken.has(`${FIELD_MATCH_PREFIX}${f.id}`) && (headerKey(f.name) === key || (f.type === 'MONEY' && headerKey(`${f.name} ${f.currency ?? 'OMR'}`) === key)));
    if (!field) return;
    out[i] = `${FIELD_MATCH_PREFIX}${field.id}`;
    taken.add(out[i]!);
  });
  return out;
}

/** The columns that hold dates (Start date, Due date and the project's Date fields) → a row's cells with Excel's day numbers (46387) as days. */
export function datesInWords(fields: FieldLike[], matches: Array<string | null>, cells: string[]): string[] {
  const isDate = (m: string | null | undefined) => m === 'startDate' || m === 'dueDate' || (!!m?.startsWith(FIELD_MATCH_PREFIX) && fields.some((f) => f.type === 'DATE' && `${FIELD_MATCH_PREFIX}${f.id}` === m));
  return cells.map((c, i) => (isDate(matches[i]) && /^\d{5}$/.test(c) ? new Date((Number(c) - 25569) * 86_400_000).toISOString().slice(0, 10) : c));
}
