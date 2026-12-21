import type { ProjectOverview, ProjectOverviewWithHealth, ProjectStats, ProjectStatus } from '../api/projects';
import { dueDayKey, shiftDayKey, zonedDayKey } from './due-date';
import { currentLang, msg, plural, t } from './i18n';
import { fmtDate } from './i18n/format';

/**
 * The Projects page's list rules: which tab a project sits under, search, the owner and "only
 * mine" filters, sorting, "needs attention", and the card's wording. Pure, so the page and its
 * tests agree. Days are 'YYYY-MM-DD' keys; "today" is the company's (see lib/due-date).
 */

export type StatusTab = 'all' | 'active' | 'planning' | 'on-hold' | 'completed' | 'archived';
export type ProjectSort = 'attention' | 'name' | 'updated' | 'target' | 'progress';

export interface ProjectListState {
  status: StatusTab;
  /** The search words. */
  q: string;
  /** An owner's id; '' = anyone. */
  owner: string;
  sort: ProjectSort;
  /** Only projects I own, manage or am on the team of. */
  mine: boolean;
  /** 1.23.6: the projects of one client (as a search result named it; case and spaces don't matter); '' = any. */
  client: string;
  /** Starred items: only the projects this person starred. */
  starred: boolean;
}

/** The tabs in order. "All" is every project except the archived ones, which only show under their own tab. */
export const STATUS_TABS: { value: StatusTab; label: string; status: ProjectStatus | null }[] = [
  { value: 'all', label: msg('All'), status: null },
  { value: 'active', label: msg('Active'), status: 'ACTIVE' },
  { value: 'planning', label: msg('Planning'), status: 'PLANNING' },
  { value: 'on-hold', label: msg('On hold'), status: 'ON_HOLD' },
  { value: 'completed', label: msg('Completed'), status: 'COMPLETED' },
  { value: 'archived', label: msg('Archived'), status: 'ARCHIVED' },
];

export const PROJECT_SORTS: { value: ProjectSort; label: string; phrase: string }[] = [
  { value: 'attention', label: msg('Needs attention'), phrase: msg('most overdue first') },
  { value: 'name', label: msg('Name'), phrase: msg('A to Z') },
  { value: 'updated', label: msg('Recently updated'), phrase: msg('recently updated first') },
  { value: 'target', label: msg('Target date'), phrase: msg('nearest target date first') },
  { value: 'progress', label: msg('Progress'), phrase: msg('least done first') },
];

export const DEFAULT_LIST_STATE: ProjectListState = { status: 'all', q: '', owner: '', sort: 'attention', mine: false, client: '', starred: false };

const isTab = (v: string | null): v is StatusTab => STATUS_TABS.some((t) => t.value === v);
const isSort = (v: string | null): v is ProjectSort => PROJECT_SORTS.some((s) => s.value === v);

/** The list's state from the address (`?status=…&q=…&owner=…&sort=…&mine=1&starred=1`); unknown values fall back to the defaults. */
export function readListState(params: URLSearchParams): ProjectListState {
  const status = params.get('status');
  const sort = params.get('sort');
  return {
    status: isTab(status) ? status : 'all',
    q: params.get('q') ?? '',
    owner: params.get('owner') ?? '',
    sort: isSort(sort) ? sort : 'attention',
    mine: params.get('mine') === '1',
    client: (params.get('client') ?? '').slice(0, 200),
    starred: params.get('starred') === '1',
  };
}

/** The address after a change: defaults are left out, anything else already there is kept. */
export function writeListState(prev: URLSearchParams, changes: Partial<ProjectListState>): URLSearchParams {
  const next = new URLSearchParams(prev);
  for (const [key, value] of Object.entries(changes) as [keyof ProjectListState, ProjectListState[keyof ProjectListState]][]) {
    const text = key === 'mine' || key === 'starred' ? (value ? '1' : '') : String(value ?? '');
    if (!text || value === DEFAULT_LIST_STATE[key]) next.delete(key);
    else next.set(key, text);
  }
  return next;
}

/** Every word must appear in the name, code, client or project number; case doesn't matter. */
export function matchesSearch(p: Pick<ProjectOverview, 'name' | 'code' | 'clientName' | 'number'>, q: string): boolean {
  const words = q.toLocaleLowerCase('en').split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  const text = [p.name, p.code, p.clientName, p.number].filter(Boolean).join(' ').toLocaleLowerCase('en');
  return words.every((w) => text.includes(w));
}

export function inTab(p: Pick<ProjectOverview, 'status'>, tab: StatusTab): boolean {
  if (tab === 'all') return p.status !== 'ARCHIVED';
  return STATUS_TABS.find((t) => t.value === tab)?.status === p.status;
}

export function tabCounts(projects: Pick<ProjectOverview, 'status'>[]): Record<StatusTab, number> {
  const out = Object.fromEntries(STATUS_TABS.map((t) => [t.value, 0])) as Record<StatusTab, number>;
  for (const p of projects) for (const t of STATUS_TABS) if (inTab(p, t.value)) out[t.value] += 1;
  return out;
}

/**
 * Search, owner and "only mine" — everything but the tab, so the tab counts can follow them. "Mine"
 * (I own it, manage it or am on its team; having created it is not enough) comes from the server.
 */
export function filterProjects(projects: ProjectOverview[], state: ProjectListState): ProjectOverview[] {
  return projects.filter((p) => matchesSearch(p, state.q) && (!state.owner || p.ownerId === state.owner) && (!state.mine || p.mine) && (!state.client || sameClient(p.clientName, state.client)));
}

/** 1.23.6: the same client, whatever its case and spaces ("NWT " is "nwt"). */
export function sameClient(a: string | null | undefined, b: string): boolean {
  const norm = (v: string) => v.replace(/\s+/g, ' ').trim().toLocaleLowerCase('en');
  return !!a && norm(a) === norm(b);
}

export function ownerOptions(projects: ProjectOverview[]): { id: string; name: string }[] {
  const seen = new Map<string, string>();
  for (const p of projects) if (p.owner && !seen.has(p.owner.id)) seen.set(p.owner.id, p.owner.name);
  return [...seen].map(([id, name]) => ({ id, name })).sort((a, b) => compareNames(a.name, b.name));
}

/** The target day: a date-only value keeps its day; a moment is read in the company zone (as the project dashboard does). */
const targetKey = (p: Pick<ProjectOverview, 'targetDate'>, timeZone: string) => dueDayKey(p.targetDate, timeZone);
const finished = (status: ProjectStatus) => status === 'COMPLETED' || status === 'ARCHIVED';

/** Past its target date while still going (not Completed or Archived). */
export function targetPassed(p: Pick<ProjectOverview, 'targetDate' | 'status'>, today: string, timeZone = 'UTC'): boolean {
  const key = targetKey(p, timeZone);
  return key !== null && key < today && !finished(p.status);
}

/** An overdue task, or past its target date while still going. Archived projects never need attention. */
export function needsAttention(p: ProjectOverview, today: string, timeZone = 'UTC'): boolean {
  if (p.status === 'ARCHIVED') return false;
  return p.stats.overdue > 0 || targetPassed(p, today, timeZone);
}

const projectsText = (n: number) => plural(n, { one: '{count} project', other: '{count} projects' });

/** "12 projects · 3 need attention" — open projects (not archived) and how many of them need attention. */
export function headerSummary(projects: ProjectOverview[], today: string, timeZone = 'UTC'): string {
  if (projects.length === 0) return t('No projects yet');
  const open = projects.filter((p) => p.status !== 'ARCHIVED');
  const attention = open.filter((p) => needsAttention(p, today, timeZone)).length;
  const base = projectsText(open.length);
  return attention ? plural(attention, { one: '{projects} · {count} needs attention', other: '{projects} · {count} need attention' }, { projects: base }) : base;
}

/** "8 projects · most overdue first" — announced as the filters change. */
export function countLine(n: number, sort: ProjectSort): string {
  if (n === 0) return t('No projects');
  return t('{projects} · {order}', { projects: projectsText(n), order: t(PROJECT_SORTS.find((s) => s.value === sort)!.phrase) });
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
const compareNames = (a: string, b: string) => collator.compare(a, b);
const byName = (a: ProjectOverview, b: ProjectOverview) => compareNames(a.name, b.name);
/** Ascending, with the missing ones last. */
const keyOrder = (a: string | null, b: string | null) => (a === b ? 0 : a === null ? 1 : b === null ? -1 : a < b ? -1 : 1);
/** Done share in the project's own mode: 1.23.5 — by weight when it counts by weight (its card's figure). */
const doneShare = (p: ProjectOverviewWithHealth) =>
  !p.stats.total ? Infinity : p.health?.completion.mode === 'WEIGHT' ? p.health.completion.pct / 100 : p.stats.done / p.stats.total;
const targetGroup = (p: ProjectOverview, tz: string) => (targetKey(p, tz) === null ? 2 : finished(p.status) ? 1 : 0);

const SORTERS: Record<ProjectSort, (today: string, timeZone: string) => (a: ProjectOverview, b: ProjectOverview) => number> = {
  attention: (today, tz) => (a, b) =>
    b.stats.overdue - a.stats.overdue ||
    Number(targetPassed(b, today, tz)) - Number(targetPassed(a, today, tz)) ||
    keyOrder(a.stats.nextDue, b.stats.nextDue) ||
    byName(a, b),
  name: () => byName,
  updated: () => (a, b) => Date.parse(b.stats.lastActivityAt) - Date.parse(a.stats.lastActivityAt) || byName(a, b),
  // Open projects with a target, nearest first; then finished ones (Completed, Archived); then those without one.
  target: (_today, tz) => (a, b) => targetGroup(a, tz) - targetGroup(b, tz) || keyOrder(targetKey(a, tz), targetKey(b, tz)) || byName(a, b),
  progress: () => (a, b) => {
    const x = doneShare(a);
    const y = doneShare(b);
    return (x === y ? 0 : x < y ? -1 : 1) || byName(a, b);
  },
};

/** A sorted copy of the list. */
export function sortProjects(projects: ProjectOverview[], sort: ProjectSort, today: string, timeZone = 'UTC'): ProjectOverview[] {
  return [...projects].sort(SORTERS[sort](today, timeZone));
}

/** "63% done · 25 of 40 tasks". Rounded as on the Dashboard and in Reports, but 100% only once every task is done. */
export function progressOf(s: Pick<ProjectStats, 'total' | 'done'>): { pct: number; text: string } {
  if (!s.total) return { pct: 0, text: t('No tasks yet') };
  const pct = s.done >= s.total ? 100 : Math.min(99, Math.round((s.done / s.total) * 100));
  return { pct, text: plural(s.total, { one: '{pct}% done · {done} of {count} task', other: '{pct}% done · {done} of {count} tasks' }, { pct, done: s.done }) };
}

const noon = (key: string) => new Date(`${key}T12:00:00.000Z`);
const part = (key: string, opts: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('en-US', { ...opts, timeZone: 'UTC' }).format(noon(key));
const daysBetween = (from: string, to: string) => Math.round((noon(to).getTime() - noon(from).getTime()) / 86_400_000);
/** Another language than English: the day in its own words (Intl), read as written (UTC noon). */
const local = (key: string, opts: Intl.DateTimeFormatOptions) => fmtDate(noon(key), { ...opts, timeZone: 'UTC' });
/** "30 Nov", or "15 Jan 2027" in another year. */
const dayMonth = (key: string, today: string) =>
  currentLang() !== 'en'
    ? local(key, key.slice(0, 4) === today.slice(0, 4) ? { day: 'numeric', month: 'short' } : { day: 'numeric', month: 'short', year: 'numeric' })
    : `${part(key, { day: 'numeric' })} ${part(key, { month: 'short' })}${key.slice(0, 4) === today.slice(0, 4) ? '' : ` ${key.slice(0, 4)}`}`;
const longDay = (key: string) =>
  currentLang() !== 'en'
    ? local(key, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
    : `${part(key, { weekday: 'long' })} ${part(key, { day: 'numeric' })} ${part(key, { month: 'long' })} ${key.slice(0, 4)}`;
const daysText = (n: number) => plural(n, { one: '{count} day', other: '{count} days' });

/** "Target 30 Nov · 38 days", "Target passed 3 days ago" (late), "No target date". A finished project shows just the day. */
export function targetLabel(p: Pick<ProjectOverview, 'targetDate' | 'status'>, today: string, timeZone = 'UTC'): { text: string; late: boolean } {
  const key = targetKey(p, timeZone);
  if (!key) return { text: t('No target date'), late: false };
  if (finished(p.status)) return { text: t('Target {day}', { day: dayMonth(key, today) }), late: false };
  const days = daysBetween(today, key);
  if (days === 0) return { text: t('Target today'), late: false };
  if (days === -1) return { text: t('Target passed yesterday'), late: true };
  if (days < 0) return { text: plural(-days, { one: 'Target passed {count} day ago', other: 'Target passed {count} days ago' }), late: true };
  return { text: t('Target {day} · {days}', { day: dayMonth(key, today), days: daysText(days) }), late: false };
}

/** The "Next due" figure: "Today", "Tomorrow", "Mon 26" this week, else "12 Nov"; `long` is the full day for screen readers. */
export function nextDueLabel(key: string | null, today: string): { short: string; long: string } {
  if (!key) return { short: '—', long: t('No upcoming due date') };
  const days = daysBetween(today, key);
  if (days === 0) return { short: t('Today'), long: t('Today, {day}', { day: longDay(key) }) };
  if (days === 1) return { short: t('Tomorrow'), long: t('Tomorrow, {day}', { day: longDay(key) }) };
  const weekDay = currentLang() !== 'en' ? local(key, { weekday: 'short', day: 'numeric' }) : `${part(key, { weekday: 'short' })} ${part(key, { day: 'numeric' })}`;
  const short = days > 1 && days <= 6 ? weekDay : dayMonth(key, today);
  return { short, long: longDay(key) };
}

/** "Updated 2 h ago", "Updated yesterday", "Updated 3 days ago", "Updated 10 Oct" — days counted in the company zone. */
export function updatedLabel(iso: string, now: Date, timeZone: string): string {
  const then = new Date(iso);
  if (Number.isNaN(then.getTime())) return '';
  const minutes = Math.floor((now.getTime() - then.getTime()) / 60_000);
  if (minutes < 1) return t('Updated just now');
  if (minutes < 60) return t('Updated {count} min ago', { count: minutes });
  const today = zonedDayKey(now, timeZone);
  const day = zonedDayKey(then, timeZone);
  if (day === today) return t('Updated {count} h ago', { count: Math.floor(minutes / 60) });
  if (day === shiftDayKey(today, -1)) return t('Updated yesterday');
  const days = daysBetween(day, today);
  if (days < 7) return plural(days, { one: 'Updated {count} day ago', other: 'Updated {count} days ago' });
  return t('Updated {day}', { day: dayMonth(day, today) });
}
