import type { RuleAction, RuleTrigger } from './automation-rule-sentence';
import { fillPlaceholders, type Placeholder } from './automation-rule-placeholders';
import { plural, t } from './i18n';

/**
 * Automatic rules → the message editor and the rule's reach (owner, 17 Dec 2026). Pure helpers: a field put in at the
 * cursor, the live preview filled the way the server fills it (lib/automation-rule-placeholders.ts, shared word for
 * word), a text message's length as sent, and "Applies to 18 projects and may notify 42 people".
 */

/** A field put in at the cursor (replacing the selection); null when it wouldn't fit within `max` characters. */
export function insertField(value: string, field: Placeholder, start: number, end: number, max: number): { value: string; caret: number } | null {
  const token = `{${field}}`;
  const next = value.slice(0, start) + token + value.slice(end);
  if (next.length > max) return null;
  return { value: next, caret: start + token.length };
}

/** A task to preview with: a real open task in the rule's scope, from the server. */
export interface SampleTask {
  key: string;
  title: string;
  project: string;
  days: number | null;
  hasDue: boolean;
}
/** When no real task is at hand. */
export const SAMPLE = { key: 'TSK-128', title: 'Pour slab level 3', project: 'Contoso Tower', days: 3 } as const;

/**
 * {days} in the preview: a time rule's own count when it has one (it is always filled then), else the sample task's
 * days to its due date (or 3); `noDue` shows what a task without a due date gets.
 */
export function previewDays(trigger: RuleTrigger, sample: SampleTask | null, noDue: boolean): { days: number | null; always: boolean } {
  if (trigger.type === 'OVERDUE' || trigger.type === 'DUE_SOON' || trigger.type === 'STALE' || trigger.type === 'APPROVAL_WAITING') return { days: trigger.days, always: true };
  if (noDue) return { days: null, always: false };
  return { days: sample?.hasDue && sample.days !== null ? sample.days : SAMPLE.days, always: false };
}

/** How the server writes {task}: "KEY · title", or "#KEY title" in a text message (one plain SMS alphabet). */
export type MessageKind = 'notice' | 'text';
export function previewMessage(message: string, v: { key: string; title: string; project: string; days: number | null; rule: string }, kind: MessageKind): string {
  const task = kind === 'text' ? `#${v.key} ${v.title}` : `${v.key} · ${v.title}`;
  return fillPlaceholders(message, { task, project: v.project, days: v.days, rule: v.rule });
}

// A text message as the SMS outbox sends it (backend sms-text.ts): "MICO360: <message> <link>", two SMS at most —
// 306 GSM characters (an extension character counts two), or 134 when anything isn't GSM (Arabic) — cut with "...".
const GSM_BASIC = new Set([...'@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !"#¤%&\'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà']);
const GSM_EXTENDED = new Set([...'^{}\\[~]|€\f']);
export const SMS_TWO = { gsm: 306, ucs2: 134 } as const;

/** The filled text message's length as sent (with "MICO360: " and the link), its limit, and whether it gets cut. */
export function smsAsSent(filled: string, link: string): { length: number; limit: number; unicode: boolean; cut: boolean } {
  const text = `MICO360: ${filled.replace(/\s+/g, ' ').trim()} ${link}`;
  const unicode = [...text].some((ch) => !GSM_BASIC.has(ch) && !GSM_EXTENDED.has(ch));
  const length = unicode ? text.length : [...text].reduce((n, ch) => n + (GSM_EXTENDED.has(ch) ? 2 : 1), 0);
  const limit = unicode ? SMS_TWO.ucs2 : SMS_TWO.gsm;
  return { length, limit, unicode, cut: length > limit };
}

/** A rule's reach as the server works it out. */
export interface ReachNumbers {
  projects: number;
  companyWide: boolean;
  people: number;
  contacts: number;
  tells: boolean;
  emails: boolean;
}

/** "Applies to 18 projects and may notify 42 people and email 5 outside contacts." */
export function reachSentence(r: ReachNumbers): string {
  if (r.projects === 0 && !r.companyWide) return t('Pick at least one project to see who it reaches.');
  const projects = plural(r.projects, { one: 'Applies to {count} project', other: 'Applies to {count} projects' });
  const people = plural(r.people, { one: 'may notify {count} person', other: 'may notify {count} people' });
  const contacts = plural(r.contacts, { one: 'email {count} outside contact', other: 'email {count} outside contacts' });
  if (r.tells && r.emails) return t('{projects} and {people} and {contacts}.', { projects, people, contacts });
  if (r.tells) return t('{projects} and {people}.', { projects, people });
  if (r.emails) return t('{projects} and may {contacts}.', { projects, contacts });
  return t('{projects}. It doesn’t notify anyone.', { projects });
}

/** The part of a rule the reach reads (so typing a message doesn't ask the server again). */
export interface ReachDraft {
  companyId: string;
  projectIds: string[] | null;
  actions: { type: string; groups?: string[]; userIds?: string[]; assignees?: boolean }[];
}
export function slimDraft(r: { companyId: string; projectIds: string[] | null; actions: (RuleAction | { type: string; [k: string]: unknown })[] }): ReachDraft {
  return {
    companyId: r.companyId,
    projectIds: r.projectIds,
    actions: r.actions.map((a) => {
      const x = a as { type: string; groups?: string[]; userIds?: string[]; assignees?: boolean };
      return { type: x.type, ...(x.groups ? { groups: x.groups } : {}), ...(x.userIds ? { userIds: x.userIds } : {}), ...(typeof x.assignees === 'boolean' ? { assignees: x.assignees } : {}) };
    }),
  };
}
