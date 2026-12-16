import type { ScheduleSteps } from '../../api/notification-settings';
import { plural, t } from '../../lib/i18n';

/** "5, 2 and 1" (Arabic: "5، 2 و1"). */
const list = (ns: number[]) => t('{items} and {last}', { items: ns.slice(0, -1).join(t(', ', undefined, 'list separator')), last: ns.at(-1) });

/** A schedule in words: "2 working days before · on the due morning · 1 working day after · then every 2 working days". */
export function scheduleText(s: ScheduleSteps): string {
  const parts: string[] = [];
  if (s.before.length)
    parts.push(s.before.length === 1 ? plural(s.before[0]!, { one: '{count} working day before', other: '{count} working days before' }) : t('{days} working days before', { days: list(s.before) }));
  if (s.onDue) parts.push(t('on the due morning'));
  if (s.after.length)
    parts.push(s.after.length === 1 ? plural(s.after[0]!, { one: '{count} working day after', other: '{count} working days after' }) : t('{days} working days after', { days: list(s.after) }));
  if (s.repeatEvery)
    parts.push(s.repeatEvery === 1 ? t('then every working day while overdue') : plural(s.repeatEvery, { one: 'then every {count} working day while overdue', other: 'then every {count} working days while overdue' }));
  return parts.length ? parts.join(' · ') : t('No reminders');
}

/** "5, 2 1" → [5, 2, 1] (whole working days 1–30, each once); null when something else was typed. */
export function readDays(text: string): number[] | null {
  const bits = text.split(/[\s,;]+/).filter(Boolean);
  const ns = bits.map((b) => (/^\d+$/.test(b) ? Number(b) : NaN));
  if (ns.some((n) => !Number.isInteger(n) || n < 1 || n > 30)) return null;
  return [...new Set(ns)];
}

/** A schedule's steps from the editor's fields; a problem in words, or the steps. */
export function readSchedule(draft: { before: string; onDue: boolean; after: string; repeat: string }): { ok: true; steps: ScheduleSteps } | { ok: false; problem: string } {
  const before = readDays(draft.before);
  const after = readDays(draft.after);
  if (!before) return { ok: false, problem: t('Days before: whole working days from 1 to 30, like “5, 2, 1”.') };
  if (!after) return { ok: false, problem: t('Days after: whole working days from 1 to 30, like “1, 3”.') };
  const repeat = draft.repeat.trim() === '' ? null : Number(draft.repeat);
  if (repeat !== null && (!Number.isInteger(repeat) || repeat < 1 || repeat > 10)) return { ok: false, problem: t('Repeat every: 1 to 10 working days, or leave it empty.') };
  const steps: ScheduleSteps = { before: before.sort((a, b) => b - a), onDue: draft.onDue, after: after.sort((a, b) => a - b), repeatEvery: repeat };
  if (!steps.before.length && !steps.onDue && !steps.after.length && !steps.repeatEvery) return { ok: false, problem: t('Choose at least one reminder.') };
  return { ok: true, steps };
}

/** The editor's fields for a schedule. */
export function draftOf(s: ScheduleSteps): { before: string; onDue: boolean; after: string; repeat: string } {
  return { before: s.before.join(', '), onDue: s.onDue, after: s.after.join(', '), repeat: s.repeatEvery ? String(s.repeatEvery) : '' };
}
