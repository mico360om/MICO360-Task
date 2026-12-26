import type { Channels, PersonPolicy } from '../../api/notification-settings';
import { msg, t } from '../i18n';

/**
 * Notification clarity (owner, Dec 2026): Settings → Notifications groups its rows under headings, so the many kinds
 * are easy to scan. The keys are the real kinds (POLICY_KINDS) plus the rows the card adds for texts: Super Urgent
 * tasks, texts from automatic rules and system alerts. A row in no group falls into "Other".
 */
export interface NoticeGroup {
  id: string;
  label: string;
  keys: readonly string[];
}

export const NOTICE_GROUPS: readonly NoticeGroup[] = [
  { id: 'tasks', label: msg('Tasks'), keys: ['superUrgent', 'assigned', 'dueSoon', 'reminders', 'overdue', 'inactivity', 'readyToStart', 'status', 'projectAdded', 'ruleTexts'] },
  { id: 'talk', label: msg('Comments & @mentions'), keys: ['mentions', 'comments'] },
  { id: 'approvals', label: msg('Approvals & escalations'), keys: ['approvals', 'approvalWaiting', 'escalation', 'escalationAdmin', 'monthlyReports'] },
  { id: 'meetings', label: msg('Meetings'), keys: ['meetings'] },
  { id: 'people', label: msg('Training, appreciation & birthdays'), keys: ['training', 'appreciation', 'birthdayGreeting', 'birthdays', 'profileReminders', 'learning'] },
  { id: 'system', label: msg('System'), keys: ['system'] },
];
const OTHER: NoticeGroup = { id: 'other', label: msg('Other'), keys: [] };

/** The rows under each heading, in the groups' order (empty groups left out). */
export function groupRows<R extends { key: string }>(rows: readonly R[]): { group: NoticeGroup; rows: R[] }[] {
  const out = NOTICE_GROUPS.map((group) => ({ group, rows: group.keys.flatMap((k) => rows.filter((r) => r.key === k)) }));
  const placed = new Set(NOTICE_GROUPS.flatMap((g) => g.keys));
  out.push({ group: OTHER, rows: rows.filter((r) => !placed.has(r.key)) });
  return out.filter((g) => g.rows.length > 0);
}

type Kind = PersonPolicy['kinds'][number];

/** Where a row stands against the company: required, turned off, following its default, or the person's own choice. */
export type RowStanding = 'required' | 'off' | 'default' | 'own';

export function rowStanding(k: Pick<Kind, 'on' | 'required' | 'defaults' | 'emailChannel'>, current: Channels): RowStanding {
  if (!k.on) return 'off';
  if (k.required) return 'required';
  const differs = current.bell !== k.defaults.bell || (current.bell && current.push !== k.defaults.push) || (k.emailChannel && current.email !== k.defaults.email);
  return differs ? 'own' : 'default';
}

/** "in the app and phone push" — a kind's default channels in words (or "off"). */
export function channelWords(c: Channels, emailChannel: boolean): string {
  const words = [c.bell ? t('in the app') : null, c.bell && c.push ? t('phone push') : null, emailChannel && c.email ? t('email') : null].filter((w): w is string => w !== null);
  if (words.length === 0) return t('off', undefined, 'channels');
  if (words.length === 1) return words[0]!;
  if (words.length === 2) return t('{a} and {b}', { a: words[0]!, b: words[1]! });
  return t('{a}, {b} and {c}', { a: words[0]!, b: words[1]!, c: words[2]! });
}
