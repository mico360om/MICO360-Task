import { fieldMatchesFilter, fieldNameKey, fieldNumber, formatFieldValue, type FieldFilter, type TaskFieldDef } from './task-fields';
import type { SortValue } from './data-table';

/**
 * Custom task fields (15 Dec 2026): the fields of the projects a list or table shows, one column (and one filter)
 * per name and type — "Cost" in two projects is one Cost column. Each task reads the field of its own project.
 */
export interface FieldColumn {
  /** `field:<name key>:<type>` (also the filter's and the table's column id). */
  id: string;
  name: string;
  type: TaskFieldDef['type'];
  /** The field in each project, by project id. */
  byProject: Map<string, TaskFieldDef>;
  /** A dropdown's options across the projects (in order, once each). */
  options: string[];
}

export const FIELD_COLUMN_PREFIX = 'field:';

export function fieldColumns(fieldsByProject: ReadonlyMap<string, readonly TaskFieldDef[]>): FieldColumn[] {
  const out = new Map<string, FieldColumn>();
  for (const [projectId, fields] of fieldsByProject) {
    for (const f of fields) {
      if (f.archived) continue;
      const money = f.type === 'MONEY' ? `:${(f.currency ?? '').toUpperCase()}` : '';
      const id = `${FIELD_COLUMN_PREFIX}${fieldNameKey(f.name)}:${f.type}${money}`;
      let col = out.get(id);
      if (!col) {
        col = { id, name: f.type === 'MONEY' && f.currency ? `${f.name} (${f.currency.toUpperCase()})` : f.name, type: f.type, byProject: new Map(), options: [] };
        out.set(id, col);
      }
      col.byProject.set(projectId, f);
      for (const o of f.options ?? []) if (!col.options.includes(o.label)) col.options.push(o.label);
    }
  }
  return [...out.values()];
}

type FieldTask = { projectId: string; fields?: Record<string, string> };

/** The task's field in this column and its stored value (null when its project has no such field or it is empty). */
export function fieldOf(col: FieldColumn, t: FieldTask): { field: TaskFieldDef; value: string } | null {
  const field = col.byProject.get(t.projectId);
  const value = field ? t.fields?.[field.id] : undefined;
  return field && value ? { field, value } : null;
}

export function fieldCellText(col: FieldColumn, t: FieldTask): string {
  const f = fieldOf(col, t);
  return f ? formatFieldValue(f.field, f.value) : '';
}

/** Numbers and money by amount, dates by day, Yes before No, the rest by its words. */
export function fieldSortValue(col: FieldColumn, t: FieldTask): SortValue {
  const f = fieldOf(col, t);
  if (!f) return null;
  if (f.field.type === 'NUMBER' || f.field.type === 'MONEY') return fieldNumber(f.field, f.value);
  if (f.field.type === 'DATE') return f.value;
  if (f.field.type === 'YES_NO') return f.value === 'yes' ? 0 : 1;
  return formatFieldValue(f.field, f.value).toLowerCase();
}

/** A row passes every field filter set (a task whose project has no such field doesn't). */
export function matchesFieldFilters(t: FieldTask, cols: readonly FieldColumn[], filters: Readonly<Record<string, FieldFilter>>): boolean {
  for (const [id, filter] of Object.entries(filters)) {
    const col = cols.find((c) => c.id === id);
    if (!col) continue;
    const field = col.byProject.get(t.projectId);
    if (!field) return false;
    if (!fieldMatchesFilter(field, t.fields?.[field.id] ?? null, filter)) return false;
  }
  return true;
}

/** A filter that asks nothing (empty box, no range, nothing picked) is no filter. */
export function activeFieldFilter(f: FieldFilter | null | undefined): f is FieldFilter {
  if (!f) return false;
  if (f.kind === 'text') return f.contains.trim() !== '';
  if (f.kind === 'range') return Boolean(f.from?.toString().trim() || f.to?.toString().trim());
  return f.values.length > 0;
}
