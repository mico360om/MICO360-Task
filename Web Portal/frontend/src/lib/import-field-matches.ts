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
 */
export function withFieldMatches(fields: FieldLike[], headers: string[], matches: Array<string | null>): Array<string | null> {
  const out = [...matches];
  const taken = new Set(out.filter((m): m is string => !!m && m.startsWith(FIELD_MATCH_PREFIX)));
  headers.forEach((h, i) => {
    if (out[i]) return;
    const key = headerKey(h);
    const field = fields.find((f) => !f.archived && !taken.has(`${FIELD_MATCH_PREFIX}${f.id}`) && (headerKey(f.name) === key || (f.type === 'MONEY' && headerKey(`${f.name} ${f.currency ?? 'OMR'}`) === key)));
    if (!field) return;
    out[i] = `${FIELD_MATCH_PREFIX}${field.id}`;
    taken.add(out[i]!);
  });
  return out;
}
