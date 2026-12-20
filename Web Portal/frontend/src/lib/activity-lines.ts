/**
 * Activity lines in words, as the Activity page shows them (1.23.5: the project page's Recent activity
 * reads the same): the verb and its colour, the dot, the task's title and what changed.
 */
import type { ApiActivity } from '../api/activity';
import { dayKeyIn } from './day-words';
import { instantDayText } from './i18n/day-words-l10n';
import { shiftDayKey, todayKey } from './due-date';
import { currentLang, msg, t } from './i18n';
import { fmtDate, fmtList } from './i18n/format';

export const ACTION_VERB: Record<string, string> = {
  // Arabic version: marked for the catalog; the place that shows a verb calls t().
  CREATED: msg('created'),
  MOVED: msg('moved'),
  COMPLETED: msg('completed'),
  REOPENED: msg('reopened'),
  ASSIGNED: msg('assigned'),
  PROJECT_CHANGED: msg('moved'),
  PROJECT_MOVED_OUT: msg('moved'),
  // Task approvals.
  APPROVAL_REQUESTED: msg('asked for approval on'),
  APPROVED: msg('approved'),
  SENT_BACK: msg('sent back'),
  APPROVAL_WITHDRAWN: msg('withdrew the approval request on'),
  // Companies: a line on the project itself (no task).
  PROJECT_COMPANIES_CHANGED: msg('changed the companies of'),
  // Department Management (20 Dec 2026): a project's departments, a line on the project too.
  PROJECT_DEPARTMENTS_CHANGED: msg('changed the departments of'),
  // Recycle Bin.
  DELETED: msg('deleted'),
  RESTORED: msg('restored'),
  // Automatic rules (15 Dec 2026): "Automatic rule: Late work ran on <task>".
  RULE_RAN: msg('ran on'),
  // 16 Dec 2026: a repeating task finished made its next one ("made the next repeat of <task> → OPS-18").
  NEXT_REPEAT_CREATED: msg('made the next repeat of'),
};
/** Lines about a project itself: they name the project, not "a task". */
export const PROJECT_LINES = new Set(['PROJECT_COMPANIES_CHANGED', 'PROJECT_DEPARTMENTS_CHANGED']);
export const ACTION_TONE: Record<string, string> = {
  CREATED: 'text-info',
  NEXT_REPEAT_CREATED: 'text-info',
  MOVED: 'text-ink-2',
  COMPLETED: 'text-success',
  REOPENED: 'text-warning',
  ASSIGNED: 'text-brand',
  PROJECT_CHANGED: 'text-ink-2',
  PROJECT_MOVED_OUT: 'text-ink-2',
  APPROVAL_REQUESTED: 'text-brand',
  APPROVED: 'text-success',
  SENT_BACK: 'text-warning',
  APPROVAL_WITHDRAWN: 'text-ink-2',
  DELETED: 'text-danger',
  RESTORED: 'text-success',
};
export const ACTION_DOT: Record<string, string> = {
  CREATED: 'bg-info',
  NEXT_REPEAT_CREATED: 'bg-info',
  MOVED: 'bg-ink-3',
  COMPLETED: 'bg-success',
  REOPENED: 'bg-warning',
  ASSIGNED: 'bg-brand',
  APPROVAL_REQUESTED: 'bg-brand',
  APPROVED: 'bg-success',
  SENT_BACK: 'bg-warning',
  DELETED: 'bg-danger',
  RESTORED: 'bg-success',
};
const str = (v: unknown) => (typeof v === 'string' ? v : null);

/** The task's title — for a line on no task (the old project's "moved out" line), the one it recorded. */
export const titleOf = (a: ApiActivity): string => a.task?.title ?? str(a.meta?.title) ?? '';

/** The human "what happened" line, using the recorded old→new meta where available. */
export function detailOf(a: ApiActivity): string {
  const m = a.meta ?? {};
  const from = str(m.from);
  const to = str(m.to);
  switch (a.action) {
    case 'CREATED':
      // The next copy of a repeating task names the task it repeats.
      return str(m.sourceKey) ? `because ${str(m.sourceKey)} repeats` : '';
    case 'NEXT_REPEAT_CREATED':
      return str(m.key) ? `→ ${str(m.key)}` : '';
    case 'MOVED':
      return to ? `${from ?? '—'} → ${to}` : '';
    case 'COMPLETED':
      return to ? t('marked complete in {column}', { column: to }) : t('marked complete');
    case 'REOPENED':
      return to ? t('re-opened in {column}', { column: to }) : t('re-opened');
    case 'APPROVED':
      return to ? t('done in {column}', { column: to }) : '';
    case 'SENT_BACK':
      return str(m.reason) ? `“${str(m.reason)}”` : '';
    case 'ASSIGNED':
      return str(m.assignee) ? `→ ${str(m.assignee)}` : '';
    case 'DELETED':
      return t('to the Recycle Bin');
    case 'RESTORED':
      return t('from the Recycle Bin');
    case 'RULE_RAN': {
      const did = Array.isArray(m.did) ? m.did.filter((d): d is string => typeof d === 'string') : [];
      return did.join(' ');
    }
    case 'PROJECT_CHANGED': {
      // To another project: from where, by the key it had there ("from Rig Inspection (RIG-4) to Operations").
      const fromProject = str(m.fromProject);
      const toProject = str(m.toProject);
      const fromKey = str(m.fromKey);
      if (!fromProject || !toProject) return toProject ? t('to {project}', { project: toProject }) : t('to another project');
      return fromKey ? t('from {from} ({key}) to {to}', { from: fromProject, key: fromKey, to: toProject }) : t('from {from} to {to}', { from: fromProject, to: toProject });
    }
    case 'PROJECT_MOVED_OUT': {
      // The old project's line, on no task: the key it had here, and where it went ("RIG-4 to Operations (OPS-17)").
      const key = str(m.key);
      const toProject = str(m.toProject);
      const toKey = str(m.toKey);
      const where = toProject ? (toKey ? t('to {project} ({key})', { project: toProject, key: toKey }) : t('to {project}', { project: toProject })) : t('to another project');
      return key ? `${key} ${where}` : where;
    }
    case 'PROJECT_DEPARTMENTS_CHANGED':
    case 'PROJECT_COMPANIES_CHANGED': {
      // "added Alpha Co; removed Prolens Projects LLC; main company now Alpha Co" (departments: no main one)
      const names = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
      const list = (n: string[]) => (currentLang() !== 'en' ? fmtList(n) : n.length < 2 ? n.join('') : `${n.slice(0, -1).join(', ')} and ${n[n.length - 1]}`);
      const added = names(m.added);
      const removed = names(m.removed);
      const main = str(m.main);
      return [
        added.length ? t('added {names}', { names: list(added) }) : null,
        removed.length ? t('removed {names}', { names: list(removed) }) : null,
        main ? t('main company now {name}', { name: main }) : null,
      ]
        .filter(Boolean)
        .join(t('; ', undefined, 'list'));
    }
    default:
      return '';
  }
}

/**
 * The Activity list's day heading for a moment: "Today", "Yesterday", else "Monday 7 December 2026".
 * 1.34.1 (review 7 Dec 2026, row 67 item 1): the day is the company's (as the Activity calendar's), not the PC's.
 */
export function activityDayHeader(iso: string, timeZone: string, now: Date = new Date()): string {
  const d = new Date(iso);
  const key = dayKeyIn(d, timeZone);
  const today = todayKey(timeZone, now);
  if (key === today) return t('Today');
  if (key === shiftDayKey(today, -1)) return t('Yesterday');
  if (currentLang() !== 'en') return fmtDate(`${key}T12:00:00Z`, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
  return instantDayText(d, timeZone, { weekday: 'long', month: 'long' });
}
