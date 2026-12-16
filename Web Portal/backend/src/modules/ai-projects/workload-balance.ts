/**
 * AI for projects · Workload suggestions (feature 7): who on the project's team could take over tasks from someone
 * who has more than fits, is away, or has a pile of late work here. Pure and plain: the loads are the Workload page's
 * own count (open tasks due in the next LOAD_WORKING_DAYS working days, every project) against the daily limit times
 * those working days. Each suggestion is one task from one person to one teammate; the manager approves or declines
 * each — nothing moves by itself.
 */
import { dayIn, tr, type Lang } from './lang';
import { LOAD_WORKING_DAYS } from './early-warnings';

/** Late tasks here before someone counts as behind (3+): suggestions bring them back to this many. */
export const LATE_PILE = 3;
const LATE_KEEP = LATE_PILE - 1;

export interface BalancePerson {
  id: string;
  name: string;
  /** Open tasks due in the next LOAD_WORKING_DAYS working days, every project. */
  due: number;
  /** The daily limit times those working days. */
  limit: number;
}

export interface BalanceTask {
  id: string;
  key: string;
  title: string;
  version: number;
  assigneeIds: string[];
  due: string | null;
  /** Days late (0 when not late). */
  daysLate: number;
}

export interface BalanceAsk {
  /** Someone the manager says is away (there are no leave records: the manager picks the person and the last day). */
  away?: { userId: string; until: string } | null;
  /** Only these tasks of this person (an early warning's "Suggest a handover"). */
  focus?: { userId: string; taskIds: string[] } | null;
}

export interface Overloaded {
  userId: string;
  name: string;
  why: string;
}

export interface Suggestion {
  taskId: string;
  key: string;
  title: string;
  version: number;
  due: string | null;
  from: { id: string; name: string };
  to: { id: string; name: string };
  reason: string;
}

export interface Balance {
  overloaded: Overloaded[];
  suggestions: Suggestion[];
  /** Tasks that should move but no teammate has room. */
  noRoom: { taskId: string; key: string; title: string; from: string }[];
}

const byUrgency = (a: BalanceTask, b: BalanceTask) => b.daysLate - a.daysLate || (a.due ?? '9999').localeCompare(b.due ?? '9999') || a.key.localeCompare(b.key, 'en', { numeric: true });

export function balanceWorkload(people: BalancePerson[], tasks: BalanceTask[], ask: BalanceAsk = {}, lang: Lang = 'en'): Balance {
  // Owner, 16 Dec 2026: the reasons in the viewer's language (Arabic words in locales/ar/e-sentences.json).
  const T = tr(lang);
  const load = new Map(people.map((p) => [p.id, { ...p }]));
  const awayId = ask.away?.userId ?? null;
  const lateHere = (id: string) => tasks.filter((t) => t.daysLate > 0 && t.assigneeIds.includes(id)).length;
  const over = (id: string) => {
    const p = load.get(id)!;
    return p.due > p.limit;
  };

  // Who should hand work over, and which of their tasks here.
  const givers: { id: string; why: string; tasks: BalanceTask[]; until: (moved: number) => boolean }[] = [];
  const mine = (id: string) => tasks.filter((t) => t.assigneeIds.includes(id)).sort(byUrgency);
  if (ask.focus && load.has(ask.focus.userId)) {
    const ids = new Set(ask.focus.taskIds);
    const p = load.get(ask.focus.userId)!;
    givers.push({ id: p.id, why: T.plural(ids.size, { one: '{count} task picked for a handover', other: '{count} tasks picked for a handover' }), tasks: mine(p.id).filter((t) => ids.has(t.id)), until: () => false });
  } else {
    if (awayId && load.has(awayId)) {
      const until = ask.away!.until;
      givers.push({ id: awayId, why: T.t('Away until {date}', { date: dayIn(until, lang) }), tasks: mine(awayId).filter((t) => t.daysLate > 0 || (t.due !== null && t.due <= until)), until: () => false });
    }
    for (const p of [...people].sort((a, b) => b.due - b.limit - (a.due - a.limit) || a.name.localeCompare(b.name))) {
      if (p.id === awayId) continue;
      const late = lateHere(p.id);
      if (p.due > p.limit) {
        givers.push({ id: p.id, why: T.plural(p.due, { one: '{count} open task due in the next {days} working days (limit {limit})', other: '{count} open tasks due in the next {days} working days (limit {limit})' }, { days: LOAD_WORKING_DAYS, limit: p.limit }), tasks: mine(p.id), until: () => !over(p.id) });
      } else if (late >= LATE_PILE) {
        givers.push({ id: p.id, why: T.plural(late, { one: '{count} late task in this project', other: '{count} late tasks in this project' }), tasks: mine(p.id).filter((t) => t.daysLate > 0), until: (moved) => late - moved <= LATE_KEEP });
      }
    }
  }

  const giverIds = new Set(givers.map((g) => g.id));
  const overloaded: Overloaded[] = givers.map((g) => ({ userId: g.id, name: load.get(g.id)!.name, why: g.why }));
  const suggestions: Suggestion[] = [];
  const noRoom: Balance['noRoom'] = [];
  const planned = new Set<string>();

  for (const g of givers) {
    const from = load.get(g.id)!;
    let moved = 0;
    for (const t of g.tasks) {
      if (g.until(moved)) break;
      if (planned.has(t.id)) continue;
      const takers = [...load.values()]
        .filter((p) => p.id !== g.id && p.id !== awayId && !giverIds.has(p.id) && !t.assigneeIds.includes(p.id) && p.due < p.limit)
        .sort((a, b) => b.limit - b.due - (a.limit - a.due) || a.due - b.due || a.name.localeCompare(b.name));
      const to = takers[0];
      if (!to) {
        noRoom.push({ taskId: t.id, key: t.key, title: t.title, from: from.name });
        continue;
      }
      suggestions.push({
        taskId: t.id,
        key: t.key,
        title: t.title,
        version: t.version,
        due: t.due,
        from: { id: from.id, name: from.name },
        to: { id: to.id, name: to.name },
        reason: T.plural(
          to.due,
          { one: '{from}: {why}. {to} has {count} open task due in the next {days} working days (limit {limit}).', other: '{from}: {why}. {to} has {count} open tasks due in the next {days} working days (limit {limit}).' },
          { from: from.name, why: lang === 'en' ? `${g.why.charAt(0).toLowerCase()}${g.why.slice(1)}` : g.why, to: to.name, days: LOAD_WORKING_DAYS, limit: to.limit },
        ),
      });
      planned.add(t.id);
      to.due += 1;
      from.due = Math.max(0, from.due - 1);
      moved += 1;
    }
  }
  return { overloaded, suggestions, noRoom };
}
