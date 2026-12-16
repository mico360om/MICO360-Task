import { dayText } from '../../lib/i18n/day-words-l10n';
import { msg, t } from '../../lib/i18n';
import { FIELD_WORDS, MAX_PROJECT_FIELDS, formatFieldValue, type TaskFieldDef, type TaskFieldType } from '../../lib/task-fields';

/**
 * Task fields' words in the language in force (Arabic version, Dec 2026). lib/task-fields.ts is shared byte-for-byte
 * with the server and imports nothing, so its English stays there; the screens show it through these.
 */
const TYPE_WORDS: Record<TaskFieldType, string> = {
  TEXT: msg('Text'),
  LONG_TEXT: msg('Long text'),
  NUMBER: msg('Number'),
  MONEY: msg('Money'),
  DATE: msg('Date'),
  DROPDOWN: msg('Dropdown'),
  YES_NO: msg('Yes/No'),
  LINK: msg('Link'),
};

/** "Text", "Yes/No"… */
export const fieldTypeLabel = (type: TaskFieldType): string => t(TYPE_WORDS[type] ?? type);

/** A stored value as people read it, in the language in force ("Yes" → نعم, a date's month in words). */
export function shownFieldValue(field: TaskFieldDef, value: string | null | undefined): string {
  if (value === 'yes' && field.type === 'YES_NO') return t('Yes');
  if (value === 'no' && field.type === 'YES_NO') return t('No');
  if (field.type === 'DATE' && value && /^\d{4}-\d{2}-\d{2}$/.test(value)) return dayText(value);
  return formatFieldValue(field, value);
}

export const fieldWords = {
  notManager: () => t('Only admins, Managers and this project’s managers can change its task fields.'),
  full: () => t('A project can have up to {max} task fields (archived ones count).', { max: MAX_PROJECT_FIELDS }),
};

/** The shared rules' problems (lib/task-fields), English → the language in force; anything else as it came. */
const PROBLEMS: [RegExp, (m: RegExpExecArray) => string][] = [
  [/^(.+) can be up to (\d+) characters\.$/s, (m) => t('{name} can be up to {max} characters.', { name: m[1]!, max: m[2]! })],
  [/^(.+) must be a number\.$/s, (m) => t('{name} must be a number.', { name: m[1]! })],
  [/^(.+) must be an amount, like 150\.000\.$/s, (m) => t('{name} must be an amount, like 150.000.', { name: m[1]! })],
  [/^(.+) must be a date, like 15\/12\/2026\.$/s, (m) => t('{name} must be a date, like 15/12/2026.', { name: m[1]! })],
  [/^(.+) must be Yes or No\.$/s, (m) => t('{name} must be Yes or No.', { name: m[1]! })],
  [/^(.+) must be a web link, like https:\/\/contoso\.com\.$/s, (m) => t('{name} must be a web link, like https://contoso.com.', { name: m[1]! })],
  [/^(.+) must be one of: (.+)\.$/s, (m) => t('{name} must be one of: {options}.', { name: m[1]!, options: m[2]! })],
  [/^(.+) can’t be filled in\.$/s, (m) => t('{name} can’t be filled in.', { name: m[1]! })],
  [/^Fill in (.+)\.$/s, (m) => t('Fill in {name}.', { name: m[1]! })],
  [/^A field’s name can be up to (\d+) characters\.$/, (m) => t('A field’s name can be up to {max} characters.', { max: m[1]! })],
  [/^Help text can be up to (\d+) characters\.$/, (m) => t('Help text can be up to {max} characters.', { max: m[1]! })],
  [/^A dropdown can have up to (\d+) options\.$/, (m) => t('A dropdown can have up to {max} options.', { max: m[1]! })],
  [/^An option can be up to (\d+) characters\.$/, (m) => t('An option can be up to {max} characters.', { max: m[1]! })],
  [/^A project can have up to (\d+) task fields \(archived ones count\)\.$/, (m) => t('A project can have up to {max} task fields (archived ones count).', { max: m[1]! })],
];
const FIXED: Record<string, () => string> = {
  [FIELD_WORDS.notManager]: fieldWords.notManager,
  [FIELD_WORDS.duplicate]: () => t('This project already has a field with that name.'),
  'Give the field a name.': () => t('Give the field a name.'),
  'Pick the kind of field.': () => t('Pick the kind of field.'),
  'The currency is a three-letter code, like OMR or USD.': () => t('The currency is a three-letter code, like OMR or USD.'),
  'Add at least one option.': () => t('Add at least one option.'),
  'Two options have the same name.': () => t('Two options have the same name.'),
};

export function fieldProblem(text: string): string {
  const fixed = FIXED[text];
  if (fixed) return fixed();
  for (const [re, say] of PROBLEMS) {
    const m = re.exec(text);
    if (m) return say(m);
  }
  return text;
}
