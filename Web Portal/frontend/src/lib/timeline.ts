import type { ProjectHealth, TimelineMeeting, TimelineMilestone, TimelineProject } from '../api/planning';
import { shiftDayKey } from './due-date';
import { personInitials } from './initials';
import { msg, plural, t } from './i18n';
import { fmtDate, fmtList } from './i18n/format';

/** t(), for the helpers whose task parameter is called `t`. */
const tx = t;

/**
 * The Timeline page's rules: which weeks a view shows, sorting, the owner and status filters, the
 * summary cards, the busy-week steps, where bars and markers sit, and the words. Pure, so the page
 * and its tests agree. Days are 'YYYY-MM-DD' keys; "today" is the company's.
 */

export type TimelineView = 'month' | 'quarter' | 'half';
export type TimelineSort = 'attention' | 'name' | 'target';
/** The status a summary card narrows the rows to ('' = all). */
export type TimelineShow = '' | 'late' | 'at-risk';

export interface TimelineState {
  view: TimelineView;
  /** The week the view is placed around ('YYYY-MM-DD'); null = this week. */
  at: string | null;
  /** An owner's id; '' = anyone. */
  owner: string;
  sort: TimelineSort;
  show: TimelineShow;
}

/** Each view: how many weeks it shows, how many of them come before the anchor week, and how far ‹ › move. */
export const TIMELINE_VIEWS: { value: TimelineView; label: string; weeks: number; before: number; step: number }[] = [
  { value: 'month', label: msg('Month'), weeks: 6, before: 1, step: 4 },
  { value: 'quarter', label: msg('Quarter'), weeks: 13, before: 2, step: 13 },
  { value: 'half', label: msg('Half year'), weeks: 26, before: 4, step: 26 },
];

export const TIMELINE_SORTS: { value: TimelineSort; label: string }[] = [
  { value: 'attention', label: msg('Needs attention') },
  { value: 'name', label: msg('Name') },
  { value: 'target', label: msg('Target date') },
];

export const DEFAULT_TIMELINE_STATE: TimelineState = { view: 'quarter', at: null, owner: '', sort: 'attention', show: '' };

const isView = (v: string | null): v is TimelineView => TIMELINE_VIEWS.some((x) => x.value === v);
const isSort = (v: string | null): v is TimelineSort => TIMELINE_SORTS.some((x) => x.value === v);
const isShow = (v: string | null): v is TimelineShow => v === 'late' || v === 'at-risk';
const isDay = (v: string | null): v is string => !!v && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`));

/** The page's state from the address (`?view=…&at=…&owner=…&sort=…&show=…`); unknown values fall back to the defaults. */
export function readTimelineState(params: URLSearchParams): TimelineState {
  const view = params.get('view');
  const at = params.get('at');
  const sort = params.get('sort');
  const show = params.get('show');
  return {
    view: isView(view) ? view : 'quarter',
    at: isDay(at) ? at : null,
    owner: params.get('owner') ?? '',
    sort: isSort(sort) ? sort : 'attention',
    show: isShow(show) ? show : '',
  };
}

/** The address after a change: defaults are left out, anything else already there is kept. */
export function writeTimelineState(prev: URLSearchParams, changes: Partial<TimelineState>): URLSearchParams {
  const next = new URLSearchParams(prev);
  for (const [key, value] of Object.entries(changes) as [keyof TimelineState, TimelineState[keyof TimelineState]][]) {
    if (!value || value === DEFAULT_TIMELINE_STATE[key]) next.delete(key);
    else next.set(key, String(value));
  }
  return next;
}

const viewOf = (view: TimelineView) => TIMELINE_VIEWS.find((v) => v.value === view)!;

/** The days a view shows around the anchor week (its first day). */
export function rangeFor(view: TimelineView, anchorWeek: string): { from: string; to: string } {
  const v = viewOf(view);
  const from = shiftDayKey(anchorWeek, -7 * v.before);
  return { from, to: shiftDayKey(from, 7 * v.weeks - 1) };
}

/** The anchor week one page earlier (-1) or later (1). */
export function shiftAnchor(view: TimelineView, anchorWeek: string, by: -1 | 1): string {
  return shiftDayKey(anchorWeek, by * 7 * viewOf(view).step);
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
const byName = (a: TimelineProject, b: TimelineProject) => collator.compare(a.name, b.name);
const RANK: Record<ProjectHealth, number> = { late: 0, 'at-risk': 1, 'on-track': 2, 'no-target': 3 };
/** How badly: days late, or how far less is done than the time used. */
const severity = (p: TimelineProject) => (p.health === 'late' ? p.daysLate : p.health === 'at-risk' ? (p.timeUsed ?? 0) - p.progress : 0);

const SORTERS: Record<TimelineSort, (a: TimelineProject, b: TimelineProject) => number> = {
  attention: (a, b) => RANK[a.health] - RANK[b.health] || severity(b) - severity(a) || b.tasks.overdue - a.tasks.overdue || byName(a, b),
  name: byName,
  target: (a, b) => (a.target === b.target ? 0 : a.target === null ? 1 : b.target === null ? -1 : a.target < b.target ? -1 : 1) || byName(a, b),
};

/** A sorted copy. */
export function sortTimeline(projects: TimelineProject[], sort: TimelineSort): TimelineProject[] {
  return [...projects].sort(SORTERS[sort]);
}

export function filterTimeline(projects: TimelineProject[], { owner, show }: { owner: string; show: TimelineShow }): TimelineProject[] {
  return projects.filter((p) => (!owner || p.owner?.id === owner) && (!show || p.health === show));
}

/** Each owner once, by name. */
export function ownerOptions(projects: TimelineProject[]): { id: string; name: string }[] {
  const seen = new Map<string, string>();
  for (const p of projects) if (p.owner && !seen.has(p.owner.id)) seen.set(p.owner.id, p.owner.name);
  return [...seen].map(([id, name]) => ({ id, name })).sort((a, b) => collator.compare(a.name, b.name));
}

export interface TimelineSummary {
  open: number;
  late: number;
  atRisk: number;
  milestonesSoon: number;
  meetingsThisWeek: number;
}

/** The five cards, for the projects shown (before a card narrows them). */
export function timelineSummary(projects: TimelineProject[]): TimelineSummary {
  return {
    open: projects.length,
    late: projects.filter((p) => p.health === 'late').length,
    atRisk: projects.filter((p) => p.health === 'at-risk').length,
    milestonesSoon: projects.reduce((n, p) => n + p.milestonesSoon, 0),
    meetingsThisWeek: projects.reduce((n, p) => n + p.meetingsThisWeek, 0),
  };
}


/** What is shown, announced as the filters change. */
export function statusLine(s: TimelineSummary, show: TimelineShow, shown: number): string {
  if (show === 'late') return plural(shown, { one: 'Showing the {count} late project', other: 'Showing the {count} late projects' });
  if (show === 'at-risk') return plural(shown, { one: 'Showing the {count} project at risk', other: 'Showing the {count} projects at risk' });
  if (s.open === 0) return t('No open projects');
  const base = plural(s.open, { one: '{count} open project', other: '{count} open projects' });
  return s.late || s.atRisk ? t('{open} · {late} late · {atRisk} at risk', { open: base, late: s.late, atRisk: s.atRisk }) : t('{open} · none late or at risk', { open: base });
}

/** Open tasks due each week across the projects shown. */
export function busyTotals(projects: TimelineProject[], weeks: number): number[] {
  const out = Array.from({ length: weeks }, () => 0);
  for (const p of projects) {
    p.dueByWeek.forEach((n, i) => {
      if (i < weeks) out[i] = out[i]! + n;
    });
  }
  return out;
}

/** Four steps that grow with the busiest week: a quarter of it each (at least 1). */
export function heatScale(totals: number[]): { size: number; labels: string[] } {
  const size = Math.max(1, Math.ceil(Math.max(0, ...totals) / 4));
  const labels = [1, 2, 3, 4].map((i) => {
    const from = (i - 1) * size + 1;
    if (i === 4) return `${from}+`;
    return size === 1 ? `${from}` : `${from}–${i * size}`;
  });
  return { size, labels };
}

/** 0 for none, else 1–4. */
export function heatLevel(n: number, size: number): 0 | 1 | 2 | 3 | 4 {
  if (n <= 0) return 0;
  return Math.min(4, Math.ceil(n / size)) as 1 | 2 | 3 | 4;
}

const DAY_MS = 86_400_000;
const noon = (key: string) => Date.parse(`${key}T12:00:00.000Z`);
export const daysBetween = (from: string, to: string) => Math.round((noon(to) - noon(from)) / DAY_MS);

/** Where a day begins, as a share (0–100) of the shown days. */
export function xOf(day: string, from: string, totalDays: number): number {
  return (daysBetween(from, day) / totalDays) * 100;
}

export interface BarSpan {
  left: number;
  width: number;
  /** It starts before the shown weeks (no rounded start). */
  startsBefore: boolean;
  /** It ends after them. */
  endsAfter: boolean;
  /** No target: it fades out. */
  open: boolean;
  /** How much of the shown bar is filled (0–100): the share done of the whole bar, start to target. */
  fill: number;
}

/** A project's bar (start to the end of its target day, or open-ended) and, when late, the part past the target up to today. */
export function barShape(
  p: Pick<TimelineProject, 'start' | 'target' | 'health' | 'progress'>,
  range: { from: string; to: string },
  today: string,
): { bar: BarSpan | null; over: { left: number; width: number } | null } {
  const total = daysBetween(range.from, range.to) + 1;
  const clamp = (x: number) => Math.max(0, Math.min(100, x));
  /** From the start of one day to the start of another, cut to the shown weeks. */
  const span = (from: string, to: string) => {
    const a = xOf(from, range.from, total);
    const b = xOf(to, range.from, total);
    if (b <= 0 || a >= 100 || b <= a) return null;
    return { left: clamp(a), width: clamp(b) - clamp(a), startsBefore: a < 0, endsAfter: b > 100, a, b };
  };
  // Without a target the bar runs on past the last shown day.
  const s = span(p.start, p.target ? shiftDayKey(p.target, 1) : shiftDayKey(range.to, 2));
  // Without a target there is no whole to take a share of: the shown part is filled to the share done.
  const fill = (x: NonNullable<typeof s>) =>
    p.target ? Math.max(0, Math.min(100, ((x.a + ((x.b - x.a) * p.progress) / 100 - x.left) / x.width) * 100)) : p.progress;
  const bar = s ? { left: s.left, width: s.width, startsBefore: s.startsBefore, endsAfter: s.endsAfter, open: !p.target, fill: fill(s) } : null;
  const late = p.health === 'late' && p.target ? span(shiftDayKey(p.target, 1), shiftDayKey(today, 1)) : null;
  return { bar, over: late ? { left: late.left, width: late.width } : null };
}

const monthName = (key: string) => fmtDate(`${key}T12:00:00.000Z`, { month: 'long', timeZone: 'UTC' });
const nextMonth = (key: string) => {
  const [y, m] = key.split('-').map(Number) as [number, number];
  return new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 10);
};

/** The month labels over the weeks: where each month begins, the year on the first and on January. */
export function monthMarks(from: string, to: string): { key: string; label: string; left: number; short?: string }[] {
  const total = daysBetween(from, to) + 1;
  const marks: { key: string; label: string; left: number; short?: string }[] = [];
  let day = `${from.slice(0, 7)}-01`;
  if (day < from) {
    day = nextMonth(from);
    // The month the range starts in keeps its label only when enough of it shows.
    if (daysBetween(from, day) >= 10) marks.push({ key: from.slice(0, 7), label: `${monthName(from)} ${from.slice(0, 4)}`, left: 0 });
  }
  for (; day <= to; day = nextMonth(day)) {
    const withYear = marks.length === 0 || day.slice(5, 7) === '01';
    marks.push({ key: day.slice(0, 7), label: withYear ? `${monthName(day)} ${day.slice(0, 4)}` : monthName(day), left: xOf(day, from, total) });
  }
  // Little room before the next month: the short name ("Jan 2027"; the shortest rooms "Dec"), so two never run together.
  marks.forEach((m, i) => {
    const room = (marks[i + 1]?.left ?? 100) - m.left;
    if (i === marks.length - 1 || room >= 20) return;
    const name = fmtDate(`${m.key}-15T12:00:00.000Z`, { month: 'short', timeZone: 'UTC' }).replace('Sept', 'Sep');
    m.short = m.label.endsWith(m.key.slice(0, 4)) && room >= 14 ? `${name} ${m.key.slice(0, 4)}` : name;
  });
  return marks;
}

/** "6 Nov", or "3 Feb 2027" in another year than `today`'s (in the language in force). */
export function shortDay(key: string, today: string): string {
  const text = fmtDate(`${key}T12:00:00.000Z`, { day: 'numeric', month: 'short', timeZone: 'UTC' }).replace('Sept', 'Sep');
  return key.slice(0, 4) === today.slice(0, 4) ? text : `${text} ${key.slice(0, 4)}`;
}
/** "10 Dec 2026". */
const fullDay = (key: string) => `${shortDay(key, key)} ${key.slice(0, 4)}`;

/** English (msg): show with t(HEALTH_LABEL[h]). */
export const HEALTH_LABEL: Record<ProjectHealth, string> = { 'on-track': msg('On track'), 'at-risk': msg('At risk'), late: msg('Late'), 'no-target': msg('No target') };

function milestoneWords(p: TimelineProject, today: string, capital = false): string {
  const m = p.nextMilestone;
  if (!m) {
    if (capital) return p.milestoneCount ? t('Every milestone reached') : t('No milestones');
    return p.milestoneCount ? t('every milestone reached') : t('no milestones');
  }
  const when = !m.date ? t('no date') : m.waiting ? t('waiting for approval') : m.date < today ? t('overdue') : shortDay(m.date, today);
  return capital ? t('Next ◆ {title} · {when}', { title: m.title, when }) : t('next ◆ {title} · {when}', { title: m.title, when });
}

/** "62% · next ◆ Pilot on rig 3 · 12 Nov" — under the project's name. */
export function subline(p: TimelineProject, today: string): string {
  return `${p.progress}% · ${milestoneWords(p, today)}`;
}

/** Its start or end (or both) comes from its tasks, the project having no date of its own. */
export const datesFromTasks = (p: Pick<TimelineProject, 'startFrom' | 'targetFrom'>) => p.startFrom === 'tasks' || p.targetFrom === 'tasks';

/** On the bar: "62%", "9% done · 45% of the time used", with " · dates from tasks" when they are. */
export function barLabel(p: TimelineProject): string {
  const base = p.health === 'at-risk' ? riskLabel(p) : `${p.progress}%`;
  return datesFromTasks(p) ? t('{label} · dates from tasks', { label: base }) : base;
}

/** The weeks are at least this wide (rem); widths below are judged there, where room is least. */
const WEEKS_MIN_REM = 36;
/** About how wide small bold words are (rem), with their padding. */
const wordsRem = (text: string) => text.length * 0.42 + 0.75;
/** A share (0–100) of the weeks, in rem at their narrowest. */
const rem = (pct: number) => (pct / 100) * WEEKS_MIN_REM;

/** Where a bar's words can go. */
export type LabelSpot = 'inside' | 'after-fill' | 'after-bar' | 'before-bar' | 'end' | 'start';

/**
 * Where a bar's words go: `inside` its done part (at that part's end), `after-fill` (just after the
 * done part), `after-bar`, `before-bar`, or at its `end` or `start` (inside the bar, running over it).
 * Well filled bars try inside, after, before, then the bar's end; others after the done part, the
 * bar's end, after, before. Nothing runs past the weeks' edges: when no place has room, the words
 * go from the roomier end, cut to `maxWidth` (a share of the bar's width).
 */
export function barLabelSpot(bar: { left: number; width: number; fill: number }, label: string): { spot: LabelSpot; maxWidth?: number } {
  const need = wordsRem(label);
  const done = (bar.width * bar.fill) / 100;
  const room: Record<LabelSpot, number> = {
    inside: rem(done) - 0.25,
    'after-fill': rem(100 - bar.left - done) - 0.25,
    'after-bar': rem(100 - bar.left - bar.width) - 0.375,
    'before-bar': rem(bar.left) - 0.375,
    end: rem(bar.left + bar.width) - 0.25,
    start: rem(100 - bar.left) - 0.25,
  };
  const order: LabelSpot[] = bar.fill >= 60 ? ['inside', 'after-bar', 'before-bar', 'end', 'start'] : ['after-fill', 'end', 'after-bar', 'before-bar', 'start'];
  const fits = order.find((spot) => room[spot] >= need);
  if (fits) return { spot: fits };
  const [spot, share] = 100 - bar.left >= bar.left + bar.width ? (['start', 100 - bar.left] as const) : (['end', bar.left + bar.width] as const);
  return { spot, maxWidth: Math.round((share / bar.width) * 100) };
}

/** A late project's note: just `after` its bar's end (`end`, a share of the weeks) when it fits, else against the right `edge`. */
export function lateNoteSpot(end: number, note: string): 'after' | 'edge' {
  return rem(100 - end) - 0.375 >= wordsRem(note) ? 'after' : 'edge';
}

/** "Next ◆ Beta build · 6 Nov", "No milestones" — a phone row's milestone line. */
export function milestoneLine(p: TimelineProject, today: string): string {
  return milestoneWords(p, today, true);
}

/** "9% done · 45% of the time used" — on an at-risk bar. */
export function riskLabel(p: Pick<TimelineProject, 'progress' | 'timeUsed'>): string {
  return t('{progress}% done · {used}% of the time used', { progress: p.progress, used: p.timeUsed ?? 0 });
}

/** "Target 21 Oct · 3 days late"; when the end comes from its tasks, "Last task was due 21 Oct · 3 days ago". */
export function lateNote(p: Pick<TimelineProject, 'target' | 'daysLate'> & { targetFrom?: TimelineProject['targetFrom'] }, today: string): string {
  const day = p.target ? shortDay(p.target, today) : '—';
  if (p.targetFrom === 'tasks') {
    if (p.daysLate === 1) return t('Last task was due {day} · yesterday', { day });
    return plural(p.daysLate, { one: 'Last task was due {day} · {count} day ago', other: 'Last task was due {day} · {count} days ago' }, { day });
  }
  return plural(p.daysLate, { one: 'Target {day} · {count} day late', other: 'Target {day} · {count} days late' }, { day });
}

/** "1 Oct → 10 Dec 2026". */
export function datesLine(p: Pick<TimelineProject, 'start' | 'startIsCreated' | 'target'> & Partial<Pick<TimelineProject, 'startFrom' | 'targetFrom'>>): string {
  const sameYear = p.target !== null && p.target.slice(0, 4) === p.start.slice(0, 4);
  const startDay = sameYear ? shortDay(p.start, p.start) : fullDay(p.start);
  const start = p.startIsCreated ? t('{day} (created)', { day: startDay }) : startDay;
  const end = p.target ? fullDay(p.target) : t('no target date');
  const [a, b] = [p.startFrom === 'tasks', p.targetFrom === 'tasks'];
  if (a && b) return t('{start} → {end} (from its tasks)', { start, end });
  if (a) return t('{start} → {end} (start from its tasks)', { start, end });
  if (b) return t('{start} → {end} (end from its tasks)', { start, end });
  return t('{start} → {end}', { start, end });
}

/** "1 of 11 tasks (9%) · 45% of the time used". */
export function doneLine(p: Pick<TimelineProject, 'tasks' | 'progress' | 'timeUsed' | 'health'>): string {
  if (!p.tasks.total) return t('No tasks yet');
  const base = plural(p.tasks.total, { one: '{done} of {count} task ({progress}%)', other: '{done} of {count} tasks ({progress}%)' }, { done: p.tasks.done, progress: p.progress });
  return p.timeUsed !== null && p.health !== 'late' ? t('{base} · {used}% of the time used', { base, used: p.timeUsed }) : base;
}

/** "◆ Beta build, 6 Nov" — the next milestone in the details. */
export function nextLine(p: TimelineProject, today: string): string {
  const m = p.nextMilestone;
  if (!m) return p.milestoneCount ? t('Every milestone reached') : t('No milestones');
  if (!m.date) return t('◆ {title}, no date', { title: m.title });
  const day = shortDay(m.date, today);
  // Waiting for approval: never overdue while it waits (owner, 30 Oct).
  if (m.waiting) return t('◆ {title}, {day} (waiting for approval)', { title: m.title, day });
  if (m.date < today) return t('◆ {title}, {day} (overdue)', { title: m.title, day });
  return t('◆ {title}, {day}', { title: m.title, day });
}

/** A phone row's target: "Target 10 Dec", "Target 21 Oct · 3 days late", "No target date". */
export function targetLine(p: TimelineProject, today: string): string {
  if (!p.target) return t('No target date');
  if (p.health === 'late') return lateNote(p, today);
  return p.targetFrom === 'tasks' ? t('Last task due {day}', { day: shortDay(p.target, today) }) : t('Target {day}', { day: shortDay(p.target, today) });
}

/** "Thu 22 Oct". */
export const weekdayDay = (key: string) =>
  fmtDate(`${key}T12:00:00.000Z`, { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }).replace(',', '').replace('Sept', 'Sep');

/** How far apart (in days) markers start, so each stays a full 24px target that never overlaps the next — at the chart's narrowest. */
export function markerSpanDays(weeks: number): number {
  return weeks <= 6 ? 2 : weeks <= 13 ? 7 : 14;
}

export interface Marker<T> {
  key: string;
  first: string;
  last: string;
  items: T[];
}

/** Clusters that each start at least `span` days after the one before (sorted by day). */
function clusters<T>(items: T[], dayOf: (x: T) => string, span: number, order: (a: T, b: T) => number): Marker<T>[] {
  const out: Marker<T>[] = [];
  for (const x of [...items].sort((a, b) => dayOf(a).localeCompare(dayOf(b), 'en') || order(a, b))) {
    const day = dayOf(x);
    const last = out[out.length - 1];
    if (last && daysBetween(last.first, day) < span) {
      last.items.push(x);
      last.last = day;
    } else out.push({ key: day, first: day, last: day, items: [x] });
  }
  return out;
}

export type MeetingMarker = Marker<TimelineMeeting>;
export type MilestoneMarker = Marker<TimelineMilestone> & { done: boolean };

/** A project's meetings as markers (see markerSpanDays). */
export function meetingMarkers(meetings: TimelineMeeting[], span: number): MeetingMarker[] {
  return clusters(meetings, (m) => m.day, span, (a, b) => a.startAt.localeCompare(b.startAt, 'en'));
}

/** A project's dated milestones as markers; one is filled once every milestone in it is reached. */
export function milestoneMarkers(milestones: TimelineMilestone[], span: number): MilestoneMarker[] {
  return clusters(milestones.filter((m) => m.date !== null), (m) => m.date!, span, (a, b) => collator.compare(a.title, b.title)).map((g) => ({
    ...g,
    done: g.items.every((m) => m.done),
  }));
}

const dayRange = (g: Pick<Marker<unknown>, 'first' | 'last'>, single: string) => {
  if (g.first === g.last) return single;
  const [a, b] = [shortDay(g.first, g.first), shortDay(g.last, g.last)];
  return g.first.slice(0, 7) === g.last.slice(0, 7) ? `${a.split(' ')[0]}–${b}` : `${a} – ${b}`;
};

/** "Thu 22 Oct", "20–22 Oct" or "30 Oct – 1 Nov". */
export function markerDays(g: Pick<Marker<unknown>, 'first' | 'last'>): string {
  return dayRange(g, weekdayDay(g.first));
}

/** "Meeting Design review, Tue 27 Oct", "3 meetings, 20–22 Oct". */
export function markerLabel(g: MeetingMarker): string {
  const days = markerDays(g);
  return g.items.length === 1 ? t('Meeting {title}, {days}', { title: g.items[0]!.title, days }) : plural(g.items.length, { one: '{count} meeting, {days}', other: '{count} meetings, {days}' }, { days });
}

/** "Milestone MOB-2 Beta build, 6 Nov, not reached yet" (its number first, 1.22.3), "2 milestones, 6–7 Nov, 1 reached". */
export function milestoneMarkerLabel(g: MilestoneMarker, today: string): string {
  if (g.items.length === 1) {
    const m = g.items[0]!;
    const vars = { name: m.key ? `${m.key} ${m.title}` : m.title, day: shortDay(m.date!, today) };
    return m.done ? t('Milestone {name}, {day}, reached', vars) : t('Milestone {name}, {day}, not reached yet', vars);
  }
  const reached = g.items.filter((m) => m.done).length;
  const state = reached === g.items.length ? t('all reached') : reached ? t('{count} reached', { count: reached }) : t('not reached yet');
  return plural(g.items.length, { one: '{count} milestone, {days}, {state}', other: '{count} milestones, {days}, {state}' }, { days: dayRange(g, shortDay(g.first, today)), state });
}

/** A task row's days: "12 → 20 Oct", "30 Oct → 2 Nov", or "due 22 Oct" (no start). */
export function taskWhen(t: { start: string | null; due: string }, today: string): string {
  if (!t.start) return tx('due {day}', { day: shortDay(t.due, today) });
  const [a, b] = [shortDay(t.start, today), shortDay(t.due, today)];
  return tx('{start} → {end}', { start: t.start.slice(0, 7) === t.due.slice(0, 7) ? a.split(' ')[0] : a, end: b });
}

/** What a screen reader hears for a task row: "MOB-11 Login screen, 12 → 20 Oct, overdue, assigned to Sara Ahmed". */
export function taskLabel(
  t: { key: string; title: string; start: string | null; due: string; done: boolean; overdue: boolean; waiting?: boolean; assignees?: { id: string; name: string }[] },
  today: string,
): string {
  const names = (t.assignees ?? []).map((a) => a.name);
  const parts = [`${t.key} ${t.title}`, taskWhen(t, today)];
  // Waiting for approval is never overdue (ruling 45): it says it waits.
  if (t.done) parts.push(tx('done'));
  else if (t.waiting) parts.push(tx('waiting for approval'));
  else if (t.overdue) parts.push(tx('overdue'));
  if (names.length) parts.push(tx('assigned to {names}', { names: fmtList(names) }));
  return parts.reduce((a, b) => tx('{a}, {b}', { a, b }));
}

/** A task on a phone: "due 20 Oct · overdue", "due 22 Oct · ✓ done". */
export function phoneTaskLine(t: { due: string; done: boolean; overdue: boolean; waiting?: boolean }, today: string): string {
  const day = shortDay(t.due, today);
  if (t.done) return tx('due {day} · ✓ done', { day });
  if (t.waiting) return tx('due {day} · waiting for approval', { day });
  if (t.overdue) return tx('due {day} · overdue', { day });
  return tx('due {day}', { day });
}

export type TaskShape =
  | { kind: 'bar'; left: number; width: number; startsBefore: boolean; endsAfter: boolean }
  | { kind: 'marker'; x: number }
  | { kind: 'before' }
  | { kind: 'after' };

/** A task row's mark: a bar from its start to the end of its due day, else a marker on its due day — or before or after the shown weeks. */
export function taskShape(t: { start: string | null; due: string }, range: { from: string; to: string }): TaskShape {
  const total = daysBetween(range.from, range.to) + 1;
  if (t.start && t.start <= t.due) {
    const a = xOf(t.start, range.from, total);
    const b = xOf(shiftDayKey(t.due, 1), range.from, total);
    if (b <= 0) return { kind: 'before' };
    if (a >= 100) return { kind: 'after' };
    const [l, r] = [Math.max(0, a), Math.min(100, b)];
    return { kind: 'bar', left: l, width: r - l, startsBefore: a < 0, endsAfter: b > 100 };
  }
  if (t.due < range.from) return { kind: 'before' };
  if (t.due > range.to) return { kind: 'after' };
  return { kind: 'marker', x: xOf(t.due, range.from, total) + 50 / total };
}

/** "Sara Ahmed" → "SA", from letters only as on every avatar ("Yaqoob (Acme IT)" → "YA"). */
export const initialsOf = (name: string) => personInitials(name);

/** "Today · 24 Oct". */
export const todayLabel = (today: string) => t('Today · {day}', { day: shortDay(today, today) });
