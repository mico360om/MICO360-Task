import { FIELD_WORDS, parseFieldValue, type TaskFieldDef } from './task-fields';

/** Custom task fields: what the form holds, by field id (as typed). */
export type FieldDraft = Record<string, string>;

/**
 * What the task form sends for its fields: each changed field in its stored form (null clears), checked by type, and
 * a problem for each value that doesn't fit or a Required field left empty. Required is only asked on the website's
 * form, and only of the project's live fields; an archived field can only be kept or cleared.
 */
export function fieldEdits(
  fields: readonly TaskFieldDef[],
  draft: FieldDraft,
  saved: FieldDraft,
): { values: Record<string, string | null>; problems: Record<string, string> } {
  const values: Record<string, string | null> = {};
  const problems: Record<string, string> = {};
  for (const f of fields) {
    const typed = draft[f.id] ?? '';
    const was = saved[f.id] ?? '';
    const check = parseFieldValue(f, typed);
    if (!check.ok) {
      problems[f.id] = check.problem;
      continue;
    }
    if (f.required && !f.archived && check.value === null) {
      problems[f.id] = FIELD_WORDS.required(f.name);
      continue;
    }
    if ((check.value ?? '') !== was) values[f.id] = check.value;
  }
  return { values, problems };
}

/** The fields the form shows: the live ones, and an archived one only while the task has a value in it. */
export function formFields<T extends TaskFieldDef>(fields: readonly T[], saved: FieldDraft): T[] {
  return fields.filter((f) => !f.archived || (saved[f.id] ?? '') !== '');
}
