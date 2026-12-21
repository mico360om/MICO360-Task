import type { AutoBlock, FieldType, ReportStatus } from '../api/monthly-reports';
import type { BadgeTone } from '../components/ui/Badge';
import { msg, t } from './i18n';
import { fmtNumber } from './i18n/format';
import { monthTitle } from './month-view';

/**
 * Monthly reports (20 Dec 2026): the words and small rules the website shows — the same rules as the server's
 * (status-rules.ts, compare-rules.ts), so a list and a report page agree with what the server will do.
 */

const STATUS_WORDS: Record<ReportStatus, string> = {
  PENDING: msg('Pending'),
  DRAFT: msg('Draft'),
  SUBMITTED: msg('Submitted'),
  UNDER_REVIEW: msg('Under review'),
  RETURNED: msg('Returned'),
  APPROVED: msg('Approved'),
};

const STATUS_TONES: Record<ReportStatus, BadgeTone> = {
  PENDING: 'neutral',
  DRAFT: 'info',
  SUBMITTED: 'brand',
  UNDER_REVIEW: 'brand',
  RETURNED: 'warning',
  APPROVED: 'success',
};

export const statusWord = (s: ReportStatus): string => t(STATUS_WORDS[s] ?? s);
export const statusTone = (s: ReportStatus): BadgeTone => STATUS_TONES[s] ?? 'neutral';

/** Still owed by its writers (Pending, Draft or Returned). */
export const OWED: readonly ReportStatus[] = ['PENDING', 'DRAFT', 'RETURNED'];

/** Overdue: still owed and today is after the due day ('YYYY-MM-DD', company time). */
export function isOverdue(status: ReportStatus, dueOn: string, today: string): boolean {
  return OWED.includes(status) && today > dueOn;
}

export interface Comparison {
  arrow: 'up' | 'down' | 'same' | null;
  change: number | null;
  /** An improvement? null when unchanged, unknown, or the field has no better direction. */
  good: boolean | null;
}

/** This month against last month (compare-rules.ts compareValue). */
export function compareArrow(now: number | null | undefined, last: number | null | undefined, better?: 'HIGHER' | 'LOWER'): Comparison {
  if (now === null || now === undefined || last === null || last === undefined) return { arrow: null, change: null, good: null };
  const change = Math.round((now - last) * 1e6) / 1e6;
  if (change === 0) return { arrow: 'same', change: 0, good: null };
  const up = change > 0;
  return { arrow: up ? 'up' : 'down', change, good: better ? (better === 'HIGHER') === up : null };
}

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

/** "March 2027" (in the language in force); anything that isn't a month comes back as it is. */
export function monthLabel(month: string): string {
  return MONTH.test(month) ? monthTitle(month) : month;
}

/** 'YYYY-MM' moved by `n` months. */
export function addMonths(month: string, n: number): string {
  const y = Number(month.slice(0, 4));
  const m = Number(month.slice(5, 7)) - 1 + n;
  const year = y + Math.floor(m / 12);
  const mm = ((m % 12) + 12) % 12;
  return `${year}-${String(mm + 1).padStart(2, '0')}`;
}

const FIELD_TYPE_LABELS: Record<FieldType, string> = {
  SHORT_TEXT: msg('Short text'),
  LONG_TEXT: msg('Long text (formatted)'),
  NUMBER: msg('Number'),
  MONEY: msg('Money'),
  PERCENT: msg('Percent'),
  DATE: msg('Date'),
  YES_NO: msg('Yes or no'),
  CHOICE: msg('Single choice'),
  MULTI_CHOICE: msg('Multiple choice'),
  RATING: msg('Rating 1–5'),
  FILE: msg('File upload'),
  TABLE: msg('Table'),
  MATRIX: msg('Matrix'),
  AUTO: msg('Automatic figures'),
};

const AUTO_BLOCK_LABELS: Record<AutoBlock, string> = {
  tasks: msg('Tasks'),
  milestones: msg('Milestones'),
  health: msg('Health'),
  risks: msg('Risks'),
  meetings: msg('Meetings'),
  inspections: msg('Inspections'),
  kpis: msg('Key figures'),
  projectKpis: msg('Project KPIs'),
  training: msg('Training (departments)'),
  workload: msg('Workload (departments)'),
};

export const fieldTypeLabel = (type: FieldType): string => t(FIELD_TYPE_LABELS[type] ?? type);
export const autoBlockLabel = (block: AutoBlock): string => t(AUTO_BLOCK_LABELS[block] ?? block);

/**
 * Health reasons and early warnings by the code the server sends with each (backend monthly-reports/neutral-health.ts,
 * the same English): shown in the screen's language. An unknown code shows the server's own words.
 */
const REASON_WORDS: Record<string, string> = {
  MILESTONE_LATE: msg('Milestones are late'),
  MILESTONE_AT_RISK: msg('Milestones are at risk'),
  MANY_LATE: msg('Many open tasks are late'),
  LATE_TASKS: msg('Some tasks are late'),
  MANY_MISSING_CHECKS: msg('Many scheduled checks are missing'),
  MISSING_CHECKS: msg('Some scheduled checks are missing'),
  NO_ACTIVITY: msg('No recent activity'),
  ON_TRACK: msg('On track'),
  FAR_BEHIND: msg('Far behind the plan'),
  BEHIND: msg('Behind the plan'),
  MANY_BLOCKED: msg('Many tasks are blocked'),
  BLOCKED: msg('Some tasks are blocked'),
  WORKLOAD: msg('Work is concentrated on one person'),
};
/** Early warnings with a count (the server puts the number at the end of its words). */
const RISK_COUNT_WORDS: Record<string, string> = {
  MILESTONE_LATE: msg('Late milestones: {count}'),
  MILESTONE_AT_RISK: msg('Milestones at risk: {count}'),
  BLOCKED: msg('Tasks blocked for over 7 days: {count}'),
  OVERDUE: msg('Tasks long overdue: {count}'),
  UNASSIGNED: msg('Tasks due soon with no one assigned: {count}'),
};
const RISK_FIXED_WORDS: Record<string, string> = { NO_ACTIVITY: msg('No recent activity') };

/** A health reason in the screen's language. */
export function healthReasonText(r: { code: string; text: string }): string {
  return REASON_WORDS[r.code] ? t(REASON_WORDS[r.code]!) : r.text;
}

/** An early warning in the screen's language (its count read from the server's words). */
export function riskText(r: { code: string; text: string }): string {
  if (RISK_FIXED_WORDS[r.code]) return t(RISK_FIXED_WORDS[r.code]!);
  const words = RISK_COUNT_WORDS[r.code];
  const count = /(\d+)\s*$/.exec(r.text)?.[1];
  return words && count !== undefined ? t(words, { count: fmtNumber(Number(count)) }) : r.text;
}

/** What this person does with a report from a list: write it, review it, or just open it. */
export function reportAction(r: { status: ReportStatus; role: { submitter: boolean; reviewer: boolean } }): 'fill' | 'review' | 'open' {
  if (r.role.submitter && OWED.includes(r.status)) return 'fill';
  if (r.role.reviewer && (r.status === 'SUBMITTED' || r.status === 'UNDER_REVIEW')) return 'review';
  return 'open';
}

/** One person writes it and is the only one named to review it: whoever submits can't approve their own report. */
export const sameWriterAndReviewer = (a: { submitterIds: string[]; reviewerIds: string[]; reviewManagers: boolean }) =>
  a.submitterIds.length === 1 && a.reviewerIds.length === 1 && !a.reviewManagers && a.submitterIds[0] === a.reviewerIds[0];
