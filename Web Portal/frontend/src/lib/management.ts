/**
 * The Management page's words and its filters in the address (?projects=a,b&owner=…&status=…&weeks=…),
 * kept short: the defaults (every project, anyone, the statuses still going, 12 weeks) are left out.
 */
import type { ManagementFilters, ManagementOverview, ProjectChoice, ProjectStatus, Rag } from '../api/management';
import { zonedDayKey } from './due-date';
import { dayText } from './day-words';
import { currentLang, msg, plural, t } from './i18n';
import { fmtDate } from './i18n/format';

export const PROJECT_STATUSES: ProjectStatus[] = ['PLANNING', 'ACTIVE', 'ON_HOLD', 'COMPLETED', 'ARCHIVED'];
export const DEFAULT_STATUSES: ProjectStatus[] = ['PLANNING', 'ACTIVE', 'ON_HOLD'];
export const PERIODS = [4, 12, 26] as const;
export const STATUS_LABEL: Record<ProjectStatus, string> = { PLANNING: msg('Planning'), ACTIVE: msg('Active'), ON_HOLD: msg('On hold'), COMPLETED: msg('Completed'), ARCHIVED: msg('Archived') };
export const RAG_WORD: Record<Rag, string> = { RED: msg('Red'), AMBER: msg('Amber'), GREEN: msg('Green') };

const KEYS = ['projects', 'owner', 'status', 'weeks'] as const;
const list = (v: string | null) => [...new Set((v ?? '').split(',').map((x) => x.trim()).filter(Boolean))];
const sameStatuses = (a: ProjectStatus[], b: ProjectStatus[]) => a.length === b.length && a.every((s) => b.includes(s));

export function filtersFromParams(params: URLSearchParams): ManagementFilters {
  const statuses = PROJECT_STATUSES.filter((s) => list(params.get('status')).includes(s));
  const weeks = Number(params.get('weeks'));
  return {
    projectIds: list(params.get('projects')),
    ownerId: params.get('owner') || null,
    statuses: statuses.length ? statuses : [...DEFAULT_STATUSES],
    weeks: (PERIODS as readonly number[]).includes(weeks) ? (weeks as ManagementFilters['weeks']) : 12,
  };
}

/** The address with these filters (only what differs from the defaults); everything else in it is kept. */
export function withFilters(params: URLSearchParams, f: ManagementFilters): URLSearchParams {
  const next = new URLSearchParams(params);
  for (const k of KEYS) next.delete(k);
  if (f.projectIds.length) next.set('projects', f.projectIds.join(','));
  if (f.ownerId) next.set('owner', f.ownerId);
  if (!sameStatuses(f.statuses, DEFAULT_STATUSES)) next.set('status', f.statuses.join(','));
  if (f.weeks !== 12) next.set('weeks', String(f.weeks));
  return next;
}

export const isDefaultFilters = (f: ManagementFilters) => f.projectIds.length === 0 && !f.ownerId && sameStatuses(f.statuses, DEFAULT_STATUSES) && f.weeks === 12;

/**
 * Chosen projects that aren't shown: why — another owner is chosen ('owner'; an older server, without each
 * project's owner, can't say), else their status ('status'); null when no project is chosen.
 */
export function whyChosenHidden(f: ManagementFilters, choices: readonly ProjectChoice[]): 'owner' | 'status' | null {
  if (f.projectIds.length === 0) return null;
  const chosen = choices.filter((p) => f.projectIds.includes(p.id));
  if (f.ownerId && chosen.length && chosen.every((p) => p.ownerId !== undefined && p.ownerId !== f.ownerId)) return 'owner';
  return 'status';
}

/**
 * What the page shows, for its header: "All projects"; "The projects you run · 5 projects"; "Only my projects · 5 projects";
 * or, when the filters narrow it, "3 of 12 projects · Owner: Sara · Planning, Active" (the period is said after it).
 */
export function scopeWords(o: Pick<ManagementOverview, 'scope' | 'myProjectsOnly' | 'projects' | 'options'>, f: ManagementFilters): string {
  const shown = o.projects.length;
  const total = o.options.projects.length;
  const owner = f.ownerId ? o.options.owners.find((p) => p.id === f.ownerId)?.name : null;
  const statuses = sameStatuses(f.statuses, DEFAULT_STATUSES) ? null : PROJECT_STATUSES.filter((s) => f.statuses.includes(s)).map((s) => t(STATUS_LABEL[s]));
  const narrowed = f.projectIds.length > 0 || !!f.ownerId || !!statuses;
  const lead = o.myProjectsOnly ? t('Only my projects') : o.scope === 'RUN' ? t('The projects you run') : null;
  const parts: string[] = [];
  if (lead) parts.push(lead);
  if (narrowed) parts.push(plural(total, { one: '{shown} of {count} project', other: '{shown} of {count} projects' }, { shown }));
  else if (lead) parts.push(plural(shown, { one: '{count} project', other: '{count} projects' }));
  else parts.push(t('All projects'));
  if (owner) parts.push(t('Owner: {name}', { name: owner }));
  if (statuses) parts.push(statuses.join(t(', ', undefined, 'list separator')));
  return parts.join(' · ');
}

/** Chosen projects the server no longer offers (another company picked, deleted, an old link): to leave the address. */
export const notOffered = (f: ManagementFilters, choices: readonly ProjectChoice[]) => f.projectIds.filter((id) => !choices.some((p) => p.id === id));

/**
 * "3 working days late" (the server counts the project's company's working days; "Late" when late only
 * by days off), "Due today", "Due tomorrow", "In 19 days", "No date" — or "Waiting for approval".
 */
export function milestoneText(m: { due: string | null; daysLeft: number | null; waiting?: boolean; workingDaysLate?: number }): string {
  if (m.waiting) return t('Waiting for approval');
  if (!m.due || m.daysLeft === null) return t('No date');
  if (m.daysLeft < 0 && m.workingDaysLate !== undefined)
    return m.workingDaysLate > 0 ? plural(m.workingDaysLate, { one: '{count} working day late', other: '{count} working days late' }) : t('Late');
  if (m.daysLeft < 0) return plural(-m.daysLeft, { one: '{count} day late', other: '{count} days late' });
  if (m.daysLeft === 0) return t('Due today');
  if (m.daysLeft === 1) return t('Due tomorrow');
  return plural(m.daysLeft, { one: 'In {count} day', other: 'In {count} days' });
}

const noon = (key: string) => Date.parse(`${key}T12:00:00Z`);
/** "Today", "Yesterday", "26 days ago" — company days. */
export function idleText(at: string, today: string, timeZone: string): string {
  const days = Math.round((noon(today) - noon(zonedDayKey(new Date(at), timeZone))) / 86_400_000);
  if (days <= 0) return t('Today');
  if (days === 1) return t('Yesterday');
  return plural(days, { one: '{count} day ago', other: '{count} days ago' });
}

/** A 'YYYY-MM-DD' day in Arabic (the day itself, never moved by a time zone); English keeps lib/day-words' fixed words. */
const arabicDay = (key: string, opts: Intl.DateTimeFormatOptions) => (/^\d{4}-\d{2}-\d{2}/.test(key ?? '') ? fmtDate(`${key.slice(0, 10)}T12:00:00Z`, { ...opts, timeZone: 'UTC' }) : '');

/** "Wed 28 Oct" for a 'YYYY-MM-DD' day ("Wed 30 Sep", never "Sept"). */
export const shortDay = (key: string) => (currentLang() === 'ar' ? arabicDay(key, { weekday: 'short', day: 'numeric', month: 'short' }) : dayText(key, { weekday: 'short', year: false }));
/** "9 Aug" for a 'YYYY-MM-DD' day. */
export const dayMonth = (key: string) => (currentLang() === 'ar' ? arabicDay(key, { day: 'numeric', month: 'short' }) : dayText(key, { year: false }));
