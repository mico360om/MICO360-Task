import { buildXlsx, XLSX_CONTENT_TYPE, type XlsxColumn, type XlsxSheet, type XlsxValue } from '../../lib/xlsx-writer';
import { dueDayKey } from '../../lib/due-date';
import { fileSlug, formatDateTime, priorityLabel, PRIORITY_LABEL, wallClock } from '../../lib/export-format';
import { words, type Lang } from '../../lib/export-i18n';
import { fieldNumber, formatFieldValue, type TaskFieldDef } from '../tasks/task-fields';
import { IMPORT_FIELDS, SAMPLE_TITLES } from '../imports/import-fields';
import { MAX_IMPORT_ROWS } from '../imports/import-read';
import type { ImportDownload } from '../imports/import-files';

/**
 * Board Excel (30 Dec 2026): the files behind the Excel button on a project's Kanban board.
 *
 *   template  the project's own columns to fill in: its extra fields, two sample rows (skipped if left in), drop-down
 *             lists of its board columns, priorities and categories, its team to copy names from, and how to fill it in.
 *   list      its tasks, one a row, the header in row 1 so the file can be imported into another project, and a
 *             Summary sheet. Every text is written as text: a cell never runs as a formula.
 */
export interface ProjectForExcel {
  id: string;
  code: string;
  name: string;
  /** Its board's columns in order. */
  columns: Array<{ id: string; name: string }>;
  /** Its extra task fields in use. */
  fields: TaskFieldDef[];
}

export interface TemplateData extends ProjectForExcel {
  categories: string[];
  team: string[];
}

export interface TaskListRow {
  key: string;
  title: string;
  description: string;
  columnId: string;
  status: string;
  priority: string;
  assignees: string[];
  startDate: Date | null;
  dueDate: Date | null;
  estimatedHours: number | null;
  categories: string[];
  tags: string[];
  checklist: string[];
  /** Extra fields' stored values by field id. */
  fields: Record<string, string>;
  progress: number;
  isMilestone: boolean;
  overdue: boolean;
  createdBy: string;
  createdAt: Date;
  completedAt: Date | null;
  updatedAt: Date;
}

/** The order people fill a task in; every import column is here. */
const ORDER = ['title', 'description', 'status', 'priority', 'assignees', 'startDate', 'dueDate', 'estimatedHours', 'categories', 'tags', 'checklist'] as const;
type Key = (typeof ORDER)[number];
const fieldOf = (key: Key) => IMPORT_FIELDS.tasks.find((f) => f.key === key)!;

const fieldHeader = (f: TaskFieldDef) => (f.type === 'MONEY' ? `${f.name} (${(f.currency ?? 'OMR').toUpperCase()})` : f.name);
const fieldKind = (f: TaskFieldDef): XlsxColumn['kind'] => (f.type === 'NUMBER' || f.type === 'MONEY' ? 'number' : f.type === 'DATE' ? 'date' : 'text');
const DAY_MS = 86_400_000;

export function projectTemplateFile(p: TemplateData, opts: { lang?: Lang; now: Date; timeZone: string }): ImportDownload {
  const lang = opts.lang ?? 'en';
  const { t } = words(lang);
  const LISTS = t('Lists');
  // The lists the drop-downs read, one a column. The values stay as the import reads them (English priorities).
  const lists: Array<{ header: string; values: string[] }> = [
    { header: 'Status', values: p.columns.map((c) => c.name) },
    { header: 'Priority', values: Object.values(PRIORITY_LABEL) },
    { header: 'Categories', values: p.categories },
    { header: 'Assignees', values: p.team },
  ];
  const listed = new Map<string, number>();
  for (const f of p.fields) {
    const values = f.type === 'DROPDOWN' ? (f.options ?? []).map((o) => o.label) : f.type === 'YES_NO' ? ['Yes', 'No'] : [];
    if (values.length) listed.set(f.id, lists.push({ header: fieldHeader(f), values }) - 1);
  }
  const choices = (column: number, strict: boolean): Pick<XlsxColumn, 'choices'> => ({ choices: { sheet: LISTS, column, count: lists[column]!.values.length, strict } });
  const columns: XlsxColumn[] = [
    ...ORDER.map((key): XlsxColumn => ({
      header: fieldOf(key).label,
      wrap: key === 'description' || key === 'checklist',
      kind: key === 'startDate' || key === 'dueDate' ? 'date' : key === 'estimatedHours' ? 'number' : 'text',
      ...(key === 'status' ? choices(0, true) : key === 'priority' ? choices(1, true) : key === 'categories' ? choices(2, false) : key === 'assignees' ? choices(3, false) : {}),
    })),
    ...p.fields.map((f): XlsxColumn => ({ header: fieldHeader(f), kind: fieldKind(f), ...(listed.has(f.id) ? choices(listed.get(f.id)!, true) : {}) })),
  ];
  const day = (days: number) => ({ date: dueDayKey(new Date(opts.now.getTime() + days * DAY_MS), opts.timeZone)! });
  const sample = (v: Partial<Record<Key, XlsxValue>>): XlsxValue[] => [...ORDER.map((k) => v[k] ?? ''), ...p.fields.map(() => '')];
  const rows = [
    sample({ title: SAMPLE_TITLES[0], description: 'Check the north side after the storm.', status: p.columns[0]?.name, priority: 'High', startDate: day(0), dueDate: day(7), estimatedHours: 4, categories: p.categories[0], tags: 'Safety, Fabrikam', checklist: 'Walk the fence\nPhotograph damage\nOrder repairs' }),
    sample({ title: SAMPLE_TITLES[1], status: (p.columns[1] ?? p.columns[0])?.name, priority: 'Normal', dueDate: day(14), estimatedHours: 1.5, tags: 'Contoso' }),
  ];
  const deepest = Math.max(...lists.map((l) => l.values.length), 0);
  const hint = (key: Key): string => {
    if (key === 'status') return t('Pick one of this project’s board columns from the list. Empty: the first column.');
    if (key === 'assignees') return t('Names from the Lists sheet, separated by commas.');
    if (key === 'categories') return p.categories.length ? t('Pick a category from the list, or type several separated by commas.') : t('This project has no categories. Leave it empty.');
    return t(fieldOf(key).hint);
  };
  const sheets: XlsxSheet[] = [
    { name: t('Tasks'), columns, rows, choiceRows: MAX_IMPORT_ROWS },
    { name: LISTS, columns: lists.map((l) => ({ header: l.header })), rows: Array.from({ length: deepest }, (_, i) => lists.map((l) => l.values[i] ?? '')) },
    {
      name: t('How to fill it in'),
      title: t('Importing tasks into {name}', { name: p.name }),
      notes: [
        t('Fill in one row for each task on the first sheet. Keep the header row.'),
        t('The two sample rows show how it looks. Delete them, or leave them: they are never imported.'),
        t('A task with the same title as one already in the project is skipped. Nothing existing is changed.'),
        ...(lang === 'ar' ? [t('Keep the column names in English, as they are: the import reads them.')] : []),
        t('At most 1,000 rows in one file.'),
      ],
      columns: [{ header: t('Column') }, { header: t('What to enter'), wrap: true }],
      rows: [...ORDER.map((k) => [fieldOf(k).label, hint(k)]), ...p.fields.map((f) => [fieldHeader(f), f.helpText || (listed.has(f.id) ? t('Pick one from the list.') : t('This project’s own field.'))])],
    },
  ];
  const title = t('{name}: import template', { name: p.name });
  return { fileName: `${fileSlug(`${p.code} ${p.name}`)}-import-template.xlsx`, contentType: XLSX_CONTENT_TYPE, body: buildXlsx(sheets, { title, lang }, opts.now) };
}

export interface TaskListOptions {
  lang?: Lang;
  now: Date;
  timeZone: string;
  by?: string | null;
  /** The ticked tasks only. */
  selected: boolean;
  /** How many there are, when more than the file holds. */
  total: number;
}

export function taskListFile(p: ProjectForExcel, tasks: TaskListRow[], opts: TaskListOptions): ImportDownload {
  const lang = opts.lang ?? 'en';
  const { t } = words(lang);
  const day = (d: Date | null): XlsxValue => {
    const key = d ? dueDayKey(d, opts.timeZone) : null;
    return key ? { date: key } : '';
  };
  const at = (d: Date | null): XlsxValue => (d ? { date: wallClock(d, opts.timeZone) } : '');
  const value: Record<Key, (r: TaskListRow) => XlsxValue> = {
    title: (r) => r.title,
    description: (r) => r.description,
    status: (r) => r.status,
    priority: (r) => priorityLabel(r.priority, lang),
    assignees: (r) => r.assignees.join(', '),
    startDate: (r) => day(r.startDate),
    dueDate: (r) => day(r.dueDate),
    estimatedHours: (r) => r.estimatedHours,
    categories: (r) => r.categories.join(', '),
    tags: (r) => r.tags.join(', '),
    checklist: (r) => r.checklist.join('\n'),
  };
  const extra = (f: TaskFieldDef, stored: string | undefined): XlsxValue => {
    if (!stored) return '';
    if (f.type === 'DATE') return { date: stored };
    return fieldNumber(f, stored) ?? formatFieldValue(f, stored);
  };
  const columns: XlsxColumn[] = [
    { header: t('Task number') },
    ...ORDER.map((key): XlsxColumn => ({ header: t(fieldOf(key).label), wrap: key === 'description' || key === 'checklist', kind: key === 'startDate' || key === 'dueDate' ? 'date' : key === 'estimatedHours' ? 'number' : 'text' })),
    ...p.fields.map((f): XlsxColumn => ({ header: fieldHeader(f), kind: fieldKind(f), wrap: f.type === 'LONG_TEXT' })),
    { header: t('Progress'), kind: 'percent' },
    { header: t('Milestone') },
    { header: t('Overdue') },
    { header: t('Created by') },
    { header: t('Created on'), kind: 'datetime' },
    { header: t('Completed on'), kind: 'datetime' },
    { header: t('Last changed'), kind: 'datetime' },
  ];
  const yes = (v: boolean) => (v ? t('Yes') : '');
  const rows = tasks.map((r): XlsxValue[] => [r.key, ...ORDER.map((k) => value[k](r)), ...p.fields.map((f) => extra(f, r.fields[f.id])), r.progress, yes(r.isMilestone), yes(r.overdue), r.createdBy, at(r.createdAt), at(r.completedAt), at(r.updatedAt)]);
  // The board's columns in order, then any a task still sits in that the board no longer shows.
  const states = [...p.columns];
  for (const r of tasks) if (!states.some((c) => c.id === r.columnId)) states.push({ id: r.columnId, name: r.status });
  const when = `${formatDateTime(opts.now, opts.timeZone, lang)} (${opts.timeZone})`;
  const sheets: XlsxSheet[] = [
    { name: t('Tasks'), columns, rows, empty: t('No tasks.') },
    {
      name: t('Summary'),
      title: `${p.name} (${p.code})`,
      notes: [
        opts.by ? t('Generated {when} by {name}', { when, name: opts.by }) : t('Generated {when}', { when }),
        opts.selected ? t('Only the tasks that were ticked.') : t('The project’s current tasks. Archived and deleted tasks are not included.'),
        ...(opts.total > tasks.length ? [t('The project has {total} tasks: the first {shown} are here.', { total: opts.total, shown: tasks.length })] : []),
      ],
      columns: [{ header: t('Status') }, { header: t('Tasks'), kind: 'integer' }],
      rows: [...states.map((c): XlsxValue[] => [c.name, tasks.filter((r) => r.columnId === c.id).length]), [t('Total'), tasks.length]],
    },
  ];
  return { fileName: `${fileSlug(`${p.code} ${p.name}`)}-tasks.xlsx`, contentType: XLSX_CONTENT_TYPE, body: buildXlsx(sheets, { title: t('{name}: tasks', { name: p.name }), lang }, opts.now) };
}
