import { formatFieldValue, type TaskFieldDef } from '../tasks/task-fields';

/** A task in a merge with its values already in the final project's fields (by field id). */
export interface MergeFieldTask {
  id: string;
  key: string;
  values: Record<string, string>;
}

/** A task field the tasks differ in: one option per value — a task's id to take it from (the main task's first). */
export interface MergeFieldDifference {
  fieldId: string;
  label: string;
  options: { value: string; label: string; keys: string[] }[];
}

/** Which task's value each field takes (field id → task id), when the person chose. */
export type MergeFieldChoices = Record<string, string>;

/**
 * Custom task fields (15 Dec 2026): the final project's live fields the tasks have two or more different values for
 * (tasks without a value aren't an option). `tasks` is main task first.
 */
export function fieldDifferences(fields: TaskFieldDef[], tasks: MergeFieldTask[]): MergeFieldDifference[] {
  const out: MergeFieldDifference[] = [];
  for (const f of fields) {
    if (f.archived) continue;
    const options = new Map<string, MergeFieldDifference['options'][number]>();
    for (const t of tasks) {
      const v = t.values[f.id];
      if (v === undefined || v === '') continue;
      const seen = options.get(v);
      if (seen) seen.keys.push(t.key);
      else options.set(v, { value: t.id, label: formatFieldValue(f, v), keys: [t.key] });
    }
    if (options.size >= 2) out.push({ fieldId: f.id, label: f.name, options: [...options.values()] });
  }
  return out;
}

/**
 * The main task's values after the merge: for each field the chosen task's value, else the main task's, else the first
 * other task's that has one. A choice of a task outside the merge or without a value there is refused (the 400).
 */
export function mergedFieldValues(fields: TaskFieldDef[], tasks: MergeFieldTask[], choices: MergeFieldChoices = {}): { ok: true; values: Record<string, string> } | { ok: false; field: string } {
  const values: Record<string, string> = {};
  for (const f of fields) {
    const chosen = choices[f.id];
    if (chosen !== undefined && chosen !== '') {
      const v = tasks.find((t) => t.id === chosen)?.values[f.id];
      if (v === undefined || v === '') return { ok: false, field: f.name };
      values[f.id] = v;
      continue;
    }
    const first = tasks.find((t) => t.values[f.id] !== undefined && t.values[f.id] !== '');
    if (first) values[f.id] = first.values[f.id]!;
  }
  return { ok: true, values };
}
