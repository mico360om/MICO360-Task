/**
 * Excel/CSV import (3 Dec 2026): what each kind of import takes — its fields, which are required, the other
 * names a column may have, a hint for the template and one example (demo names only: Contoso, Fabrikam,
 * Northwind). A file's headers are matched to fields by name; the person can change the matches.
 */
import { exportT } from '../../lib/export-i18n';

export const IMPORT_KINDS = ['tasks', 'users', 'guests', 'projects'] as const;
export type ImportKind = (typeof IMPORT_KINDS)[number];

export interface ImportField {
  key: string;
  label: string;
  required?: boolean;
  /** Other header names that mean this field (compared without case, spaces or punctuation). */
  aliases: string[];
  /** What the column takes, for the template's notes and the page. */
  hint: string;
  example: string;
}

export const KIND_WORDS: Record<ImportKind, { one: string; many: string }> = {
  tasks: { one: 'task', many: 'tasks' },
  users: { one: 'user', many: 'users' },
  guests: { one: 'guest', many: 'guests' },
  projects: { one: 'project', many: 'projects' },
};

export const IMPORT_FIELDS: Record<ImportKind, ImportField[]> = {
  tasks: [
    { key: 'title', label: 'Title', required: true, aliases: ['task', 'task title', 'task name', 'name', 'subject'], hint: 'Required.', example: 'Inspect the Northwind site fence' },
    { key: 'description', label: 'Description', aliases: ['details', 'notes', 'note', 'remarks'], hint: 'Optional.', example: 'Check the north side after the storm.' },
    { key: 'assignees', label: 'Assignees', aliases: ['assignee', 'assigned to', 'assigned', 'owner', 'responsible'], hint: 'Names, emails or usernames of people on the project’s team, separated by commas.', example: '' },
    { key: 'dueDate', label: 'Due date', aliases: ['due', 'deadline', 'target date', 'due on'], hint: 'A date such as 2026-12-31 or 31/12/2026.', example: '2026-12-31' },
    { key: 'priority', label: 'Priority', aliases: [], hint: 'Low, Normal, High or Urgent. Empty: Normal.', example: 'High' },
    { key: 'status', label: 'Status', aliases: ['column', 'stage', 'state', 'status column'], hint: 'One of the project’s columns, such as To Do or In Progress. Empty: the first column.', example: 'To Do' },
    { key: 'tags', label: 'Tags', aliases: ['tag', 'labels', 'label'], hint: 'Separated by commas.', example: 'Safety, Fabrikam' },
    { key: 'checklist', label: 'Checklist', aliases: ['checklist items', 'sub tasks', 'subtasks', 'steps'], hint: 'One item per line, or items separated by semicolons.', example: 'Walk the fence; Photograph damage; Order repairs' },
    // Board Excel (30 Dec 2026).
    { key: 'startDate', label: 'Start date', aliases: ['start', 'starts', 'begin'], hint: 'On or before the due date. Empty: the day it is imported.', example: '' },
    { key: 'estimatedHours', label: 'Estimated hours', aliases: ['estimate', 'estimated time', 'hours'], hint: 'A number of hours, such as 4 or 7.5.', example: '4' },
    { key: 'categories', label: 'Categories', aliases: ['category'], hint: 'The project’s own categories, separated by commas.', example: '' },
  ],
  users: [
    { key: 'firstName', label: 'First name', aliases: ['first', 'given name', 'forename'], hint: 'Required (or one Full name column).', example: 'Amal' },
    { key: 'lastName', label: 'Last name', aliases: ['last', 'surname', 'family name'], hint: 'Required (or one Full name column).', example: 'Haddad' },
    { key: 'email', label: 'Email', required: true, aliases: ['e mail', 'email address', 'mail'], hint: 'Required. People already here (same email) are skipped.', example: 'amal.haddad@contoso.com' },
    { key: 'jobTitle', label: 'Designation', aliases: ['job title', 'title', 'position', 'role title'], hint: 'What they do, such as Site Engineer. Everyone should have one; a row without it still imports.', example: 'Site Engineer' },
    { key: 'company', label: 'Company', aliases: ['companies', 'organisation', 'organization'], hint: 'A company on this site, by name or code. Several: separate with semicolons. Empty: the usual company.', example: 'Contoso' },
    { key: 'role', label: 'Role', aliases: ['access', 'user role', 'type'], hint: 'Administrator, Manager or Employee. Empty: Employee.', example: 'Employee' },
    // Department Management: a department by name or code (shared, or one of their companies').
    { key: 'department', label: 'Department', aliases: ['dept', 'department name', 'section', 'division'], hint: 'A department on this site, by name or code. Optional.', example: 'Engineering' },
    // Birthdays (20 Dec 2026): day and month, the year optional (never shown to colleagues).
    { key: 'birthday', label: 'Birthday', aliases: ['date of birth', 'dob', 'birth date', 'birthdate', 'born', 'birth day'], hint: 'Day and month, such as 15 March or 15/03. The year is optional. Optional.', example: '15 March' },
    { key: 'name', label: 'Full name', aliases: ['full name', 'person', 'employee', 'employee name', 'user'], hint: 'Instead of First name and Last name.', example: '' },
  ],
  guests: [
    { key: 'name', label: 'Name', required: true, aliases: ['full name', 'guest', 'contact', 'contact name', 'guest name'], hint: 'Required.', example: 'Omar Saleh' },
    { key: 'company', label: 'Company', aliases: ['organisation', 'organization', 'firm', 'employer'], hint: 'Their own company.', example: 'Fabrikam Engineering' },
    { key: 'designation', label: 'Designation', aliases: ['title', 'job title', 'position', 'role'], hint: 'Optional.', example: 'Consultant' },
    { key: 'email', label: 'Email', aliases: ['e mail', 'email address', 'mail'], hint: 'Guests already on the list with the same email or phone are skipped.', example: 'omar.saleh@fabrikam.com' },
    { key: 'phone', label: 'Phone', aliases: ['mobile', 'telephone', 'phone number', 'tel', 'gsm'], hint: 'Optional.', example: '+968 9123 4567' },
  ],
  projects: [
    { key: 'name', label: 'Name', required: true, aliases: ['project', 'project name', 'title'], hint: 'Required.', example: 'Northwind Warehouse Fit-out' },
    { key: 'code', label: 'Code', required: true, aliases: ['project code', 'key', 'short code'], hint: 'Required: 2–10 letters or numbers. Projects already here (same code) are skipped.', example: 'NWF' },
    { key: 'company', label: 'Company', aliases: ['main company', 'organisation', 'organization'], hint: 'A company on this site, by name or code. Empty: the usual company.', example: 'Contoso' },
    { key: 'manager', label: 'Manager', aliases: ['project manager', 'pm', 'owner', 'project owner', 'lead'], hint: 'Name, email or username of an active person. They own and run the project.', example: '' },
    { key: 'startDate', label: 'Start date', aliases: ['start', 'starts', 'begin', 'from'], hint: 'A date such as 2026-12-31 or 31/12/2026.', example: '2027-01-10' },
    { key: 'targetDate', label: 'Target date', aliases: ['target', 'end', 'end date', 'finish', 'finish date', 'due date', 'deadline', 'to'], hint: 'On or after the start date.', example: '2027-06-30' },
    // Department Management: departments by name or code, separated by semicolons.
    { key: 'departments', label: 'Departments', aliases: ['department', 'dept', 'depts'], hint: 'Departments on this site, by name or code, separated by semicolons. Optional.', example: 'Engineering' },
  ],
};

/**
 * Board Excel: the project template's sample rows, by their exact titles — left in the file, they are skipped, never
 * imported (a real task called “Sample …” still is).
 */
export const SAMPLE_TITLES = ['SAMPLE (delete this row): Inspect the Northwind site fence', 'SAMPLE (delete this row): Order paint for the Contoso office'] as const;

/** A header as compared: lower case, letters and digits only. */
export const headerKey = (s: string): string => s.normalize('NFKD').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

/** For each of the file's columns, the field it most likely is (null: none) — each field to one column at most. */
export function suggestMatches(kind: ImportKind, headers: string[]): Array<string | null> {
  const fields = IMPORT_FIELDS[kind];
  const taken = new Set<string>();
  const pick = (header: string, byLabel: boolean): string | null => {
    const key = headerKey(header);
    if (!key) return null;
    for (const f of fields) {
      if (taken.has(f.key)) continue;
      // A project's tasks exported by an Arabic account have Arabic column names (tasks only).
      const names = byLabel ? [f.label, f.key, ...(kind === 'tasks' ? [exportT('ar').t(f.label)] : [])] : f.aliases;
      if (names.some((n) => headerKey(n) === key)) return f.key;
    }
    return null;
  };
  // Exact field names first, then the other names (so "Title" goes to Title before "Task" could take it).
  const out: Array<string | null> = headers.map((h) => {
    const k = pick(h, true);
    if (k) taken.add(k);
    return k;
  });
  return out.map((k, i) => {
    if (k) return k;
    const alias = pick(headers[i]!, false);
    if (alias) taken.add(alias);
    return alias;
  });
}

/** The columns a project's exported task list adds that an import doesn't use (modules/project-tasks-excel writes them). */
export const LIST_ONLY_HEADERS = ['Task number', 'Progress', 'Milestone', 'Overdue', 'Created by', 'Created on', 'Completed on', 'Last changed'] as const;

/**
 * Which of the file's columns are those: known and left out, so nobody is asked to match them. Only in a file that is
 * an exported list (it starts with Task number and has Last changed) — in any other file a "Progress" column is the
 * person's own. A project field may have the same name: the list's own Task number is the first column of that name,
 * its other columns are the last ones (after the fields).
 */
export function listOnlyColumns(headers: string[]): boolean[] {
  const keys = headers.map(headerKey);
  const names = LIST_ONLY_HEADERS.map((h) => [headerKey(h), headerKey(exportT('ar').t(h))]);
  const last = (n: string[]) => Math.max(...n.map((k) => keys.lastIndexOf(k)));
  const isList = names[0]!.includes(keys.find((k) => k !== '') ?? '') && last(names.at(-1)!) >= 0;
  const out = headers.map(() => false);
  if (!isList) return out;
  out[keys.findIndex((k) => k !== '')] = true;
  for (const n of names.slice(1)) if (last(n) >= 0) out[last(n)] = true;
  return out;
}

/** The person's matches (one field key or null per column) → what is wrong with them, in words ([] = fine). */
export function checkMatches(kind: ImportKind, matches: Array<string | null>): string[] {
  const fields = IMPORT_FIELDS[kind];
  const byKey = new Map(fields.map((f) => [f.key, f]));
  const problems: string[] = [];
  const used = matches.filter((m): m is string => !!m);
  for (const m of new Set(used)) if (!byKey.has(m)) problems.push(`“${m}” isn’t a field you can import.`);
  for (const f of fields) if (used.filter((m) => m === f.key).length > 1) problems.push(`${f.label} is matched to more than one column.`);
  for (const f of fields) if (f.required && !used.includes(f.key)) problems.push(`Match a column to ${f.label}.`);
  if (kind === 'users' && !used.includes('name')) {
    for (const k of ['firstName', 'lastName']) {
      if (!used.includes(k)) problems.push(`Match a column to ${byKey.get(k)!.label} (or one column to Full name).`);
    }
  }
  return problems;
}
