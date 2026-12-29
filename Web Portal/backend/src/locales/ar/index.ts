/**
 * Arabic version, stage E (Dec 2026): the server's Arabic catalog — every file in this folder, merged. Each file is
 * imported by name so the build (tsc, resolveJsonModule) copies it to dist; server-catalog.test.ts fails when a JSON
 * file here is missing from this list.
 *
 * Keys are the English text (or `context|text`); a key with `{name}` holes is also a pattern that a finished English
 * sentence is matched against (lib/server-i18n.ts), so error messages and notices keep their English in the code.
 * `value|<English>` entries translate a value matched inside a pattern (a status, a priority…).
 */
import type { Catalog } from '../../lib/i18n-core';
import errors1 from './e-errors-1.json';
import errors2 from './e-errors-2.json';
import errors3 from './e-errors-3.json';
import errors4 from './e-errors-4.json';
import notices from './e-notices.json';
import emails from './e-emails.json';
import daily from './e-daily.json';
import sms from './e-sms.json';
import sentences from './e-sentences.json';
import values from './e-values.json';
import weather from './g-weather.json';
import calendar from './g-calendar.json';
import remind from './g-remind.json';
import starred from './g-starred.json';
import departments from './g-departments.json';
import birthdays from './g-birthdays.json';
import monthlyReports from './g-monthly-reports.json';
import profile from './g-profile.json';
import security from './h-security.json';
import usage from './h-usage.json';
import backups from './h-backups.json';
import ai from './i-ai.json';
import activity from './g-activity.json';
import errors5 from './e-errors-5.json';
import photos from './g-photos.json';
import decisions from './j-decisions.json';
import tracking from './j-tracking.json';
import imports from './k-imports.json';

export const AR_FILES: Record<string, Catalog> = {
  'e-errors-1.json': errors1,
  'e-errors-2.json': errors2,
  'e-errors-3.json': errors3,
  'e-errors-4.json': errors4,
  'e-notices.json': notices as Catalog,
  'e-emails.json': emails as Catalog,
  'e-daily.json': daily as Catalog,
  'e-sms.json': sms as Catalog,
  'e-sentences.json': sentences as Catalog,
  'e-values.json': values as Catalog,
  'g-weather.json': weather as Catalog,
  'g-calendar.json': calendar as Catalog,
  'g-remind.json': remind as Catalog,
  'g-starred.json': starred as Catalog,
  'g-departments.json': departments as Catalog,
  'g-birthdays.json': birthdays as Catalog,
  'g-monthly-reports.json': monthlyReports as Catalog,
  'g-profile.json': profile as Catalog,
  'h-security.json': security as Catalog,
  'h-usage.json': usage as Catalog,
  'h-backups.json': backups as Catalog,
  'i-ai.json': ai as Catalog,
  'g-activity.json': activity as Catalog,
  'e-errors-5.json': errors5 as Catalog,
  'g-photos.json': photos as Catalog,
  'j-decisions.json': decisions as Catalog,
  'j-tracking.json': tracking as Catalog,
  'k-imports.json': imports as Catalog,
};

/**
 * Pieces of wording that only t()/plural() look up (activity lines, repeat rules, button labels). A finished English
 * sentence is never matched against them: "{names} and {last}" would fit any text with "and" in it, a task title too.
 */
export const AR_WORDING: Catalog = activity as Catalog;

export const AR_CATALOG: Catalog = Object.assign({}, ...Object.values(AR_FILES)) as Catalog;
