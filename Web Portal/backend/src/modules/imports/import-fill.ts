/**
 * Excel/CSV import — "Fill in missing details for people already here" (Department Management, 20 Dec 2026; built to be
 * shared: Birthdays adds its Birthday field to USER_FILL_FIELDS). For a person already here (same email), each
 * field below fills ONLY an empty value — never overwrites one — and a row with nothing empty to fill is skipped.
 * Filled rows are audited as ordinary user changes; they are NOT part of the batch, so "Undo this import" never
 * touches them (undo removes only people the import added).
 */

/** What a fill field may look at about the person already here. */
export interface FillPerson {
  id: string;
  departmentId: string | null;
  companyIds: string[];
  client: boolean;
  /** Birthdays: whether they already have one (day and month). */
  hasBirthday?: boolean;
}

/** The site's departments a cell is matched against (by name or code, ignoring case). */
export interface FillDepartment {
  id: string;
  name: string;
  code: string | null;
  companyId: string | null;
  active: boolean;
}

export interface FillContext {
  departments: FillDepartment[];
  /** Today (a birthday's year can't be in the future). */
  now?: Date;
}

export interface FillField {
  /** The import column's key (import-fields.ts). */
  key: string;
  /** The field's name, as the preview and the audit line say it. */
  label: string;
  isEmpty(p: FillPerson): boolean;
  /** The cell's value for this person, or why it can't be used. */
  resolve(cell: string, p: FillPerson, ctx: FillContext): { value: unknown } | { problem: string };
  /** Where the field is still empty (the update is made only then: a value set meanwhile is never overwritten). */
  emptyWhere: Record<string, unknown>;
  /** The `data` the person is updated with, and the audit line's new value. */
  data(value: unknown): Record<string, unknown>;
  audit(value: unknown, ctx: FillContext): { key: string; value: unknown };
}

import { parseBirthdayCell, type Birthday } from '../birthdays/birthday-rules';

const fold = (s: string) => s.normalize('NFKC').trim().toLocaleLowerCase('en');

/**
 * A department named in a cell (its name or code) that may be used for someone in these companies: active, and shared
 * or one of theirs. Unknown, ambiguous or not theirs: a problem in words.
 */
export function findDepartment(cell: string, companyIds: string[], departments: FillDepartment[]): { department: FillDepartment } | { problem: string } {
  const want = fold(cell);
  const named = departments.filter((d) => fold(d.name) === want || (d.code !== null && fold(d.code) === want));
  if (named.length === 0) return { problem: `No department named “${cell.trim()}”.` };
  const usable = named.filter((d) => d.active && (d.companyId === null || companyIds.includes(d.companyId)));
  if (usable.length === 0) return { problem: named.some((d) => !d.active) ? `The department “${cell.trim()}” is inactive.` : `The department “${cell.trim()}” belongs to another company.` };
  if (usable.length > 1) return { problem: `More than one department is called “${cell.trim()}”. Use its code.` };
  return { department: usable[0]! };
}

export const DEPARTMENT_FILL: FillField = {
  key: 'department',
  label: 'Department',
  isEmpty: (p) => p.departmentId === null,
  emptyWhere: { departmentId: null },
  resolve(cell, p, ctx) {
    if (p.client) return { problem: 'Clients have no department.' };
    const hit = findDepartment(cell, p.companyIds, ctx.departments);
    return 'problem' in hit ? hit : { value: hit.department.id };
  },
  data: (value) => ({ departmentId: value as string }),
  audit: (value, ctx) => ({ key: 'department', value: ctx.departments.find((d) => d.id === value)?.name ?? null }),
};

/** Birthdays (20 Dec 2026): day and month, the year optional. Clients have none. */
export const BIRTHDAY_FILL: FillField = {
  key: 'birthday',
  label: 'Birthday',
  isEmpty: (p) => !p.hasBirthday,
  emptyWhere: { birthMonth: null },
  resolve(cell, p, ctx) {
    if (p.client) return { problem: 'Client accounts have no birthday here.' };
    const r = parseBirthdayCell(cell, ctx.now ?? new Date());
    return r.ok ? { value: r.value } : { problem: r.problem };
  },
  data: (value) => {
    const b = value as Birthday;
    return { birthMonth: b.month, birthDay: b.day, birthYear: b.year ?? null, birthdayDeclined: false };
  },
  // The audit line says the day and month only (the year is the person's).
  audit: (value) => ({ key: 'birthday', value: `${(value as Birthday).day}/${(value as Birthday).month}` }),
};

/** Every field the fill-in mode fills (in order). */
export const USER_FILL_FIELDS: FillField[] = [DEPARTMENT_FILL, BIRTHDAY_FILL];

export const NOTHING_TO_FILL = 'Nothing to fill in — skipped';

export interface FillPlan {
  /** What to update, per field (only empty ones with a usable cell). */
  fills: Array<{ field: FillField; value: unknown }>;
  problems: string[];
}

/** For one person already here: which empty fields this row fills (cells read by key; empty cells ignored). */
export function planFill(p: FillPerson, cellOf: (key: string) => string, ctx: FillContext, fields: FillField[] = USER_FILL_FIELDS): FillPlan {
  const out: FillPlan = { fills: [], problems: [] };
  for (const field of fields) {
    const cell = cellOf(field.key);
    if (!cell || !field.isEmpty(p)) continue;
    const r = field.resolve(cell, p, ctx);
    if ('problem' in r) out.problems.push(r.problem);
    else out.fills.push({ field, value: r.value });
  }
  return out;
}
