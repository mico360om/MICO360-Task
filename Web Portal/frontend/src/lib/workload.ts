import type { WorkloadCell, WorkloadPerson, WorkloadSuggestion } from '../api/planning';
import { shiftDayKey } from './due-date';
import { plural, t } from './i18n';
import { fmtDate } from './i18n/format';

/**
 * The Workload page's rules: how a cell looks, a person's week, the order of the rows, the summary
 * line and the words of the popover and its suggestions. Pure, so the page and its tests agree.
 */

export type CellTone = 'off' | 'offdue' | 'none' | 'below' | 'at' | 'over';

/**
 * Quiet at 0, green below the limit, amber at it, red over it; an empty day off says “Off”, and
 * tasks due on a day off are their own case (the working-day limit doesn't apply to them).
 */
export function cellTone(cell: Pick<WorkloadCell, 'count' | 'limit'>): CellTone {
  if (cell.limit === 0) return cell.count === 0 ? 'off' : 'offdue';
  if (cell.count === 0) return 'none';
  if (cell.count > cell.limit) return 'over';
  return cell.count === cell.limit ? 'at' : 'below';
}

/** A day key in the language in force (UTC noon, so the day never shifts). */
const fmt = (key: string, opts: Intl.DateTimeFormatOptions) => fmtDate(`${key}T12:00:00.000Z`, { ...opts, timeZone: 'UTC' });
const plain = (s: string) => s.replace(',', '').replace('Sept', 'Sep');
/** "Wednesday 28 October". */
const longDay = (key: string) => plain(fmt(key, { weekday: 'long', day: 'numeric', month: 'long' }));
/** "Wed". */
const weekday = (key: string) => fmt(key, { weekday: 'short' });
/** "Wed 28". */
const weekdayDay = (key: string) => `${weekday(key)} ${Number(key.slice(8))}`;
/** "28 Oct". */
const dayMonth = (key: string) => plain(fmt(key, { day: 'numeric', month: 'short' }));
/** "8 tasks due". */
const dueWords = (n: number) => plural(n, { one: '{count} task due', other: '{count} tasks due' });

/** Calendar scheduling: "1 h 30 min planned" (work blocks); '' for none. */
export function plannedWords(minutes: number | undefined): string {
  if (!minutes || minutes <= 0) return '';
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  const time = [h ? t('{count} h', { count: h }, 'short') : '', m ? t('{count} min', { count: m }, 'short') : ''].filter(Boolean).join(' ');
  return t('{time} planned', { time });
}

/** What a screen reader hears for a cell: "Omar Said, Wednesday 28 October: 8 tasks due, 3 over the limit". */
export function cellLabel(name: string, cell: WorkloadCell): string {
  const tone = cellTone(cell);
  const due = dueWords(cell.count);
  const what =
    tone === 'off'
      ? t('a day off')
      : tone === 'offdue'
        ? t('a day off, {due}', { due })
        : tone === 'none'
          ? t('nothing due')
          : tone === 'over'
            ? t('{due}, {over} over the limit', { due, over: cell.over })
            : tone === 'at'
              ? t('{due}, at the limit', { due })
              : due;
  const planned = plannedWords(cell.plannedMinutes);
  const text = t('{name}, {day}: {what}', { name, day: longDay(cell.date), what });
  return planned ? t('{a}, {b}', { a: text, b: planned }) : text;
}

/** A person's week: "28 due · limit 25" and "over by 3", "at the limit" or "room for 21". */
export function weekBar(p: Pick<WorkloadPerson, 'total' | 'weekLimit'>): { pct: number; tone: 'ok' | 'busy' | 'over'; text: string; note: string } {
  const pct = p.weekLimit > 0 ? Math.min(100, Math.round((p.total / p.weekLimit) * 100)) : p.total > 0 ? 100 : 0;
  const tone = p.total > p.weekLimit ? 'over' : pct >= 50 ? 'busy' : 'ok';
  const note = p.total > p.weekLimit ? t('over by {count}', { count: p.total - p.weekLimit }) : p.total === p.weekLimit ? t('at the limit') : t('room for {count}', { count: p.weekLimit - p.total });
  return { pct, tone, text: t('{total} due · limit {limit}', { total: p.total, limit: p.weekLimit }), note };
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
/** A working day over the limit (tasks due on a day off are another matter). */
const isOver = (c: WorkloadCell) => c.limit > 0 && c.over > 0;
const overBy = (p: WorkloadPerson) => p.days.reduce((n, c) => n + (isOver(c) ? c.over : 0), 0);

/** The most overloaded first (tasks over the limit), then the busiest, then by name. */
export function sortPeople(people: WorkloadPerson[]): WorkloadPerson[] {
  return [...people].sort((a, b) => overBy(b) - overBy(a) || b.total - a.total || b.overdue - a.overdue || collator.compare(a.name, b.name));
}

/** Every word must be in the name; case doesn't matter. */
export function filterPeople(people: WorkloadPerson[], q: string): WorkloadPerson[] {
  const words = q.toLocaleLowerCase('en').split(/\s+/).filter(Boolean);
  return words.length ? people.filter((p) => words.every((w) => p.name.toLocaleLowerCase('en').includes(w))) : people;
}

/** "1 person is over the daily limit on 2 days this week." */
export function summaryLine(people: WorkloadPerson[], thisWeek: boolean): string {
  const over = people.filter((p) => p.days.some(isOver));
  if (over.length === 0) return thisWeek ? t('Nobody is over the daily limit this week.') : t('Nobody is over the daily limit that week.');
  const days = plural(new Set(over.flatMap((p) => p.days.filter(isOver).map((c) => c.date))).size, { one: '{count} day', other: '{count} days' });
  return thisWeek
    ? plural(over.length, { one: '{count} person is over the daily limit on {days} this week.', other: '{count} people are over the daily limit on {days} this week.' }, { days })
    : plural(over.length, { one: '{count} person is over the daily limit on {days} that week.', other: '{count} people are over the daily limit on {days} that week.' }, { days });
}

/** "Week of 25 Oct" (with the year when it isn't this one). */
export function weekLabel(week: string, today: string): string {
  return t('Week of {day}', { day: `${dayMonth(week)}${week.slice(0, 4) === today.slice(0, 4) ? '' : ` ${week.slice(0, 4)}`}` });
}

/** "Wed 28 · Today" over today's column, else "Thu 29". */
export function dayHeading(date: string, today: string): string {
  return date === today ? t('{day} · Today', { day: weekdayDay(date) }) : weekdayDay(date);
}

const LIMITS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 12, 15, 20, 25, 30, 40, 50];
/** The daily limits offered, with the current one when it is unusual. */
export function limitOptions(current: number): number[] {
  return LIMITS.includes(current) ? LIMITS : [...LIMITS, current].sort((a, b) => a - b);
}

/** "Omar Said · Wed 28 Oct". */
export function popoverTitle(name: string, date: string): string {
  return `${name} · ${weekdayDay(date)} ${dayMonth(date).split(' ')[1]}`;
}

/** "8 tasks due · limit 5 · 3 over". */
export function popoverSub(cell: WorkloadCell): string {
  if (cell.limit === 0) return plural(cell.count, { one: '{count} task due on a day off', other: '{count} tasks due on a day off' });
  const tail = cell.over > 0 ? t('{count} over', { count: cell.over }) : cell.count === cell.limit ? t('at the limit') : t('room for {count}', { count: cell.limit - cell.count });
  return t('{due} · limit {limit} · {tail}', { due: dueWords(cell.count), limit: cell.limit, tail });
}

const firstName = (name: string) => name.trim().split(/\s+/)[0] ?? name;

/** On the button: "→ Hassan (2 that day)", "Move to Thu 29" (or "Move to Sun 1 Nov" outside the week shown). */
export function suggestionText(s: WorkloadSuggestion, week: string): string {
  if (s.kind === 'reassign') return s.count === null ? t('→ {name}', { name: firstName(s.to.name) }) : t('→ {name} ({count} that day)', { name: firstName(s.to.name), count: s.count });
  const inWeek = s.date >= week && s.date <= shiftDayKey(week, 6);
  return t('Move to {day}', { day: inWeek ? weekdayDay(s.date) : `${weekday(s.date)} ${dayMonth(s.date)}` });
}

/** For screen readers: "Give RIG-14 to Hassan Ahmed, who has 2 tasks due that day", "Move FCRM-3 to Thursday 29 October". */
export function suggestionLabel(s: WorkloadSuggestion, key: string): string {
  if (s.kind === 'move') return t('Move {key} to {day}', { key, day: longDay(s.date) });
  if (s.count === null) return t('Give {key} to {name}', { key, name: s.to.name });
  if (!s.count) return t('Give {key} to {name}, who has nothing due that day', { key, name: s.to.name });
  return plural(s.count, { one: 'Give {key} to {name}, who has {count} task due that day', other: 'Give {key} to {name}, who has {count} tasks due that day' }, { key, name: s.to.name });
}

/** Why a suggestion couldn't be applied, in plain words (the numbers are always read again after). */
export function problemText(p: { code: string | null; reason?: string; key: string; suggestion: WorkloadSuggestion; from: string }): string {
  if (p.code === 'VERSION_CONFLICT') return t('Someone else changed {key} just now. The numbers are up to date again — try once more if it still needs moving.', { key: p.key });
  if (p.code === 'TASK_DONE') return t('{key} is already done. The numbers are up to date again.', { key: p.key });
  if (p.code === 'ASSIGNEE_GONE') return t('{name} is no longer on {key}. The numbers are up to date again.', { name: p.from, key: p.key });
  const reason = p.reason ?? t('the server had a problem');
  return p.suggestion.kind === 'reassign'
    ? t('Couldn’t give {key} to {name}: {reason}.', { key: p.key, name: p.suggestion.to.name, reason })
    : t('Couldn’t move {key}: {reason}.', { key: p.key, reason });
}
