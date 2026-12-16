import { t } from './i18n';

/**
 * Arabic version (1.42.0): a board column's name to show. Column names are stored per project, as typed; the site's own
 * starting names (new projects, templates, the demo data, older defaults) show in the reader's language while the
 * column still has EXACTLY that English name — a column someone renamed shows as they typed it. Each word is written
 * out here so the extract script finds it.
 */
const DEFAULT_COLUMN_WORDS: Record<string, () => string> = {
  Backlog: () => t('Backlog', undefined, 'column'),
  'To Do': () => t('To Do', undefined, 'column'),
  'In Progress': () => t('In Progress', undefined, 'column'),
  'Waiting / Blocked': () => t('Waiting / Blocked', undefined, 'column'),
  Blocked: () => t('Blocked', undefined, 'column'),
  'Follow-Up Required': () => t('Follow-Up Required', undefined, 'column'),
  Review: () => t('Review', undefined, 'column'),
  Done: () => t('Done', undefined, 'column'),
  Completed: () => t('Completed', undefined, 'column'),
};

/** The column's name in the language in force when it is an untouched default; otherwise as typed. */
export function columnName(name: string): string {
  const word = Object.prototype.hasOwnProperty.call(DEFAULT_COLUMN_WORDS, name) ? DEFAULT_COLUMN_WORDS[name] : undefined;
  return word ? word() : name;
}
