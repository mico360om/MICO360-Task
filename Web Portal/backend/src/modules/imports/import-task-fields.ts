import type { TaskFieldDef } from '../tasks/task-fields';
import { headerKey, listOnlyColumns } from './import-fields';
import { parseDay } from './import-values';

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
  // An exported task list's own Progress, Created by… columns never fill a field that has the same name.
  const listOnly = listOnlyColumns(headers);
  headers.forEach((h, index) => {
    if (listOnly[index] || matches[index] || out.some((c) => c.index === index)) return;
    const key = headerKey(h);
    const field = live.find((f) => !taken(f) && (headerKey(f.name) === key || (f.type === 'MONEY' && headerKey(`${f.name} ${f.currency ?? 'OMR'}`) === key)));
    if (field) out.push({ index, field });
  });
  return out.sort((a, b) => a.index - b.index);
}

/** A cell on its way to a field: Excel keeps a date as a number (46387), which a Date field reads as its day. */
export function fieldCell(field: Pick<TaskFieldDef, 'type'>, cell: string): string {
  if (field.type !== 'DATE' || !/^\d{5}(\.\d+)?$/.test(cell)) return cell;
  const day = parseDay(cell);
  return day.ok && day.day ? day.day : cell;
}
