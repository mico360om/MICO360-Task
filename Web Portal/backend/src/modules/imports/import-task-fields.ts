import type { TaskFieldDef } from '../tasks/task-fields';
import { headerKey } from './import-fields';

/** The match a column has when the person picked one of the project's task fields for it. */
export const FIELD_MATCH_PREFIX = 'field:';

/**
 * Custom task fields (15 Dec 2026): which of a file's columns fill which of the project's live fields — a column the
 * person matched to one ("field:<id>"), else a column nobody matched whose header is the field's name (or, for
 * money, "Cost (OMR)" as the task export names it). Each field takes one column.
 */
export function importFieldColumns<F extends TaskFieldDef>(fields: F[], headers: string[], matches: Array<string | null>): { index: number; field: F }[] {
  const live = fields.filter((f) => !f.archived);
  const out: { index: number; field: F }[] = [];
  const taken = (f: F) => out.some((c) => c.field.id === f.id);
  matches.forEach((m, index) => {
    if (!m?.startsWith(FIELD_MATCH_PREFIX)) return;
    const field = live.find((f) => f.id === m.slice(FIELD_MATCH_PREFIX.length));
    if (field && !taken(field)) out.push({ index, field });
  });
  headers.forEach((h, index) => {
    if (matches[index] || out.some((c) => c.index === index)) return;
    const key = headerKey(h);
    const field = live.find((f) => !taken(f) && (headerKey(f.name) === key || (f.type === 'MONEY' && headerKey(`${f.name} ${f.currency ?? 'OMR'}`) === key)));
    if (field) out.push({ index, field });
  });
  return out.sort((a, b) => a.index - b.index);
}
