import { msg, plural, t } from '../../lib/i18n';

/** 1.24 The words of the admins' Guest contacts page (the shared GUEST_WORDS hold the rest). */

/** "On 3 tasks", "On 1 task", "Not on any task" (Recycle Bin tasks count, as the server counts them). */
export function onTasksText(n: number): string {
  if (n <= 0) return t('Not on any task');
  return plural(n, { one: 'On 1 task', other: 'On {count} tasks' });
}

/** "1 guest ticked", "3 guests ticked". */
export const tickedText = (n: number) => plural(n, { one: '{count} guest ticked', other: '{count} guests ticked' });

/** "Merged into Ahmed (Acme), 3 tasks updated." */
export const mergedText = (label: string, tasks: number) =>
  plural(tasks, { one: 'Merged into {label}, 1 task updated.', other: 'Merged into {label}, {count} tasks updated.' }, { label });

/** The server's own words when guests of two companies are sent together, and what to do. */
export const MIXED_COMPANIES = msg('Only guests on the same company’s list can be merged. Tick guests of one company.');
export const TICK_TWO = msg('Tick two or more guests of one company to merge them.');

/**
 * The shared guest words (lib/guest-contacts and lib/external-contacts are shared byte for byte with the server, so
 * they can't call t()) that the admins' guest screens show — named here for the extract script; the screens show
 * them with t(GUEST_WORDS.…).
 */
export const SHARED_GUEST_WORDS = [
  msg('Guest contacts'),
  msg('Your company’s list of guests — people outside the company named on tasks for the record. They never sign in or get emails.'),
  msg('This guest is on tasks (some may be in the Recycle Bin), so they can’t be removed. Retire them instead.'),
  msg('Retired'),
  msg('Search guests by name, company, email or phone'),
  msg('Name'),
  msg('Company'),
  msg('Designation'),
  msg('Email'),
  msg('Phone'),
  msg('Notes'),
  msg('Enter the guest’s name.'),
  msg('Enter a valid email address, like name@company.com.'),
  msg('A phone number can only have digits, spaces, + and -.'),
] as const;
